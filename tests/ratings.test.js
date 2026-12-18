'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ratings = require('../src/services/ratings');

test('star formatting accurately represents one through five stars', () => {
  assert.equal(ratings.stars(1), '★☆☆☆☆');
  assert.equal(ratings.stars(2), '★★☆☆☆');
  assert.equal(ratings.stars(3), '★★★☆☆');
  assert.equal(ratings.stars(4), '★★★★☆');
  assert.equal(ratings.stars(5), '★★★★★');
});

test('legacy and invalid values are not converted into artificial ratings', () => {
  assert.equal(ratings.stars(null), 'NOT RATED');
  assert.equal(ratings.validRating(undefined), null);
  assert.equal(ratings.validRating(0), null);
  assert.equal(ratings.validRating(6), null);
});

test('average rating excludes legacy reviews without a stored score', () => {
  const result = ratings.average([{ rating: 5 }, { rating: null }, { rating: 3 }]);
  assert.deepEqual(result, { count: 2, value: 4 });
  assert.deepEqual(ratings.average([{ rating: null }]), { count: 0, value: null });
});
