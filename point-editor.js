import {LANDSCAPE_CATEGORIES, SPECIAL_PLACE_CATEGORIES} from './landscape-layers.js';

const SETTLEMENTS = [
  ['metropolen', 'Metropole'], ['grossstaedte', 'Großstadt'], ['staedte', 'Stadt'],
  ['kleinstaedte', 'Kleinstadt'], ['doerfer', 'Dorf'], ['festungen', 'Festung'],
  ['mondtore', 'Mondtor'], ['orkstaemme', 'Orkstamm']
].map(([id, label]) => ({id, label}));
const DATASETS = {
  citys: {label: 'Siedlungen', categories: SETTLEMENTS},
  'besondere-orte': {label: 'Besondere Orte', categories: SPECIAL_PLACE_CATEGORIES},
  landschaft: {label: 'Landschaft', categories: LANDSCAPE_CATEGORIES},
  strassen: {label: 'Straßen und Mondpfade', categories: [{id: 'strasse', label: 'Straße'}, {id: 'mondpfad', label: 'Mondpfad'}], metadataOnly: true},
  'politisch-laender': {label: 'Länder', categories: [], metadataOnly: true},
  'politisch-selenia': {label: 'Provinzen: Selenia', categories: [], metadataOnly: true},
  'politisch-farukan': {label: 'Provinzen: Farukan', categories: [], metadataOnly: true},
  'politisch-zhoujiang': {label: 'Provinzen: Zhoujiang', categories: [], metadataOnly: true}
};
const EDITOR_LAYERS = ['editor-areas', 'editor-lines', 'editor-points', 'editor-labels', 'editor-selection-fill', 'editor-selection-line'];
const geometryLabel = type => ({Point: 'Punkt', LineString: 'Linie', MultiLineString: 'Linie', Polygon: 'Fläche', MultiPolygon: 'Fläche'}[type] || type);
export function featureBounds(feature) {
  const positions = [];
  function visit(coords) {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') positions.push(coords);
    else coords.forEach(visit);
  }
  visit(feature.geometry.coordinates);
  if (!positions.length) return null;
  return positions.reduce((bounds, p) => [[Math.min(bounds[0][0], p[0]), Math.min(bounds[0][1], p[1])],
    [Math.max(bounds[1][0], p[0]), Math.max(bounds[1][1], p[1])]], [[Infinity, Infinity], [-Infinity, -Infinity]]);
}
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
const button = (label, action) => {
  const node = el('button', label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
};

export function createPointEditor(map, {Marker, onOpen}) {
  let user, csrf, snapshot, selected = null, draftMarker, dirty = false, placing = false, busy = false;
  let loadGeneration = 0;
  const toggle = button('Mitwirken', () => run(async () => {
    if (!panel.hidden) { if (!discard()) return; close(); return; }
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    onOpen?.();
    setStatus('Anmeldung wird geprüft …');
    const session = await api('session');
    user = session.user;
    csrf = session.csrf;
    await showSession();
  }));
  toggle.className = 'contributor-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'point-editor');
  const panel = el('section');
  panel.id = 'point-editor';
  panel.className = 'point-editor';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Globus bearbeiten');
  const heading = el('header');
  heading.append(el('strong', 'Globus bearbeiten'), button('Schließen', () => { if (discard()) close(); }));
  const status = el('p');
  status.className = 'editor-status';
  status.setAttribute('role', 'status');
  const login = el('form');
  const username = input(login, 'Benutzername', 'text', {autocomplete: 'username', required: true, maxLength: 80});
  const password = input(login, 'Passwort', 'password', {autocomplete: 'current-password', required: true, maxLength: 1024});
  const loginButton = el('button', 'Anmelden');
  loginButton.type = 'submit';
  login.append(loginButton);
  login.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const session = await api('login', {username: username.value, password: password.value});
      password.value = '';
      user = session.user; csrf = session.csrf;
      await showSession();
    });
  });
  const editor = el('div');
  editor.hidden = true;
  const account = el('div');
  account.className = 'editor-account';
  const accountName = el('span');
  account.append(accountName, button('Abmelden', () => run(async () => {
    if (!discard()) return;
    await api('logout', {});
    user = null; clearDraft();
    // Get a new anonymous CSRF token for the next login.
    const session = await api('session'); csrf = session.csrf;
    await showSession();
  })));
  const dataset = el('select');
  for (const [value, {label}] of Object.entries(DATASETS)) dataset.add(new Option(label, value));
  labelled(editor, 'Datenebene', dataset);
  let currentDataset = dataset.value;
  dataset.addEventListener('change', () => run(async () => {
    if (!discard()) { dataset.value = currentDataset; return; }
    currentDataset = dataset.value;
    await load();
  }));
  const toolbar = el('div');
  toolbar.className = 'editor-actions';
  const addPoint = button('Punkt hinzufügen', () => {
    if (!snapshot || busy || DATASETS[dataset.value].metadataOnly || !discard()) return;
    clearDraft();
    form.hidden = true;
    placing = true;
    setStatus('Position für den neuen Punkt auf der Karte anklicken.');
  });
  toolbar.append(addPoint, button('Neu laden', () => run(async () => { if (discard()) await load(); })),
  button('GeoJSON exportieren', () => {
    if (!snapshot) return;
    const link = el('a');
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot.data, null, 2)], {type: 'application/geo+json'}));
    link.href = url; link.download = `${dataset.value}.geojson`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }));
  const search = input(editor, 'Eintrag suchen', 'search', {placeholder: 'Name eingeben …'});
  const results = el('select');
  results.size = 4;
  results.setAttribute('aria-label', 'Vorhandene Einträge');
  search.addEventListener('input', updateResults);
  results.addEventListener('change', () => {
    const feature = snapshot?.data.features[Number(results.value)];
    if (feature && discard()) select(feature, true);
  });
  editor.append(results, toolbar);
  const form = el('form');
  form.hidden = true;
  const formTitle = el('strong');
  form.append(formTitle);
  const geometryNote = el('p');
  form.append(geometryNote);
  const name = input(form, 'Name', 'text', {required: true, maxLength: 240});
  const wiki = input(form, 'Wiki-Artikel (optional)', 'text', {maxLength: 240});
  const category = el('select');
  labelled(form, 'Typ', category);
  const region = input(form, 'Region', 'text', {maxLength: 240});
  const longitude = input(form, 'Längengrad', 'number', {required: true, min: '-180', max: '180', step: 'any'});
  const latitude = input(form, 'Breitengrad', 'number', {required: true, min: '-85.051129', max: '85.051129', step: 'any'});
  for (const control of [longitude, latitude]) control.addEventListener('input', () => {
    if (longitude.validity.valid && latitude.validity.valid && longitude.value && latitude.value) {
      draftMarker?.setLngLat([Number(longitude.value), Number(latitude.value)]);
    }
  });
  const save = el('button', 'Speichern');
  save.type = 'submit';
  const formActions = el('div');
  formActions.className = 'editor-actions';
  const reposition = button('Position auf Karte wählen', () => {
    if (selected && selected.geometry.type !== 'Point') return;
    placing = true; setStatus('Neue Position anklicken oder den roten Marker ziehen.');
  });
  formActions.append(reposition, save, button('Verwerfen', () => { if (discard()) { clearDraft(); setStatus('Eintrag auswählen.'); } }));
  form.append(formActions);
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      if (!snapshot || !form.reportValidity()) return;
      const isPoint = !selected || selected.geometry.type === 'Point';
      const payload = {revision: snapshot.revision, id: selected?.id ?? null,
        mode: isPoint ? 'point' : 'metadata', name: name.value, wiki_title: wiki.value};
      if (DATASETS[dataset.value].categories.length) payload.category = category.value;
      if (dataset.value === 'citys') payload.region = region.value;
      if (isPoint) payload.coordinates = [Number(longitude.value), Number(latitude.value)];
      const result = await api('save', payload, dataset.value);
      // Refresh every public overlay and publication place index from live data.
      dirty = false;
      setStatus(`Gespeichert (Revision ${result.revision}). Karte wird aktualisiert …`);
      const url = new URL(location.href);
      const center = map.getCenter();
      url.searchParams.set('latlong', `${center.lng},${center.lat}`);
      url.searchParams.set('zoom', String(map.getZoom()));
      url.searchParams.set('bearbeiten', dataset.value);
      location.replace(url.href);
    });
  });
  const history = el('details');
  history.append(el('summary', 'Letzte Änderungen'));
  const historyList = el('ol');
  history.append(historyList);
  history.addEventListener('toggle', () => {
    if (!history.open || !user) return;
    run(async () => {
      const data = await api('history', undefined, dataset.value);
      historyList.replaceChildren();
      for (const change of data.changes) {
        const before = change.before_json ? JSON.parse(change.before_json) : null;
        const after = JSON.parse(change.after_json);
        const item = el('li', `${after.properties.display_name || after.properties.name}: ${before ? 'bearbeitet' : 'hinzugefügt'} · ${change.actor} · ${new Date(change.changed_at).toLocaleString('de-DE')} · Rev. ${change.revision}`);
        historyList.append(item);
      }
      if (!data.changes.length) historyList.append(el('li', 'Noch keine Änderungen.'));
    });
  });
  editor.prepend(account);
  editor.append(form, history);
  panel.append(heading, status, login, editor);
  document.body.append(toggle, panel);

  function input(parent, label, type, options = {}) {
    const control = el('input');
    control.type = type;
    Object.assign(control, options);
    labelled(parent, label, control);
    return control;
  }
  function labelled(parent, label, control) {
    const wrapper = el('label');
    wrapper.append(el('span', label), control);
    parent.append(wrapper);
  }
  function setStatus(text) { status.textContent = text; }
  function discard() { return !dirty || window.confirm('Ungespeicherte Änderungen verwerfen?'); }
  function clearDraft() {
    draftMarker?.remove(); draftMarker = null;
    selected = null; dirty = false; placing = false; form.hidden = true;
    map.getSource('editor-selection')?.setData({type: 'FeatureCollection', features: []});
  }
  function close() {
    loadGeneration++;
    clearDraft(); panel.hidden = true;
    document.body.classList.remove('point-editing');
    toggle.setAttribute('aria-expanded', 'false');
    for (const id of EDITOR_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
    toggle.focus();
  }
  async function api(action, body, layer) {
    const query = new URLSearchParams({action});
    if (layer) query.set('dataset', layer);
    const response = await fetch(`api/index.php?${query}`, {credentials: 'same-origin', cache: 'no-store',
      signal: AbortSignal.timeout(20000),
      ...(body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf}, body: JSON.stringify(body)})});
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Bearbeiten benötigt den eingerichteten PHP-Backendserver.');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    panel.setAttribute('aria-busy', 'true');
    // Keep fields stable while an authenticated mutation is pending.
    const controls = [...panel.querySelectorAll('input, select, button')];
    controls.forEach(control => { control.disabled = true; });
    try { await action(); }
    catch (error) { setStatus(error.message); }
    finally {
      busy = false; panel.removeAttribute('aria-busy');
      controls.forEach(control => { control.disabled = false; });
    }
  }
  async function showSession() {
    login.hidden = !!user; editor.hidden = !user;
    document.body.classList.toggle('point-editing', !!user && !panel.hidden);
    if (!user) {
      for (const id of EDITOR_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
      setStatus('Zugang für freigeschaltete Mitwirkende.'); username.focus(); return;
    }
    accountName.textContent = user;
    await load();
  }
  async function load() {
    const generation = ++loadGeneration;
    clearDraft(); snapshot = null;
    results.replaceChildren(); history.open = false;
    if (map.getSource('editor-data')) map.getSource('editor-data').setData({type: 'FeatureCollection', features: []});
    setStatus('Einträge werden geladen …');
    const data = await api('edit-data', undefined, dataset.value);
    if (generation !== loadGeneration || panel.hidden) return;
    snapshot = data;
    search.value = ''; updateResults();
    category.replaceChildren(...DATASETS[dataset.value].categories.map(c => new Option(c.label, c.id)));
    category.parentElement.hidden = !DATASETS[dataset.value].categories.length;
    addPoint.hidden = !!DATASETS[dataset.value].metadataOnly;
    region.parentElement.hidden = dataset.value !== 'citys';
    const points = {type: 'FeatureCollection', features: data.data.features.map((f, index) =>
      ({type: 'Feature', geometry: f.geometry, properties: {index, label: f.properties.display_name || f.properties.Name || f.properties.name || 'Unbenannter Eintrag'}}))};
    if (!map.getSource('editor-data')) map.addSource('editor-data', {type: 'geojson', data: points});
    else map.getSource('editor-data').setData(points);
    if (!map.getLayer('editor-areas')) map.addLayer({id: 'editor-areas', type: 'fill', source: 'editor-data',
      filter: ['==', ['geometry-type'], 'Polygon'], paint: {'fill-color': '#008c9b', 'fill-opacity': 0.12}});
    if (!map.getLayer('editor-lines')) map.addLayer({id: 'editor-lines', type: 'line', source: 'editor-data',
      filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'LineString']]], paint: {'line-color': '#008c9b', 'line-width': 3}});
    if (!map.getLayer('editor-points')) map.addLayer({id: 'editor-points', type: 'circle', source: 'editor-data', filter: ['==', ['geometry-type'], 'Point'], paint: {
      'circle-radius': 7, 'circle-color': '#008c9b', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2}});
    if (!map.getLayer('editor-labels')) map.addLayer({id: 'editor-labels', type: 'symbol', source: 'editor-data', minzoom: 5, filter: ['==', ['geometry-type'], 'Point'],
      layout: {'text-field': ['get', 'label'], 'text-font': ['Open Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.2], 'text-anchor': 'top'},
      paint: {'text-color': '#153b40', 'text-halo-color': '#fff', 'text-halo-width': 2}});
    if (!map.getSource('editor-selection')) map.addSource('editor-selection', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
    if (!map.getLayer('editor-selection-fill')) map.addLayer({id: 'editor-selection-fill', type: 'fill', source: 'editor-selection',
      filter: ['==', ['geometry-type'], 'Polygon'], paint: {'fill-color': '#c33b35', 'fill-opacity': 0.2}});
    if (!map.getLayer('editor-selection-line')) map.addLayer({id: 'editor-selection-line', type: 'line', source: 'editor-selection',
      filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'LineString']]], paint: {'line-color': '#c33b35', 'line-width': 4}});
    for (const id of EDITOR_LAYERS) { map.setLayoutProperty(id, 'visibility', 'visible'); map.moveLayer(id); }
    setStatus(`${points.features.length} Einträge · Karte oder Liste zur Auswahl nutzen. Änderungen werden öffentlich sichtbar.`);
  }
  function updateResults() {
    const query = search.value.trim().toLocaleLowerCase('de');
    results.replaceChildren();
    for (const [index, f] of (snapshot?.data.features || []).entries()) {
      const title = f.properties.display_name || f.properties.Name || f.properties.name || 'Unbenannter Punkt';
      if (!title.toLocaleLowerCase('de').includes(query)) continue;
      results.add(new Option(`${title} (${geometryLabel(f.geometry.type)})`, String(index)));
    }
    results.selectedIndex = -1;
  }
  function select(feature, fly = false) {
    clearDraft(); selected = feature;
    form.hidden = false;
    const isPoint = !feature || feature.geometry.type === 'Point';
    formTitle.textContent = feature ? `${geometryLabel(feature.geometry.type)} bearbeiten` : 'Neuer Punkt';
    geometryNote.textContent = isPoint ? 'Position und Angaben können geändert werden.' : 'Nur Angaben bearbeiten. Verlauf und Grenzen bleiben unverändert.';
    for (const control of [longitude, latitude]) { control.required = isPoint; control.parentElement.hidden = !isPoint; }
    reposition.hidden = !isPoint;
    const p = feature?.properties || {};
    name.value = p.display_name || p.Name || p.name || '';
    wiki.value = p.wiki_title || '';
    category.value = p.category || DATASETS[dataset.value].categories[0]?.id || '';
    region.value = p.region || '';
    if (!isPoint) {
      longitude.value = latitude.value = '';
      map.getSource('editor-selection').setData({type: 'FeatureCollection', features: [feature]});
      const bounds = featureBounds(feature);
      if (fly && bounds) map.fitBounds(bounds, {padding: 70, maxZoom: 7});
      setStatus('Name, Wiki-Artikel und Typ bearbeiten, dann speichern. Die Geometrie ist gesperrt.');
      return;
    }
    const coords = feature?.geometry.coordinates || [map.getCenter().lng, map.getCenter().lat];
    longitude.value = coords[0]; latitude.value = coords[1];
    draftMarker = new Marker({color: '#c33b35', draggable: true}).setLngLat(coords).addTo(map);
    draftMarker.on('dragend', () => {
      const position = draftMarker.getLngLat();
      longitude.value = position.lng; latitude.value = position.lat; dirty = true;
    });
    if (fly) map.easeTo({center: coords, zoom: Math.max(6, map.getZoom())});
    setStatus('Roten Marker ziehen oder Angaben ändern, dann speichern.');
  }
  function handleClick(event) {
    if (!user || panel.hidden) return false;
    if (busy || !snapshot) return true;
    if (placing) {
      if (form.hidden) select(null);
      longitude.value = event.lngLat.lng; latitude.value = event.lngLat.lat;
      draftMarker.setLngLat([event.lngLat.lng, event.lngLat.lat]);
      dirty = true; placing = false; name.focus();
      setStatus('Position gesetzt. Angaben ergänzen und speichern.');
      return true;
    }
    const hit = map.queryRenderedFeatures([[event.point.x - 8, event.point.y - 8], [event.point.x + 8, event.point.y + 8]], {layers: ['editor-points', 'editor-lines', 'editor-areas']})[0];
    if (hit && discard()) select(snapshot.data.features[Number(hit.properties.index)]);
    return true;
  }
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  const resume = new URLSearchParams(location.search).get('bearbeiten');
  if (DATASETS[resume]) { dataset.value = currentDataset = resume; toggle.click(); }
  return {handleClick, get active() { return !!user && !panel.hidden; }};
}
