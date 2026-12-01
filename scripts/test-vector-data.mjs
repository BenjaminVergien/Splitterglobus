import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchVectorData} from '../vector-data.js';

test('editable data uses live backend; unrelated resources keep their URLs', async () => {
  const original = globalThis.fetch, calls = [];
  const response = {ok: true, headers: new Headers({'content-type': 'application/json'})};
  globalThis.fetch = async (...args) => { calls.push(args); return response; };
  try {
    assert.equal(await fetchVectorData('vektor/citys/alle.geojson'), response);
    assert.equal(calls[0][0], 'api/index.php?action=data&dataset=citys');
    assert.equal(calls[0][1].cache, 'no-store');
    for (const [file, dataset] of [['politisch/laender', 'politisch-laender'], ['politisch/selenia', 'politisch-selenia'],
      ['politisch/farukan', 'politisch-farukan'], ['politisch/zhoujiang', 'politisch-zhoujiang'], ['strassen/alle', 'strassen']]) {
      await fetchVectorData(`vektor/${file}.geojson`);
      assert.equal(calls.at(-1)[0], `api/index.php?action=data&dataset=${dataset}`);
    }
    await fetchVectorData('vektor/publikationen/ortszuordnung.json');
    assert.equal(calls.at(-1)[0], 'vektor/publikationen/ortszuordnung.json');
  } finally { globalThis.fetch = original; }
});

test('static hosting falls back for missing endpoint or unexecuted PHP', async () => {
  const original = globalThis.fetch;
  try {
    for (const response of [{ok: false, status: 404}, {ok: true, headers: new Headers({'content-type': 'application/octet-stream'})}]) {
      const urls = [];
      globalThis.fetch = async url => { urls.push(url); return response; };
      await fetchVectorData('vektor/landschaft/alle.geojson');
      assert.deepEqual(urls, ['api/index.php?action=data&dataset=landschaft', 'vektor/landschaft/alle.geojson']);
    }
  } finally { globalThis.fetch = original; }
});

test('backend failures never silently return stale seed data', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return {ok: false, status: 503}; };
  try {
    await assert.rejects(fetchVectorData('vektor/besondere-orte/alle.geojson'), /503/);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});
