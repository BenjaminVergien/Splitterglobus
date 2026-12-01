const mapLibreRoot = 'https://unpkg.com/maplibre-gl@6.11.2/dist/';
const mapLibreFiles = {
  'maplibre-gl-shared.mjs': 'sha384-V59ofCEPEqpSk5Mswc19DtDYbZWJtne210dFzS328Il6O31eLwTV7v57+Z3NjW/7',
  'maplibre-gl.mjs': 'sha384-KQzExYlfg1SnYNpLaXHTnaCTjr5wmiZ6X3sasvPb94caZfH+3+T1Sl4eJziXUtmN',
  'maplibre-gl-worker.mjs': 'sha384-BfIf+4jO28q62q2VTXccpqCPJDpfdf/laFAz1VjwenAq0+Mxw7Mlx4Uf/UZxIY6U',
};

async function fetchVerifiedModule(filename) {
  const response = await fetch(mapLibreRoot + filename, { integrity: mapLibreFiles[filename] });
  if (!response.ok) throw new Error(`Could not load ${filename} (${response.status})`);
  return response.text();
}

function moduleUrl(source) {
  return URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
}

export async function loadMapLibre() {
  const [shared, main, worker] = await Promise.all([
    fetchVerifiedModule('maplibre-gl-shared.mjs'),
    fetchVerifiedModule('maplibre-gl.mjs'),
    fetchVerifiedModule('maplibre-gl-worker.mjs'),
  ]);

  // Both verified entry points import this sibling. Use the verified copy
  // in the page and the worker so neither can fetch it again from the CDN.
  const sharedUrl = moduleUrl(shared);
  const sharedImport = '"./maplibre-gl-shared.mjs"';
  const mainUrl = moduleUrl(main.replace(sharedImport, JSON.stringify(sharedUrl)));
  const workerUrl = moduleUrl(worker.replace(sharedImport, JSON.stringify(sharedUrl)));
  try {
    const mapLibre = await import(mainUrl);
    mapLibre.setWorkerUrl(workerUrl);
    return mapLibre;
  } finally {
    URL.revokeObjectURL(mainUrl);
  }
}
