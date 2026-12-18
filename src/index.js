'use strict';

/** Process entry point. All bootstrap logic lives in src/app/kernel.js. */
const logger = require('./core/logger');
const kernel = require('./app/kernel');

kernel.start().catch((error) => {
  logger.error('Startup failed', error);
  try {
    require('./db/connection').close();
  } catch (closeError) {
    logger.error('Database close after startup failure failed', closeError);
  }
  process.exitCode = 1;
});
