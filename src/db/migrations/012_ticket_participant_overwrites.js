'use strict';

module.exports = {
  id: '012_ticket_participant_overwrites',
  up(db) {
    // When staff temporarily invite a member into a private ticket, remember
    // the four permissions EREBUS changes so removal restores the prior state
    // rather than blindly deleting a pre-existing explicit member overwrite.
    db.exec(`ALTER TABLE ticket_participants ADD COLUMN previous_overwrite TEXT;`);
  },
};
