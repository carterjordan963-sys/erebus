'use strict';

/**
 * Classify the provisional archive receipt during interrupted-close recovery.
 * A ticket may be reopened only when no receipt ever existed or Discord has
 * positively confirmed that the receipt/channel is gone. Unreachable is not
 * the same as deleted.
 */
function archiveReceiptState(archive, { destination = null, destinationError = null, message = null, messageError = null } = {}) {
  if (!archive?.archive_message_id) return 'none';
  if (!archive.archive_channel_id) return 'unknown';

  if (destinationError) return Number(destinationError.code) === 10003 ? 'gone' : 'unknown';
  if (!destination) return 'unknown';
  if (message) return 'present';
  if (messageError && Number(messageError.code) === 10008) return 'gone';
  return 'unknown';
}

module.exports = { archiveReceiptState };
