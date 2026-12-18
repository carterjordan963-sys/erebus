'use strict';

const ORDER_STATUSES = Object.freeze({
  requested: 'Requested',
  awaiting_payment: 'Awaiting payment',
  paid: 'Paid',
  processing: 'Processing',
  ready: 'Ready for delivery',
  completed: 'Completed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
});

const TRANSITIONS = Object.freeze({
  requested: ['awaiting_payment', 'cancelled'],
  awaiting_payment: ['paid', 'cancelled'],
  paid: ['processing', 'refunded'],
  processing: ['ready', 'refunded'],
  ready: ['completed', 'refunded'],
  completed: ['refunded'],
  cancelled: [],
  refunded: [],
});

function parsePrice(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) && minor >= 0 ? minor : null;
}

function formatMoney(minor, currency = 'USD') {
  const amount = Number(minor);
  const code = /^[A-Z]{3}$/.test(String(currency)) ? currency : 'USD';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format((Number.isFinite(amount) ? amount : 0) / 100);
  } catch {
    return `${code} ${((Number.isFinite(amount) ? amount : 0) / 100).toFixed(2)}`;
  }
}

function availableStock(product) {
  const stock = Number(product?.stock_on_hand);
  if (stock === -1) return Infinity;
  return Math.max(0, stock - Math.max(0, Number(product?.stock_reserved) || 0));
}

function stockLabel(product) {
  const available = availableStock(product);
  return available === Infinity ? 'In stock · unlimited' : available <= 0 ? 'Out of stock' : `${available} available`;
}

function validSku(value) {
  return /^[A-Z0-9][A-Z0-9_-]{1,23}$/.test(String(value || '').trim().toUpperCase());
}

function validCurrency(value) {
  return /^[A-Z]{3}$/.test(String(value || '').trim().toUpperCase());
}

function validHttpsUrl(value) {
  if (!value) return true;
  try {
    return new URL(String(value)).protocol === 'https:';
  } catch {
    return false;
  }
}

function canTransition(from, to) {
  return Boolean(TRANSITIONS[from]?.includes(to));
}

function makeOrderCode(id) {
  return `ERB-${String(id).padStart(6, '0')}`;
}

module.exports = {
  ORDER_STATUSES,
  TRANSITIONS,
  parsePrice,
  formatMoney,
  availableStock,
  stockLabel,
  validSku,
  validCurrency,
  validHttpsUrl,
  canTransition,
  makeOrderCode,
};
