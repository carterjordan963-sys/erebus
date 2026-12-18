'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('storefront');

const {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
} = require('discord.js');
const { db, transaction } = require('../db/connection');
const { UserError, setting, requireLevel } = require('../services/permissions');
const interactions = require('../core/interactions');
const ui = require('../services/components');
const embeds = require('../services/embeds');
const audit = require('../services/audit');
const logger = require('../core/logger');
const commerce = require('../utils/commerce');
const tickets = require('./tickets');

const ORDER_STATUSES = commerce.ORDER_STATUSES;
const STATUS_CHOICES = Object.entries(ORDER_STATUSES).map(([value, name]) => ({ name, value }));
const MAX_QUANTITY = 99;

function products(guildId, { includeInactive = false } = {}) {
  return db().prepare(`
    SELECT * FROM store_products
    WHERE guild_id = ? AND (? = 1 OR active = 1)
    ORDER BY category COLLATE NOCASE, name COLLATE NOCASE
  `).all(String(guildId), includeInactive ? 1 : 0);
}

function getProduct(guildId, productId) {
  const id = Number(productId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return db().prepare('SELECT * FROM store_products WHERE guild_id = ? AND id = ?').get(String(guildId), id) || null;
}

function summary(guildId) {
  const row = db().prepare(`
    SELECT COUNT(*) AS active_products,
           SUM(CASE WHEN stock_on_hand = -1 THEN 0 ELSE MAX(0, stock_on_hand - stock_reserved) END) AS units_available,
           SUM(CASE WHEN stock_on_hand != -1 AND stock_on_hand - stock_reserved <= 3 THEN 1 ELSE 0 END) AS low_stock
    FROM store_products WHERE guild_id = ? AND active = 1
  `).get(String(guildId));
  return {
    activeProducts: Number(row?.active_products || 0),
    unitsAvailable: Number(row?.units_available || 0),
    lowStockProducts: Number(row?.low_stock || 0),
  };
}

function addProduct(guildId, input) {
  const sku = String(input.sku || '').trim().toUpperCase();
  const name = String(input.name || '').trim();
  const description = String(input.description || '').trim();
  const category = String(input.category || 'General').trim().slice(0, 50) || 'General';
  const currency = String(input.currency || 'USD').trim().toUpperCase();
  const price = commerce.parsePrice(input.price);
  const stock = Number(input.stock);
  const imageUrl = String(input.imageUrl || '').trim();

  if (!commerce.validSku(sku)) throw new UserError('SKU must be 2–24 characters and use letters, numbers, dashes or underscores.');
  if (name.length < 2 || name.length > 90) throw new UserError('Product names must be 2–90 characters.');
  if (!description || description.length > 900) throw new UserError('Add a product description of up to 900 characters.');
  if (price === null) throw new UserError('Enter a valid price such as `12.99` (up to two decimal places).');
  if (!commerce.validCurrency(currency)) throw new UserError('Use a three-letter currency code, such as USD, EUR or GBP.');
  if (!Number.isInteger(stock) || stock < -1 || stock > 1_000_000) throw new UserError('Stock must be -1 for unlimited, or a whole number from 0 to 1,000,000.');
  if (!commerce.validHttpsUrl(imageUrl)) throw new UserError('Product image URLs must use HTTPS.');

  try {
    const now = Date.now();
    const result = db().prepare(`
      INSERT INTO store_products (guild_id, sku, name, description, category, price_minor, currency, stock_on_hand, image_url, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(String(guildId), sku, name, description, category, price, currency, stock, imageUrl || null, now, now);
    return getProduct(guildId, result.lastInsertRowid);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) throw new UserError(`SKU **${sku}** already exists in this store.`);
    throw error;
  }
}

function editProduct(guildId, productId, changes) {
  const current = getProduct(guildId, productId);
  if (!current) throw new UserError('That product could not be found.');
  const fields = [];
  const values = [];
  const put = (column, value) => { fields.push(`${column} = ?`); values.push(value); };
  if (changes.name !== null && changes.name !== undefined) {
    const value = String(changes.name).trim();
    if (value.length < 2 || value.length > 90) throw new UserError('Product names must be 2–90 characters.');
    put('name', value);
  }
  if (changes.description !== null && changes.description !== undefined) {
    const value = String(changes.description).trim();
    if (!value || value.length > 900) throw new UserError('Product descriptions must contain 1–900 characters.');
    put('description', value);
  }
  if (changes.price !== null && changes.price !== undefined) {
    const value = commerce.parsePrice(changes.price);
    if (value === null) throw new UserError('Enter a valid price such as `12.99`.');
    put('price_minor', value);
  }
  if (changes.category !== null && changes.category !== undefined) put('category', String(changes.category).trim().slice(0, 50) || 'General');
  if (changes.imageUrl !== null && changes.imageUrl !== undefined) {
    const value = String(changes.imageUrl).trim();
    if (!commerce.validHttpsUrl(value)) throw new UserError('Product image URLs must use HTTPS.');
    put('image_url', value || null);
  }
  if (!fields.length) throw new UserError('Choose at least one product field to update.');
  put('updated_at', Date.now());
  values.push(String(guildId), Number(productId));
  db().prepare(`UPDATE store_products SET ${fields.join(', ')} WHERE guild_id = ? AND id = ?`).run(...values);
  return getProduct(guildId, productId);
}

function archiveProduct(guildId, productId) {
  const result = db().prepare('UPDATE store_products SET active = 0, updated_at = ? WHERE guild_id = ? AND id = ? AND active = 1')
    .run(Date.now(), String(guildId), Number(productId));
  if (!result.changes) throw new UserError('That product is missing or already archived.');
  return getProduct(guildId, productId);
}

function setStock(guildId, productId, quantity) {
  const value = Number(quantity);
  if (!Number.isInteger(value) || value < -1 || value > 1_000_000) throw new UserError('Stock must be -1 for unlimited, or a whole number from 0 to 1,000,000.');
  const product = getProduct(guildId, productId);
  if (!product || !product.active) throw new UserError('That active product could not be found.');
  if (value !== -1 && value < Number(product.stock_reserved || 0)) {
    throw new UserError(`There are ${product.stock_reserved} units reserved for open orders. Set stock to at least that amount or resolve those orders first.`);
  }
  db().prepare('UPDATE store_products SET stock_on_hand = ?, updated_at = ? WHERE guild_id = ? AND id = ?')
    .run(value, Date.now(), String(guildId), Number(productId));
  return getProduct(guildId, productId);
}

function createCoupon(guildId, input) {
  const code = String(input.code || '').trim().toUpperCase();
  const percent = Number(input.percent);
  const maxUses = Number(input.maxUses || 0);
  const hours = Number(input.hours || 0);
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw new UserError('Promo codes must be 3–20 letters, numbers, dashes or underscores.');
  if (!Number.isInteger(percent) || percent < 1 || percent > 90) throw new UserError('Discount must be a whole percentage from 1 to 90.');
  if (!Number.isInteger(maxUses) || maxUses < 0 || maxUses > 100_000) throw new UserError('Maximum uses must be 0 (unlimited) or a whole number up to 100,000.');
  if (!Number.isInteger(hours) || hours < 0 || hours > 8760) throw new UserError('Expiry hours must be 0 (no expiry) or 1–8,760.');
  const expiresAt = hours ? Date.now() + hours * 3_600_000 : null;
  try {
    const result = db().prepare(`
      INSERT INTO store_coupons (guild_id, code, percent_off, max_uses, expires_at, active, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(String(guildId), code, percent, maxUses, expiresAt, String(input.actorId || ''), Date.now());
    return db().prepare('SELECT * FROM store_coupons WHERE id = ?').get(result.lastInsertRowid);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) throw new UserError(`Promo code **${code}** already exists.`);
    throw error;
  }
}

function disableCoupon(guildId, code) {
  const result = db().prepare('UPDATE store_coupons SET active = 0 WHERE guild_id = ? AND code = ? AND active = 1')
    .run(String(guildId), String(code).trim().toUpperCase());
  if (!result.changes) throw new UserError('That active promo code could not be found.');
}

function lookupCoupon(guildId, code) {
  if (!code) return null;
  const coupon = db().prepare('SELECT * FROM store_coupons WHERE guild_id = ? AND code = ? AND active = 1')
    .get(String(guildId), String(code).trim().toUpperCase());
  if (!coupon) throw new UserError('That promo code is invalid or inactive.');
  if (coupon.expires_at && Number(coupon.expires_at) <= Date.now()) throw new UserError('That promo code has expired.');
  if (coupon.max_uses > 0 && coupon.used_count >= coupon.max_uses) throw new UserError('That promo code has reached its use limit.');
  return coupon;
}

function reserveOrder({ guildId, buyerId, productId, quantity, couponCode, buyerNote }) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QUANTITY) throw new UserError(`Choose a quantity from 1 to ${MAX_QUANTITY}.`);
  return transaction(() => {
    const product = getProduct(guildId, productId);
    if (!product || !product.active) throw new UserError('That product is no longer available. Refresh the catalog and try again.');
    if (product.stock_on_hand !== -1 && Number(product.stock_on_hand) - Number(product.stock_reserved) < qty) {
      throw new UserError(`Only ${commerce.availableStock(product)} unit(s) are currently available.`);
    }
    const coupon = lookupCoupon(guildId, couponCode);
    const subtotal = Number(product.price_minor) * qty;
    const discount = coupon ? Math.floor(subtotal * Number(coupon.percent_off) / 100) : 0;
    const total = Math.max(0, subtotal - discount);
    const now = Date.now();

    const reserved = db().prepare(`
      UPDATE store_products SET stock_reserved = stock_reserved + ?, updated_at = ?
      WHERE guild_id = ? AND id = ? AND active = 1 AND (stock_on_hand = -1 OR stock_on_hand - stock_reserved >= ?)
    `).run(qty, now, String(guildId), Number(productId), qty);
    if (!reserved.changes) throw new UserError('Stock changed while the request was being placed. Please open the catalog again.');

    if (coupon) {
      const changed = db().prepare(`
        UPDATE store_coupons SET used_count = used_count + 1
        WHERE id = ? AND guild_id = ? AND active = 1 AND (max_uses = 0 OR used_count < max_uses)
          AND (expires_at IS NULL OR expires_at > ?)
      `).run(coupon.id, String(guildId), now);
      if (!changed.changes) throw new UserError('That promo code was just used up or expired. Please try again without it.');
    }

    const result = db().prepare(`
      INSERT INTO store_orders (
        guild_id, order_code, product_id, product_name, sku, unit_price_minor, quantity, currency,
        subtotal_minor, discount_minor, total_minor, coupon_id, coupon_code, buyer_id,
        status, inventory_state, buyer_note, created_at, updated_at
      ) VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', 'reserved', ?, ?, ?)
    `).run(
      String(guildId), product.id, product.name, product.sku, product.price_minor, qty, product.currency,
      subtotal, discount, total, coupon?.id || null, coupon?.code || null, String(buyerId),
      String(buyerNote || '').slice(0, 900) || null, now, now,
    );
    const orderId = Number(result.lastInsertRowid);
    const orderCode = commerce.makeOrderCode(orderId);
    db().prepare('UPDATE store_orders SET order_code = ? WHERE id = ?').run(orderCode, orderId);
    db().prepare(`
      INSERT INTO store_order_events (guild_id, order_id, actor_id, event_type, to_status, note, created_at)
      VALUES (?, ?, ?, 'order_requested', 'requested', ?, ?)
    `).run(String(guildId), orderId, String(buyerId), 'Buyer requested product; stock reserved pending staff review.', now);
    return db().prepare('SELECT * FROM store_orders WHERE id = ?').get(orderId);
  });
}

function cancelUnlinkedOrder(orderId, reason, { force = false } = {}) {
  return transaction(() => {
    const order = db().prepare('SELECT * FROM store_orders WHERE id = ?').get(Number(orderId));
    if (!order || (order.ticket_id && !force)) return;
    if (order.inventory_state === 'reserved') {
      db().prepare('UPDATE store_products SET stock_reserved = MAX(0, stock_reserved - ?), updated_at = ? WHERE guild_id = ? AND id = ?')
        .run(order.quantity, Date.now(), order.guild_id, order.product_id);
      if (order.coupon_id) db().prepare('UPDATE store_coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?').run(order.coupon_id);
    }
    db().prepare(`UPDATE store_orders SET status = 'cancelled', inventory_state = 'released', ticket_id = NULL, channel_id = NULL, staff_note = ?, updated_at = ? WHERE id = ?`)
      .run(String(reason || 'Ticket creation failed').slice(0, 900), Date.now(), order.id);
    db().prepare(`INSERT INTO store_order_events (guild_id, order_id, event_type, from_status, to_status, note, created_at) VALUES (?, ?, 'order_creation_failed', 'requested', 'cancelled', ?, ?)`)
      .run(order.guild_id, order.id, String(reason || 'Ticket creation failed').slice(0, 900), Date.now());
  });
}

function getOrder(guildId, orderCode) {
  const code = String(orderCode || '').trim().toUpperCase();
  if (!/^ERB-\d{6,10}$/.test(code)) return null;
  return db().prepare('SELECT * FROM store_orders WHERE guild_id = ? AND order_code = ?').get(String(guildId), code) || null;
}

function listOrders(guildId, status = 'all', limit = 12) {
  const safeStatus = Object.prototype.hasOwnProperty.call(ORDER_STATUSES, status) ? status : 'all';
  return db().prepare(`
    SELECT * FROM store_orders WHERE guild_id = ? AND (? = 'all' OR status = ?)
    ORDER BY created_at DESC LIMIT ?
  `).all(String(guildId), safeStatus, safeStatus, Math.max(1, Math.min(25, Number(limit) || 12)));
}

function orderEvents(guildId, orderId) {
  return db().prepare('SELECT * FROM store_order_events WHERE guild_id = ? AND order_id = ? ORDER BY id DESC LIMIT 12')
    .all(String(guildId), Number(orderId));
}

function updateOrderStatus({ guildId, orderCode, status, actorId, note, paymentReference }) {
  if (!Object.prototype.hasOwnProperty.call(ORDER_STATUSES, status)) throw new UserError('Choose a valid order status.');
  return transaction(() => {
    const order = getOrder(guildId, orderCode);
    if (!order) throw new UserError('That order could not be found. Check the order code and try again.');
    if (!commerce.canTransition(order.status, status)) {
      throw new UserError(`An order cannot move from **${ORDER_STATUSES[order.status] || order.status}** to **${ORDER_STATUSES[status]}**. Check the current order status first.`);
    }
    const now = Date.now();
    let inventoryState = order.inventory_state;
    if (status === 'paid' && inventoryState === 'reserved') {
      const product = order.product_id ? getProduct(guildId, order.product_id) : null;
      if (product && Number(product.stock_on_hand) !== -1 && Number(product.stock_on_hand) < Number(order.quantity)) {
        throw new UserError('The remaining stock no longer covers this reserved order. Correct stock before confirming payment.');
      }
      if (product && Number(product.stock_on_hand) !== -1) {
        db().prepare('UPDATE store_products SET stock_on_hand = stock_on_hand - ?, stock_reserved = MAX(0, stock_reserved - ?), updated_at = ? WHERE id = ? AND guild_id = ?')
          .run(order.quantity, order.quantity, now, product.id, String(guildId));
      } else if (product) {
        db().prepare('UPDATE store_products SET stock_reserved = MAX(0, stock_reserved - ?), updated_at = ? WHERE id = ? AND guild_id = ?')
          .run(order.quantity, now, product.id, String(guildId));
      }
      inventoryState = 'committed';
    }
    if (status === 'cancelled' && inventoryState === 'reserved') {
      if (order.product_id) db().prepare('UPDATE store_products SET stock_reserved = MAX(0, stock_reserved - ?), updated_at = ? WHERE id = ? AND guild_id = ?')
        .run(order.quantity, now, order.product_id, String(guildId));
      if (order.coupon_id) db().prepare('UPDATE store_coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?').run(order.coupon_id);
      inventoryState = 'released';
    }
    if (status === 'refunded' && inventoryState === 'reserved') {
      if (order.product_id) db().prepare('UPDATE store_products SET stock_reserved = MAX(0, stock_reserved - ?), updated_at = ? WHERE id = ? AND guild_id = ?')
        .run(order.quantity, now, order.product_id, String(guildId));
      inventoryState = 'released';
    }
    const paymentRef = paymentReference !== undefined && paymentReference !== null
      ? String(paymentReference).trim().slice(0, 160) || null : order.payment_reference;
    const staffNote = note !== undefined && note !== null
      ? String(note).trim().slice(0, 900) || order.staff_note : order.staff_note;
    db().prepare(`
      UPDATE store_orders SET status = ?, inventory_state = ?, payment_reference = ?, staff_note = ?,
        paid_at = CASE WHEN ? = 'paid' THEN ? ELSE paid_at END,
        completed_at = CASE WHEN ? = 'completed' THEN ? ELSE completed_at END,
        updated_at = ? WHERE id = ? AND guild_id = ?
    `).run(status, inventoryState, paymentRef, staffNote, status, now, status, now, now, order.id, String(guildId));
    db().prepare(`
      INSERT INTO store_order_events (guild_id, order_id, actor_id, event_type, from_status, to_status, note, created_at)
      VALUES (?, ?, ?, 'status_changed', ?, ?, ?, ?)
    `).run(String(guildId), order.id, String(actorId || ''), order.status, status, staffNote || paymentRef || null, now);
    return db().prepare('SELECT * FROM store_orders WHERE id = ?').get(order.id);
  });
}

function dashboard(guildId) {
  const stats = db().prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN status IN ('requested','awaiting_payment') THEN 1 ELSE 0 END) AS needs_action,
      SUM(CASE WHEN status IN ('paid','processing','ready') THEN 1 ELSE 0 END) AS fulfilling,
      SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
    FROM store_orders WHERE guild_id = ?
  `).get(String(guildId));
  const grossByCurrency = db().prepare(`
    SELECT currency, SUM(total_minor) AS amount_minor
    FROM store_orders
    WHERE guild_id = ? AND status IN ('paid','processing','ready','completed') AND paid_at >= ?
    GROUP BY currency ORDER BY currency
  `).all(String(guildId), Date.now() - 30 * 86_400_000);
  const productSummary = summary(guildId);
  const lowStock = db().prepare(`
    SELECT sku, name, stock_on_hand, stock_reserved FROM store_products
    WHERE guild_id = ? AND active = 1 AND stock_on_hand != -1 AND stock_on_hand - stock_reserved <= 3
    ORDER BY stock_on_hand - stock_reserved ASC, name LIMIT 6
  `).all(String(guildId));
  return { ...stats, ...productSummary, lowStock, grossByCurrency };
}

function cardForProduct(product) {
  const available = commerce.stockLabel(product);
  const category = escapeMarkdown(String(product.category || 'General'));
  const description = escapeMarkdown(String(product.description || '').slice(0, 700));
  const price = commerce.formatMoney(product.price_minor, product.currency);
  const stock = Number(product.stock_on_hand) === -1 ? 'Unlimited stock' : `${commerce.availableStock(product)} available`;
  return ui.message([
    ui.card({
      eyebrow: `STORE / ${category}`,
      title: product.name,
      description,
      sections: [
        { title: 'PRICE', body: `**${price}**` },
        { title: 'AVAILABILITY', body: stock },
        { title: 'PRODUCT DETAILS', body: `SKU: \`${product.sku}\`\n${available}` },
      ],
      controls: [ui.actionRow(
        ui.button(interactions.cid('store', 'request', product.id), 'Request this product', 3),
        ui.button(interactions.cid('store', 'browse'), 'Back to catalog', 2),
      )],
      bannerUrl: product.image_url || '',
      accent: ui.COLORS.silver,
      footer: 'EREBUS / OFFICIAL PRODUCT LISTING',
    }),
  ], { ephemeral: true });
}

async function showCatalog(interaction, guildId, ephemeral = true) {
  const rows = products(guildId);
  const available = rows.filter((product) => commerce.availableStock(product) > 0);
  if (!rows.length) {
    return interaction.reply(ui.message([ui.card({
      eyebrow: 'EREBUS / STORE', title: 'The catalog is being prepared',
      description: 'There are no active listings at the moment. Please check back soon or contact the team through the support panel.',
      accent: ui.COLORS.silver,
    })], { ephemeral }));
  }
  const options = available.slice(0, 25).map((product) => ({
    label: `${product.name.slice(0, 70)} · ${commerce.formatMoney(product.price_minor, product.currency)}`.slice(0, 100),
    value: String(product.id),
    description: `${product.sku} · ${commerce.stockLabel(product)}`.slice(0, 100),
  }));
  const catalogCard = ui.card({
    eyebrow: 'EREBUS / PRODUCT CATALOG',
    title: 'Find what you need',
    description: 'Browse current listings, review the details and request an order. Every request opens a private order ticket with the team.',
    sections: [
      { title: 'LIVE LISTINGS', body: `${rows.length} active product${rows.length === 1 ? '' : 's'} · ${available.length} currently available${rows.length > 25 ? ` · showing up to 25 selectable listings` : ''}` },
      { title: 'ORDER SECURITY', body: 'Payment is confirmed by staff after checking the approved payment provider. Never share card numbers, passwords or full banking details in Discord.' },
    ],
    accent: ui.COLORS.silver,
    footer: 'EREBUS / CUSTOMER CATALOG',
  });
  const message = ui.message([
    catalogCard,
    ...(options.length ? [ui.actionRow(ui.select(interactions.cid('store', 'pick'), 'Choose a product', options))] : []),
  ], { ephemeral });
  return interaction.reply(message);
}

function checkoutModal(product) {
  const quantity = new TextInputBuilder()
    .setCustomId('quantity').setLabel('Quantity').setStyle(TextInputStyle.Short)
    .setPlaceholder('1').setValue('1').setMaxLength(2).setRequired(true);
  const promo = new TextInputBuilder()
    .setCustomId('promo').setLabel('Promo code (optional)').setStyle(TextInputStyle.Short)
    .setPlaceholder('Leave blank if you do not have one').setMaxLength(20).setRequired(false);
  const note = new TextInputBuilder()
    .setCustomId('note').setLabel('Anything the seller should know?').setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Optional delivery notes or product questions').setMaxLength(700).setRequired(false);
  return new ModalBuilder()
    .setCustomId(interactions.cid('store', 'checkout', product.id))
    .setTitle(`Request ${String(product.name).slice(0, 35)}`)
    .addComponents(new ActionRowBuilder().addComponents(quantity), new ActionRowBuilder().addComponents(promo), new ActionRowBuilder().addComponents(note));
}

function orderCard(order, { privateCard = true } = {}) {
  const total = commerce.formatMoney(order.total_minor, order.currency);
  const subtotal = commerce.formatMoney(order.subtotal_minor, order.currency);
  const discount = Number(order.discount_minor) ? commerce.formatMoney(order.discount_minor, order.currency) : '—';
  const sections = [
    { title: 'ORDER SUMMARY', body: `**${order.product_name}**\nSKU: \`${order.sku}\` · Quantity: **${order.quantity}**\nSubtotal: ${subtotal}\nDiscount: ${discount}\n**Total: ${total}**` },
    { title: 'ORDER STATUS', body: `**${ORDER_STATUSES[order.status] || order.status}**\nReference: \`${order.order_code}\`` },
  ];
  if (order.coupon_code) sections.push({ title: 'PROMOTION', body: `Code applied: \`${order.coupon_code}\`` });
  if (order.payment_reference) sections.push({ title: 'PAYMENT REFERENCE', body: `\`${escapeMarkdown(order.payment_reference)}\`` });
  if (order.buyer_note) sections.push({ title: 'CUSTOMER NOTES', body: escapeMarkdown(order.buyer_note) });
  if (order.staff_note) sections.push({ title: 'TEAM UPDATE', body: escapeMarkdown(order.staff_note) });
  const timeline = orderEvents(order.guild_id, order.id).slice(0, 5);
  if (timeline.length) {
    sections.push({ title: 'ORDER TIMELINE', body: timeline.map((event) => {
      const label = String(event.event_type || '').replace(/_/g, ' ');
      return `• ${label} · <t:${Math.floor(event.created_at / 1000)}:R>`;
    }).join('\n') });
  }
  const instructions = setting(order.guild_id, 'purchase.payment_instructions', 'The team will share the approved payment method in this ticket.');
  const paymentUrl = String(setting(order.guild_id, 'purchase.payment_url', '') || '').trim();
  const controls = paymentUrl && ['requested', 'awaiting_payment'].includes(order.status)
    ? [ui.actionRow(ui.linkButton(paymentUrl, 'Open secure payment page'))] : [];
  sections.push({ title: 'NEXT STEP', body: String(instructions).slice(0, 500) });
  return ui.message([ui.card({
    eyebrow: 'EREBUS / ORDER DESK', title: `Order ${order.order_code}`,
    description: 'Your request is recorded. Keep all order details and updates inside this private ticket so the team can assist you.',
    sections, controls, accent: order.status === 'completed' ? ui.COLORS.green : ui.COLORS.silver,
    footer: 'EREBUS / ORDER RECORD · KEEP THIS REFERENCE',
  })], { ephemeral: privateCard });
}

async function openOrderTicket({ interaction, client, order }) {
  if (tickets.findOpenFor(interaction.guildId, interaction.user.id).length) {
    cancelUnlinkedOrder(order.id, 'Customer already had an open ticket; order request was not duplicated.');
    throw new UserError('You already have an open support ticket. Please continue there and ask the team to attach this product request.');
  }
  const details = [
    `**Order reference:** ${order.order_code}`,
    `**Product:** ${order.product_name} (\`${order.sku}\`)`,
    `**Quantity:** ${order.quantity}`,
    `**Subtotal:** ${commerce.formatMoney(order.subtotal_minor, order.currency)}`,
    `**Discount:** ${commerce.formatMoney(order.discount_minor, order.currency)}`,
    `**Total:** ${commerce.formatMoney(order.total_minor, order.currency)}`,
    order.coupon_code ? `**Promo code:** ${order.coupon_code}` : '',
    order.buyer_note ? `**Customer notes:** ${order.buyer_note}` : '',
    '',
    'Payment must be verified by staff through the configured provider before the order is marked paid.',
  ].filter(Boolean).join('\n');
  try {
    await tickets.open({
      client,
      guild: interaction.guild,
      member: interaction.member,
      category: 'purchase',
      subject: `Order ${order.order_code} · ${order.product_name}`.slice(0, 80),
      details,
      onCreated: async ({ ticket, channel }) => {
        const pendingCard = db().prepare('SELECT * FROM store_orders WHERE id = ?').get(order.id);
        await channel.send(orderCard(pendingCard, { privateCard: false }));
        db().prepare('UPDATE store_orders SET ticket_id = ?, channel_id = ?, updated_at = ? WHERE id = ?')
          .run(ticket.id, channel.id, Date.now(), order.id);
        db().prepare(`INSERT INTO store_order_events (guild_id, order_id, actor_id, event_type, to_status, note, created_at) VALUES (?, ?, ?, 'ticket_created', 'requested', ?, ?)`)
          .run(order.guild_id, order.id, interaction.user.id, `Linked to private ticket #${ticket.id}`, Date.now());
      },
      reply: (payload) => interactions.respond(interaction, { ...payload, ephemeral: true }),
    });
    const linked = db().prepare('SELECT * FROM store_orders WHERE id = ?').get(order.id);
    if (!linked?.ticket_id || !linked?.channel_id) {
      cancelUnlinkedOrder(order.id, 'The ticket service did not confirm a new ticket.');
      throw new UserError('The order was saved, but I could not verify a new private purchase ticket. Stock was released; please try again or contact staff.');
    }
    await audit.emit(client, {
      guildId: order.guild_id, kind: 'order', actorId: interaction.user.id,
      targetId: order.order_code, channelId: linked.channel_id,
      detail: { orderCode: order.order_code, totalMinor: order.total_minor, currency: order.currency, ticketId: linked.ticket_id },
      embed: embeds.log({ title: 'New product order request', description: `${order.order_code} · ${order.product_name} × ${order.quantity} · ${commerce.formatMoney(order.total_minor, order.currency)}` }),
    }).catch((error) => logger.warn(`Order ${order.order_code} was created but its audit mirror failed`, error));
  } catch (error) {
    cancelUnlinkedOrder(order.id, error?.message || 'Could not create the private order ticket.', { force: true });
    throw error;
  }
}

async function handleCheckout({ interaction, client, productId }) {
  if (String(setting(interaction.guildId, 'purchase.status', 'temporarily_down')) !== 'available') {
    throw new UserError('The storefront was paused before this request completed. No stock was reserved.');
  }
  const quantityRaw = interaction.fields.getTextInputValue('quantity').trim();
  if (!/^\d{1,2}$/.test(quantityRaw)) throw new UserError(`Enter a whole-number quantity from 1 to ${MAX_QUANTITY}.`);
  const quantity = Number(quantityRaw);
  const coupon = interaction.fields.getTextInputValue('promo')?.trim() || '';
  const note = interaction.fields.getTextInputValue('note')?.trim() || '';
  await interaction.deferReply({ ephemeral: true });
  const order = reserveOrder({ guildId: interaction.guildId, buyerId: interaction.user.id, productId, quantity, couponCode: coupon, buyerNote: note });
  await openOrderTicket({ interaction, client, order });
}

/** One plain-language line per order status so buyer DMs never read like raw database state. */
const BUYER_STATUS_LINES = Object.freeze({
  awaiting_payment: 'Your order is awaiting payment. The approved payment link and instructions are in your private purchase ticket.',
  paid: 'Payment was confirmed. The team will start preparing your order shortly.',
  processing: 'Your order is being prepared right now.',
  ready: 'Your order is ready for delivery. The handover details are in your private ticket.',
  completed: 'Your order is complete. Thank you for your purchase.',
  cancelled: 'Your order request was cancelled and any reserved stock has been released.',
  refunded: 'This order was refunded. If anything still looks wrong on your end, contact the team.',
});

/**
 * Deliver a status change to the buyer by DM. The ticket card remains the
 * primary record; the DM covers buyers whose ticket was already closed, and a
 * completed order doubles as a quiet invitation to leave a public review.
 */
async function notifyBuyer(client, order) {
  if (!order?.buyer_id || !BUYER_STATUS_LINES[order.status]) return { ok: false, reason: 'not-notifyable' };
  const user = await client.users.fetch(String(order.buyer_id)).catch(() => null);
  if (!user) return { ok: false, reason: 'user-unavailable' };
  const fields = [
    { name: 'What changed', value: BUYER_STATUS_LINES[order.status] },
    { name: 'Order', value: `**${order.order_code}** · ${escapeMarkdown(order.product_name)} × ${order.quantity}\nTotal: **${commerce.formatMoney(order.total_minor, order.currency)}**` },
  ];
  if (order.staff_note) fields.push({ name: 'Team update', value: escapeMarkdown(order.staff_note).slice(0, 1000) });
  if (order.status === 'completed') {
    const vouchChannelId = setting(order.guild_id, 'channels.vouches', null);
    if (vouchChannelId) fields.push({ name: 'Enjoyed it?', value: `If you have a moment, share your experience in <#${vouchChannelId}>. Honest reviews keep the team accountable.` });
  }
  try {
    const message = await user.send({
      embeds: [embeds.info({
        section: 'EREBUS / ORDER DESK',
        title: `Order ${order.order_code} update`,
        fields,
        footerNote: 'KEEP YOUR ORDER REFERENCE · STAFF VERIFY PAYMENT IN THE TICKET',
      })],
      allowedMentions: { parse: [] },
    });
    return { ok: true, message };
  } catch (error) {
    logger.info(`Buyer DM for order ${order.order_code} could not be delivered: ${error.message}`);
    return { ok: false, reason: 'dm-disabled' };
  }
}

async function updateOrder({ client, guild, order, status, actorId, note, paymentReference }) {
  const updated = updateOrderStatus({ guildId: guild.id, orderCode: order.order_code, status, actorId, note, paymentReference });
  if (updated.channel_id) {
    const channel = await guild.channels.fetch(String(updated.channel_id)).catch(() => null);
    if (channel?.isTextBased?.()) {
      await channel.send(orderCard(updated, { privateCard: false })).catch((error) => {
        logger.warn(`Order ${updated.order_code} updated but ticket status card could not be sent`, error);
      });
    }
  }
  await notifyBuyer(client, updated).catch((error) => {
    logger.warn(`Buyer notification for order ${updated.order_code} failed unexpectedly`, error);
  });
  await audit.emit(client, {
    guildId: guild.id, kind: 'order', actorId, targetId: updated.order_code,
    channelId: updated.channel_id,
    detail: { orderCode: updated.order_code, status: updated.status, totalMinor: updated.total_minor, currency: updated.currency },
    embed: embeds.log({ title: 'Order status changed', description: `${updated.order_code} is now ${ORDER_STATUSES[updated.status]}.` }),
  });
  return updated;
}

mod.button('store', 'browse', async ({ interaction }) => {
  if (!interaction.guild) throw new UserError('The catalog is only available in the server.');
  if (String(setting(interaction.guildId, 'purchase.status', 'temporarily_down')) !== 'available') {
    throw new UserError('The storefront is not accepting new requests right now. Please check the purchase panel for the latest status.');
  }
  return showCatalog(interaction, interaction.guildId, true);
});

mod.select('store', 'pick', async ({ interaction }) => {
  if (!interaction.guild) throw new UserError('The catalog is only available in the server.');
  const product = getProduct(interaction.guildId, interaction.values[0]);
  if (!product || !product.active) throw new UserError('That listing is no longer available. Reopen the catalog to see current products.');
  if (commerce.availableStock(product) <= 0) throw new UserError('That product is currently out of stock.');
  return interaction.reply(cardForProduct(product));
});

mod.button('store', 'request', async ({ interaction, args }) => {
  if (!interaction.guild) throw new UserError('Orders can only be requested inside the server.');
  if (String(setting(interaction.guildId, 'purchase.status', 'temporarily_down')) !== 'available') {
    throw new UserError('The storefront is not accepting new requests right now.');
  }
  const product = getProduct(interaction.guildId, args[0]);
  if (!product || !product.active || commerce.availableStock(product) <= 0) throw new UserError('That product is no longer available. Refresh the catalog.');
  return interaction.showModal(checkoutModal(product));
});

mod.modal('store', 'checkout', async ({ interaction, client, args }) => {
  if (!interaction.guild) throw new UserError('Orders can only be requested inside the server.');
  await handleCheckout({ interaction, client, productId: args[0] });
});

mod.button('store', 'staffOrders', async ({ interaction }) => {
  requireLevel(interaction.member, 'staff', undefined, interaction.guild);
  const rows = listOrders(interaction.guildId, 'all', 12);
  const description = rows.length
    ? rows.map((order) => `**${order.order_code}** · ${escapeMarkdown(order.product_name)} × ${order.quantity}
${commerce.formatMoney(order.total_minor, order.currency)} · **${ORDER_STATUSES[order.status]}** · <@${order.buyer_id}>${order.channel_id ? ` · <#${order.channel_id}>` : ''}`).join('\n\n')
    : 'No customer orders have been requested yet. Product requests will appear here after a buyer uses the public catalog.';
  return interaction.reply(ui.message([ui.card({
    eyebrow: 'EREBUS / STAFF COMMERCE',
    title: 'Order queue',
    description: 'Recent customer requests across the storefront. Use `/purchase order-update` to move an order through payment, fulfilment and completion.',
    sections: [{ title: 'RECENT ORDERS', body: description }],
    accent: ui.COLORS.silver,
    footer: 'PRIVATE STAFF VIEW / ORDER RECORDS',
  })], { ephemeral: true }));
});

module.exports = {
  ORDER_STATUSES,
  STATUS_CHOICES,
  products,
  getProduct,
  summary,
  addProduct,
  editProduct,
  archiveProduct,
  setStock,
  createCoupon,
  disableCoupon,
  listOrders,
  getOrder,
  orderEvents,
  dashboard,
  updateOrderStatus,
  updateOrder,
  showCatalog,
  orderCard,
  notifyBuyer,
};

module.exports.manifest = mod.manifest;
