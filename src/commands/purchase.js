'use strict';

const { ChannelType, SlashCommandBuilder } = require('discord.js');
const { guard } = require('./shared');
const { UserError, setSetting, requireLevel } = require('../services/permissions');
const panels = require('../services/panels');
const embeds = require('../services/embeds');
const ui = require('../services/components');
const { respond } = require('../core/interactions');
const STATES = require('../systems/panels/content').PURCHASE_STATES;
const store = require('../systems/storefront');
const commerce = require('../utils/commerce');
const STATE_CHOICES = Object.entries(STATES).map(([value, item]) => ({ name: item.label, value }));
const ORDER_CHOICES = Object.entries(store.ORDER_STATUSES).map(([value, name]) => ({ name, value }));

function productLine(product) {
  const stock = commerce.stockLabel(product);
  return `**#${product.id} · ${product.name}**  ·  \`${product.sku}\`\n${commerce.formatMoney(product.price_minor, product.currency)} · ${stock}${product.active ? '' : ' · archived'}`;
}

function orderLine(order) {
  return `**${order.order_code}** · ${order.product_name} × ${order.quantity}\n${commerce.formatMoney(order.total_minor, order.currency)} · **${store.ORDER_STATUSES[order.status] || order.status}** · <@${order.buyer_id}>`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('purchase')
    .setDescription('Manage the EREBUS storefront, catalog, stock and customer orders')
    .addSubcommand((sub) => sub.setName('publish').setDescription('Publish the storefront panel in an existing channel').addChannelOption((option) => option.setName('channel').setDescription('Public storefront channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand((sub) => sub.setName('status').setDescription('Set whether new purchase requests are open').addStringOption((option) => option.setName('state').setDescription('Current store status').setRequired(true).addChoices(...STATE_CHOICES)).addStringOption((option) => option.setName('message').setDescription('Optional customer-facing status message').setMaxLength(700)))
    .addSubcommand((sub) => sub.setName('configure').setDescription('Set the storefront description and external store URL').addStringOption((option) => option.setName('description').setDescription('Customer-facing store description').setRequired(true).setMaxLength(800)).addStringOption((option) => option.setName('url').setDescription('Optional HTTPS website or checkout link').setMaxLength(512)))
    .addSubcommand((sub) => sub.setName('preview').setDescription('Preview the public storefront panel privately'))
    .addSubcommand((sub) => sub.setName('catalog').setDescription('Browse the active product catalog privately'))
    .addSubcommand((sub) => sub.setName('product-add').setDescription('Add a product to the live catalog')
      .addStringOption((option) => option.setName('name').setDescription('Product name').setRequired(true).setMaxLength(90))
      .addStringOption((option) => option.setName('sku').setDescription('Unique stock keeping code').setRequired(true).setMaxLength(24))
      .addStringOption((option) => option.setName('price').setDescription('Price such as 12.99').setRequired(true).setMaxLength(16))
      .addStringOption((option) => option.setName('description').setDescription('What the customer receives').setRequired(true).setMaxLength(900))
      .addIntegerOption((option) => option.setName('stock').setDescription('-1 for unlimited, otherwise current units').setMinValue(-1).setMaxValue(1000000))
      .addStringOption((option) => option.setName('category').setDescription('Catalog category').setMaxLength(50))
      .addStringOption((option) => option.setName('currency').setDescription('Three-letter code, e.g. USD').setMaxLength(3))
      .addStringOption((option) => option.setName('image_url').setDescription('Optional HTTPS product image').setMaxLength(512)))
    .addSubcommand((sub) => sub.setName('product-edit').setDescription('Edit an existing catalog listing')
      .addIntegerOption((option) => option.setName('id').setDescription('Product ID').setRequired(true).setMinValue(1))
      .addStringOption((option) => option.setName('name').setDescription('New product name').setMaxLength(90))
      .addStringOption((option) => option.setName('price').setDescription('New price such as 12.99').setMaxLength(16))
      .addStringOption((option) => option.setName('description').setDescription('New customer-facing description').setMaxLength(900))
      .addStringOption((option) => option.setName('category').setDescription('New catalog category').setMaxLength(50))
      .addStringOption((option) => option.setName('image_url').setDescription('New HTTPS image URL; blank clears image').setMaxLength(512)))
    .addSubcommand((sub) => sub.setName('product-archive').setDescription('Hide a product without deleting order history').addIntegerOption((option) => option.setName('id').setDescription('Product ID').setRequired(true).setMinValue(1)))
    .addSubcommand((sub) => sub.setName('products').setDescription('View active and archived product listings'))
    .addSubcommand((sub) => sub.setName('stock').setDescription('Set a product stock level').addIntegerOption((option) => option.setName('id').setDescription('Product ID').setRequired(true).setMinValue(1)).addIntegerOption((option) => option.setName('quantity').setDescription('-1 for unlimited stock').setRequired(true).setMinValue(-1).setMaxValue(1000000)))
    .addSubcommand((sub) => sub.setName('orders').setDescription('View recent customer orders').addStringOption((option) => option.setName('status').setDescription('Filter by order status').addChoices({ name: 'All orders', value: 'all' }, ...ORDER_CHOICES)))
    .addSubcommand((sub) => sub.setName('order-update').setDescription('Update a customer order and its stock record')
      .addStringOption((option) => option.setName('code').setDescription('Order reference, e.g. ERB-000123').setRequired(true).setMaxLength(20))
      .addStringOption((option) => option.setName('status').setDescription('New order state').setRequired(true).addChoices(...ORDER_CHOICES))
      .addStringOption((option) => option.setName('note').setDescription('Optional update visible in the order ticket').setMaxLength(900))
      .addStringOption((option) => option.setName('payment_reference').setDescription('Non-sensitive provider transaction reference').setMaxLength(160)))
    .addSubcommand((sub) => sub.setName('track').setDescription('Check your own order or a staff-accessible order').addStringOption((option) => option.setName('code').setDescription('Order reference').setRequired(true).setMaxLength(20)))
    .addSubcommand((sub) => sub.setName('dashboard').setDescription('View sales, fulfilment and inventory health'))
    .addSubcommand((sub) => sub.setName('payment-configure').setDescription('Set customer payment link and instructions')
      .addStringOption((option) => option.setName('instructions').setDescription('Customer-facing payment and safety instructions').setMaxLength(700).setRequired(true))
      .addStringOption((option) => option.setName('url').setDescription('HTTPS link from your approved payment provider').setMaxLength(512)))
    .addSubcommand((sub) => sub.setName('policy').setDescription('Set the storefront fulfilment and refund policy').addStringOption((option) => option.setName('text').setDescription('Plain-language fulfilment, delivery and refund terms').setRequired(true).setMaxLength(900)))
    .addSubcommand((sub) => sub.setName('promo-create').setDescription('Create a percentage promo code')
      .addStringOption((option) => option.setName('code').setDescription('Promo code').setRequired(true).setMaxLength(20))
      .addIntegerOption((option) => option.setName('percent').setDescription('Discount percentage, 1–90').setRequired(true).setMinValue(1).setMaxValue(90))
      .addIntegerOption((option) => option.setName('max_uses').setDescription('Maximum uses; 0 means unlimited').setMinValue(0).setMaxValue(100000))
      .addIntegerOption((option) => option.setName('expires_hours').setDescription('Expiry in hours; omit for no expiry').setMinValue(1).setMaxValue(8760)))
    .addSubcommand((sub) => sub.setName('promo-disable').setDescription('Disable a promo code').addStringOption((option) => option.setName('code').setDescription('Promo code').setRequired(true).setMaxLength(20))),

  async execute({ interaction, client }) {
    const sub = interaction.options.getSubcommand();
    const adminOnly = ['configure', 'payment-configure', 'policy'].includes(sub);
    guard(interaction, sub === 'track' ? null : 'staff');
    if (adminOnly) requireLevel(interaction.member, 'admin', undefined, interaction.guild);
    const guildId = interaction.guildId;

    if (sub === 'status') {
      const state = interaction.options.getString('state', true);
      const message = interaction.options.getString('message');
      if (!STATES[state]) throw new UserError('Choose a supported purchase status.');
      setSetting(guildId, 'purchase.status', state);
      setSetting(guildId, 'purchase.status_message', message?.trim() || STATES[state].description);
      const result = panels.explain(await panels.syncOne(client, guildId, 'purchase', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }));
      return respond(interaction, { embeds: [embeds.success(`Purchase availability is now **${STATES[state].label}**. Storefront refresh: **${result}**.`, 'Store status updated')], ephemeral: true });
    }

    if (sub === 'configure') {
      const description = interaction.options.getString('description', true).trim();
      const url = interaction.options.getString('url')?.trim() || '';
      if (!commerce.validHttpsUrl(url)) throw new UserError('The storefront URL must use HTTPS.');
      setSetting(guildId, 'purchase.description', description);
      setSetting(guildId, 'purchase.url', url);
      const result = panels.explain(await panels.syncOne(client, guildId, 'purchase', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }));
      return respond(interaction, { embeds: [embeds.success(`Storefront information saved. Panel refresh: **${result}**.`, 'Storefront configured')], ephemeral: true });
    }

    if (sub === 'preview') {
      const payload = panels.preview('purchase', guildId);
      if (!payload) throw new UserError('The storefront panel could not be built.');
      return respond(interaction, ui.message(payload.components, { files: payload.files, ephemeral: true }));
    }

    if (sub === 'catalog') return store.showCatalog(interaction, guildId, true);

    if (sub === 'publish') {
      const channel = interaction.options.getChannel('channel', true);
      if (channel.guildId !== guildId || !channel.isTextBased?.()) throw new UserError('Choose a text channel in this server.');
      panels.bind(guildId, 'purchase', channel.id);
      const result = panels.explain(await panels.syncOne(client, guildId, 'purchase', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }));
      return respond(interaction, { embeds: [embeds.success(`Storefront target: <#${channel.id}>. Publish result: **${result}**.`, 'Storefront published')] , ephemeral: true });
    }

    if (sub === 'product-add') {
      const product = store.addProduct(guildId, {
        name: interaction.options.getString('name', true),
        sku: interaction.options.getString('sku', true),
        price: interaction.options.getString('price', true),
        description: interaction.options.getString('description', true),
        stock: interaction.options.getInteger('stock') ?? -1,
        category: interaction.options.getString('category') || 'General',
        currency: interaction.options.getString('currency') || 'USD',
        imageUrl: interaction.options.getString('image_url') || '',
      });
      await auditProduct(client, interaction, 'product_created', product);
      return respond(interaction, { embeds: [embeds.success(`**${product.name}** is now listed as product **#${product.id}** (SKU \`${product.sku}\`). Refresh the storefront with \/setup all.`, 'Product added')], ephemeral: true });
    }

    if (sub === 'product-edit') {
      const productId = interaction.options.getInteger('id', true);
      const product = store.editProduct(guildId, productId, {
        name: interaction.options.getString('name'),
        price: interaction.options.getString('price'),
        description: interaction.options.getString('description'),
        category: interaction.options.getString('category'),
        imageUrl: interaction.options.getString('image_url'),
      });
      await auditProduct(client, interaction, 'product_updated', product);
      return respond(interaction, { embeds: [embeds.success(`Updated **${product.name}**. The customer catalog now reflects the saved product details when reopened.`, 'Product updated')], ephemeral: true });
    }

    if (sub === 'product-archive') {
      const product = store.archiveProduct(guildId, interaction.options.getInteger('id', true));
      await auditProduct(client, interaction, 'product_archived', product);
      return respond(interaction, { embeds: [embeds.success(`**${product.name}** has been hidden from new orders. Existing order history remains intact.`, 'Product archived')], ephemeral: true });
    }

    if (sub === 'products') {
      const rows = store.products(guildId, { includeInactive: true });
      const description = rows.length ? rows.slice(0, 20).map(productLine).join('\n\n') : 'No products have been added yet. Use `/purchase product-add` to create the first listing.';
      return respond(interaction, { embeds: [embeds.info({ section: 'EREBUS / PRODUCT CATALOG', title: 'Store inventory', description, footerNote: `${rows.length} listing(s) · Archived products remain in order history` })], ephemeral: true });
    }

    if (sub === 'stock') {
      const product = store.setStock(guildId, interaction.options.getInteger('id', true), interaction.options.getInteger('quantity', true));
      await auditProduct(client, interaction, 'stock_adjusted', product);
      return respond(interaction, { embeds: [embeds.success(`**${product.name}** stock is now ${commerce.stockLabel(product)}.`, 'Inventory updated')], ephemeral: true });
    }

    if (sub === 'orders') {
      const status = interaction.options.getString('status') || 'all';
      const rows = store.listOrders(guildId, status, 15);
      const description = rows.length ? rows.map(orderLine).join('\n\n') : 'No orders match that filter.';
      return respond(interaction, { embeds: [embeds.info({ section: 'EREBUS / ORDER DESK', title: 'Customer orders', description, footerNote: `Filter: ${store.ORDER_STATUSES[status] || 'All orders'} · Showing up to 15` })], ephemeral: true });
    }

    if (sub === 'order-update') {
      const code = interaction.options.getString('code', true).trim().toUpperCase();
      const order = store.getOrder(guildId, code);
      if (!order) throw new UserError('That order could not be found. Check its reference.');
      const updated = await store.updateOrder({
        client, guild: interaction.guild, order,
        status: interaction.options.getString('status', true),
        actorId: interaction.user.id,
        note: interaction.options.getString('note'),
        paymentReference: interaction.options.getString('payment_reference'),
      });
      return respond(interaction, { embeds: [embeds.success(`Order **${updated.order_code}** is now **${store.ORDER_STATUSES[updated.status]}**. The stock ledger and ticket update were handled.`, 'Order updated')], ephemeral: true });
    }

    if (sub === 'track') {
      const order = store.getOrder(guildId, interaction.options.getString('code', true));
      if (!order) throw new UserError('That order could not be found. Check the reference and try again.');
      const isStaff = require('../services/permissions').levelOf(interaction.member, interaction.guild) >= require('../services/permissions').LEVELS.staff;
      if (order.buyer_id !== interaction.user.id && !isStaff) throw new UserError('You can only view your own order.');
      return respond(interaction, store.orderCard(order, { privateCard: true }));
    }

    if (sub === 'dashboard') {
      const metrics = store.dashboard(guildId);
      const lowStock = metrics.lowStock.length
        ? metrics.lowStock.map((row) => `• **${row.name}** (\`${row.sku}\`) · ${Math.max(0, row.stock_on_hand - row.stock_reserved)} available`).join('\n')
        : 'No low-stock alerts.';
      const description = [
        `Orders needing action: **${metrics.needs_action || 0}**`,
        `Orders in fulfilment: **${metrics.fulfilling || 0}**`,
        `Completed orders: **${metrics.completed || 0}**`,
        `Cancelled orders: **${metrics.cancelled || 0}**`,
        `Gross order value, last 30 days: **${metrics.grossByCurrency.length ? metrics.grossByCurrency.map((row) => commerce.formatMoney(row.amount_minor, row.currency)).join(' · ') : 'No paid orders yet'}**`,
        `Active products: **${metrics.activeProducts}**`,
        `Low-stock listings: **${metrics.lowStockProducts}**`,
        '',
        '**INVENTORY WATCH**', lowStock,
      ].join('\n');
      return respond(interaction, { embeds: [embeds.info({ section: 'EREBUS / SELLER OPERATIONS', title: 'Store dashboard', description, footerNote: `${metrics.total || 0} recorded orders · Inventory reservations are excluded from available stock` })], ephemeral: true });
    }

    if (sub === 'payment-configure') {
      const url = interaction.options.getString('url')?.trim() || '';
      const instructions = interaction.options.getString('instructions', true).trim();
      if (!commerce.validHttpsUrl(url)) throw new UserError('Payment links must use HTTPS.');
      const requestsSensitiveData = /\b(send|share|provide|enter|dm|post|submit|upload)\b.{0,48}\b(card number|cvv|cvc|password|seed phrase|recovery phrase)\b/i.test(instructions)
        || /\b(card number|cvv|cvc|password|seed phrase|recovery phrase)\b.{0,48}\b(send|share|provide|dm|post|submit|upload)\b/i.test(instructions);
      if (requestsSensitiveData) {
        throw new UserError('Do not ask customers to send card numbers, security codes, passwords or recovery phrases in Discord.');
      }
      setSetting(guildId, 'purchase.payment_url', url);
      setSetting(guildId, 'purchase.payment_instructions', instructions);
      return respond(interaction, { embeds: [embeds.success('Payment instructions saved. EREBUS will display the configured provider link in private order tickets. Staff must still verify payment in the provider dashboard before marking an order paid.', 'Payment instructions updated')], ephemeral: true });
    }

    if (sub === 'policy') {
      const text = interaction.options.getString('text', true).trim();
      setSetting(guildId, 'purchase.policy_text', text);
      const result = panels.explain(await panels.syncOne(client, guildId, 'purchase', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }));
      return respond(interaction, { embeds: [embeds.success(`The customer-facing fulfilment/refund policy is saved. Storefront refresh: **${result}**.`, 'Store policy updated')], ephemeral: true });
    }

    if (sub === 'promo-create') {
      const coupon = store.createCoupon(guildId, {
        code: interaction.options.getString('code', true),
        percent: interaction.options.getInteger('percent', true),
        maxUses: interaction.options.getInteger('max_uses') ?? 0,
        hours: interaction.options.getInteger('expires_hours') ?? 0,
        actorId: interaction.user.id,
      });
      return respond(interaction, { embeds: [embeds.success(`Promo **${coupon.code}** gives **${coupon.percent_off}%** off. ${coupon.max_uses ? `Use limit: ${coupon.max_uses}.` : 'No use limit.'} ${coupon.expires_at ? `Expires <t:${Math.floor(coupon.expires_at / 1000)}:R>.` : 'No expiry.'}`, 'Promo code created')], ephemeral: true });
    }

    if (sub === 'promo-disable') {
      store.disableCoupon(guildId, interaction.options.getString('code', true));
      return respond(interaction, { embeds: [embeds.success('The promo code can no longer be used on new requests. Existing orders are unchanged.', 'Promo disabled')], ephemeral: true });
    }

    throw new UserError('That storefront action is not available.');
  },
};

async function auditProduct(client, interaction, event, product) {
  const audit = require('../services/audit');
  await audit.emit(client, {
    guildId: interaction.guildId,
    kind: 'order',
    actorId: interaction.user.id,
    targetId: String(product.id),
    detail: { event, productId: product.id, sku: product.sku, active: product.active, stock: product.stock_on_hand, reserved: product.stock_reserved },
    embed: embeds.log({ title: 'Store inventory changed', description: `${event.replace(/_/g, ' ')} · ${product.name} (\`${product.sku}\`)` }),
  });
}
