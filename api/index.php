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

const GLOBUS_SESSION_TTL = 28800;
const GLOBUS_LOGIN_CSRF_TTL = 900;

function globus_cookie_options(bool $secure, int $expires): array {
    return ['expires' => $expires, 'path' => '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Strict'];
}

function globus_login_csrf_cookie(bool $secure): string {
    // The __Host- prefix prevents production subdomains from supplying this double-submit cookie.
    return $secure ? '__Host-globus_login_csrf' : 'globus_login_csrf';
}

function globus_fresh_login_csrf(string $token): bool {
    if (!preg_match('/\\A([1-9][0-9]{9,11})\\.[a-f0-9]{64}\\z/D', $token, $match)) return false;
    $age = time() - (int)$match[1];
    return $age >= 0 && $age <= GLOBUS_LOGIN_CSRF_TTL;
}

function globus_login_csrf(bool $secure): string {
    $name = globus_login_csrf_cookie($secure);
    $token = $_COOKIE[$name] ?? '';
    if (is_string($token) && globus_fresh_login_csrf($token)) return $token;
    $token = time() . '.' . bin2hex(random_bytes(32));
    setcookie($name, $token, globus_cookie_options($secure, time() + GLOBUS_LOGIN_CSRF_TTL));
    return $token;
}

function globus_valid_login_csrf(string $token, bool $secure): bool {
    $cookie = $_COOKIE[globus_login_csrf_cookie($secure)] ?? '';
    return is_string($cookie) && globus_fresh_login_csrf($token) && hash_equals($cookie, $token);
}

function globus_clear_login_csrf(bool $secure): void {
    $name = globus_login_csrf_cookie($secure);
    if (isset($_COOKIE[$name])) setcookie($name, '', globus_cookie_options($secure, time() - 3600));
    unset($_COOKIE[$name]);
}

function globus_configure_session(string $sessionDir, bool $secure): void {
    session_save_path($sessionDir);
    ini_set('session.use_strict_mode', '1');
    ini_set('session.gc_maxlifetime', (string)GLOBUS_SESSION_TTL);
    session_name('globus_contributor');
    session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Strict']);
}

function globus_clear_session(bool $secure): void {
    $name = session_name();
    if (session_status() === PHP_SESSION_ACTIVE) {
        $_SESSION = [];
        session_destroy();
    }
    if (isset($_COOKIE[$name])) setcookie($name, '', globus_cookie_options($secure, time() - 3600));
    unset($_COOKIE[$name]);
    session_id('');
}

function globus_start_existing_session(string $sessionDir, bool $secure): bool {
    $name = session_name();
    $id = $_COOKIE[$name] ?? null;
    if ($id === null) return false;
    if (!is_string($id) || !preg_match('/\\A[A-Za-z0-9,-]{1,256}\\z/D', $id)
        || !is_file($sessionDir . '/sess_' . $id)) {
        globus_clear_session($secure);
        return false;
    }
    session_id($id);
    if (!session_start()) throw new RuntimeException('Cannot start contributor session.');
    // If the file disappeared after the check, strict mode substitutes a new ID; discard it immediately.
    if (!hash_equals($id, session_id())) {
        globus_clear_session($secure);
        return false;
    }
    return true;
}

function globus_start_new_session(string $sessionDir): void {
    if (!is_dir($sessionDir) && !mkdir($sessionDir, 0700) && !is_dir($sessionDir)) {
        throw new RuntimeException('Cannot create session directory.');
    }
    unset($_COOKIE[session_name()]);
    session_id('');
    if (!session_start()) throw new RuntimeException('Cannot start contributor session.');
    // Authentication is the only allocation boundary, and the ID is never accepted from the request.
    session_regenerate_id(true);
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
    globus_configure_session($sessionDir, $secure);
    $hasSession = globus_start_existing_session($sessionDir, $secure);
    $user = null;
    if ($hasSession && isset($_SESSION['user'], $_SESSION['user_hash'], $_SESSION['csrf'], $_SESSION['last_seen'])
        && is_string($_SESSION['user']) && is_string($_SESSION['user_hash']) && is_string($_SESSION['csrf'])
        && is_int($_SESSION['last_seen']) && time() - $_SESSION['last_seen'] <= GLOBUS_SESSION_TTL) {
        $query = $db->prepare('SELECT name FROM users WHERE name=? AND enabled=1 AND hash=?');
        $query->execute([$_SESSION['user'], $_SESSION['user_hash']]);
        $user = $query->fetchColumn() ?: null;
        if ($user) $_SESSION['last_seen'] = time();
    }
    if ($hasSession && !$user) globus_clear_session($secure);
    if ($action === 'session' && $method === 'GET') {
        respond(['user' => $user, 'csrf' => $user ? $_SESSION['csrf'] : globus_login_csrf($secure)]);
    }
    $input = [];
    if ($method === 'POST') {
        if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 16384) respond(['error' => 'Request too large.'], 413);
        $raw = file_get_contents('php://input', false, null, 0, 16385);
        if (strlen($raw) > 16384) respond(['error' => 'Request too large.'], 413);
        $input = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
        if (!is_array($input)) respond(['error' => 'Invalid request.'], 400);
        $csrf = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
        $validCsrf = $user
            ? is_string($csrf) && hash_equals($_SESSION['csrf'], $csrf)
            : is_string($csrf) && globus_valid_login_csrf($csrf, $secure);
        if (!$validCsrf) respond(['error' => 'Session expired. Reopen login.'], 403);
    }
    if ($action === 'login' && $method === 'POST') {
        $name = globus_text($input, 'username', 80, true);
        $password = $input['password'] ?? '';
        if (!is_string($password) || strlen($password) > 72) respond(['error' => 'Invalid credentials.'], 400);
        $sourceBucket = 'ip:' . hash('sha256', $_SERVER['REMOTE_ADDR'] ?? 'unknown');
        $accountBucket = 'user:' . hash('sha256', strtolower($name));
        $recoveryBucket = 'recovery:' . hash('sha256', $sourceBucket . "\0" . $accountBucket);
        // Reserve attempts atomically so parallel requests cannot bypass either limit.
        $db->exec('BEGIN IMMEDIATE');
        $db->prepare('DELETE FROM attempts WHERE at < ?')->execute([time() - 900]);
        $count = $db->prepare('SELECT COUNT(*) FROM attempts WHERE bucket=?');
        $count->execute([$sourceBucket]);
        if ((int)$count->fetchColumn() >= 10) {
            $db->exec('COMMIT');
            respond(['error' => 'Too many login attempts. Try again in 15 minutes.'], 429);
        }
        $count->execute([$accountBucket]);
        $accountLimited = (int)$count->fetchColumn() >= 10;
        $recoveryAttemptId = null;
        if ($accountLimited) {
            // An unaffected source gets one password check that can clear a poisoned account bucket.
            $count->execute([$recoveryBucket]);
            if ((int)$count->fetchColumn() >= 1) {
                $db->exec('COMMIT');
                respond(['error' => 'Too many login attempts. Try again in 15 minutes.'], 429);
            }
        }
        $insert = $db->prepare('INSERT INTO attempts(bucket,at) VALUES(?,?)');
        $insert->execute([$sourceBucket, time()]);
        $attemptId = $db->lastInsertId();
        $insert->execute([$accountLimited ? $recoveryBucket : $accountBucket, time()]);
        if ($accountLimited) $recoveryAttemptId = $db->lastInsertId();
        $db->exec('COMMIT');
        $query = $db->prepare('SELECT hash, enabled FROM users WHERE name=?');
        $query->execute([$name]);
        $account = $query->fetch();
        // Valid dummy hash gives unknown accounts the same password-verification work.
        $valid = password_verify($password, $account['hash'] ?? '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.');
        if (!$account || !$account['enabled'] || !$valid) respond(['error' => 'Username or password incorrect.'], 401);
        // Success clears account failures and only this request's source/recovery reservations.
        $db->prepare('DELETE FROM attempts WHERE bucket=?')->execute([$accountBucket]);
        $db->prepare('DELETE FROM attempts WHERE rowid=?')->execute([$attemptId]);
        if ($recoveryAttemptId !== null) $db->prepare('DELETE FROM attempts WHERE rowid=?')->execute([$recoveryAttemptId]);
        if (session_status() === PHP_SESSION_ACTIVE) session_regenerate_id(true);
        else globus_start_new_session($sessionDir);
        $_SESSION['user'] = $name;
        $_SESSION['user_hash'] = $account['hash'];
        $_SESSION['last_seen'] = time();
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
        globus_clear_login_csrf($secure);
        respond(['user' => $name, 'csrf' => $_SESSION['csrf']]);
    }
    if (!$user) respond(['error' => 'Please log in.'], 401);
    if ($action === 'logout' && $method === 'POST') {
        globus_clear_session($secure);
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
