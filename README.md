# Splitterglobus

Splitterglobus is an interactive MapLibre map of Lorakis with a Splitterwiki
information sidebar. Click a settlement icon or label (or focus it and press
Enter) to open the sidebar.

## Raster basemap

**Raster map data is not included in this repository.** The site loads the
basemap tiles from `https://maps.splitterwiki.de/tiles/{z}/{x}/{y}.png`.
The default setup needs access to that server. A standalone deployment needs
its own raster tiles and must update the tile URL in `index.html`.

## Repository

Git tracks the website source, GeoJSON vector layers and their manifests.
Committed GeoJSON files supply initial data and static previews. Map marker
icons are supplied separately to each deployment.
When contributor editing is configured, browser-edited datasets live in private
SQLite storage; export those changes back into Git as described in
[contributor server setup](CONTRIBUTING-SERVER.md).
Legacy KML/KMZ files, the original `Lorakis/` source tree, raster tile
directories and archives, runtime databases, generated ZIP packages, and
development caches are ignored. The website needs no KML conversion step.

## Preview locally

Run in this directory:

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Open http://127.0.0.1:8000/?latlong=-16.781639,40.571156&zoom=5
and click Sarnburg. Use an HTTP server rather than opening index.html as a file,
because the scripts use ES modules.

## Deploy

Upload `index.html`, `style.css`, `wiki-sidebar.js`, `layer-bar.js`, `landscape-layers.js`,
`publication-data.js`, `publication-layout.js`, and `publication-layers.js` together to the map's
web directory, along with `vektor/citys/`, `vektor/strassen/`,
`vektor/landschaft/`, `vektor/besondere-orte/`,
`vektor/politisch/`, and `vektor/publikationen/`.
Supply the marker icons in `vektor/citys/icons/`, `vektor/landschaft/icons/`,
and `vektor/besondere-orte/icons/`.
No build step or API key is needed. Public browsing supports static hosting;
contributor login and point editing use an optional PHP/SQLite backend.
Deploy `point-editor.js`, `vector-data.js`, and `api/` with the site.
See [contributor server setup](CONTRIBUTING-SERVER.md) for account creation,
private storage, deployment, exports, and backup instructions. Existing
tiles, markers, and political GeoJSON resources retain their current paths.
Political GeoJSON loads through the live API, with local `vektor/politisch/`
files as the fallback on static hosting. Lines and areas support contributor
edits to names, wiki links, and categories while retaining their geometry.

## Embedded wiki widget

Add `gui=false` to the URL, for example:

`https://maps.splitterwiki.de/?gui=false&latlong=-16.781639,40.571156&zoom=5`

This omits the sidebar and layer buttons, disables city/country info actions
and distance measurement, and hides coordinates. Map pan/zoom, city markers,
scale, and attribution remain available. Existing view parameters still work,
including `gui=false&ansicht=politisch` for political borders and labels.
Omitting `gui` or using `gui=true` keeps the full interface.

## Layer controls

The top-left layer bar switches cities, political borders, roads, and moon paths independently.
Besondere Orte is a second expandable group with a master switch and separate
switches for Sehenswürdigkeiten, Ruinen, Klöster, and Weiße Flecken. All start
off. Named markers/areas open the wiki sidebar. Landmarks, ruins, and monasteries
appear at zoom 6.2; white-spot areas at zoom 4. Their fill opacity is capped at
12% for readability rather than obscuring the map. `orte=true` enables all;
`orte=ruinen,kloester` selects categories, including in display-only widgets.
Only one category panel is expanded at a time.
Landschaft has a master switch for all eight landscape categories. Its adjacent
arrow expands individual switches for Berge, Wälder, Flüsse, Seen, Sümpfe,
Wüsten, Meere, and Sonstige. A partly coloured master indicates a mixed
selection; clicking it enables all categories, and clicking it when all are
active disables all. Data loads on first use and is cached. All categories
start off. The controls affect overlays, not artwork baked into raster tiles.
Named landscape labels and areas/river lines open wiki information. The
selection respects overview/detail zoom ranges; finer regional features appear
around zoom 5.8–6.2. `landschaft=true` enables all at startup;
`landschaft=waelder,berge` selects particular categories, also with `gui=false`.
The Straßen and Mondpfade toggles both start off. They share one cached dataset
with 41 roads and 5 moon paths from `vektor/strassen/alle.geojson`, loaded when
either toggle is first enabled. Roads appear at zoom 5.2 and moon paths at zoom
2, matching the legacy level-of-detail rules approximately. Original KML
normal-state colours are preserved, with a subtle outline for readability.
Roads sit above political fills and below measurement lines. Ordinary roads
do not have wiki actions. Moon paths have name labels at their midpoint;
clicking a label or the line opens its article in the wiki sidebar, taking
precedence over country selection and distance measurement. Labels follow
the Mondpfade toggle and its zoom threshold. In widgets they remain labels
without click actions. Use `strassen=true` to enable ordinary roads on
arrival, including in `gui=false` widgets. `mondpfade=true` independently enables
moon paths; `strassen=true` alone keeps them hidden. Failed loads can be retried.
Settlement icons and labels appear progressively: metropolises at every zoom,
large cities and moon gates at zoom 4, towns at 5, small towns and fortresses at
6, villages and orc settlements at 7. Fortified large cities/towns follow zoom
4/5 respectively. Zooming out hides smaller settlements again. The city toggle
still controls all categories together, and the same thresholds apply in widgets.
Coloured icons indicate active layers; grey icons indicate inactive layers.
Cities start on; borders start off unless `ansicht=politisch` is in the URL.
The political toggle controls country fills, borders, and country labels together.
Country areas and labels open their wiki information in the same sidebar as cities.
Border data loads on first use and is reused when toggled again. Failed loads
leave the button off, show an error, and allow another attempt. Existing
`gliederung=selenia`, `farukan`, and `zhoujiang` parameters remain supported.
Political detail now follows zoom automatically: below zoom 5.46 it uses
country polygons and labels; above that it replaces Selenia, Farukan, and
Zhoujiang with their province polygons, borders, and clickable labels. This
approximates the legacy KML `minLodPixels=6144` transition. Other countries
stay unchanged. An explicit `gliederung=` keeps that region's provinces visible
even below the threshold. Border toggling hides all political detail, and
`gui=false` retains the automatic detail without wiki interactions.

## Publications

Fan publications carry a ♡ in map titles and sidebar publication lists/headings.
Count badges also carry a heart when they include fan material. Adventure titles
include `(HG 2)` (or `(HG 1, 3)` for multiple grades); missing Heldengrad is shown
as `(HG ?)`. Layout measures the full decorated title to preserve collision checks.
Wiki navigation continues to use the original article title.

The Publikationen group selects one or more of eight wiki `Basistyp` values.
Anthologien are excluded as standalone map entries; their individual adventures
appear instead. Adventure labels use `Enthalten in` to append the containing
anthology: `Auf Abwegen (HG 2) In Alter Friede - neuer Streit`. Containing
publications are checked for `Basistyp = Anthologie` so magazines are not
mistaken for anthology volumes.
It starts off. The separate Fanmaterial switch in the top bar starts off:
only publications with `Kanon = Offiziell` appear until it is enabled.
This filter applies to publications; existing geographic layers have no
publication-canon classification.

On first use, the browser queries Semantic MediaWiki at runtime:

```text
[[Hauptkategorie::Publikation]]|?Basistyp|?Handlungsorte|?Kanon|?Heldengrad|?Enthalten in|limit=100|offset=0
```

Requests paginate until all results are loaded. No publication snapshot or
build-time import is used. All Handlungsorte of each entry are matched separately;
markers group publications at shared coordinates. Small publication titles
appear directly on each marker; clicking a title opens its wiki information
in the sidebar. Screen-space layout expands titles only if they fit without
overlapping other publication markers, city/country labels, or the toolbar/sidebar.
Otherwise it shows a clickable count. Nearby count badges merge, deduplicating
publications across their locations. Counts open the publication list in the sidebar
(or the article directly for a single publication). Back returns from an article
to the list. No map marker has a scrolling list. Layout updates on pan, zoom,
resize, and filter changes. Long titles retain a full hover tooltip. Region
markers represent an anchor on the mapped geometry, not a precise adventure
site. Geography need not be switched on for its publication markers to appear.

With Abenteuer selected, the publication panel shows a Heldengrad filter:
HG 1–4 and Ohne Angabe, all selected initially. Multiple grades combine with OR;
an adventure with multiple Heldengrad values needs to match any selected grade.
The filter only affects the Abenteuer selection; other selected publication types
remain visible. Heldengrad is fetched live and shown in the sidebar.

Publication results are fetched on first use and kept in memory for the current
page, including across filter changes and layer toggles. Reloading the page
starts a fresh API request on next use. There is no timed/persistent browser
cache and no user-facing refresh button. Failed requests can be retried by
selecting the publication layer again; partial results are not cached.

`publikationen=true` enables all types; `publikationen=Abenteuer,Szenario`
selects types by exact wiki name. `fanmaterial=true` includes fan publications.
These parameters also work in `gui=false` widgets, with non-interactive titles.

The panel's Ortszuordnung section calculates the current list of unmatched or
ambiguous places and exports **all** location assignments as JSON. It includes
all publications regardless of selected type or fan filter, with source feature
IDs/files and publication titles. New wiki places therefore appear in this list
automatically.

Maintain manual decisions in `vektor/publikationen/ortszuordnung.json`, under
`places`, keyed by the exact wiki Handlungsort:

```json
{
  "places": {
    "Wiki spelling": {"target": "Existing GeoJSON wiki_title"},
    "New mapped location": {"coordinates": [12.34, 45.67]},
    "Intentionally unmapped": {"ignore": true}
  }
}
```

These are syntax examples, not actual location assignments. Coordinates use
longitude, latitude. Automatic matching only normalizes whitespace, underscores,
case, and Unicode; it does not guess similar names, parent regions, or coordinates.
Add missing geometry directly to the relevant runtime GeoJSON when possible.
Manual decisions are separate from publication data and never freeze wiki growth.

Run `node --test scripts/test-publications.mjs` for pagination, page-session caching,
retry behavior, location matching, multiple locations, type/fan/Heldengrad filtering,
collision-free layout, count aggregation, and sidebar
navigation checks.

## Editing vector data

Before enabling browser editing, GeoJSON files are maintained directly. Once
a dataset has browser edits, the private SQLite store is authoritative and
the files are seed snapshots; use the editor and export live data back into Git.
Do not regenerate them from the old
KML snapshot, as that would overwrite subsequent geocoding work.

| Layer | Runtime data |
| --- | --- |
| Settlements | `vektor/citys/alle.geojson` |
| Roads and moon paths | `vektor/strassen/alle.geojson` |
| Landscape | `vektor/landschaft/alle.geojson` |
| Special places | `vektor/besondere-orte/alle.geojson` |
| Countries and provinces | `vektor/politisch/laender.geojson`, `selenia.geojson`, `farukan.geojson`, `zhoujiang.geojson` |

GeoJSON coordinates use longitude first, then latitude; an optional third
coordinate preserves altitude. Keep names, wiki titles, IDs, and display
properties intact when adjusting geometry. Polygon rings must remain closed.

The additional category files, `legacy/` snapshots, manifests, and correction
reports document the initial import. They are not regenerated automatically;
the map loads the runtime files listed above.

## Semantic wiki API

The endpoint is https://splitterwiki.de/mediawiki/api.php with `origin=*`.
Semantic MediaWiki `action=ask` supplies Kurzbeschreibung, Steckbrief, Profilbild
(fallback Vorschaubild), Rubrik, Hauptkategorie, GehörtZu, population, rulers,
neighbours, and other available facts. Missing fields are omitted.

Related articles use `[[GehörtZu::ARTICLE]]`, grouped by Hauptkategorie, with
100 results per request and an explicit load-more button. Selecting an article
opens its information inside the sidebar; Back returns to the previous entry.
The map stays at the selected settlement when exploring related entries.

The standard MediaWiki `imageinfo` API resolves the semantic profile-image
filename to a thumbnail. Image credits are displayed when extmetadata exists;
the image and caption always link to its wiki file page for attribution and
licensing details. No placeholder imagery or hardcoded Sarnburg content is used.

The panel supports keyboard navigation, Escape to close, request cancellation
when switching entries, a retry action, and an in-memory article cache.
The map fills the viewport, including behind the sidebar. On narrow screens
the sidebar floats over the bottom of the map.
The default camera centres the actual raster artwork and calculates its zoom
from the viewport size, covering the screen without transparent margins.
Like a cover image, this crops some of the world on wide or tall screens.
Explicit `latlong` and `zoom` URL parameters still override the starting view;
users can freely zoom out afterwards.
Settlement clicks do not add distance-measurement points.

## Verification

JavaScript syntax checked with Node. Live API and DOM checks covered Sarnburg's
facts, profile thumbnail, related groups, Sarnfeste drill-down, Back, missing
entries, connection failure, and close/cancellation. The endpoint returned
`Access-Control-Allow-Origin: *` for a localhost Origin.
Visual browser QA could not be completed in the available browser session.
Layer integration checks used the live political GeoJSON with a DOM and map
stub: city visibility, political fill/border visibility, 49 unique country
labels, label and area clicks opening the wiki sidebar, reuse of loaded data,
and error recovery all passed. Layer icons and responsive layout still need
a visual browser check.
