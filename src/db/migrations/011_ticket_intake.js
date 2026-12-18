'use strict';

module.exports = {
  id: '011_ticket_intake',
  up(db) {
    // Existing tickets remain valid with a NULL intake description.
    db.exec(`ALTER TABLE tickets ADD COLUMN intake_details TEXT;`);
  },
};
