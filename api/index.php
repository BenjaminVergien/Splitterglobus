<?php
declare(strict_types=1);
require __DIR__ . '/store.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function respond(array $data, int $status = 200): never {
    http_response_code($status);
    echo globus_json($data);
    exit;
}

try {
    $action = $_GET['action'] ?? 'session';
    $method = $_SERVER['REQUEST_METHOD'];
    if (!in_array($method, ['GET', 'POST'], true)) respond(['error' => 'Method not allowed.'], 405);
    $dataset = $_GET['dataset'] ?? '';
    if ($action === 'data' && $method === 'GET') {
        if (!isset(GLOBUS_DATASETS[$dataset])) respond(['error' => 'Unknown dataset.'], 400);
        // Public browsing continues to work before accounts/storage are configured.
        $data = getenv('GLOBUS_PRIVATE_DIR') ? globus_dataset(globus_db(), $dataset)['data'] : globus_seed($dataset);
        respond($data);
    }
    $db = globus_db();
    $secure = getenv('GLOBUS_ALLOW_HTTP') !== '1';
    if ($secure && (($_SERVER['HTTPS'] ?? '') !== 'on') && (($_SERVER['SERVER_PORT'] ?? '') !== '443')) {
        respond(['error' => 'Contributor login requires HTTPS.'], 400);
    }
    $sessionDir = globus_private_dir() . '/sessions';
    if (!is_dir($sessionDir) && !mkdir($sessionDir, 0700) && !is_dir($sessionDir)) throw new RuntimeException('Cannot create session directory.');
    session_save_path($sessionDir);
    ini_set('session.use_strict_mode', '1');
    ini_set('session.gc_maxlifetime', '28800');
    session_name('globus_contributor');
    session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Strict']);
    session_start();
    if (isset($_SESSION['last_seen']) && time() - $_SESSION['last_seen'] > 28800) $_SESSION = [];
    $_SESSION['last_seen'] = time();
    $_SESSION['csrf'] ??= bin2hex(random_bytes(32));
    $user = null;
    if (isset($_SESSION['user'])) {
        $query = $db->prepare('SELECT name FROM users WHERE name=? AND enabled=1 AND hash=?');
        $query->execute([$_SESSION['user'], $_SESSION['user_hash'] ?? '']);
        $user = $query->fetchColumn() ?: null;
        if (!$user) unset($_SESSION['user'], $_SESSION['user_hash']);
    }
    $input = [];
    if ($method === 'POST') {
        if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 16384) respond(['error' => 'Request too large.'], 413);
        $raw = file_get_contents('php://input', false, null, 0, 16385);
        if (strlen($raw) > 16384) respond(['error' => 'Request too large.'], 413);
        $input = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
        if (!is_array($input)) respond(['error' => 'Invalid request.'], 400);
        if (!hash_equals($_SESSION['csrf'], $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) respond(['error' => 'Session expired. Reopen login.'], 403);
    }
    if ($action === 'session' && $method === 'GET') respond(['user' => $user, 'csrf' => $_SESSION['csrf']]);
    if ($action === 'login' && $method === 'POST') {
        $name = globus_text($input, 'username', 80, true);
        $password = $input['password'] ?? '';
        if (!is_string($password) || strlen($password) > 72) respond(['error' => 'Invalid credentials.'], 400);
        $buckets = ['ip:' . hash('sha256', $_SERVER['REMOTE_ADDR'] ?? 'unknown'), 'user:' . hash('sha256', strtolower($name))];
        // Count attempts atomically so parallel requests cannot bypass throttling.
        $db->exec('BEGIN IMMEDIATE');
        $db->prepare('DELETE FROM attempts WHERE at < ?')->execute([time() - 900]);
        foreach ($buckets as $bucket) {
            $count = $db->prepare('SELECT COUNT(*) FROM attempts WHERE bucket=?');
            $count->execute([$bucket]);
            if ((int)$count->fetchColumn() >= 10) { $db->exec('COMMIT'); respond(['error' => 'Too many login attempts. Try again in 15 minutes.'], 429); }
        }
        foreach ($buckets as $bucket) $db->prepare('INSERT INTO attempts(bucket,at) VALUES(?,?)')->execute([$bucket, time()]);
        $db->exec('COMMIT');
        $query = $db->prepare('SELECT hash, enabled FROM users WHERE name=?');
        $query->execute([$name]);
        $account = $query->fetch();
        // Valid dummy hash gives unknown accounts the same password-verification work.
        $valid = password_verify($password, $account['hash'] ?? '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.');
        if (!$account || !$account['enabled'] || !$valid) respond(['error' => 'Username or password incorrect.'], 401);
        $db->prepare('DELETE FROM attempts WHERE bucket=?')->execute([$buckets[1]]);
        session_regenerate_id(true);
        $_SESSION['user'] = $name;
        $_SESSION['user_hash'] = $account['hash'];
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
        respond(['user' => $name, 'csrf' => $_SESSION['csrf']]);
    }
    if (!$user) respond(['error' => 'Please log in.'], 401);
    if ($action === 'logout' && $method === 'POST') {
        $_SESSION = [];
        session_destroy();
        setcookie(session_name(), '', ['expires' => time() - 3600, 'path' => '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Strict']);
        respond(['ok' => true]);
    }
    if ($action === 'edit-data' && $method === 'GET') respond(globus_dataset($db, $dataset));
    if ($action === 'save' && $method === 'POST') respond(globus_save($db, $dataset, $input, $user));
    if ($action === 'history' && $method === 'GET') {
        $query = $db->prepare('SELECT id,dataset,revision,actor,changed_at,feature_id,before_json,after_json FROM history WHERE dataset=? ORDER BY id DESC LIMIT 50');
        $query->execute([$dataset]);
        respond(['changes' => $query->fetchAll()]);
    }
    respond(['error' => 'Unknown action or method.'], 405);
} catch (DomainException $error) {
    respond(['error' => $error->getMessage()], 409);
} catch (InvalidArgumentException | JsonException $error) {
    respond(['error' => $error->getMessage()], 400);
} catch (Throwable $error) {
    error_log('Globus API: ' . $error->getMessage());
    respond(['error' => 'Contributor backend unavailable. Check server configuration.'], 503);
}
