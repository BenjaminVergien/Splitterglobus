<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/api/store.php';
try {
    $db = globus_db();
    $command = $argv[1] ?? '';
    $name = $argv[2] ?? '';
    if ($command === 'user' && preg_match('/^[A-Za-z0-9_.-]{1,80}$/D', $name)) {
        // Read from stdin, never from command arguments or shell history.
        fwrite(STDERR, "Password (12–72 bytes; input may be visible in this terminal): ");
        $password = rtrim(fgets(STDIN) ?: '', "\r\n");
        if (strlen($password) < 12 || strlen($password) > 72) throw new InvalidArgumentException('Password must have 12–72 bytes.');
        $db->prepare('INSERT INTO users(name,hash,enabled) VALUES(?,?,1) ON CONFLICT(name) DO UPDATE SET hash=excluded.hash, enabled=1')
            ->execute([$name, password_hash($password, PASSWORD_DEFAULT)]);
        echo "Account created/updated: $name\n";
    } elseif ($command === 'disable' && $name !== '') {
        $db->prepare('UPDATE users SET enabled=0 WHERE name=?')->execute([$name]);
        echo "Account disabled: $name\n";
    } elseif ($command === 'users') {
        foreach ($db->query('SELECT name,enabled FROM users ORDER BY name') as $user) echo $user['name'] . ($user['enabled'] ? ' (enabled)' : ' (disabled)') . "\n";
    } elseif ($command === 'export' && isset(GLOBUS_DATASETS[$name])) {
        echo json_encode(globus_dataset($db, $name)['data'], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) . "\n";
    } else {
        fwrite(STDERR, "Usage: php scripts/globus-admin.php user NAME | disable NAME | users | export DATASET\nSet GLOBUS_PRIVATE_DIR first. Datasets: " . implode(', ', array_keys(GLOBUS_DATASETS)) . ".\n");
        exit(1);
    }
} catch (Throwable $error) {
    fwrite(STDERR, $error->getMessage() . "\n");
    exit(1);
}
