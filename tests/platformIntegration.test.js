'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const integration = require('../src/systems/platformIntegration');

test('platform webhook summary keeps only a bounded allowlist of operational fields', () => {
  const summary = JSON.parse(integration.safeSummary({
    type: 'order.paid',
    data: {
      order_id: 'ord_123', status: 'paid', product_name: 'Synthetic',
      currency: 'USD', total: '19.99', email: 'customer@example.invalid',
      license_key: 'DO-NOT-STORE-THIS', password: 'DO-NOT-STORE-THIS',
    },
  }));
  assert.deepEqual(summary, {
    orderId: 'ord_123', status: 'paid', product: 'Synthetic',
    currency: 'USD', amount: '19.99', customerReference: '[present]',
  });
  assert.equal(JSON.stringify(summary).includes('DO-NOT-STORE-THIS'), false);
  assert.equal(JSON.stringify(summary).includes('customer@example.invalid'), false);
});

test('platform webhook summary tolerates malformed or empty payloads', () => {
  assert.deepEqual(JSON.parse(integration.safeSummary(null)), {
    orderId: '', status: '', product: '', currency: '', amount: '', customerReference: '',
  });
});
