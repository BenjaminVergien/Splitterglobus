import test from 'node:test';
import assert from 'node:assert/strict';
import {createPointEditor, featureBounds} from '../point-editor.js';

// Minimal DOM/map doubles exercise editor state and requests without network tiles.
class Element {
  constructor(tag, text = '', value = '') {
    this.tag = tag; this.textContent = text; this.value = value; this.children = [];
    this.listeners = {}; this.hidden = false; this.validity = {valid: true}; this.attributes = {};
    this.classList = {add() {}, remove() {}, toggle() {}};
  }
  append(...nodes) { for (const node of nodes) { this.children.push(node); node.parentElement = this; } }
  prepend(...nodes) { this.children.unshift(...nodes); for (const node of nodes) node.parentElement = this; }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); if (this.tag === 'select') this.value = nodes[0]?.value || ''; }
  add(option) { if (!this.children.length) this.value = option.value; this.append(option); }
  addEventListener(event, fn) { (this.listeners[event] ||= []).push(fn); }
  async emit(event) { for (const fn of this.listeners[event] || []) await fn({preventDefault() {}}); }
  click() { return this.emit('click'); }
  focus() {}
  reportValidity() { return true; }
  setAttribute(key, value) { this.attributes[key] = value; }
  removeAttribute(key) { delete this.attributes[key]; }
  querySelectorAll(selector) { const tags = selector.split(', '); return this.children.flatMap(c => [...(tags.includes(c.tag) ? [c] : []), ...c.querySelectorAll(selector)]); }
}
class Marker {
  constructor() { this.events = {}; }
  setLngLat(coords) { this.coords = coords; return this; }
  addTo() { return this; }
  remove() {}
  on(event, fn) { this.events[event] = fn; }
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const feature = {type: 'Feature', id: 'existing', properties: {Name: 'Sarnburg', category: 'staedte'}, geometry: {type: 'Point', coordinates: [10, 40]}};

test('login, point selection, cancelled layer switch, point creation, and save', async () => {
  const keys = ['document', 'window', 'location', 'Option', 'fetch'];
  const previous = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  const body = new Element('body');
  const requests = [];
  let loggedIn = false, confirmDiscard = false, destination;
  globalThis.document = {body, createElement: tag => new Element(tag)};
  globalThis.Option = class extends Element { constructor(text, value) { super('option', text, value); } };
  globalThis.window = {addEventListener() {}, confirm: () => confirmDiscard};
  globalThis.location = {search: '', href: 'https://globus.example/', replace(url) { destination = url; }};
  globalThis.fetch = async (url, options) => {
    const query = new URL(url, 'https://globus.example/').searchParams;
    const action = query.get('action');
    const input = options.body ? JSON.parse(options.body) : null;
    requests.push({action, input, dataset: query.get('dataset')});
    let data;
    if (action === 'session') data = {user: loggedIn ? 'tester' : null, csrf: 'csrf'};
    else if (action === 'login') { loggedIn = true; data = {user: 'tester', csrf: 'authenticated-csrf'}; }
    else if (action === 'edit-data') data = {revision: 3, data: {type: 'FeatureCollection', features: [feature,
      {id: 'area', geometry: {type: 'Polygon', coordinates: [[[10,40],[12,42],[14,40],[10,40]]]}, properties: {name: 'Area', category: 'waelder'}},
      {id: 'line', geometry: {type: 'MultiLineString', coordinates: [[[10,40],[12,42]]]}, properties: {name: 'Road', category: 'strasse'}}]}};
    else if (action === 'save') data = {revision: 4};
    else throw new Error(action);
    return {ok: true, headers: new Headers({'content-type': 'application/json'}), json: async () => data};
  };
  const layers = new Map(), sources = new Map();
  const map = {
    getCenter: () => ({lng: 10, lat: 40}), getZoom: () => 6, easeTo() {}, fitBounds() {},
    getLayer: id => layers.get(id), addLayer: layer => layers.set(layer.id, layer),
    getSource: id => sources.get(id), addSource: (id, source) => sources.set(id, {...source, setData(data) { this.data = data; }}),
    setLayoutProperty() {}, moveLayer() {}, queryRenderedFeatures: () => [{properties: {index: 0}}]
  };
  const controls = () => body.querySelectorAll('input, select, button, form');
  const button = text => controls().find(c => c.tag === 'button' && c.textContent === text);
  const input = text => controls().find(c => c.parentElement?.children[0]?.textContent === text);
  try {
    const editor = createPointEditor(map, {Marker});
    assert.equal(editor.active, false);
    await button('Mitwirken').click();
    input('Benutzername').value = 'tester'; input('Passwort').value = 'test-password';
    await input('Passwort').parentElement.parentElement.emit('submit'); await tick();
    assert.equal(editor.active, true);
    assert.equal(sources.get('editor-data').data.features.length, 3, 'points, lines and areas available');
    assert.equal(editor.handleClick({point: {x: 5, y: 5}, lngLat: {lng: 10, lat: 40}}), true);
    assert.equal(input('Name').value, 'Sarnburg');
    input('Name').value = 'Changed';
    await input('Name').parentElement.parentElement.emit('input');
    input('Datenebene').value = 'landschaft'; await input('Datenebene').emit('change');
    assert.equal(input('Datenebene').value, 'citys', 'cancel preserves previous dataset and form');
    assert.equal(input('Name').value, 'Changed');
    confirmDiscard = true;
    await button('Punkt hinzufügen').click();
    editor.handleClick({point: {x: 100, y: 100}, lngLat: {lng: 12, lat: 42}});
    input('Name').value = 'New point';
    assert.equal(input('Längengrad').value, 12);
    await input('Name').parentElement.parentElement.emit('submit'); await tick();
    const saved = requests.find(r => r.action === 'save');
    assert.equal(saved.dataset, 'citys');
    assert.equal(saved.input.revision, 3);
    assert.equal(saved.input.id, null);
    assert.deepEqual(saved.input.coordinates, [12, 42]);
    assert.match(destination, /bearbeiten=citys/);
    // Area metadata never sends coordinates or exposes a draggable marker.
    input('Datenebene').value = 'landschaft'; await input('Datenebene').emit('change');
    const results = body.querySelectorAll('select').find(c => c.attributes['aria-label'] === 'Vorhandene Einträge');
    results.value = '1'; await results.emit('change');
    assert.equal(input('Name').value, 'Area');
    assert.equal(input('Längengrad').parentElement.hidden, true);
    assert.equal(input('Längengrad').required, false);
    assert.equal(button('Position auf Karte wählen').hidden, true);
    assert.equal(sources.get('editor-selection').data.features[0].id, 'area');
    input('Name').value = 'Renamed area';
    await input('Name').parentElement.parentElement.emit('submit'); await tick();
    const areaSave = requests.filter(r => r.action === 'save').at(-1);
    assert.equal(areaSave.input.mode, 'metadata');
    assert.equal(areaSave.input.id, 'area');
    assert.equal('coordinates' in areaSave.input, false);
    assert.equal('region' in areaSave.input, false);
    input('Datenebene').value = 'strassen'; await input('Datenebene').emit('change');
    assert.equal(button('Punkt hinzufügen').hidden, true);
    results.value = '2'; await results.emit('change');
    assert.equal(input('Name').value, 'Road');
    await input('Name').parentElement.parentElement.emit('submit'); await tick();
    assert.equal(requests.filter(r => r.action === 'save').at(-1).input.mode, 'metadata');
    input('Datenebene').value = 'politisch-laender'; await input('Datenebene').emit('change');
    results.value = '1'; await results.emit('change');
    assert.equal(input('Typ').parentElement.hidden, true);
    await input('Name').parentElement.parentElement.emit('submit'); await tick();
    assert.equal('category' in requests.filter(r => r.action === 'save').at(-1).input, false);
  } finally { for (const key of keys) { if (previous[key] === undefined) delete globalThis[key]; else globalThis[key] = previous[key]; } }
});

test('bounds cover all rings and multipart geometries without including altitude', () => {
  assert.deepEqual(featureBounds({geometry: {type: 'MultiPolygon', coordinates: [[[[10,20,100],[12,22,100],[10,20,100]]],[[[-5,0],[0,2],[-5,0]]]]}}), [[-5,0],[12,22]]);
  assert.deepEqual(featureBounds({geometry: {type: 'MultiLineString', coordinates: [[[10,20],[11,30]], [[-2,5],[15,40]]]}}), [[-2,5],[15,40]]);
});
