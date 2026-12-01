// The server owns live edits; committed GeoJSON remains the initial seed and
// also supports fully static previews without PHP.
const editable = /^vektor\/(citys|landschaft|besondere-orte|strassen)\/alle\.geojson$/;
const political = /^vektor\/politisch\/(laender|selenia|farukan|zhoujiang)\.geojson$/;
export async function fetchVectorData(url, options = {}) {
  const dataset = editable.exec(url)?.[1] || (political.test(url) ? `politisch-${political.exec(url)[1]}` : null);
  if (dataset) {
    const response = await fetch(`api/index.php?action=data&dataset=${dataset}`, {...options, cache: 'no-store'});
    if (response.ok && response.headers?.get('content-type')?.includes('application/json')) return response;
    // Missing PHP endpoint or a static server serving PHP as a file.
    if (response.status !== 404 && response.ok !== true) throw new Error(`Geodaten: HTTP ${response.status}`);
  }
  return fetch(url, options);
}
