export const PUBLICATION_TYPES = ['Abenteuer', 'Kurzgeschichte', 'Magazin',
  'Roman', 'Spielmaterial', 'Spielsystem', 'Szenario', 'Weltbeschreibung'].map(label => ({
  id: label, label, color: '#805536', path: 'M3 3h7l2 2 2-2h7v17h-7l-2 2-2-2H3ZM12 5v17'
}));
export const PLACE_DATA_URLS = ['citys/alle', 'landschaft/alle', 'besondere-orte/alle',
  'strassen/alle', 'politisch/laender', 'politisch/selenia', 'politisch/farukan',
  'politisch/zhoujiang'].map(path => `vektor/${path}.geojson`);
const API = 'https://splitterwiki.de/mediawiki/api.php';
const text = value => typeof value === 'object' ? value.fulltext : String(value);
export const normalizePlace = name => name.normalize('NFC').replaceAll('_', ' ').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de');
export const HERO_GRADES = ['1', '2', '3', '4', 'unknown'];
export const isFanPublication = row => (row.canon || []).includes('Nicht offiziell');
export function publicationLabel(row) {
  const grades = [...new Set((row.heroGrades || []).map(value => String(value).match(/^\s*([1-4])(?:\s|$)/)?.[1]).filter(Boolean))].sort();
  const suffix = (row.types || []).includes('Abenteuer') ? ` (HG ${grades.length ? grades.join(', ') : '?'})` : '';
  const anthology = (row.types || []).includes('Abenteuer') && row.anthologies?.length
    ? ` In ${row.anthologies.join(', ')}` : '';
  return `${isFanPublication(row) ? '♡ ' : ''}${row.title}${suffix}${anthology}`;
}
export function matchesHeroGrade(row, grades) {
  const values = (row.heroGrades || []).map(value => String(value).match(/^\s*([1-4])(?:\s|$)/)?.[1]).filter(Boolean);
  return values.length ? values.some(grade => grades.has(grade)) : grades.has('unknown');
}

export async function loadPublications({fetcher = fetch} = {}) {
    const rows = [];
    let offset = 0;
    for (;;) {
      const query = `[[Hauptkategorie::Publikation]]|?Basistyp|?Handlungsorte|?Kanon|?Heldengrad|?Enthalten in|limit=100|offset=${offset}`;
      const response = await fetcher(`${API}?${new URLSearchParams({action: 'ask', format: 'json', origin: '*', query})}`,
        {signal: AbortSignal.timeout(20000), cache: 'no-store'});
      if (!response.ok) throw new Error(`Wiki: HTTP ${response.status}`);
      const data = await response.json();
      if (data.error || !data.query?.results || data.query.errors?.length) throw new Error('Ungültige Wiki-Antwort');
      const page = Object.values(data.query.results);
      rows.push(...page.map(row => ({title: row.fulltext,
        types: (row.printouts.Basistyp || []).map(text),
        places: (row.printouts.Handlungsorte || []).map(text),
        canon: (row.printouts.Kanon || []).map(text),
        heroGrades: (row.printouts.Heldengrad || []).map(text),
        containedIn: (row.printouts['Enthalten in'] || []).map(text)})));
      if (page.length < 100) break;
      offset += page.length;
    }
    const publications = new Map(rows.map(row => [row.title, row]));
    for (const row of publications.values()) {
      row.anthologies = row.containedIn.filter(title => publications.get(title)?.types.includes('Anthologie'));
    }
    return {rows: [...publications.values()].filter(row => !row.types.includes('Anthologie')), time: Date.now()};
}

export function createPlaceIndex(datasets) {
  const index = new Map();
  for (const {path, data} of datasets) for (const feature of data.features) {
    const p = feature.properties || {};
    if (!feature.geometry || p.wiki_title === null) continue;
    for (const name of [p.wiki_title, p.name, p.Name, p.display_name].filter(Boolean)) {
      const key = normalizePlace(name);
      if (!index.has(key)) index.set(key, []);
      const matches = index.get(key);
      if (!matches.some(m => m.feature === feature)) matches.push({path, feature});
    }
  }
  return index;
}

export function matchPlace(name, index, overrides = {}) {
  const override = overrides[name];
  if (override?.coordinates) {
    const c = override.coordinates;
    if (c.length === 2 && c.every(Number.isFinite) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90)
      return {status: 'coordinates', coordinates: c, matches: []};
    return {status: 'invalid', matches: []};
  }
  if (override?.ignore) return {status: 'ignored', matches: []};
  const matches = index.get(normalizePlace(override?.target || name)) || [];
  if (!matches.length) return {status: 'unmatched', matches};
  // Distinct wiki titles sharing a display name need an explicit decision.
  const titles = new Set(matches.map(m => normalizePlace(m.feature.properties.wiki_title || m.feature.properties.name || m.feature.properties.Name)));
  if (titles.size > 1) return {status: 'ambiguous', matches};
  return {status: override?.target ? 'alias' : 'matched', matches};
}

export function locationReport(rows, index, overrides) {
  const places = new Map();
  for (const row of rows) for (const name of new Set(row.places)) {
    if (!places.has(name)) places.set(name, {name, publications: []});
    places.get(name).publications.push(row.title);
  }
  return [...places.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')).map(place => {
    const match = matchPlace(place.name, index, overrides);
    return {...place, status: match.status, target: overrides[place.name]?.target || '',
      coordinates: match.coordinates || null,
      features: match.matches.map(m => ({file: m.path, id: m.feature.id,
        title: m.feature.properties.wiki_title || m.feature.properties.name || m.feature.properties.Name}))};
  });
}
