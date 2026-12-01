# Contributor login and point editing

The public map still works on static hosting. Login and saving require **PHP
8.1+ with PDO SQLite** on the same origin as the map. There is no public
registration or connection to Splitterwiki accounts.

## Server setup (Ubuntu / Apache)

1. Deploy the existing map files plus `api/`, `point-editor.js`, and
   `vector-data.js`. Keep `scripts/globus-admin.php` available for server-side
   administration; it refuses HTTP requests. PHP must execute `.php` files.
2. Install the SQLite extension for the server's PHP version, for example
   `sudo apt install php8.3-sqlite3` for PHP 8.3. Reload the PHP service if needed.
3. Create storage **outside every public document root**:

   ```sh
   sudo install -d -o www-data -g www-data -m 0700 /var/lib/splitterglobus
   ```

4. Set this environment variable for the map's PHP process:

   ```text
   GLOBUS_PRIVATE_DIR=/var/lib/splitterglobus
   ```

   With Apache mod_php, place `SetEnv GLOBUS_PRIVATE_DIR /var/lib/splitterglobus`
   in the map virtual host. With PHP-FPM, set
   `env[GLOBUS_PRIVATE_DIR] = /var/lib/splitterglobus` in the appropriate pool.
   Reload the relevant service after changing configuration.
5. From the deployed project directory, create the first account:

   ```sh
   sudo -u www-data env GLOBUS_PRIVATE_DIR=/var/lib/splitterglobus \
     php scripts/globus-admin.php user benjamin
   ```

   Enter a unique password (12–72 UTF-8 bytes). This simple CLI reads stdin;
   **terminal input may be visible**. Passwords are hashed, never stored as
   plaintext. Running `user NAME` again resets the password and re-enables the
   account, invalidating its existing authenticated sessions.
6. Serve over HTTPS. If TLS terminates at a trusted reverse proxy, configure
   the upstream server to set PHP's `HTTPS=on` for that virtual host. Do not
   enable the local HTTP testing switch in production.

The API checks that storage is outside both the project directory and the
server's document root. It returns a generic configuration error to visitors
and logs the detailed reason to PHP's error log. Before storage is configured,
public data uses the committed GeoJSON and login remains unavailable.

## Using the editor

Click **Mitwirken**, then log in. Select a **Datenebene**: settlements, special
places, landscapes, roads/moon paths, countries, or one of the province datasets
(Selenia, Farukan, Zhoujiang). Features appear as turquoise points, lines, and
areas, independent of public layer toggles and zoom thresholds. Search the list
or click a feature to edit it. List entries identify their geometry type; selected
lines/areas are highlighted red. For point layers, use **Punkt hinzufügen** and click the map to create
a point. Drag the red marker, enter coordinates, or use **Position auf Karte
wählen** to reposition it. Enter name, optional wiki article, type, and (for
settlements) region, then save.

Saves become public immediately. The page reloads at the current position and
reopens the editor, refreshing public markers and publication place matching.
If someone else saved the same dataset meanwhile, saving is rejected with a
conflict; your form stays open so you can copy your changes before reloading.
**Neu laden** fetches the latest data after confirming any discarded edits.

Existing feature IDs, altitude, icon/style (unless type changes), descriptions,
and other imported metadata are retained. New points get unique IDs and the
appropriate default icon. Existing lines and polygons support **metadata-only**
editing: name, optional wiki article, and category where available. The UI hides
coordinate/reposition controls for them. The backend rejects geometry fields,
new line/area creation, and arbitrary property writes in metadata requests.
Their full geometry, IDs, styling, and unedited imported properties are preserved.
Deletion, bulk upload, line/area drawing, vertex editing, and the private
reference-map layer are outside this editor.

The editor records author, timestamp, and full before/after feature values in
the private history table. **Letzte Änderungen** shows the latest 50 changes
for the selected dataset. History is retained for recovery; this version does
not expose a one-click undo action. **GeoJSON exportieren** downloads the
current complete dataset, including its unedited lines and polygons.

Embedded `gui=false` views have no login button or editing tools.

## Accounts

Prefix each command below with the same `sudo -u www-data env
GLOBUS_PRIVATE_DIR=/var/lib/splitterglobus` used above:

```sh
php scripts/globus-admin.php users
php scripts/globus-admin.php user contributor_name
php scripts/globus-admin.php disable contributor_name
```

Disabling an account revokes its sessions on their next API request. All
enabled accounts can edit points and the metadata of existing lines/areas. Sessions expire after
eight hours of inactivity. Login uses HttpOnly, Secure, SameSite=Strict session
cookies, CSRF tokens, and per-source/per-account failed-attempt limits (10
failures within 15 minutes). A limited account permits one recovery verification
per unaffected source; correct credentials clear its failure state without
clearing the offending source. Signed-out status checks use a short-lived,
host-bound CSRF cookie without allocating a server-side session; a file-backed
session is created only after valid credentials. HTTP is supported only for
local tests with `GLOBUS_ALLOW_HTTP=1`.

## Live data, deployments, Git, and backups

`globus.sqlite` is the authoritative store for datasets changed in the browser;
the committed GeoJSON files seed each dataset on its first save.
Every save and its audit record commit in one database transaction. Revision
checks prevent silently overwriting another contributor's changes.

All map consumers (settlements, landscapes/special places, roads, borders, publication
geography) read through `api/index.php?action=data&dataset=...`. Static previews
fall back to the files when PHP is absent. The legacy static file URLs are
**seed snapshots**, not live browser edits; other tools should use the API or
an export. Deploying code or updating seed files never replaces a dataset
already saved in SQLite. The server does not run Git or push commits.

To bring live data back into Git, export the relevant dataset as the web user
to a temporary file, validate/review it, then replace the committed seed:

```sh
sudo -u www-data env GLOBUS_PRIVATE_DIR=/var/lib/splitterglobus \
  php scripts/globus-admin.php export citys > /tmp/globus-citys.geojson
```

Dataset names are `citys`, `besondere-orte`, `landschaft`, `strassen`,
`politisch-laender`, `politisch-selenia`, `politisch-farukan`, and
`politisch-zhoujiang`. The political datasets seed from
`vektor/politisch/{laender,selenia,farukan,zhoujiang}.geojson`.
There is no automatic import of
later Git edits into an already-live dataset; make point changes through the
editor. A future bulk import must include explicit revision/conflict handling.

When updating an already-configured server for line/area metadata editing,
upload `api/store.php`, `point-editor.js`, `vector-data.js`, `index.html`, and
`scripts/globus-admin.php`. No account reset, database migration, or Nginx
configuration change is required. Existing live edits and history are retained.

Back up the database using SQLite's backup API or CLI (with suitable rights):

```sh
sqlite3 /var/lib/splitterglobus/globus.sqlite ".backup '/secure/backups/globus.sqlite'"
```

Keep backup files private. The database contains password hashes, live geometry,
and history. Authenticated session files live in the same private directory under
`sessions/`; anonymous status and failed-login requests do not create files there.

## Local verification

```sh
python scripts/test-backend.py --php php
node --test scripts/test-publications.mjs scripts/test-vector-data.mjs scripts/test-point-editor.mjs
```

The backend test creates an isolated temporary database, test account, and local
HTTP server. It checks login/CSRF, authorization, validation, conflict rejection,
point creation/update, metadata preservation, public readback, export, history,
metadata edits across all seven line/area datasets, rejection of geometry/style
tampering, stateless signed-out status, session expiry, logout, revocation, and
rate limits. It never changes
committed GeoJSON. For manual previews, use a private directory outside the
project, set `GLOBUS_PRIVATE_DIR` and `GLOBUS_ALLOW_HTTP=1`, create a local account,
and run `php -S 127.0.0.1:8000 -t .`.
