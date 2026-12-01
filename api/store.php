<?php
declare(strict_types=1);

// Shared by the HTTP endpoint and the local account/export command.
const GLOBUS_DATASETS = [
    'citys' => ['metropolen', 'grossstaedte', 'staedte', 'kleinstaedte', 'doerfer', 'festungen', 'mondtore', 'orkstaemme'],
    'besondere-orte' => ['sehenswuerdigkeiten', 'ruinen', 'kloester', 'weisse-flecken'],
    'landschaft' => ['berge', 'waelder', 'fluesse', 'seen', 'suempfe', 'wuesten', 'meer', 'sonstige'],
    'strassen' => ['strasse', 'mondpfad'],
    'politisch-laender' => [],
    'politisch-selenia' => [],
    'politisch-farukan' => [],
    'politisch-zhoujiang' => [],
];

function globus_data_file(string $dataset): string {
    if (!isset(GLOBUS_DATASETS[$dataset])) throw new InvalidArgumentException('Unknown dataset.');
    return str_starts_with($dataset, 'politisch-')
        ? 'politisch/' . substr($dataset, strlen('politisch-')) . '.geojson'
        : $dataset . '/alle.geojson';
}

function globus_json(mixed $data): string {
    return json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

function globus_private_dir(): string {
    $path = getenv('GLOBUS_PRIVATE_DIR');
    if (!$path || !is_dir($path) || !is_writable($path)) {
        throw new RuntimeException('GLOBUS_PRIVATE_DIR must name an existing writable directory outside the web root.');
    }
    $real = realpath($path);
    // Also reject children of the actual document root if deployed in a subdirectory.
    foreach ([dirname(__DIR__), $_SERVER['DOCUMENT_ROOT'] ?? ''] as $root) {
        if (!$root || !realpath($root)) continue;
        $root = rtrim(str_replace('\\', '/', realpath($root)), '/') . '/';
        $candidate = rtrim(str_replace('\\', '/', $real), '/') . '/';
        if (str_starts_with(strtolower($candidate), strtolower($root))) {
            throw new RuntimeException('Private storage must be outside the web root.');
        }
    }
    return $real;
}

function globus_db(): PDO {
    $db = new PDO('sqlite:' . globus_private_dir() . '/globus.sqlite');
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $db->exec('PRAGMA busy_timeout=5000');
    $db->exec('CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, hash TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1)');
    $db->exec('CREATE TABLE IF NOT EXISTS datasets (name TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY, dataset TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL, changed_at TEXT NOT NULL, feature_id TEXT NOT NULL, before_json TEXT, after_json TEXT NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS attempts (bucket TEXT NOT NULL, at INTEGER NOT NULL)');
    $db->exec('CREATE INDEX IF NOT EXISTS attempts_bucket ON attempts(bucket, at)');
    return $db;
}

function globus_seed(string $dataset): array {
    if (!isset(GLOBUS_DATASETS[$dataset])) throw new InvalidArgumentException('Unknown dataset.');
    return json_decode(file_get_contents(dirname(__DIR__) . '/vektor/' . globus_data_file($dataset)), true, 512, JSON_THROW_ON_ERROR);
}

function globus_dataset(PDO $db, string $dataset): array {
    if (!isset(GLOBUS_DATASETS[$dataset])) throw new InvalidArgumentException('Unknown dataset.');
    $query = $db->prepare('SELECT revision, data FROM datasets WHERE name=?');
    $query->execute([$dataset]);
    $row = $query->fetch();
    return $row ? ['revision' => (int)$row['revision'], 'data' => json_decode($row['data'], true, 512, JSON_THROW_ON_ERROR)]
        : ['revision' => 0, 'data' => globus_seed($dataset)];
}

function globus_text(array $input, string $key, int $limit, bool $required = false): string {
    $value = $input[$key] ?? '';
    if (!is_string($value) || strlen($value) > $limit || preg_match('/[\x00-\x1f\x7f<>]/u', $value)) {
        throw new InvalidArgumentException('Invalid field: ' . $key);
    }
    $value = trim($value);
    if ($required && $value === '') throw new InvalidArgumentException('Required field: ' . $key);
    return $value;
}

function globus_point(string $dataset, array $input, ?array $existing): array {
    if (!in_array($dataset, ['citys', 'landschaft', 'besondere-orte'], true)) throw new InvalidArgumentException('Point creation/movement is not supported in this dataset.');
    $name = globus_text($input, 'name', 240, true);
    $wiki = globus_text($input, 'wiki_title', 240);
    if (preg_match('/[\[\]|{}#]/u', $wiki)) throw new InvalidArgumentException('Invalid wiki title.');
    $category = globus_text($input, 'category', 60, true);
    if (!in_array($category, GLOBUS_DATASETS[$dataset], true)) throw new InvalidArgumentException('Invalid category.');
    $coords = $input['coordinates'] ?? null;
    if (!is_array($coords) || count($coords) !== 2 || !array_is_list($coords)
        || !is_numeric($coords[0]) || !is_numeric($coords[1])
        || !is_finite((float)$coords[0]) || !is_finite((float)$coords[1])
        || abs((float)$coords[0]) > 180 || abs((float)$coords[1]) > 85.051129) {
        throw new InvalidArgumentException('Invalid longitude/latitude.');
    }
    $feature = $existing ?? ['type' => 'Feature', 'id' => 'globus-' . bin2hex(random_bytes(16)), 'properties' => []];
    if ($existing && ($existing['geometry']['type'] ?? '') !== 'Point') throw new InvalidArgumentException('Only Point geometry can be edited.');
    $p = &$feature['properties'];
    $oldCategory = $p['category'] ?? null;
    $p['wiki_title'] = $wiki !== '' ? $wiki : null;
    $p['category'] = $category;
    if ($dataset === 'citys') {
        $p['Name'] = $p['display_name'] = $name;
        $p['region'] = globus_text($input, 'region', 240);
        if (!$existing || $category !== $oldCategory) {
            $icons = ['metropolen' => 'EM', 'grossstaedte' => 'EGS', 'staedte' => 'ES', 'kleinstaedte' => 'ESK', 'doerfer' => 'ET', 'festungen' => 'EF', 'mondtore' => 'Bogenblau', 'orkstaemme' => 'Orkstamm'];
            $p['icon'] = 'vektor/citys/icons/' . $icons[$category] . '.png';
            $p['style'] = $category;
        }
    } else {
        $p['name'] = $name;
        if (!$existing) {
            $p += ['min_zoom' => 6.2, 'max_zoom' => 24, 'stroke' => '#99835c', 'stroke-width' => 1,
                'stroke-opacity' => 1, 'fill' => '#ffffff', 'fill-opacity' => 0, 'label-color' => '#aa5500',
                'source' => $feature['id'], 'source_record' => 1];
        }
        if (!$existing || $category !== $oldCategory) {
            $icon = ['ruinen' => 'ER', 'kloester' => 'FKloster', 'berge' => 'Berg', 'meer' => 'Meer'][$category] ?? 'star';
            $p['icon'] = 'vektor/' . $dataset . '/icons/' . $icon . '.png';
        }
    }
    $coordinates = [(float)$coords[0], (float)$coords[1]];
    // Preserve imported altitude and all unedited metadata.
    if (isset($existing['geometry']['coordinates'][2])) $coordinates[] = $existing['geometry']['coordinates'][2];
    $feature['geometry'] = ['type' => 'Point', 'coordinates' => $coordinates];
    return $feature;
}

function globus_metadata(string $dataset, array $input, ?array $existing): array {
    if (!$existing) throw new InvalidArgumentException('Select an existing feature to edit its details.');
    // Metadata requests must never change geometry, IDs, styles, or imported metadata.
    $allowed = ['revision', 'id', 'mode', 'name', 'wiki_title', 'category', 'region'];
    if (array_diff(array_keys($input), $allowed)) throw new InvalidArgumentException('Unsupported metadata field. Geometry is read-only.');
    $name = globus_text($input, 'name', 240, true);
    $wiki = globus_text($input, 'wiki_title', 240);
    if (preg_match('/[\[\]|{}#]/u', $wiki)) throw new InvalidArgumentException('Invalid wiki title.');
    $p = &$existing['properties'];
    if ($dataset === 'citys') $p['Name'] = $p['display_name'] = $name;
    else $p['name'] = $name;
    $p['wiki_title'] = $wiki !== '' ? $wiki : null;
    if (isset($input['category'])) {
        $category = globus_text($input, 'category', 60, true);
        if (!in_array($category, GLOBUS_DATASETS[$dataset], true)) throw new InvalidArgumentException('Invalid category.');
        $p['category'] = $category;
    }
    if (isset($input['region'])) {
        if ($dataset !== 'citys') throw new InvalidArgumentException('Region is not editable in this dataset.');
        $p['region'] = globus_text($input, 'region', 240);
    }
    return $existing;
}

function globus_save(PDO $db, string $dataset, array $input, string $actor): array {
    if (!isset(GLOBUS_DATASETS[$dataset])) throw new InvalidArgumentException('Unknown dataset.');
    $db->exec('BEGIN IMMEDIATE');
    try {
        $current = globus_dataset($db, $dataset);
        if (!isset($input['revision']) || $input['revision'] !== $current['revision']) {
            throw new DomainException('The dataset changed. Reload the editor before saving.');
        }
        $id = $input['id'] ?? null;
        if ($id !== null && (!is_string($id) || strlen($id) > 1500)) throw new InvalidArgumentException('Invalid feature ID.');
        $index = null;
        $before = null;
        foreach ($current['data']['features'] as $i => $feature) {
            if ($id !== null && ($feature['id'] ?? null) === $id) { $index = $i; $before = $feature; break; }
        }
        if ($id !== null && $index === null) throw new DomainException('Feature no longer exists. Reload the editor.');
        $mode = $input['mode'] ?? 'point';
        if (!in_array($mode, ['point', 'metadata'], true)) throw new InvalidArgumentException('Unknown edit mode.');
        $after = $mode === 'metadata' ? globus_metadata($dataset, $input, $before) : globus_point($dataset, $input, $before);
        if ($index === null) $current['data']['features'][] = $after;
        else $current['data']['features'][$index] = $after;
        $revision = $current['revision'] + 1;
        $db->prepare('INSERT INTO datasets(name, revision, data) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET revision=excluded.revision, data=excluded.data')
            ->execute([$dataset, $revision, globus_json($current['data'])]);
        $db->prepare('INSERT INTO history(dataset,revision,actor,changed_at,feature_id,before_json,after_json) VALUES(?,?,?,?,?,?,?)')
            ->execute([$dataset, $revision, $actor, gmdate('c'), $after['id'], $before ? globus_json($before) : null, globus_json($after)]);
        $db->exec('COMMIT');
        return ['revision' => $revision, 'feature' => $after];
    } catch (Throwable $error) {
        $db->exec('ROLLBACK');
        throw $error;
    }
}
