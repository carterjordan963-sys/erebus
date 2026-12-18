'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const purchaseCommand = require('../src/commands/purchase');
const requestCommand = require('../src/commands/request');

function orderingViolations(options, path = 'options') {
  const violations = [];
  let optionalSeen = false;
  for (const option of options || []) {
    const optionPath = `${path}.${option.name}`;
    if (option.type === 1 || option.type === 2) {
      violations.push(...orderingViolations(option.options, optionPath));
      continue;
    }
    if (option.required === true) {
      if (optionalSeen) violations.push(optionPath);
    } else {
      optionalSeen = true;
    }
  }
  return violations;
}

test('purchase slash-command options satisfy Discord required-before-optional ordering', () => {
  const command = purchaseCommand.data.toJSON();
  assert.deepEqual(orderingViolations(command.options, command.name), []);
});

test('request slash-command options satisfy Discord required-before-optional ordering', () => {
  const command = requestCommand.data.toJSON();
  assert.deepEqual(orderingViolations(command.options, command.name), []);
  assert.equal(command.name, 'request');
  assert.equal(command.options[0].name, 'close');
});
