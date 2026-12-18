'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { canonical, fingerprint } = require('../src/ui/fingerprint');

test('component fingerprints are stable across object key ordering', () => {
  const left = [{ type: 1, components: [{ type: 2, label: 'Claim', custom_id: 'ticket:claim', style: 2 }] }];
  const right = [{ components: [{ style: 2, custom_id: 'ticket:claim', label: 'Claim', type: 2 }], type: 1 }];
  assert.equal(fingerprint(left), fingerprint(right));
});

test('component fingerprints ignore Discord-generated component ids but retain behavior', () => {
  const desired = [{ type: 2, style: 2, label: 'Claim', custom_id: 'ticket:claim' }];
  const readBack = [{ id: 7, type: 2, style: 2, label: 'Claim', custom_id: 'ticket:claim' }];
  assert.equal(fingerprint(desired), fingerprint(readBack));
  assert.notEqual(fingerprint(desired), fingerprint([{ ...readBack[0], custom_id: 'ticket:close' }]));
  assert.notEqual(fingerprint(desired), fingerprint([{ ...readBack[0], label: 'Release' }]));
});

test('canonicalization preserves select options, content and component order', () => {
  const base = [{ type: 3, custom_id: 'ticket:priority', options: [{ label: 'Normal', value: 'normal' }, { label: 'Urgent', value: 'urgent' }] }];
  assert.notEqual(fingerprint(base), fingerprint([{ ...base[0], options: [...base[0].options].reverse() }]));
  assert.notEqual(fingerprint([{ type: 10, content: 'Ticket is open' }]), fingerprint([{ type: 10, content: 'Ticket is closing' }]));
  assert.deepEqual(canonical({ z: 1, a: 2 }), { a: 2, z: 1 });
});
