'use strict';

module.exports = {
  id: '018_seller_commerce',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS store_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        sku TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'General',
        price_minor INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        stock_on_hand INTEGER NOT NULL DEFAULT -1,
        stock_reserved INTEGER NOT NULL DEFAULT 0,
        image_url TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (guild_id, sku)
      );
      CREATE INDEX IF NOT EXISTS idx_store_products_guild_active
        ON store_products (guild_id, active, category, name);

      CREATE TABLE IF NOT EXISTS store_coupons (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        code TEXT NOT NULL,
        percent_off INTEGER NOT NULL,
        max_uses INTEGER NOT NULL DEFAULT 0,
        used_count INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER,
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE (guild_id, code)
      );
      CREATE INDEX IF NOT EXISTS idx_store_coupons_guild_active
        ON store_coupons (guild_id, active, code);

      CREATE TABLE IF NOT EXISTS store_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        order_code TEXT NOT NULL,
        product_id INTEGER,
        product_name TEXT NOT NULL,
        sku TEXT NOT NULL,
        unit_price_minor INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        currency TEXT NOT NULL,
        subtotal_minor INTEGER NOT NULL,
        discount_minor INTEGER NOT NULL DEFAULT 0,
        total_minor INTEGER NOT NULL,
        coupon_id INTEGER,
        coupon_code TEXT,
        buyer_id TEXT NOT NULL,
        ticket_id INTEGER,
        channel_id TEXT,
        status TEXT NOT NULL DEFAULT 'requested',
        inventory_state TEXT NOT NULL DEFAULT 'reserved',
        payment_reference TEXT,
        staff_note TEXT,
        buyer_note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        paid_at INTEGER,
        completed_at INTEGER,
        UNIQUE (guild_id, order_code)
      );
      CREATE INDEX IF NOT EXISTS idx_store_orders_guild_status
        ON store_orders (guild_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_store_orders_buyer
        ON store_orders (guild_id, buyer_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_store_orders_ticket
        ON store_orders (guild_id, channel_id);

      CREATE TABLE IF NOT EXISTS store_order_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        order_id INTEGER NOT NULL REFERENCES store_orders (id) ON DELETE CASCADE,
        actor_id TEXT,
        event_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        note TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_store_order_events_order
        ON store_order_events (guild_id, order_id, created_at DESC);
    `);
  },
};
