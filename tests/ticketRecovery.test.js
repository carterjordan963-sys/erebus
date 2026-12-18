'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { archiveReceiptState } = require('../src/systems/ticketRecovery');

test('close recovery reopens when no provisional archive was ever recorded', () => {
  assert.equal(archiveReceiptState(null), 'none');
  assert.equal(archiveReceiptState({ archive_message_id: null }), 'none');
});

test('close recovery cleans up a confirmed-present provisional archive receipt', () => {
  const archive = { archive_channel_id: 'archive-1', archive_message_id: 'message-1' };
  assert.equal(archiveReceiptState(archive, { destination: {}, message: { id: 'message-1' } }), 'present');
});

test('close recovery treats Discord-confirmed deleted receipts as gone', () => {
  const archive = { archive_channel_id: 'archive-1', archive_message_id: 'message-1' };
  assert.equal(archiveReceiptState(archive, { destinationError: { code: 10003 } }), 'gone');
  assert.equal(archiveReceiptState(archive, { destination: {}, messageError: { code: 10008 } }), 'gone');
});

test('close recovery never interprets permission or network errors as deletion', () => {
  const archive = { archive_channel_id: 'archive-1', archive_message_id: 'message-1' };
  assert.equal(archiveReceiptState(archive, { destinationError: { code: 50001 } }), 'unknown');
  assert.equal(archiveReceiptState(archive, { destinationError: { code: 'ECONNRESET' } }), 'unknown');
  assert.equal(archiveReceiptState(archive, { destination: {} }), 'unknown');
  assert.equal(archiveReceiptState({ ...archive, archive_channel_id: null }), 'unknown');
});
