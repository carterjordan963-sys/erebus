'use strict';

const { randomInt } = require('node:crypto');

/** Draw unique winners without replacement using a cryptographic RNG. */
function drawWinners(entries, count, excluded = new Set()) {
  const limit = Math.max(0, Math.min(100, Math.floor(Number(count) || 0)));
  const pool = [...new Set((Array.isArray(entries) ? entries : []).map(String))]
    .filter((id) => id && !excluded.has(id));
  const winners = [];
  while (winners.length < limit && pool.length) {
    winners.push(pool.splice(randomInt(pool.length), 1)[0]);
  }
  return winners;
}

module.exports = { drawWinners };
