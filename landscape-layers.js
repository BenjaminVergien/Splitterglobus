import {fetchVectorData} from './vector-data.js';

export const LANDSCAPE_CATEGORIES = [
  {id: 'berge', label: 'Berge', color: '#995c48', path: 'm2 20 7-15 5 9 3-5 5 11ZM6 13l3 2 3-2'},
  {id: 'waelder', label: 'Wälder', color: '#397447', path: 'm12 2-6 8h3l-5 7h6v5h4v-5h6l-5-7h3Z'},
  {id: 'fluesse', label: 'Flüsse', color: '#337ea0', path: 'M10 2C2 8 22 10 13 16s-2 5 0 6M16 2c-8 6 12 8 3 14s-2 5 0 6'},
  {id: 'seen', label: 'Seen', color: '#337ea0', path: 'M3 15c0-6 3-3 6-7s7-4 10 1 4 9-2 11S3 20 3 15Z'},
  {id: 'suempfe', label: 'Sümpfe', color: '#71833c', path: 'M3 19q3-3 6 0t6 0 6 0M7 16V5m0 5L4 7m3 6 3-4m6 7V3m0 6 3-3m-3 6-3-4'},
  {id: 'wuesten', label: 'Wüsten', color: '#ac7b32', path: 'M2 18q6-9 12-2t8 1M2 21q9-5 20 0M16 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6'},
  {id: 'meer', label: 'Meere', color: '#337ea0', path: 'M2 6q3-4 6 0t6 0 6 0M2 12q3-4 6 0t6 0 6 0M2 18q3-4 6 0t6 0 6 0'},
  {id: 'sonstige', label: 'Sonstige', color: '#9a703c', path: 'm12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z'}
];

export const SPECIAL_PLACE_CATEGORIES = [
  {id: 'sehenswuerdigkeiten', label: 'Sehenswertes', color: '#9a703c', path: 'm12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z'},
  {id: 'ruinen', label: 'Ruinen', color: '#8b6b56', path: 'M3 22V9h5V3h7v7h6v12ZM3 14h5m0-4v8m7-4h6M10 7h2m-2 4h2'},
  {id: 'kloester', label: 'Klöster', color: '#917c42', path: 'M4 22V10l8-6 8 6v12ZM12 1v7M9 4h6M10 22v-7h4v7'},
  {id: 'weisse-flecken', label: 'Weiße Flecken', color: '#8d896f', path: 'm3 5 6-2 6 3 6-2v16l-6 2-6-3-6 2ZM12 10v4m0 3v1'}
];

export function createLandscapeLayers(map, {bindWikiItem, turf, Marker, interactive = true,
  categories = LANDSCAPE_CATEGORIES, dataUrl = 'vektor/landschaft/alle.geojson',
  sourceId = 'landschaft', name = 'Landschaft', maxFillOpacity = 1,
  deduplicateLabels = true, showUnnamed = false}) {
  let loadPromise, firstLayerId;
  let state = Object.fromEntries(categories.map(c => [c.id, false]));
  const layers = [], labels = new Map();
  const labelKey = p => deduplicateLabels ? `${p.category}|${p.name}|${p.min_zoom}|${p.max_zoom}`
    : `${p.source}|${p.source_record}`;
  function updateLabels() {
    const zoom = map.getZoom();
    for (const {element, properties: p} of labels.values()) {
      element.hidden = !state[p.category] || zoom < p.min_zoom || zoom >= p.max_zoom;
    }
  }
  map.on('zoom', updateLabels);

  async function load() {
    const response = await fetchVectorData(dataUrl, {signal: AbortSignal.timeout(18000)});
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    const data = await response.json();
    if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Ungültige Landschaftsdaten');
    if (!map.getSource(sourceId)) map.addSource(sourceId, {type: 'geojson', data, attribution: `${name}: Splitterglobus`});
    const before = map.getLayer('strassen-kontur') ? 'strassen-kontur'
      : map.getLayer('measure-points') ? 'measure-points' : undefined;
    for (const {id: category} of categories) {
      const ranges = new Map(data.features.filter(f => f.properties.category === category)
        .map(f => [`${f.properties.min_zoom}|${f.properties.max_zoom}`, f.properties]));
      let index = 0;
      for (const p of ranges.values()) {
        const filter = ['all', ['==', ['get', 'category'], category],
          ['==', ['get', 'min_zoom'], p.min_zoom], ['==', ['get', 'max_zoom'], p.max_zoom]];
        for (const kind of ['fill', 'line']) {
          const id = `${sourceId}-${category}-${index}-${kind}`;
          firstLayerId ||= id;
          if (!map.getLayer(id)) map.addLayer({
            id, type: kind, source: sourceId, minzoom: p.min_zoom, maxzoom: p.max_zoom,
            filter: ['all', filter, kind === 'fill'
              ? ['==', ['geometry-type'], 'Polygon']
              : ['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'LineString']]],
            layout: {visibility: 'none', ...(kind === 'line' ? {'line-cap': 'round', 'line-join': 'round'} : {})},
            paint: kind === 'fill' ? {'fill-color': ['get', 'fill'], 'fill-opacity': ['min', maxFillOpacity, ['get', 'fill-opacity']]}
              : {'line-color': ['get', 'stroke'], 'line-opacity': ['get', 'stroke-opacity'],
                'line-width': ['interpolate', ['linear'], ['zoom'], 2, ['*', ['get', 'stroke-width'], 0.4], 10, ['get', 'stroke-width']]}
          }, before);
          if (!layers.some(layer => layer.id === id)) layers.push({id, category, minZoom: p.min_zoom, maxZoom: p.max_zoom});
        }
        index++;
      }
    }
    // Prefer the original label Points; derive positions only for unlabelled lines/areas.
    const candidates = new Map();
    for (const feature of data.features) {
      if (!feature.properties.name && !showUnnamed) continue;
      const key = labelKey(feature.properties);
      if (!candidates.has(key) || feature.geometry.type === 'Point') candidates.set(key, feature);
    }
    for (const [key, feature] of candidates) {
      if (labels.has(key)) continue;
      const p = feature.properties;
      let position;
      if (feature.geometry.type === 'Point') position = feature.geometry.coordinates;
      else if (feature.geometry.type === 'LineString') position = turf.along(feature, turf.length(feature) / 2).geometry.coordinates;
      else position = turf.pointOnFeature(feature).geometry.coordinates;
      const element = document.createElement('div');
      element.className = 'landscape-label';
      element.hidden = true;
      element.style.setProperty('--landscape-color', p['label-color']);
      if (p.icon) {
        const icon = document.createElement('img');
        icon.src = p.icon;
        icon.alt = '';
        element.append(icon);
      }
      const caption = document.createElement('span');
      caption.textContent = p.name || (p.category === 'ruinen' ? 'Unbenannte Ruine' : 'Unbenannter Ort');
      element.append(caption);
      if (interactive && p.name) bindWikiItem(element, p.wiki_title || p.name);
      if (!p.name) element.classList.add('landscape-label-without-wiki');
      const marker = new Marker({element});
      marker.setLngLat(position).addTo(map);
      labels.set(key, {element, properties: p, marker});
    }
  }
  async function set(next) {
    const nextState = Object.fromEntries(categories.map(c => [c.id, !!next[c.id]]));
    if (Object.values(nextState).some(Boolean)) {
      loadPromise ||= load().catch(error => { loadPromise = null; throw error; });
      await loadPromise;
    }
    state = nextState;
    for (const {id, category} of layers) map.setLayoutProperty(id, 'visibility', state[category] ? 'visible' : 'none');
    updateLabels();
  }
  return {set, get firstLayerId() { return firstLayerId; },
    labelFor(feature) { return labels.get(labelKey(feature.properties))?.element; },
    featureAt(point) {
      if (!interactive) return null;
      const zoom = map.getZoom();
      const active = layers.filter(l => state[l.category] && zoom >= l.minZoom && zoom < l.maxZoom).map(l => l.id);
      if (!active.length) return null;
      return map.queryRenderedFeatures([[point.x - 4, point.y - 4], [point.x + 4, point.y + 4]], {layers: active})
        .find(f => f.properties.name) || null;
    }
  };
}
