# Splitterglobus

The existing MapLibre map now has a live Splitterwiki information sidebar.
Click a settlement icon or label (or focus it and press Enter) to open it.

## Repository

Git tracks the website, conversion scripts, generated vector data and manifests,
and the runtime icons under `vektor/`. Legacy KML/KMZ files, the original
`Lorakis/` source tree, raster tile directories/archives, generated ZIP packages,
and development caches are ignored. The converter scripts require a local copy
of the ignored legacy sources; the website runs from the committed GeoJSON.
Raster tiles remain hosted at `https://maps.splitterwiki.de/tiles/`.

## Preview locally

Run in this directory:

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Open http://127.0.0.1:8000/?latlong=-16.781639,40.571156&zoom=5
and click Sarnburg. Use an HTTP server rather than opening index.html as a file,
because the scripts use ES modules.

## Deploy

Upload `index.html`, `style.css`, `wiki-sidebar.js`, `layer-bar.js`, and `landscape-layers.js` together to the map's
web directory, along with `vektor/citys/` (including its `icons/` directory)
and `vektor/strassen/`, `vektor/landschaft/`, and `vektor/besondere-orte/`.
No build step, API key, PHP, or backend is needed. Existing
tiles, markers, and political GeoJSON resources retain their current paths.
Political GeoJSON loads from the local `vektor/politisch/` directory when
available, with the existing map server as a fallback for downloaded copies.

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

## Settlement conversion

The map loads `vektor/citys/alle.geojson` from this installation. It contains
588 markers from 590 source placemarks in 45 KML files, covering metropolises,
large cities, towns, small towns, villages, fortresses, orc settlements, and
moon gates. Original style icons are bundled in `vektor/citys/icons/`.

Run `python scripts/convert_cities.py` to regenerate the data using only the
Python standard library. Each original file also has a corresponding GeoJSON
under `vektor/citys/legacy/`; these preserve all 590 records. Existing older
GeoJSON files remain available but are no longer used by the marker loader.

`manifest.json` lists generated files and counts. `conversion-report.json`
records duplicates, unnamed entries, and coordinate corrections. Only two
identical markers are suppressed in the combined display file. Same-name
entries at different locations are retained, including moon-gate endpoints.
The six distinct unnamed markers remain visible without a wiki action.

Three malformed coordinate tuples were corrected in the source KML files:
Skadali and Seehus had missing commas; Winborn had extra decimal separators.
`source-corrections.json` records the original and corrected values. The
converter itself does not modify KML files or guess fixes for other malformed
coordinates; unrecognised errors stop the conversion.

## Special-place conversion

Run `python scripts/convert_special_places.py` to regenerate the special-place
GeoJSON. It uses the shared geometry helpers in `scripts/convert_landscape.py`.
18 KML files provide 214 entries: 89 landmarks, 55 ruins, 5 monasteries, and
65 white-spot polygons. Original names, coordinates, descriptions, styles,
icons, and source references are preserved; source KML files are unchanged.
The white-spot style map references a missing normal style, so its existing
highlight style is used; the manifest records that fallback. Rendering limits
white-spot fill opacity without changing its archived source colour values.
Four unnamed ruins keep their icons without wiki actions. Same-name locations
are kept separately. Checks cover all source geometries, deterministic conversion,
individual/master switches, mutually exclusive panels, wiki marker actions,
white-spot opacity, political layer order, default-off state, and widget subsets.

## Landscape data conversion

Run `python scripts/convert_landscape.py` to regenerate the landscape data.
The 163 geometry-bearing files provide 483 features: 57 mountains, 92 forest
features, 173 river features, 25 lake features, 18 swamp features, 12 desert
features, 38 sea labels, and 68 other landmarks. Counts include separate area
polygons and their original label Points. Source names, coordinates, source
references, and KML colours are preserved. The two unclosed polygon rings
(Nördliche Wälder and Maishi-See) receive a repeated starting coordinate in
GeoJSON; `vektor/landschaft/manifest.json` records these normalizations.
The KML sources are unchanged. Overview geometry is hidden at detail zoom
only when a named regional replacement exists.
Conversion checks compare every feature with its source geometry and name.
DOM/map-stub checks cover independent forest/mountain switches, mixed master
state, all on/off, one shared load, failure/retry, zoom visibility, wiki actions,
layer ordering, URL selections, and display-only widgets. Visual browser QA
remains unverified in this environment.

## Road data conversion

Run `python scripts/convert_roads.py` to regenerate the road GeoJSON using
the Python standard library. The seven geometry-bearing KML files contain
46 placemarks and 49 separate line parts. Each source file also has a GeoJSON
copy under `vektor/strassen/legacy/`; `manifest.json` lists all outputs.
Names, descriptions, multipart structure, every coordinate (including altitude),
original style names, and source level-of-detail values are retained. KML ABGR
colours are converted to CSS RGB plus opacity. Source KML files are unchanged.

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
