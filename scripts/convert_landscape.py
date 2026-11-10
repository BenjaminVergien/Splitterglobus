"""Convert legacy landscape KMLs, preserving geometry and normal-state styles."""
from collections import Counter
from pathlib import Path
import json
import math
import re
import shutil
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'Lorakis/Landschaft'
OUTPUT = ROOT / 'vektor/landschaft'
NS = {'k': 'http://www.opengis.net/kml/2.2'}
CATEGORIES = {'Berge': 'berge', 'Waelder': 'waelder', 'Fluesse': 'fluesse',
              'Seen': 'seen', 'Suempfe': 'suempfe', 'Wuesten': 'wuesten',
              'Meer': 'meer', 'Sonstige': 'sonstige'}
DETAIL_ZOOM = {'berge': 6.2, 'waelder': 6.2, 'fluesse': 5.8, 'seen': 5.8,
               'suempfe': 6.2, 'wuesten': 6.2, 'meer': 5.8, 'sonstige': 6.2}


def text(node, query):
    return node.findtext(query, '', NS).strip()


def colour(raw, fallback):
    if not raw:
        return fallback, 1
    if not re.fullmatch('[0-9a-fA-F]{8}', raw):
        raise ValueError(f'Invalid KML colour: {raw}')
    return '#' + raw[6:8] + raw[4:6] + raw[2:4], int(raw[:2], 16) / 255


def coords(raw):
    # Spaces around a comma in a single Point are formatting, not extra points.
    result = [[float(v) for v in item.split(',')]
              for item in re.sub(r'\s*,\s*', ',', raw).strip().split()]
    for point in result:
        if (len(point) not in (2, 3) or not all(math.isfinite(v) for v in point)
                or not -180 <= point[0] <= 180 or not -90 <= point[1] <= 90):
            raise ValueError(f'Invalid coordinate: {point}')
    return result


def geometry(pm, repairs):
    if (node := pm.find('k:Point', NS)) is not None:
        points = coords(text(node, 'k:coordinates'))
        if len(points) != 1:
            raise ValueError('Point requires exactly one coordinate')
        return {'type': 'Point', 'coordinates': points[0]}
    if (node := pm.find('k:LineString', NS)) is not None:
        points = coords(text(node, 'k:coordinates'))
        if len(points) < 2:
            raise ValueError('LineString requires at least two coordinates')
        return {'type': 'LineString', 'coordinates': points}
    if (node := pm.find('k:Polygon', NS)) is not None:
        rings = [coords(text(node, 'k:outerBoundaryIs/k:LinearRing/k:coordinates'))]
        rings += [coords(text(ring, 'k:LinearRing/k:coordinates'))
                  for ring in node.findall('k:innerBoundaryIs', NS)]
        for index, ring in enumerate(rings):
            if len(ring) < 3:
                raise ValueError('Polygon rings require at least three vertices')
            if ring[0] != ring[-1]:
                ring.append(ring[0].copy())
                repairs.append({'ring': index, 'operation': 'Appended first coordinate to close ring'})
            if len(ring) < 4:
                raise ValueError('Polygon rings require at least four coordinates')
        return {'type': 'Polygon', 'coordinates': rings}
    raise ValueError('Unsupported landscape geometry')


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    options = {'separators': (',', ':')} if path.suffix == '.geojson' else {'indent': 2}
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, **options) + '\n', encoding='utf-8')


def collection(features):
    return {'type': 'FeatureCollection', 'license_reference': 'http://www.splitterglobus.de/lizenz/',
            'source': 'Local Splitterglobus landscape KML snapshot', 'features': features}


def convert():
    tree = ET.parse(SOURCE / 'styles/landschaftsmerkmale.kml')
    styles = {s.get('id'): s for s in tree.findall('.//k:Style', NS)}
    maps = {s.get('id'): text(s, 'k:Pair[k:key="normal"]/k:styleUrl').lstrip('#')
            for s in tree.findall('.//k:StyleMap', NS)}
    features, files, icons, repairs = [], [], set(), []
    for folder, category in CATEGORIES.items():
        for path in sorted((SOURCE / folder).rglob('*.kml')):
            placemarks = ET.parse(path).findall('.//k:Placemark', NS)
            if not placemarks:
                continue
            files.append({'path': path.relative_to(ROOT).as_posix(), 'features': len(placemarks)})
            overview = path.stem in ['Berge_Lorakis', 'Sonstige_Lorakis', 'Lorakis'] or (folder == 'Fluesse' and path.parent.name == 'Lorakis')
            for index, pm in enumerate(placemarks, 1):
                style = text(pm, 'k:styleUrl').split('#')[-1]
                resolved = styles[maps.get(style, style)]
                stroke, stroke_alpha = colour(text(resolved, 'k:LineStyle/k:color'), '#706554')
                fill, fill_alpha = colour(text(resolved, 'k:PolyStyle/k:color'), '#ffffff')
                label, _ = colour(text(resolved, 'k:LabelStyle/k:color'), stroke)
                icon = text(resolved, 'k:IconStyle/k:Icon/k:href').rsplit('/', 1)[-1]
                if icon:
                    if not (ROOT / 'Lorakis/Landmarken' / icon).is_file():
                        raise ValueError(f'Missing landscape icon: {icon}')
                    icons.add(icon)
                name = text(pm, 'k:name')
                source = path.relative_to(ROOT).as_posix()
                try:
                    ring_repairs = []
                    geo = geometry(pm, ring_repairs)
                except ValueError as error:
                    raise ValueError(f'{source} #{index} ({name}): {error}') from error
                if ring_repairs:
                    repairs.append({'source': source, 'source_record': index, 'name': name, 'repairs': ring_repairs})
                features.append({'type': 'Feature', 'id': f'{source}#{index}', 'geometry': geo,
                    'properties': {'name': name, 'wiki_title': name or None, 'category': category,
                        'description': text(pm, 'k:description'), 'style': style,
                        'stroke': stroke, 'stroke-opacity': stroke_alpha,
                        'stroke-width': float(text(resolved, 'k:LineStyle/k:width') or 0),
                        'fill': fill, 'fill-opacity': fill_alpha if text(resolved, 'k:PolyStyle/k:color') else 0,
                        'label-color': label, 'icon': f'vektor/landschaft/icons/{icon}' if icon else None,
                        'tier': 'overview' if overview else 'detail',
                        'min_zoom': 2 if overview else DETAIL_ZOOM[category], 'max_zoom': 24,
                        'source': source, 'source_record': index}})
    detailed_names = {(f['properties']['category'], f['properties']['name']) for f in features if f['properties']['tier'] == 'detail'}
    for feature in features:
        p = feature['properties']
        if p['tier'] == 'overview' and (p['category'], p['name']) in detailed_names:
            p['max_zoom'] = DETAIL_ZOOM[p['category']]
    if not features:
        raise ValueError('No landscape features found')
    write(OUTPUT / 'alle.geojson', collection(features))
    for category in CATEGORIES.values():
        write(OUTPUT / f'{category}.geojson', collection([f for f in features if f['properties']['category'] == category]))
    summary = {'source_files': len(files), 'features': len(features),
               'categories': dict(Counter(f['properties']['category'] for f in features)),
               'geometries': dict(Counter(f['geometry']['type'] for f in features)), 'files': files,
               'geometry_repairs': repairs}
    write(OUTPUT / 'manifest.json', summary)
    (OUTPUT / 'icons').mkdir(parents=True, exist_ok=True)
    for icon in icons:
        shutil.copyfile(ROOT / 'Lorakis/Landmarken' / icon, OUTPUT / 'icons' / icon)
    print(json.dumps({k: v for k, v in summary.items() if k != 'files'}, ensure_ascii=False))


if __name__ == '__main__':
    convert()
