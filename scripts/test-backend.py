"""Integration checks against an isolated PHP server and temporary contributor DB.

Run: python scripts/test-backend.py --php /path/to/php
Requires PHP 8.1+ with PDO SQLite. Never writes the project's GeoJSON files.
"""
import argparse
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--php', default='php')
parser.add_argument('--extension-dir')
args = parser.parse_args()
PHP = [args.php]
if args.extension_dir:
    PHP += ['-n', '-d', f'extension_dir={args.extension_dir}', '-d', 'extension=pdo_sqlite']


class BackendTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='globus-backend-')
        cls.env = {**os.environ, 'GLOBUS_PRIVATE_DIR': cls.temp.name, 'GLOBUS_ALLOW_HTTP': '1'}
        for username, password in [('tester', 'test-password-1234'), ('recovery', 'recovery-password-1234')]:
            account = subprocess.run(PHP + ['scripts/globus-admin.php', 'user', username], cwd=ROOT,
                                     env=cls.env, input=password + '\n', text=True, capture_output=True)
            if account.returncode:
                raise RuntimeError(account.stderr + account.stdout)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        cls.base = f'http://127.0.0.1:{port}/api/index.php'
        cls.logs = open(Path(cls.temp.name) / 'server.log', 'w+')
        cls.server = subprocess.Popen(PHP + ['-S', f'127.0.0.1:{port}', '-t', str(ROOT)],
                                      cwd=ROOT, env=cls.env, stdout=cls.logs, stderr=cls.logs)
        cls.cookies = http.cookiejar.CookieJar()
        cls.client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cls.cookies))
        for _ in range(80):
            try:
                cls.client.open(cls.base + '?action=session', timeout=1).close()
                break
            except (OSError, urllib.error.URLError):
                time.sleep(.1)
        else:
            raise RuntimeError('PHP test server did not start')

    @classmethod
    def tearDownClass(cls):
        cls.server.terminate()
        cls.server.wait(timeout=10)
        cls.logs.close()
        cls.temp.cleanup()

    def request(self, action, body=None, dataset=None, csrf=None):
        url = self.base + '?action=' + action + ('&dataset=' + dataset if dataset else '')
        headers = {'Content-Type': 'application/json'}
        if csrf is not None:
            headers['X-CSRF-Token'] = csrf
        req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None, headers=headers)
        try:
            response = self.client.open(req)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response), response.headers

    def test_contributor_lifecycle(self):
        session_dir = Path(self.temp.name) / 'sessions'
        # Repeated cookie-less status checks and attacker-chosen IDs stay stateless.
        foreign_token = None
        for supplied_cookie in [None, None, 'globus_contributor=' + 'a' * 32]:
            request = urllib.request.Request(self.base + '?action=session')
            if supplied_cookie:
                request.add_header('Cookie', supplied_cookie)
            with urllib.request.urlopen(request) as response:
                anonymous = json.load(response)
                self.assertIsNone(anonymous['user'])
                foreign_token = anonymous['csrf']
            self.assertFalse(session_dir.exists())

        code, session, headers = self.request('session')
        self.assertEqual(code, 200)
        self.assertIsNone(session['user'])
        cookies = {cookie.name: cookie for cookie in self.cookies}
        self.assertNotIn('globus_contributor', cookies)
        self.assertIn('globus_login_csrf', cookies)
        self.assertTrue(cookies['globus_login_csrf'].has_nonstandard_attr('HttpOnly'))
        self.assertEqual(cookies['globus_login_csrf'].get_nonstandard_attr('SameSite'), 'Strict')
        token = session['csrf']
        self.assertEqual(self.request('save', {}, 'citys', token)[0], 401)
        self.assertEqual(self.request('login', {'username': 'tester', 'password': 'wrong'})[0], 403)
        self.assertEqual(self.request('login', {'username': 'tester', 'password': 'wrong'}, csrf=foreign_token)[0], 403)
        self.assertEqual(self.request('login', {'username': 'tester', 'password': 'wrong'}, csrf=token)[0], 401)
        self.assertFalse(session_dir.exists())
        code, session, _ = self.request('login', {'username': 'tester', 'password': 'test-password-1234'}, csrf=token)
        self.assertEqual(code, 200)
        self.assertNotEqual(session['csrf'], token)
        token = session['csrf']
        self.assertEqual(session['user'], 'tester')
        cookies = {cookie.name: cookie for cookie in self.cookies}
        self.assertNotIn('globus_login_csrf', cookies)
        cookie = cookies['globus_contributor']
        self.assertTrue(cookie.has_nonstandard_attr('HttpOnly'))
        self.assertEqual(cookie.get_nonstandard_attr('SameSite'), 'Strict')
        self.assertEqual(len(list(session_dir.glob('sess_*'))), 1)
        code, snapshot, _ = self.request('edit-data', dataset='citys')
        self.assertEqual(code, 200)
        self.assertEqual(snapshot['revision'], 0)
        seed = json.loads((ROOT / 'vektor/citys/alle.geojson').read_text(encoding='utf-8'))
        self.assertEqual(snapshot['data'], seed)
        before = snapshot['data']['features'][0]
        point = {'revision': 0, 'id': before['id'], 'name': 'Testdorf', 'wiki_title': 'Testdorf',
                 'category': before['properties']['category'], 'region': 'Testregion', 'coordinates': [12.34, 45.67]}
        self.assertEqual(self.request('save', point, 'citys')[0], 403)
        invalid = {**point, 'coordinates': [181, 1]}
        self.assertEqual(self.request('save', invalid, 'citys', token)[0], 400)
        self.assertEqual(self.request('save', {**point, 'name': '<script>'}, 'citys', token)[0], 400)
        self.assertEqual(self.request('save', {**point, 'category': '../../file'}, 'citys', token)[0], 400)
        code, saved, _ = self.request('save', point, 'citys', token)
        self.assertEqual(code, 200)
        self.assertEqual(saved['revision'], 1)
        self.assertEqual(saved['feature']['properties']['Name'], 'Testdorf')
        for key in ['icon', 'source', 'description', 'style']:
            self.assertEqual(saved['feature']['properties'].get(key), before['properties'].get(key))
        self.assertEqual(self.request('save', point, 'citys', token)[0], 409)
        new = {**point, 'revision': 1, 'id': None, 'name': 'Neu', 'category': 'staedte'}
        code, created, _ = self.request('save', new, 'citys', token)
        self.assertEqual(code, 200)
        self.assertTrue(created['feature']['id'].startswith('globus-'))
        self.assertEqual(created['feature']['properties']['icon'], 'vektor/citys/icons/ES.png')
        _, live, _ = self.request('data', dataset='citys')
        self.assertEqual(len(live['features']), len(seed['features']) + 1)
        self.assertEqual(live['features'][0]['geometry']['coordinates'][:2], [12.34, 45.67])
        # Committed seeds remain untouched, and exports include browser edits.
        self.assertEqual(json.loads((ROOT / 'vektor/citys/alle.geojson').read_text(encoding='utf-8')), seed)
        export = subprocess.run(PHP + ['scripts/globus-admin.php', 'export', 'citys'], cwd=ROOT,
                                env=self.env, capture_output=True, text=True, encoding='utf-8', check=True)
        self.assertEqual(json.loads(export.stdout), live)
        _, history, _ = self.request('history', dataset='citys')
        self.assertEqual(len(history['changes']), 2)
        self.assertEqual(history['changes'][0]['actor'], 'tester')
        self.assertEqual(json.loads(history['changes'][1]['before_json']), before)
        for dataset, category in [('besondere-orte', 'ruinen'), ('landschaft', 'berge')]:
            code, snapshot, _ = self.request('edit-data', dataset=dataset)
            self.assertEqual(code, 200)
            area = next(f for f in snapshot['data']['features'] if f['geometry']['type'] != 'Point')
            self.assertEqual(self.request('save', {**new, 'revision': 0, 'id': area['id'], 'category': category}, dataset, token)[0], 400)
            code, _, _ = self.request('save', {**new, 'revision': 0, 'category': category}, dataset, token)
            self.assertEqual(code, 200)
            _, changed, _ = self.request('data', dataset=dataset)
            self.assertEqual(next(f for f in changed['features'] if f['id'] == area['id']), area)
        # Metadata-only edits retain every geometry coordinate and imported property.
        for dataset in ['landschaft', 'besondere-orte', 'strassen', 'politisch-laender',
                        'politisch-selenia', 'politisch-farukan', 'politisch-zhoujiang']:
            _, snapshot, _ = self.request('edit-data', dataset=dataset)
            before_area = next(f for f in snapshot['data']['features'] if f['geometry']['type'] != 'Point')
            payload = {'mode': 'metadata', 'id': before_area['id'], 'revision': snapshot['revision'],
                       'name': 'New feature name', 'wiki_title': 'New article'}
            for forbidden in [{'coordinates': [1, 2]}, {'geometry': {'type': 'Point', 'coordinates': [1,2]}}, {'stroke': '#fff'}]:
                self.assertEqual(self.request('save', {**payload, **forbidden}, dataset, token)[0], 400)
            self.assertEqual(self.request('save', {**payload, 'id': None}, dataset, token)[0], 400)
            code, saved, _ = self.request('save', payload, dataset, token)
            self.assertEqual(code, 200, saved)
            expected = json.loads(json.dumps(before_area))
            expected['properties']['name'] = 'New feature name'
            expected['properties']['wiki_title'] = 'New article'
            self.assertEqual(saved['feature'], expected)
            self.assertEqual(self.request('save', payload, dataset, token)[0], 409)
            _, live, _ = self.request('data', dataset=dataset)
            self.assertEqual(next(f for f in live['features'] if f['id'] == before_area['id']), expected)
            _, audit, _ = self.request('history', dataset=dataset)
            self.assertEqual(json.loads(audit['changes'][0]['before_json']), before_area)
            self.assertEqual(json.loads(audit['changes'][0]['after_json']), expected)
        self.assertEqual(self.request('edit-data', dataset='../private')[0], 400)
        self.assertEqual(self.request('logout', {}, csrf=token)[0], 200)
        self.assertEqual(self.request('edit-data', dataset='citys')[0], 401)
        self.assertFalse(any(session_dir.glob('sess_*')))
        _, anon, _ = self.request('session')
        code, session, _ = self.request('login', {'username': 'tester', 'password': 'test-password-1234'}, csrf=anon['csrf'])
        self.assertEqual(code, 200)
        # Inactivity expiry destroys authenticated state and returns a stateless login token.
        session_cookie = next(cookie for cookie in self.cookies if cookie.name == 'globus_contributor')
        expired = subprocess.run(PHP + ['-r',
            'session_save_path($argv[1]); session_name("globus_contributor"); session_id($argv[2]); '
            'session_start(); $_SESSION["last_seen"]=time()-28801; session_write_close();',
            str(session_dir), session_cookie.value], cwd=ROOT, env=self.env, capture_output=True, text=True)
        self.assertEqual(expired.returncode, 0, expired.stderr)
        code, anon, _ = self.request('session')
        self.assertEqual(code, 200)
        self.assertIsNone(anon['user'])
        self.assertNotIn('globus_contributor', {cookie.name for cookie in self.cookies})
        self.assertFalse(any(session_dir.glob('sess_*')))
        code, session, _ = self.request('login', {'username': 'tester', 'password': 'test-password-1234'}, csrf=anon['csrf'])
        self.assertEqual(code, 200)
        subprocess.run(PHP + ['scripts/globus-admin.php', 'disable', 'tester'], cwd=ROOT,
                       env=self.env, capture_output=True, check=True)
        self.assertEqual(self.request('edit-data', dataset='citys')[0], 401)
        # Failures from another source cannot prevent a correct login here.
        database = Path(self.temp.name) / 'globus.sqlite'
        source_bucket = 'ip:' + hashlib.sha256(b'127.0.0.1').hexdigest()
        other_bucket = 'ip:' + hashlib.sha256(b'203.0.113.7').hexdigest()
        account_bucket = 'user:' + hashlib.sha256(b'recovery').hexdigest()
        with sqlite3.connect(database) as connection:
            connection.execute('DELETE FROM attempts')
            connection.executemany('INSERT INTO attempts(bucket,at) VALUES(?,?)',
                                   [(other_bucket, int(time.time()))] * 10)
            connection.executemany('INSERT INTO attempts(bucket,at) VALUES(?,?)',
                                   [(account_bucket, int(time.time()))] * 10)
        _, anon, _ = self.request('session')
        code, session, _ = self.request('login', {'username': 'recovery', 'password': 'recovery-password-1234'}, csrf=anon['csrf'])
        self.assertEqual(code, 200)
        with sqlite3.connect(database) as connection:
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM attempts WHERE bucket=?', (other_bucket,)).fetchone()[0], 10)
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM attempts WHERE bucket=?', (account_bucket,)).fetchone()[0], 0)
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM attempts WHERE bucket=?', (source_bucket,)).fetchone()[0], 0)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM attempts WHERE bucket LIKE 'recovery:%'").fetchone()[0], 0)
        self.assertEqual(self.request('logout', {}, csrf=session['csrf'])[0], 200)

        # A wrong recovery attempt consumes this source's single account-limit bypass.
        with sqlite3.connect(database) as connection:
            connection.executemany('INSERT INTO attempts(bucket,at) VALUES(?,?)',
                                   [(account_bucket, int(time.time()))] * 10)
        _, anon, _ = self.request('session')
        self.assertEqual(self.request('login', {'username': 'recovery', 'password': 'wrong'}, csrf=anon['csrf'])[0], 401)
        self.assertEqual(self.request('login', {'username': 'recovery', 'password': 'recovery-password-1234'}, csrf=anon['csrf'])[0], 429)
        with sqlite3.connect(database) as connection:
            connection.execute('DELETE FROM attempts')

        # Unknown, disabled, and enabled accounts have the same invalid-credential response.
        _, anon, _ = self.request('session')
        failures = [
            self.request('login', {'username': 'missing', 'password': 'wrong'}, csrf=anon['csrf'])[:2],
            self.request('login', {'username': 'tester', 'password': 'test-password-1234'}, csrf=anon['csrf'])[:2],
            self.request('login', {'username': 'recovery', 'password': 'wrong'}, csrf=anon['csrf'])[:2],
        ]
        self.assertEqual(failures, [(401, {'error': 'Username or password incorrect.'})] * 3)

        # The offending source is still blocked after ten failed reservations.
        codes = [self.request('login', {'username': 'missing', 'password': 'wrong'}, csrf=anon['csrf'])[0] for _ in range(7)]
        self.assertEqual(codes, [401] * 7)
        code, limited, _ = self.request('login', {'username': 'recovery', 'password': 'recovery-password-1234'}, csrf=anon['csrf'])
        self.assertEqual((code, limited), (429, {'error': 'Too many login attempts. Try again in 15 minutes.'}))


if __name__ == '__main__':
    unittest.main(argv=['test-backend.py'], verbosity=2)
