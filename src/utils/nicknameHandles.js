'use strict';

const { randomInt } = require('node:crypto');

const CONSONANTS = 'bcdfghjklmnprstvwxz';
const VOWELS = 'aeiouy';
const PREFIXES = [
  'ae', 'aer', 'ash', 'ava', 'ka', 'kai', 'kha', 'ki', 'kly', 'ko', 'ky', 'lo', 'lu',
  'ma', 'mei', 'mi', 'mo', 'my', 'na', 'neo', 'ny', 'no', 'nu', 'ra', 'rei', 'ri',
  'ro', 'ry', 'sa', 'sei', 'shi', 'so', 'sy', 'ta', 'tei', 'ti', 'to', 'va', 've',
  'vi', 'vo', 'vy', 'xa', 'xe', 'xi', 'xo', 'xy', 'ya', 'yo', 'za', 'ze', 'zi', 'zo',
  'mk', 'nox', 'vex', 'rex', 'nyx', 'zey', 'ryx', 'kaze', 'laze', 'xen', 'mav', 'rav',
  'ren', 'zen', 'syl', 'kyo', 'vyr', 'zuno', 'navi', 'rivo', 'kova', 'miko', 'yori',
];
const SUFFIXES = [
  'e', 'i', 'o', 'a', 'en', 'er', 'es', 'ex', 'ia', 'ie', 'in', 'is', 'ix', 'on', 'or',
  'ox', 'ra', 're', 'ro', 'sa', 'se', 'so', 'va', 've', 'vi', 'vo', 'xa', 'xe', 'xi',
  'xo', 'yn', 'yx', 'za', 'ze', 'zi', 'zo', 'z', 'x', 'n', 's', 'r', 'v', 'k', 'l',
  'ny', 'ly', 'ry', 'lo', 'no', 'vy', 'ka', 'ky', 'an', 'ar', 'az', 'el', 'yn', 'is',
  'oz', 'as', 'us', 'io', 'ae', 'yx', 'ix', 'ex', 'ax', 'oz', 'on', 'or', 'en', 'ez',
];
const STYLE_HANDLES = [
  'zen', 'mkxz', 'loasz', 'vexo', 'nyro', 'klyx', 'zuno', 'aevy', 'rynx', 'sova', 'kyro',
  'elzi', 'noxa', 'veyl', 'xavi', 'kaze', 'vayn', 'kexo', 'zylo', 'nira', 'luno', 'zori',
  'kyze', 'mexa', 'ryze', 'sylx', 'nexo', 'lyra', 'rezi', 'xeno', 'navi', 'kova', 'rivo',
  'yuki', 'zale', 'vani', 'miko', 'azur', 'laze', 'yori', 'vex', 'nox', 'kyo', 'zyx', 'raze',
  'nyx', 'zey', 'vyr', 'rune', 'kairo', 'zora', 'lumi', 'sora', 'rylo', 'milo', 'kael',
];
const BLOCKED = [
  'fuck', 'fuk', 'fck', 'shit', 'shyt', 'bitch', 'cunt', 'nazi', 'rape', 'porn', 'slut', 'fag', 'nigg', 'kike',
  'whore', 'dick', 'penis', 'vagin', 'sex', 'suicid', 'kill', 'cum', 'cock', 'anal', 'bastard', 'admin', 'moderator', 'owner',
  'support', 'staff', 'erebus', 'discord', 'system', 'official',
];

function pick(text) {
  return text[randomInt(text.length)];
}

function buildCandidate() {
  const style = randomInt(100);
  if (style < 34) return STYLE_HANDLES[randomInt(STYLE_HANDLES.length)];
  if (style < 88) return `${pick(PREFIXES)}${pick(SUFFIXES)}`;
  if (style < 95) return `${pick(PREFIXES)}${pick(PREFIXES)}`;

  const templates = ['CVC', 'CVCC', 'CCVC', 'CVCV', 'CVCCV', 'CCVCV', 'CVCVC', 'CCCC'];
  const pattern = templates[randomInt(templates.length)];
  let result = '';
  for (const token of pattern) result += token === 'C' ? pick(CONSONANTS) : pick(VOWELS);
  return result;
}

function isAllowedHandle(value) {
  const handle = String(value || '');
  if (!/^[a-z]{3,8}$/.test(handle)) return false;
  if (BLOCKED.some((term) => handle.includes(term))) return false;
  if (/^(.)\1+$/.test(handle)) return false;
  return true;
}

/**
 * Make distinct, lowercase, number-free Discord server nicknames.
 * `reserved` should contain all existing guild nicknames/usernames/display names.
 */
function generateUniqueHandles(count, reserved = new Set()) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  const used = new Set([...reserved].map((value) => String(value || '').trim().toLowerCase()).filter(Boolean));
  const output = [];
  const maxAttempts = Math.max(50_000, total * 500);

  for (let attempt = 0; output.length < total && attempt < maxAttempts; attempt += 1) {
    const candidate = buildCandidate();
    if (!isAllowedHandle(candidate) || used.has(candidate)) continue;
    used.add(candidate);
    output.push(candidate);
  }

  if (output.length !== total) {
    throw new Error(`Could only generate ${output.length} of ${total} unique safe handles. No members were changed; increase the generator vocabulary or reduce the batch.`);
  }
  return output;
}

module.exports = { generateUniqueHandles, isAllowedHandle };
