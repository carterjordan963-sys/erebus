'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const ignored = new Set(['node_modules', '.git', 'data', 'backups']);
const files = [];
const errors = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && full.endsWith('.js')) files.push(full);
  }
}

function checkLocalImports(file, source) {
  const pattern = /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    const request = match[1];
    const base = path.resolve(path.dirname(file), request);
    const candidates = [base, `${base}.js`, `${base}.json`, path.join(base, 'index.js')];
    if (!candidates.some((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())) {
      errors.push(`${path.relative(root, file)}: missing local import ${request}`);
    }
  }
}

walk(root);
for (const file of files) {
  const relative = path.relative(root, file);
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) errors.push(`${relative}: syntax check failed\n${result.stderr || result.stdout}`);
  checkLocalImports(file, fs.readFileSync(file, 'utf8'));
}

// Discord application command and option descriptions are limited to 100 characters.
// Catch static descriptions before command modules are required at startup.
for (const file of files.filter((entry) => entry.includes(`${path.sep}commands${path.sep}`))) {
  const source = fs.readFileSync(file, 'utf8');
  const pattern = /\.setDescription\(\s*(['\"])((?:\\.|(?!\1)[^\\])*?)\1\s*\)/gs;
  for (const match of source.matchAll(pattern)) {
    const description = match[2].replace(/\\(['\"\\])/g, '$1');
    if (description.length > 100) {
      const line = source.slice(0, match.index).split('\n').length;
      errors.push(`${path.relative(root, file)}:${line}: Discord description is ${description.length} characters (maximum 100).`);
    }
  }
}

const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
if (packageJson.version !== lock.version || packageJson.name !== lock.name) errors.push('package.json and package-lock.json root metadata do not match.');
if (!packageJson.scripts?.health || !packageJson.scripts?.check) errors.push('Expected health and check scripts are missing.');
if (packageJson.scripts?.start !== 'node index.js') errors.push('npm start must use the validated root loader.');
const launcher = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
if (!/path\.join\(root, 'package\.json'\)/.test(launcher) || /const BUILD = '\d/.test(launcher)) errors.push('Root loader must read its build label from package.json, not a hard-coded version.');
const setup = fs.readFileSync(path.join(root, 'src', 'systems', 'setup.js'), 'utf8');
if (!/adminRoles: admins,/.test(setup) || !/paymentRoles: payment,/.test(setup)) errors.push('Setup plan is missing role groups consumed by preview/apply.');
if (!/function normalisePlan\(/.test(setup) || !/function recordSetupEvent\(/.test(setup) || !/function auditMessage\(/.test(setup)) errors.push('Setup plan normalisation or run audit journal is missing.');
if (fs.existsSync(path.join(root, 'src', 'commands', 'upload.js'))) errors.push('Legacy /upload command is still present; clip submissions should use the panel button.');

const rolePolicy = fs.readFileSync(path.join(root, 'src', 'utils', 'rolePolicy.js'), 'utf8');
const permissions = fs.readFileSync(path.join(root, 'src', 'services', 'permissions.js'), 'utf8');
const leveling = fs.readFileSync(path.join(root, 'src', 'systems', 'leveling.js'), 'utf8');
const automation = fs.readFileSync(path.join(root, 'src', 'systems', 'automation.js'), 'utf8');
const configCommand = fs.readFileSync(path.join(root, 'src', 'commands', 'config.js'), 'utf8');
const authzSource = fs.readFileSync(path.join(root, 'src', 'security', 'authz.js'), 'utf8');
if (!/filterStaffRoleIds/.test(rolePolicy) || !/filterStaffRoleIds\(settings\.list\(guildId, key\), guildId, settings\.get\(guildId, 'roles\.member'/.test(authzSource)) errors.push('Protected Member-role filtering is missing from the staff authorization boundary.');
if (!/authz/.test(permissions)) errors.push('services/permissions.js must delegate authorization to security/authz.js.');
if (!/isAutomaticMemberRole\(roleId, setting\(guildId, 'roles\.member'/.test(leveling)) errors.push('Level rewards do not protect the automatic Member role.');
if (!/isAutomaticMemberRole\(action\.roleId, memberRoleId\)/.test(automation)) errors.push('Automation creation does not protect the automatic Member role.');
if (/\['roles', 'Member information panel'\]/.test(configCommand)) errors.push('Retired Member information panel is still offered in channel configuration.');


// The EREBUS interface deliberately avoids numbered section headings. Keep
// this rule in the project gate so the old 01 / 02 card template cannot return.
const visualSources = [
  'src/services/components.js',
  'src/systems/panels/content.js',
  'src/systems/welcome.js',
  'src/systems/vouches.js',
];
for (const relative of visualSources) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8');
  if (/String\(index \+ 1\)\.padStart\(2, ['"]0['"]\)/.test(source)) errors.push(`${relative}: numbered panel section labels are not allowed.`);
  if (/STEP\s+[0-9]+\s+OF\s+[0-9]+/i.test(source)) errors.push(`${relative}: member-facing process text should not use numeric step counters.`);
}

const securitySource = fs.readFileSync(path.join(root, 'src', 'systems', 'security.js'), 'utf8');
if (/Events\.RoleDelete\b/.test(securitySource)) errors.push('Obsolete Events.RoleDelete enum is present; use Events.GuildRoleDelete.');
if (!/Events\.GuildRoleDelete\b/.test(securitySource)) errors.push('Guild role deletion security listener is missing.');
for (const removed of ['src/events/index.js', 'src/systems/index.js']) {
  if (fs.existsSync(path.join(root, removed))) errors.push(`${removed} was replaced by module manifests (src/app/modules.js) and must not return.`);
}

// Authorization: one policy matrix, and tiers compared by name in feature code.
for (const file of files.filter((entry) => /[\\/](systems|commands)[\\/]/.test(entry))) {
  const source = fs.readFileSync(file, 'utf8');
  if (/levelOf\([^)]*\)\s*[<>]=?\s*\d/.test(source)) errors.push(`${path.relative(root, file)}: compare tiers by name (LEVELS.x or authz.TIERS.x), not by number.`);
}

// Release hygiene: no personal paths, personal mail addresses or token-shaped strings in shipped code.
const PERSONAL = [
  /[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}[A-Za-z]/,
  /\/(?:Users|home)\/[a-z][\w.-]*\//,
  /[\w.%+-]+@(?:gmail|googlemail|outlook|hotmail|live|yahoo|icloud|proton|protonmail)\.[a-z]{2,}/i,
  /\b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,40}\b/,
];
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  for (const pattern of PERSONAL) {
    if (pattern.test(source)) errors.push(`${path.relative(root, file)}: contains a personal path, mail address or token-shaped string (${pattern.source}).`);
  }
}

if (errors.length) {
  process.stderr.write(`EREBUS static quality gate failed (${errors.length} issue(s))\n${errors.map((item) => `- ${item}`).join('\n')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`EREBUS static quality gate passed: ${files.length} JavaScript files syntax-checked and local imports resolved.\n`);
}
