'use strict';

/**
 * Components V2 helpers for feature code. The primitives and limits live in
 * src/ui/components.js and the layouts in src/ui/layouts.js; this module keeps
 * the long-standing import path and names.
 */
const primitives = require('../ui/components');
const layouts = require('../ui/layouts');
const { COLORS } = require('../ui/tokens');

module.exports = {
  ...primitives,
  COLORS,
  card: layouts.card,
  notice: layouts.notice,
  confirm: layouts.confirm,
};
