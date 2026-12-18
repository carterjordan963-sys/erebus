'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateUniqueHandles, isAllowedHandle } = require('../src/utils/nicknameHandles');

test('generates 1,300 distinct lowercase handles without numbers', () => {
  const handles = generateUniqueHandles(1300, new Set(['zen', 'mkxz', 'loasz']));
  assert.equal(handles.length, 1300);
  assert.equal(new Set(handles).size, 1300);
  for (const handle of handles) {
    assert.match(handle, /^[a-z]{3,8}$/);
    assert.equal(isAllowedHandle(handle), true);
    assert.ok(!['zen', 'mkxz', 'loasz'].includes(handle));
  }
});

test('respects existing names as reservations', () => {
  const reserved = new Set(['vexo', 'nyro', 'klyx']);
  const handles = generateUniqueHandles(500, reserved);
  assert.equal(handles.some((name) => reserved.has(name)), false);
});

test('rejects numbers, long handles, and blocked terms', () => {
  assert.equal(isAllowedHandle('18jka'), false);
  assert.equal(isAllowedHandle('toolongname'), false);
  assert.equal(isAllowedHandle('admin'), false);
  assert.equal(isAllowedHandle('zen'), true);
});
