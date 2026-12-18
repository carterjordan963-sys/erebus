'use strict';

/**
 * Root launcher for EREBUS 6.x.
 *
 * Some hosting panels run `npm install` before executing STARTUP_FILE. That
 * command can report "up to date" even when an installed package is missing
 * files. Validate the actual discord.js runtime (including the User module
 * used when sending messages) and repair node_modules from the lockfile only
 * when that validation fails. No bot data, .env, or source files are touched.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = __dirname;
process.chdir(root);

const BUILD = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || 'unknown';
  } catch {
    return 'unknown';
  }
})();

const log = (message) => console.log(`[erebus] ${message}`);
const fail = (message) => {
  console.error(`[erebus] ${message}`);
  process.exit(1);
};

log(`build ${BUILD} starting on node ${process.version} from ${root}`);

if (!fs.existsSync(path.join(root, 'src', 'config.js'))) {
  fail('src/config.js is missing — upload the release contents directly into the server root.');
}
if (!fs.existsSync(path.join(root, 'src', 'index.js'))) {
  fail('src/index.js is missing — the files may have been uploaded inside a folder instead of the container root.');
}
if (!fs.existsSync(path.join(root, 'package-lock.json'))) {
  fail('package-lock.json is missing. Upload the complete EREBUS release; dependency repair requires the matching lockfile.');
}

// Test discord.js in a separate Node process. This catches partially installed
// packages whose top-level entry resolves but whose internal files are absent.
const validateDiscord = () => {
  const probe = String.raw`
    const fs = require('node:fs');
    const path = require('node:path');
    const entry = require.resolve('discord.js');
    const root = path.dirname(entry);
    require('discord.js');
    const userModule = path.join(root, 'structures', 'User.js');
    if (!fs.existsSync(userModule)) throw new Error('discord.js internal module missing: ' + userModule);
    require(userModule);
    process.stdout.write('discord.js runtime OK');
  `;
  return spawnSync(process.execPath, ['-e', probe], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
};

let discordCheck = validateDiscord();
if (discordCheck.status !== 0) {
  log('discord.js installation is incomplete or damaged; rebuilding dependencies from package-lock.json');
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const install = spawnSync(npmCommand, ['ci', '--no-audit', '--no-fund'], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (install.error) fail(`Could not run npm ci: ${install.error.message}`);
  if (install.status !== 0) fail(`Dependency repair failed (npm ci exit ${install.status}). Check the host's network and npm output, then restart.`);

  discordCheck = validateDiscord();
  if (discordCheck.status !== 0) {
    const detail = (discordCheck.stderr || discordCheck.stdout || 'unknown module validation error').trim();
    fail(`discord.js is still unusable after a clean install: ${detail}`);
  }
  log('dependency repair completed; discord.js runtime verified');
} else {
  log('discord.js runtime verified');
}

// Match the established EREBUS loader behavior: load project-root config before
// starting the new application kernel. Config and persistent data are untouched.
require('./src/config');

const [major, minor] = process.versions.node.split('.').map(Number);
const hasBuiltinSqlite = major > 22 || (major === 22 && minor >= 5);
if (!hasBuiltinSqlite) {
  try {
    require.resolve('node-sqlite3-wasm');
    log('node:sqlite is unavailable here, using the WebAssembly driver instead');
  } catch {
    try { require.resolve('better-sqlite3'); }
    catch { fail('No SQLite driver is installed. Reinstall dependencies with `npm ci` from the project root.'); }
  }
}

require('./src/index.js');
