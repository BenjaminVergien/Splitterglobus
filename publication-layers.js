import {loadPublications, PLACE_DATA_URLS, createPlaceIndex, matchPlace, locationReport, HERO_GRADES, matchesHeroGrade, publicationLabel, isFanPublication} from './publication-data.js';
import {layoutPublications} from './publication-layout.js';
import {fetchVectorData} from './vector-data.js';

export function createPublicationLayers(map, {Marker, turf, openWiki, openPublications, interactive = true}) {
  let selection = {}, includeFans = false, loading, data, index, overrides, markers = [];
  let heroGrades = new Set(HERO_GRADES);
  let gradeFilter;
  let panel, status, reportList;
  let locations = [], frame;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext?.('2d');
  if (context) context.font = '500 10px system-ui, sans-serif';
  function scheduleLayout() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = null; renderMarkers(); });
  }
  map.on('move', scheduleLayout);
  map.on('resize', scheduleLayout);
  map.on('remove', () => { if (frame) cancelAnimationFrame(frame); });
  function summary() {
    if (!status || !data) return;
    status.textContent = `${data.rows.length} Publikationen`;
  }
  async function json(url) {
    const response = await fetchVectorData(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
  }
  async function ensure() {
    if (data) return;
    if (loading) return loading;
    loading = (async () => {
      const [nextData, geography] = await Promise.all([
        loadPublications(),
        index ? null : Promise.all([Promise.all(PLACE_DATA_URLS.map(async path => ({path, data: await json(path)}))),
          json('vektor/publikationen/ortszuordnung.json')])
      ]);
      if (geography) {
        index = createPlaceIndex(geography[0]);
        overrides = geography[1].places;
      }
      data = nextData;
      summary();
      renderReport();
    })().finally(() => { loading = null; });
    return loading;
  }
  function report() { return locationReport(data.rows, index, overrides); }
  function renderReport() {
    if (!reportList || !data) return;
    const locations = report();
    const missing = locations.filter(p => !['matched', 'alias', 'coordinates', 'ignored'].includes(p.status));
    reportList.replaceChildren();
    const heading = document.createElement('summary');
    heading.textContent = `Ortszuordnung: ${missing.length} von ${locations.length} offen`;
    const help = document.createElement('p');
    help.textContent = 'Liste umfasst alle Wiki-Publikationen, unabhängig von den Filtern. Offene Orte benötigen eine Zuordnung oder neue Geodaten.';
    const list = document.createElement('ul');
    for (const place of missing) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.textContent = place.name;
      link.href = `https://splitterwiki.de/wiki/${encodeURIComponent(place.name.replaceAll(' ', '_'))}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      li.append(link, ` (${place.publications.length}${place.status === 'ambiguous' ? ', mehrdeutig' : ''})`);
      list.append(li);
    }
    const download = document.createElement('button');
    download.type = 'button';
    download.textContent = 'Alle Ortszuordnungen als JSON herunterladen';
    download.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({wikiUpdated: new Date(data.time).toISOString(), locations: report()}, null, 2)], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'publikationen-ortszuordnung.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    reportList.append(heading, help, download, list);
  }
  function anchor(match) {
    if (match.coordinates) return match.coordinates;
    const points = match.matches.filter(m => m.feature.geometry.type === 'Point');
    if (points.length) return points[0].feature.geometry.coordinates.slice(0, 2);
    // Repeated polygons often represent islands or overview/detail copies.
    // Use the largest mapped area, with an anchor on its geometry.
    const areas = match.matches.filter(m => /Polygon/.test(m.feature.geometry.type));
    const feature = areas.length ? areas.sort((a, b) => turf.area(b.feature) - turf.area(a.feature))[0].feature : match.matches[0]?.feature;
    return feature ? turf.pointOnFeature(feature).geometry.coordinates : null;
  }
  function draw() {
    if (!data) return;
    const places = new Map();
    for (const row of data.rows) {
      if (!row.types.some(type => selection[type] && (type !== 'Abenteuer' || matchesHeroGrade(row, heroGrades)))
        || (!includeFans && !row.canon.includes('Offiziell'))) continue;
      for (const name of new Set(row.places)) {
        if (!places.has(name)) places.set(name, []);
        places.get(name).push(row);
      }
    }
    const groups = new Map();
    for (const [name, rows] of places) {
      const match = matchPlace(name, index, overrides);
      if (!['matched', 'alias', 'coordinates'].includes(match.status)) continue;
      const coordinates = anchor(match);
      if (!coordinates) continue;
      const key = coordinates.join(',');
      if (!groups.has(key)) groups.set(key, {coordinates, names: [], rows: new Map()});
      const group = groups.get(key);
      group.names.push(name);
      for (const row of rows) group.rows.set(row.title, row);
    }
    locations = [...groups.values()].map(group => ({...group, rows: [...group.rows.values()]}));
    renderMarkers();
  }
  function renderMarkers() {
    for (const marker of markers) marker.remove();
    markers = [];
    const container = map.getContainer();
    const bounds = container.getBoundingClientRect();
    const obstacles = [...document.querySelectorAll('.layer-bar, .wiki-sidebar:not([hidden]), .marker-container:not([hidden]), .country-label')]
      .filter(node => node.getClientRects().length).map(node => {
        const rect = node.getBoundingClientRect();
        return {x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height};
      });
    const layout = layoutPublications(locations.map(group => ({...group, ...map.project(group.coordinates)})),
      {width: container.clientWidth, height: container.clientHeight},
      title => context ? context.measureText(title).width : title.length * 6, obstacles);
    for (const {x, y, rect, names, rows, expanded} of layout) {
      const element = document.createElement('div');
      element.className = 'publication-marker';
      element.style.width = `${rect.width}px`;
      element.title = `${names.join(', ')}: ${rows.length} Publikationen`;
      element.setAttribute('aria-label', element.title);
      if (!expanded) {
        const count = document.createElement(interactive ? 'button' : 'span');
        count.className = 'publication-count';
        const hasFans = rows.some(isFanPublication);
        count.textContent = `▤ ${rows.length}${hasFans ? ' ♡' : ''}`;
        count.setAttribute('aria-label', `${element.title}${hasFans ? ', enthält Fanmaterial' : ''}`);
        if (interactive) {
          count.type = 'button';
          count.addEventListener('click', event => {
            event.stopPropagation();
            if (rows.length === 1) openWiki(rows[0].title, count);
            else openPublications?.(names, rows, count);
          });
        }
        element.append(count);
      }
      for (const row of expanded ? rows : []) {
        const button = document.createElement(interactive ? 'button' : 'span');
        button.className = 'publication-title';
        button.textContent = publicationLabel(row);
        button.title = `${publicationLabel(row)} · ${names.join(', ')} · ${row.types.join(', ')} · ${row.canon.join(', ') || 'Kanon unbekannt'}`;
        if (interactive) {
          button.type = 'button';
          button.addEventListener('click', event => {
            event.stopPropagation();
            openWiki(row.title, button);
          });
        }
        element.append(button);
      }
      element.addEventListener('click', event => event.stopPropagation());
      markers.push(new Marker({element, anchor: 'top-left', offset: [rect.x - x, rect.y - y]})
        .setLngLat(map.unproject([x, y])).addTo(map));
    }
  }
  async function set(next) {
    if (Object.values(next).some(Boolean)) await ensure();
    selection = {...next};
    if (gradeFilter) gradeFilter.hidden = !selection.Abenteuer;
    draw();
  }
  function setFans(next) { includeFans = next; draw(); }
  function setHeroGrades(next) {
    heroGrades = new Set([...next].filter(grade => HERO_GRADES.includes(grade)));
    if (gradeFilter) for (const input of gradeFilter.querySelectorAll('input')) input.checked = heroGrades.has(input.value);
    draw();
  }
  function attachPanel(host) {
    panel = host;
    gradeFilter = document.createElement('fieldset');
    gradeFilter.className = 'publication-grades';
    gradeFilter.hidden = !selection.Abenteuer;
    const legend = document.createElement('legend');
    legend.textContent = 'Abenteuer: Heldengrad';
    gradeFilter.append(legend);
    for (const grade of HERO_GRADES) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = grade;
      input.checked = heroGrades.has(grade);
      input.addEventListener('change', () => {
        const next = new Set(heroGrades);
        if (input.checked) next.add(grade); else next.delete(grade);
        setHeroGrades(next);
      });
      label.append(input, grade === 'unknown' ? 'Ohne Angabe' : `HG ${grade}`);
      gradeFilter.append(label);
    }
    const hint = document.createElement('p');
    hint.textContent = 'Mehrere Grade kombinierbar. Betrifft nur Abenteuer; andere Publikationstypen bleiben sichtbar.';
    gradeFilter.append(hint);
    panel.append(gradeFilter);
    status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Publikationstyp wählen, um die Handlungsorte aus dem Wiki zu laden.';
    reportList = document.createElement('details');
    reportList.className = 'publication-report';
    panel.append(status, reportList);
    summary();
    if (data) renderReport();
  }
  return {set, setFans, setHeroGrades, attachPanel};
}
