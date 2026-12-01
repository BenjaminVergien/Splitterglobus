import test from 'node:test';
import assert from 'node:assert/strict';
import {loadPublications, createPlaceIndex, matchPlace, locationReport, PLACE_DATA_URLS, matchesHeroGrade, publicationLabel, PUBLICATION_TYPES} from '../publication-data.js';
import {createPublicationLayers} from '../publication-layers.js';
import {layoutPublications} from '../publication-layout.js';

const row = (title, places = ['Sarnburg']) => ({fulltext: title, printouts: {
  Basistyp: [{fulltext: 'Abenteuer'}], Handlungsorte: places.map(fulltext => ({fulltext})), Kanon: ['Offiziell'], Heldengrad: [{fulltext: '2 Wanderer'}]}});
const response = rows => ({ok: true, json: async () => ({query: {results: Object.fromEntries(rows.map(r => [r.fulltext, r]))}})});

test('paginates live SMW data and retains all locations and types', async () => {
  const queries = [];
  const result = await loadPublications({fetcher: async url => {
    const query = new URL(url).searchParams.get('query');
    queries.push(query);
    return response(query.endsWith('offset=0') ? Array.from({length: 100}, (_, i) => row(`A${i}`)) : [row('B', ['Sarnburg', 'Wüstentrutz'])]);
  }});
  assert.equal(result.rows.length, 101);
  assert.deepEqual(result.rows[100].places, ['Sarnburg', 'Wüstentrutz']);
  assert.deepEqual(result.rows[100].heroGrades, ['2 Wanderer']);
  assert.match(queries[1], /offset=100$/);
  assert.match(queries[0], /\?Basistyp\|\?Handlungsorte\|\?Kanon/);
  assert.match(queries[0], /\?Heldengrad/);
});

test('Heldengrad supports several values and missing metadata', () => {
  assert.equal(matchesHeroGrade({heroGrades: ['1 Suchender', '3 Veteran']}, new Set(['3'])), true);
  assert.equal(matchesHeroGrade({heroGrades: ['2 Wanderer']}, new Set(['1'])), false);
  assert.equal(matchesHeroGrade({heroGrades: ['4']}, new Set(['4'])), true);
  assert.equal(matchesHeroGrade({}, new Set(['unknown'])), true);
  assert.equal(matchesHeroGrade({}, new Set(['2'])), false);
  assert.equal(matchesHeroGrade({heroGrades: ['2 Wanderer']}, new Set()), false);
});

test('publication labels show fan hearts and adventure grades', () => {
  const adventure = {title: 'Auf Abwegen', types: ['Abenteuer'], canon: ['Offiziell'], heroGrades: ['2 Wanderer']};
  assert.equal(publicationLabel(adventure), 'Auf Abwegen (HG 2)');
  assert.equal(publicationLabel({...adventure, canon: ['Nicht offiziell']}), '♡ Auf Abwegen (HG 2)');
  assert.equal(publicationLabel({...adventure, heroGrades: ['3 Veteran', '1 Suchender']}), 'Auf Abwegen (HG 1, 3)');
  assert.equal(publicationLabel({...adventure, heroGrades: []}), 'Auf Abwegen (HG ?)');
  assert.equal(publicationLabel({...adventure, types: ['Roman']}), 'Auf Abwegen');
  assert.equal(publicationLabel({...adventure, anthologies: ['Alter Friede - neuer Streit']}),
    'Auf Abwegen (HG 2) In Alter Friede - neuer Streit');
  assert.equal(adventure.title, 'Auf Abwegen');
});

test('Enthalten in resolves anthology labels while anthology entries are excluded', async () => {
  const adventure = row('Auf Abwegen');
  adventure.printouts['Enthalten in'] = [{fulltext: 'Anthologie A'}, {fulltext: 'Magazin B'}];
  const anthology = row('Anthologie A');
  anthology.printouts.Basistyp = [{fulltext: 'Anthologie'}];
  const magazine = row('Magazin B');
  magazine.printouts.Basistyp = [{fulltext: 'Magazin'}];
  const result = await loadPublications({fetcher: async url => {
    assert.match(new URL(url).searchParams.get('query'), /\?Enthalten in/);
    return response([adventure, anthology, magazine]);
  }});
  assert.deepEqual(result.rows.map(row => row.title), ['Auf Abwegen', 'Magazin B']);
  assert.deepEqual(result.rows[0].anthologies, ['Anthologie A']);
  assert.equal(publicationLabel(result.rows[0]), 'Auf Abwegen (HG 2) In Anthologie A');
  assert.equal(PUBLICATION_TYPES.some(type => type.id === 'Anthologie'), false);
});

test('fresh page loads fetch current data and failed requests can be retried', async () => {
  let calls = 0;
  const fetcher = async () => {calls++; return response([row('A')]);};
  await loadPublications({fetcher});
  await loadPublications({fetcher});
  assert.equal(calls, 2);
  const offline = async () => {throw new Error('offline');};
  await assert.rejects(loadPublications({fetcher: offline}), /offline/);
  assert.equal((await loadPublications({fetcher})).rows.length, 1);
});

const feature = (name, coordinates = [10, 20]) => ({type: 'Feature', properties: {wiki_title: name, name}, geometry: {type: 'Point', coordinates}});
test('matching preserves umlauts, handles aliases/coordinates, and reports every location', () => {
  const index = createPlaceIndex([{path: 'map.geojson', data: {features: [feature('Wüstentrutz'), feature('Sarnburg')]}}]);
  assert.equal(matchPlace(' WÜSTENTRUTZ ', index).status, 'matched');
  assert.equal(matchPlace('Neu', index).status, 'unmatched');
  const overrides = {Alt: {target: 'Sarnburg'}, Neu: {coordinates: [30, 40]}};
  assert.equal(matchPlace('Alt', index, overrides).status, 'alias');
  assert.deepEqual(matchPlace('Neu', index, overrides).coordinates, [30, 40]);
  assert.equal(matchPlace('Falsch', index, {Falsch: {coordinates: [999, 40]}}).status, 'invalid');
  const report = locationReport([{title: 'Buch', places: ['Wüstentrutz', 'Alt', 'Neu', 'Fehlt']}], index, overrides);
  assert.equal(report.length, 4);
  assert.equal(report.filter(p => p.status === 'unmatched').length, 1);
  const ambiguous = createPlaceIndex([{path: 'x', data: {features: [
    {...feature('A'), properties: {wiki_title: 'A', display_name: 'Gleich'}},
    {...feature('B'), properties: {wiki_title: 'B', display_name: 'Gleich'}}]}}]);
  assert.equal(matchPlace('Gleich', ambiguous).status, 'ambiguous');
});

test('runtime filters types, fans and Heldengrad, and opens sidebar from map titles', async () => {
  class Element {
    children = []; listeners = {}; style = {};
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    setAttribute() {}
    addEventListener(type, fn) { this.listeners[type] = fn; }
    querySelectorAll() { return this.children.flatMap(c => c instanceof Element ? [c, ...c.querySelectorAll()] : []).filter(c => c.type === 'checkbox'); }
  }
  const oldDocument = globalThis.document, oldFetch = globalThis.fetch;
  globalThis.document = {createElement: () => new Element(), querySelectorAll: () => []};
  const publications = [row('Offiziell', ['Sarnburg', 'Wüstentrutz']), row('Fan'), row('Roman')];
  publications[1].printouts.Kanon = ['Nicht offiziell'];
  publications[1].printouts.Heldengrad = [];
  publications[2].printouts.Basistyp = [{fulltext: 'Roman'}];
  let apiCalls = 0;
  globalThis.fetch = async url => String(url).startsWith('https:') ? (apiCalls++, response(publications)) : {
    ok: true, json: async () => String(url).endsWith('ortszuordnung.json') ? {places: {}} : {
      features: url === PLACE_DATA_URLS[0] ? [feature('Sarnburg'), feature('Wüstentrutz', [30, 40])] : []}
  };
  let active = [], opened, openedList;
  class Marker {
    constructor(options) {this.element = options.element;}
    setLngLat() {return this;}
    addTo() {active.push(this); return this;}
    remove() {active = active.filter(m => m !== this);}
  }
  try {
    let viewport = {width: 1000, height: 800};
    const map = {on() {}, getContainer: () => ({clientWidth: viewport.width, clientHeight: viewport.height,
      getBoundingClientRect: () => ({left: 0, top: 0})}),
      project: c => ({x: c[0] * 10, y: c[1] * 10}), unproject: c => c};
    const layers = createPublicationLayers(map, {Marker, turf: {}, openWiki: title => {opened = title;},
      openPublications: (names, rows) => {openedList = rows;}});
    const host = new Element();
    layers.attachPanel(host);
    assert.equal(host.children.some(c => c.textContent === 'Wiki-Daten jetzt aktualisieren'), false);
    const grades = host.children.find(c => c.className === 'publication-grades');
    assert.equal(grades.hidden, true);
    await layers.set({Abenteuer: true});
    assert.equal(grades.hidden, false);
    assert.equal(active.length, 2);
    assert.deepEqual(active.map(m => m.element.children.map(c => c.textContent)), [['Offiziell (HG 2)'], ['Offiziell (HG 2)']]);
    layers.setFans(true);
    assert.deepEqual(active.map(m => m.element.children.map(c => c.textContent)).sort(), [['♡ Fan (HG ?)', 'Offiziell (HG 2)'], ['Offiziell (HG 2)']].sort());
    active.flatMap(m => m.element.children).find(c => c.textContent === '♡ Fan (HG ?)').listeners.click({stopPropagation() {}});
    assert.equal(opened, 'Fan');
    layers.setHeroGrades(['2']);
    assert.deepEqual(active.map(m => m.element.children.map(c => c.textContent)), [['Offiziell (HG 2)'], ['Offiziell (HG 2)']]);
    layers.setHeroGrades(['unknown']);
    assert.deepEqual(active.map(m => m.element.children.map(c => c.textContent)), [['♡ Fan (HG ?)']]);
    layers.setHeroGrades([]);
    assert.equal(active.length, 0);
    await layers.set({Roman: true, Abenteuer: true});
    assert.equal(active.length, 1);
    assert.equal(active[0].element.children[0].textContent, 'Roman');
    await layers.set({Roman: true});
    assert.equal(grades.hidden, true);
    assert.equal(active.length, 1);
    viewport = {width: 60, height: 40};
    map.project = () => ({x: 25, y: 25});
    layers.setHeroGrades(['2', 'unknown']);
    await layers.set({Abenteuer: true});
    assert.equal(active.length, 1);
    assert.equal(active[0].element.children[0].textContent, '▤ 2 ♡');
    active[0].element.children[0].listeners.click({stopPropagation() {}});
    assert.deepEqual(openedList.map(row => row.title), ['Fan', 'Offiziell']);
    await layers.set({});
    assert.equal(active.length, 0);
    await layers.set({Abenteuer: true});
    assert.equal(apiCalls, 1, 'filters and re-enabling the layer reuse page memory');
  } finally {globalThis.document = oldDocument; globalThis.fetch = oldFetch;}
});

test('screen layout expands titles in space, clusters crowded badges, and never overlaps', () => {
  const item = (x, y, title) => ({x, y, names: [title], rows: [{title}]});
  const size = {width: 800, height: 600};
  const single = layoutPublications([item(300, 300, 'Auf Abwegen')], size, s => s.length * 6);
  assert.equal(single[0].expanded, true);
  const crowded = layoutPublications([item(300, 300, 'A'), item(305, 300, 'B')], size, () => 100,
    [{x: 0, y: 0, width: 800, height: 600}]);
  assert.equal(crowded.length, 1);
  assert.equal(crowded[0].rows.length, 2);
  assert.equal(!!crowded[0].expanded, false);
  const many = layoutPublications(Array.from({length: 100}, (_, i) => item(20 + i % 10 * 65, 20 + Math.floor(i / 10) * 52, `Titel ${i}`)), size, () => 130);
  for (const [i, a] of many.entries()) {
    assert.ok(a.rect.x >= 0 && a.rect.y >= 0 && a.rect.x + a.rect.width <= size.width && a.rect.y + a.rect.height <= size.height);
    for (const b of many.slice(i + 1)) {
      assert.ok(a.rect.x + a.rect.width <= b.rect.x || b.rect.x + b.rect.width <= a.rect.x
        || a.rect.y + a.rect.height <= b.rect.y || b.rect.y + b.rect.height <= a.rect.y);
    }
  }
  const huge = item(400, 300, 'A');
  huge.rows = Array.from({length: 40}, (_, i) => ({title: `Buch ${i}`}));
  assert.equal(!!layoutPublications([huge], size, () => 80)[0].expanded, false);
});
