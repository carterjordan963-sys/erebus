'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const commerce = require('../src/utils/commerce');

const root = path.resolve(__dirname, '..');

test('price parsing uses integer minor units and rejects ambiguous amounts', () => {
  assert.equal(commerce.parsePrice('12'), 1200);
  assert.equal(commerce.parsePrice('12.9'), 1290);
  assert.equal(commerce.parsePrice('12.99'), 1299);
  assert.equal(commerce.parsePrice('0.01'), 1);
  for (const invalid of ['', '-1', '1.999', '1,000', '$12.00', '1e3', '1.']) {
    assert.equal(commerce.parsePrice(invalid), null, `expected ${invalid} to be rejected`);
  }
});

test('currency formatting preserves currency identity', () => {
  assert.match(commerce.formatMoney(1299, 'USD'), /12\.99/);
  assert.match(commerce.formatMoney(1299, 'EUR'), /12\.99/);
  assert.match(commerce.formatMoney(1299, 'GBP'), /12\.99/);
});

test('stock availability subtracts reservations and supports unlimited stock', () => {
  assert.equal(commerce.availableStock({ stock_on_hand: 12, stock_reserved: 4 }), 8);
  assert.equal(commerce.availableStock({ stock_on_hand: 2, stock_reserved: 7 }), 0);
  assert.equal(commerce.availableStock({ stock_on_hand: -1, stock_reserved: 99 }), Infinity);
  assert.equal(commerce.stockLabel({ stock_on_hand: 5, stock_reserved: 5 }), 'Out of stock');
});

test('SKUs, currencies and payment links are validated', () => {
  assert.equal(commerce.validSku('DIGITAL_01'), true);
  assert.equal(commerce.validSku('x'), false);
  assert.equal(commerce.validSku('has space'), false);
  assert.equal(commerce.validCurrency('USD'), true);
  assert.equal(commerce.validCurrency('US'), false);
  assert.equal(commerce.validHttpsUrl('https://checkout.example/pay'), true);
  assert.equal(commerce.validHttpsUrl('http://checkout.example/pay'), false);
});

test('order lifecycle prevents unsafe status jumps', () => {
  assert.equal(commerce.canTransition('requested', 'awaiting_payment'), true);
  assert.equal(commerce.canTransition('awaiting_payment', 'paid'), true);
  assert.equal(commerce.canTransition('paid', 'processing'), true);
  assert.equal(commerce.canTransition('processing', 'ready'), true);
  assert.equal(commerce.canTransition('ready', 'completed'), true);
  assert.equal(commerce.canTransition('requested', 'completed'), false);
  assert.equal(commerce.canTransition('cancelled', 'paid'), false);
  assert.equal(commerce.canTransition('refunded', 'processing'), false);
});

test('order reference is stable and readable', () => {
  assert.equal(commerce.makeOrderCode(1), 'ERB-000001');
  assert.equal(commerce.makeOrderCode(123456), 'ERB-123456');
});

test('seller commerce migration creates products, coupons, orders and order history', () => {
  const migration = require('../src/db/migrations/018_seller_commerce');
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  try {
    migration.up({ exec: (sql) => raw.exec(sql) });
    const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    for (const name of ['store_products', 'store_coupons', 'store_orders', 'store_order_events']) {
      assert.ok(tables.includes(name), `${name} should exist`);
    }
    const columns = raw.prepare('PRAGMA table_info(store_orders)').all().map((row) => row.name);
    for (const name of ['order_code', 'product_name', 'unit_price_minor', 'quantity', 'total_minor', 'buyer_id', 'ticket_id', 'status', 'inventory_state']) {
      assert.ok(columns.includes(name), `${name} should exist on store_orders`);
    }
  } finally {
    raw.close();
  }
});

test('public catalog uses the existing purchase ticket route and private order references', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/storefront.js'), 'utf8');
  assert.match(source, /category:\s*'purchase'/);
  assert.match(source, /tickets\.open\(/);
  assert.match(source, /onCreated:\s*async/);
  assert.match(source, /mod\.button\('store', 'staffOrders'/);
  assert.match(source, /stock_reserved = stock_reserved \+ \?/);
  assert.match(source, /The team will share the approved payment method/);
  assert.match(source, /store_order_events/);
});

test('storefront remains one public catalog action in the existing purchase panel', () => {
  const source = fs.readFileSync(path.join(root, 'src/panels/definitions.js'), 'utf8');
  const purchase = source.slice(source.indexOf('  purchase: {'), source.indexOf('  clips: {'));
  assert.ok(purchase.length > 100, 'purchase panel definition found');
  assert.equal((purchase.match(/cid\('store', 'browse'\)/g) || []).length, 1, 'one catalog action');
  assert.match(purchase, /request an order through a private ticket/);
  assert.doesNotMatch(purchase, /open-ticket/);
});

test('payment configuration rejects instructions that ask buyers to send credentials', () => {
  const source = fs.readFileSync(path.join(root, 'src/commands/purchase.js'), 'utf8');
  assert.match(source, /requestsSensitiveData/);
  assert.match(source, /Do not ask customers to send card numbers/);
});
