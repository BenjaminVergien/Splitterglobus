"""Convert all local road and moon-path KMLs; run python scripts/convert_roads.py."""
from pathlib import Path
import json
import math
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'Lorakis/Strassen'
OUTPUT = ROOT / 'vektor/strassen'
NS = {'k': 'http://www.opengis.net/kml/2.2'}
LICENSE = 'http://www.splitterglobus.de/lizenz/'


def text(node, query):
    return node.findtext(query, '', NS).strip()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def collection(features):
    return {'type': 'FeatureCollection', 'source': 'Local Splitterglobus road KML snapshot',
            'license_reference': LICENSE, 'features': features}


def convert():
    style_tree = ET.parse(SOURCE / 'styles/Strassen.kml')
    styles = {s.get('id'): s for s in style_tree.findall('.//k:Style', NS)}
    style_maps = {s.get('id'): text(s, 'k:Pair[k:key="normal"]/k:styleUrl').lstrip('#')
                  for s in style_tree.findall('.//k:StyleMap', NS)}
    outputs, combined = [], []
    for path in sorted(SOURCE.rglob('*.kml')):
        tree = ET.parse(path)
        placemarks = tree.findall('.//k:Placemark', NS)
        if not placemarks:
            continue
        features = []
        for index, placemark in enumerate(placemarks, 1):
            source = path.relative_to(ROOT).as_posix()
            source_id = f'{source}#{index}'
            lines = []
            for line in placemark.findall('.//k:LineString', NS):
                coords = []
                for item in text(line, 'k:coordinates').split():
                    point = [float(v) for v in item.split(',')]
                    if (len(point) not in (2, 3) or not all(math.isfinite(v) for v in point)
                            or not -180 <= point[0] <= 180 or not -90 <= point[1] <= 90):
                        raise ValueError(f'{source_id}: invalid coordinates {item}')
                    coords.append(point)
                if len(coords) < 2:
                    raise ValueError(f'{source_id}: line has fewer than two points')
                lines.append(coords)
            if not lines:
                raise ValueError(f'{source_id}: missing road geometry')
            style = text(placemark, 'k:styleUrl').split('#')[-1]
            resolved = styles[style_maps.get(style, style)]
            color = text(resolved, 'k:LineStyle/k:color')
            if len(color) != 8:
                raise ValueError(f'{source_id}: invalid KML colour {color}')
            # KML colours are AABBGGRR, whereas CSS uses RRGGBB.
            stroke = '#' + color[6:8] + color[4:6] + color[2:4]
            opacity = int(color[:2], 16) / 255
            width = float(text(resolved, 'k:LineStyle/k:width'))
            category = 'mondpfad' if style.startswith('Mondpfad') else 'strasse'
            feature = {'type': 'Feature', 'id': source_id, 'properties': {
                'name': text(placemark, 'k:name'), 'category': category,
                'description': text(placemark, 'k:description'),
                'style': style, 'stroke': stroke, 'stroke-opacity': opacity,
                'stroke-width': width, 'source': source, 'source_record': index,
                'source_min_lod_pixels': text(tree.getroot(), './/k:Document/k:Region/k:Lod/k:minLodPixels')
            }, 'geometry': {'type': 'LineString' if len(lines) == 1 else 'MultiLineString',
                            'coordinates': lines[0] if len(lines) == 1 else lines}}
            features.append(feature)
        outputs.append((OUTPUT / 'legacy' / path.relative_to(SOURCE).with_suffix('.geojson'), collection(features)))
        combined.extend(features)
    if not combined:
        raise ValueError('No road features found')
    # Only write after every source has passed validation.
    for path, data in outputs:
        write(path, data)
    write(OUTPUT / 'alle.geojson', collection(combined))
    summary = {'source_files': len(outputs), 'features': len(combined),
        'roads': sum(f['properties']['category'] == 'strasse' for f in combined),
        'moon_paths': sum(f['properties']['category'] == 'mondpfad' for f in combined),
        'line_parts': sum(1 if f['geometry']['type'] == 'LineString' else len(f['geometry']['coordinates']) for f in combined),
        'combined': 'alle.geojson', 'license_reference': LICENSE,
        'files': [{'path': p.relative_to(OUTPUT).as_posix(), 'features': len(d['features'])} for p, d in outputs]}
    write(OUTPUT / 'manifest.json', summary)
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == '__main__':
    convert()
