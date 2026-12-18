'use strict';

function validRating(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const rating = Number(value);
  return Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
}

function stars(value) {
  const rating = validRating(value);
  if (rating === null) return 'NOT RATED';
  return `${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}`;
}

function average(rows) {
  const values = rows.map((row) => validRating(row.rating)).filter((rating) => rating !== null);
  return {
    count: values.length,
    value: values.length ? values.reduce((sum, rating) => sum + rating, 0) / values.length : null,
  };
}

module.exports = { validRating, stars, average };
