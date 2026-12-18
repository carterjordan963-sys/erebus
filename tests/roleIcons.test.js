'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const roleIcons = require('../src/services/roleIcons');

test('custom role icon map matches standard EREBUS roles with distinct icons', () => {
  const cases = [
    ['carl-bot', 'carl-bot'],
    ['EREBUS', 'erebus-trident'],
    ['Erebus | Owner', 'owner-crown'],
    ['Ticket Tool', 'ticket-tool'],
    ['Erebus | Media Manager', 'media-manager'],
    ['Erebus | Moderator', 'moderator'],
    ['Erebus | Staff Manager', 'staff-manager'],
    ['Erebus | Support', 'support'],
    ['(OG)', 'og'],
    ['Erebus | Media', 'media'],
    ['Erebus | Customer', 'customer'],
    ['❔ Erebus', 'erebus-verified'],
    ['Erebus | Member', 'member'],
    ['Synthetic Owner', 'synthetic-owner'],
    ['Erebus | Partner', 'partner'],
  ];
  for (const [name, expected] of cases) {
    assert.equal(roleIcons.definitionForRole({ name })?.key, expected, `role mapping for ${name}`);
  }
  assert.equal(new Set(cases.map(([, key]) => key)).size, cases.length, 'every role gets a unique icon');
  for (const item of roleIcons.ROLE_ICON_DEFINITIONS.filter(({ key }) => key.startsWith('custom-'))) {
    assert.deepEqual(item.names, [], 'custom artwork has no preset role binding');
  }
});

test('all shipped role icons are square 64px PNGs below Discord upload limits', () => {
  assert.equal(roleIcons.ROLE_ICON_DEFINITIONS.length, 18);
  for (const definition of roleIcons.ROLE_ICON_DEFINITIONS) {
    const file = path.join(roleIcons.ROLE_ICON_DIRECTORY, definition.file);
    const stat = fs.statSync(file);
    const header = fs.readFileSync(file).subarray(0, 29);
    assert.ok(stat.size > 0 && stat.size < 256 * 1024, `${definition.file} stays below 256 KB`);
    assert.equal(header.toString('hex', 0, 8), '89504e470d0a1a0a', `${definition.file} is PNG`);
    assert.equal(header.readUInt32BE(16), 64, `${definition.file} width`);
    assert.equal(header.readUInt32BE(20), 64, `${definition.file} height`);
    assert.equal(header[25], 6, `${definition.file} uses PNG RGBA color type`);
  }
});

test('role icon planning marks Discord-managed integration roles so apply can skip them', () => {
  const roles = new Map([
    ['1', { id: '1', name: 'carl-bot', managed: true, icon: null, editable: false }],
    ['2', { id: '2', name: 'Erebus | Owner', managed: false, icon: null, editable: true }],
  ]);
  const plan = roleIcons.planRoleIconAssignments({ roles: { cache: roles }, features: ['ROLE_ICONS'] });
  assert.equal(plan.featureAvailable, true);
  assert.equal(plan.targets.length, 2);
  assert.equal(plan.targets.find((target) => target.roleId === '1').managed, true);
  assert.equal(plan.targets.find((target) => target.roleId === '2').editable, true);
});

function decodePngRgba(file) {
  const zlib = require('node:zlib');
  const buffer = fs.readFileSync(file);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const chunk = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
    } else if (type === 'IDAT') data.push(chunk);
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  assert.equal(bitDepth, 8);
  assert.equal(colorType, 6);
  const raw = zlib.inflateSync(Buffer.concat(data));
  const stride = width * 4;
  const rows = [];
  let cursor = 0;
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y += 1) {
    const filter = raw[cursor++];
    const row = Buffer.from(raw.subarray(cursor, cursor + stride));
    cursor += stride;
    const prev = rows[y - 1];
    for (let i = 0; i < stride; i += 1) {
      const left = i >= 4 ? row[i - 4] : 0;
      const above = prev ? prev[i] : 0;
      const upperLeft = prev && i >= 4 ? prev[i - 4] : 0;
      if (filter === 1) row[i] = (row[i] + left) & 255;
      else if (filter === 2) row[i] = (row[i] + above) & 255;
      else if (filter === 3) row[i] = (row[i] + Math.floor((left + above) / 2)) & 255;
      else if (filter === 4) row[i] = (row[i] + paeth(left, above, upperLeft)) & 255;
      else assert.equal(filter, 0, `unsupported PNG filter ${filter}`);
    }
    rows.push(row);
  }
  return { width, height, rows };
}

test('all 18 role icons have genuine transparent backgrounds and white visible pixels', () => {
  for (const definition of roleIcons.ROLE_ICON_DEFINITIONS) {
    const image = decodePngRgba(path.join(roleIcons.ROLE_ICON_DIRECTORY, definition.file));
    assert.equal(image.rows[0][3], 0, `${definition.file} top-left is transparent`);
    assert.equal(image.rows[0][0 + 3], 0, `${definition.file} has no background fill`);
    let visible = 0;
    for (const row of image.rows) {
      for (let x = 0; x < row.length; x += 4) {
        const alpha = row[x + 3];
        if (alpha > 0) {
          visible += 1;
          assert.equal(row[x], 255, `${definition.file} red channel is white`);
          assert.equal(row[x + 1], 255, `${definition.file} green channel is white`);
          assert.equal(row[x + 2], 255, `${definition.file} blue channel is white`);
        }
      }
    }
    assert.ok(visible > 40, `${definition.file} is not empty`);
  }
});
