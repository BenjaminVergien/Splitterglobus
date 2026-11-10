"""Convert landmarks, ruins, monasteries, and white-spot areas from local KML."""
from collections import Counter
from pathlib import Path
import json
import shutil
import xml.etree.ElementTree as ET
from convert_landscape import geometry, colour

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'Lorakis/Besondere_Orte'
OUTPUT = ROOT / 'vektor/besondere-orte'
NS = {'k': 'http://www.opengis.net/kml/2.2'}


def text(node, query):
    return node.findtext(query, '', NS).strip()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    options = {'separators': (',', ':')} if path.suffix == '.geojson' else {'indent': 2}
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, **options) + '\n', encoding='utf-8')


def collection(features):
    return {'type': 'FeatureCollection', 'source': 'Local Splitterglobus special-place KML snapshot',
            'license_reference': 'http://www.splitterglobus.de/lizenz/', 'features': features}


def convert():
    tree = ET.parse(SOURCE / 'style/Besondere_Orte.kml')
    styles = {s.get('id'): s for s in tree.findall('.//k:Style', NS)}
    maps = {s.get('id'): text(s, 'k:Pair[k:key="normal"]/k:styleUrl').lstrip('#')
            for s in tree.findall('.//k:StyleMap', NS)}
    features, files, repairs, icons, style_repairs = [], [], [], set(), []
    for path in sorted(SOURCE.rglob('*.kml')):
        placemarks = ET.parse(path).findall('.//k:Placemark', NS)
        if not placemarks:
            continue
        source = path.relative_to(ROOT).as_posix()
        files.append({'path': source, 'features': len(placemarks)})
        for index, pm in enumerate(placemarks, 1):
            style = text(pm, 'k:styleUrl').split('#')[-1]
            resolved_id = maps.get(style, style)
            if resolved_id not in styles and style + '-h' in styles:
                replacement = style + '-h'
                repair = {'missing_style': resolved_id, 'used_style': replacement}
                if repair not in style_repairs:
                    style_repairs.append(repair)
                resolved_id = replacement
            resolved = styles[resolved_id]
            category = {'Ruine-h': 'ruinen', 'Kloster_Asiatisch-h': 'kloester',
                        'Weisse_Flecken': 'weisse-flecken'}.get(style, 'sehenswuerdigkeiten')
            name = text(pm, 'k:name')
            changes = []
            geo = geometry(pm, changes)
            if changes:
                repairs.append({'source': source, 'source_record': index, 'name': name, 'repairs': changes})
            icon = text(resolved, 'k:IconStyle/k:Icon/k:href').rsplit('/', 1)[-1]
            if icon:
                if not (ROOT / 'Lorakis/Landmarken' / icon).is_file():
                    raise ValueError(f'Missing special-place icon: {icon}')
                icons.add(icon)
            stroke, stroke_alpha = colour(text(resolved, 'k:LineStyle/k:color'), '#99835c')
            fill, fill_alpha = colour(text(resolved, 'k:PolyStyle/k:color'), '#ffffff')
            label, _ = colour(text(resolved, 'k:LabelStyle/k:color'), '#806338')
            features.append({'type': 'Feature', 'id': f'{source}#{index}', 'geometry': geo,
                'properties': {'name': name, 'wiki_title': name or None, 'category': category,
                    'description': text(pm, 'k:description'), 'style': style,
                    'stroke': stroke, 'stroke-opacity': stroke_alpha,
                    'stroke-width': float(text(resolved, 'k:LineStyle/k:width') or (1 if category == 'weisse-flecken' else 0)),
                    'fill': fill, 'fill-opacity': fill_alpha if text(resolved, 'k:PolyStyle/k:color') else 0,
                    'label-color': label, 'icon': f'vektor/besondere-orte/icons/{icon}' if icon else None,
                    'tier': 'detail', 'min_zoom': 4 if category == 'weisse-flecken' else 6.2, 'max_zoom': 24,
                    'source': source, 'source_record': index}})
    if not features:
        raise ValueError('No special places found')
    write(OUTPUT / 'alle.geojson', collection(features))
    categories = Counter(f['properties']['category'] for f in features)
    for category in categories:
        write(OUTPUT / f'{category}.geojson', collection([f for f in features if f['properties']['category'] == category]))
    summary = {'source_files': len(files), 'features': len(features), 'categories': dict(categories),
               'geometry_repairs': repairs, 'style_repairs': style_repairs, 'files': files}
    write(OUTPUT / 'manifest.json', summary)
    (OUTPUT / 'icons').mkdir(parents=True, exist_ok=True)
    for icon in icons:
        shutil.copyfile(ROOT / 'Lorakis/Landmarken' / icon, OUTPUT / 'icons' / icon)
    print(json.dumps({k: v for k, v in summary.items() if k != 'files'}, ensure_ascii=False))


if __name__ == '__main__':
    convert()
