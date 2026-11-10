"""Convert the local settlement KML snapshot. Run: python scripts/convert_cities.py.

No third-party packages, network requests, or source-file changes required.
"""
from collections import Counter, defaultdict
from pathlib import Path
import json
import math
import shutil
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'Lorakis/Staedte/Siedlungen'
OUTPUT = ROOT / 'vektor/citys'
NS = {'k': 'http://www.opengis.net/kml/2.2'}
LICENSE = 'http://www.splitterglobus.de/lizenz/'


def text(element, path):
    return element.findtext(path, '', NS).strip()


def dump(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def collection(features):
    return {'type': 'FeatureCollection', 'source': 'Local Splitterglobus settlement KML snapshot',
            'license_reference': LICENSE, 'features': features}


def coordinates(raw):
    repaired = raw
    reason = None
    if ',' not in repaired:
        parts = repaired.split()
        if len(parts) != 2:
            raise ValueError(f'Invalid coordinate tuple: {raw}')
        repaired = ','.join(parts)
        reason = 'Inserted missing longitude/latitude comma'
    # One known malformed point: retain all digits, rather than truncating them.
    if repaired == '-20.013.210,   42.103.302':
        repaired = '-20.013210,42.103302'
        reason = 'Winborn: removed the second decimal separator in each ordinate'
    numbers = [float(part.strip()) for part in repaired.split(',')]
    if (len(numbers) not in (2, 3) or not all(math.isfinite(n) for n in numbers)
            or not -180 <= numbers[0] <= 180 or not -90 <= numbers[1] <= 90):
        raise ValueError(f'Invalid coordinate tuple: {raw}')
    return numbers, reason


def category(style):
    stem = style.split('_')[0].removesuffix('-h').removesuffix('-n')
    if stem.startswith('Bogen'):
        return 'mondtore'
    if stem.startswith(('Festung', 'Burg')):
        return 'festungen'
    return {'Metropole': 'metropolen', 'Grossstadt': 'grossstaedte', 'Stadt': 'staedte',
            'Kleinstadt': 'kleinstaedte', 'Dorf': 'doerfer', 'Orkstamm': 'orkstaemme'}[stem]


def convert():
    style_tree = ET.parse(ROOT / 'Lorakis/Staedte/style/Staedte.kml')
    styles = {s.get('id'): text(s, 'k:IconStyle/k:Icon/k:href').rsplit('/', 1)[-1]
              for s in style_tree.findall('.//k:Style', NS)
              if text(s, 'k:IconStyle/k:Icon/k:href')}
    files = sorted(SOURCE.rglob('*.kml'))
    if not files:
        raise ValueError(f'No KML files found under {SOURCE}')
    report = {'source_files': len(files), 'source_records': 0, 'coordinate_repairs': [],
              'unnamed_records': [], 'exact_duplicates': [], 'same_name_different_locations': []}
    corrections = OUTPUT / 'source-corrections.json'
    report['source_coordinate_corrections'] = json.loads(corrections.read_text(encoding='utf-8')) if corrections.exists() else []
    outputs, all_features, seen, icons = [], [], {}, set()
    named = defaultdict(list)
    for path in files:
        tree = ET.parse(path)
        features = []
        for index, placemark in enumerate(tree.findall('.//k:Placemark', NS), 1):
            report['source_records'] += 1
            source = path.relative_to(ROOT).as_posix()
            source_id = f'{source}#{index}'
            name = text(placemark, 'k:name')
            point = placemark.find('k:Point', NS)
            if point is None:
                raise ValueError(f'{source_id}: expected a Point')
            raw = text(point, 'k:coordinates')
            coords, repair = coordinates(raw)
            style_url = text(placemark, 'k:styleUrl')
            style = style_url.rsplit('#', 1)[-1]
            icon = styles.get(style)
            if not icon or not (ROOT / 'Lorakis/Landmarken' / icon).is_file():
                raise ValueError(f'{source_id}: missing style/icon {style}')
            icons.add(icon)
            kind = category(style)
            extended = {d.get('name'): text(d, 'k:value')
                        for d in placemark.findall('k:ExtendedData/k:Data', NS)}
            link = extended.get('Link', '')
            # The snapshot uses $[name]; never invent a wiki page for unnamed entries.
            if link not in ('', '$[name]'):
                raise ValueError(f'{source_id}: unexpected wiki-link format: {link}')
            properties = {'Name': name, 'wiki_title': name or None,
                          'display_name': name or 'Unbenannter Orkstamm',
                          'category': kind, 'region': path.parent.name if path.parent != SOURCE else 'Lorakis',
                          'description': text(placemark, 'k:description'),
                          'Link': link, 'extended_data': extended,
                          'style': style, 'source_style': style_url,
                          'icon': f'vektor/citys/icons/{icon}',
                          'source': source, 'source_record': index,
                          'source_coordinates': raw}
            feature = {'type': 'Feature', 'id': source_id, 'properties': properties,
                       'geometry': {'type': 'Point', 'coordinates': coords}}
            features.append(feature)
            if repair:
                report['coordinate_repairs'].append({'source_id': source_id, 'name': name,
                    'original': raw, 'coordinates': coords, 'reason': repair})
            if not name:
                report['unnamed_records'].append(source_id)
            # Only suppress identical markers. Keep same-name locations and gate endpoints.
            key = (name, tuple(coords), style, properties['description'], link)
            if key in seen:
                original = seen[key]
                original['properties'].setdefault('duplicate_source_ids', []).append(source_id)
                report['exact_duplicates'].append({'kept': original['id'], 'duplicate': source_id, 'name': name})
            else:
                seen[key] = feature
                all_features.append(feature)
                if name:
                    named[name].append({'source_id': source_id, 'coordinates': coords})
        output = OUTPUT / 'legacy' / path.relative_to(SOURCE).with_suffix('.geojson')
        outputs.append((output, collection(features)))
    for name, locations in sorted(named.items()):
        if len({tuple(item['coordinates']) for item in locations}) > 1:
            report['same_name_different_locations'].append({'name': name, 'locations': locations})
    report['rendered_records'] = len(all_features)
    report['categories'] = dict(sorted(Counter(f['properties']['category'] for f in all_features).items()))
    # Validate everything before writing any outputs. Original KML and old GeoJSON stay intact.
    for path, data in outputs:
        dump(path, data)
    dump(OUTPUT / 'alle.geojson', collection(all_features))
    dump(OUTPUT / 'conversion-report.json', report)
    dump(OUTPUT / 'manifest.json', {'source': 'Lorakis/Staedte/Siedlungen',
        'license_reference': LICENSE, 'combined': 'alle.geojson',
        'source_records': report['source_records'], 'rendered_records': len(all_features),
        'files': [{'path': p.relative_to(OUTPUT).as_posix(), 'features': len(d['features'])} for p, d in outputs]})
    (OUTPUT / 'icons').mkdir(parents=True, exist_ok=True)
    for icon in sorted(icons):
        shutil.copyfile(ROOT / 'Lorakis/Landmarken' / icon, OUTPUT / 'icons' / icon)
    print(json.dumps({key: report[key] for key in ['source_files', 'source_records', 'rendered_records', 'categories']}, ensure_ascii=False))
    print(f"Repairs: {len(report['coordinate_repairs'])}; exact duplicates: {len(report['exact_duplicates'])}; unnamed source records: {len(report['unnamed_records'])}")


if __name__ == '__main__':
    convert()
