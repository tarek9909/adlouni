-- 4. Orders, returns, redemptions, content, assistant, jobs, reporting

CREATE TABLE counters (
  name   VARCHAR(40)     NOT NULL,
  value  BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE orders (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  number                VARCHAR(16)     NOT NULL,               -- ADL-1042
  tracking_token        CHAR(24)        NOT NULL,
  idempotency_key       CHAR(36)        NOT NULL,
  customer_id           BIGINT UNSIGNED NOT NULL,
  phone                 VARCHAR(20)     NOT NULL,
  name                  VARCHAR(120)    NOT NULL,
  area_id               BIGINT UNSIGNED NOT NULL,
  address               VARCHAR(500)    NOT NULL,
  note                  VARCHAR(500)    NULL,
  subtotal_cents        INT UNSIGNED    NOT NULL,               -- after item promotions
  promo_savings_cents   INT UNSIGNED    NOT NULL DEFAULT 0,     -- shown to customer
  order_offer_id        BIGINT UNSIGNED NULL,
  order_offer_cents     INT UNSIGNED    NOT NULL DEFAULT 0,
  code_id               BIGINT UNSIGNED NULL,
  code_discount_cents   INT UNSIGNED    NOT NULL DEFAULT 0,
  delivery_fee_cents    INT UNSIGNED    NOT NULL DEFAULT 0,
  total_cents           INT UNSIGNED    NOT NULL,
  status                ENUM('new','confirmed','shipped','delivered','cancelled','refused','returned')
                        NOT NULL DEFAULT 'new',
  placed_at             DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  confirmed_at          DATETIME(3)     NULL,
  shipped_at            DATETIME(3)     NULL,
  delivered_at          DATETIME(3)     NULL,
  closed_at             DATETIME(3)     NULL,                   -- cancelled, refused or returned
  courier_name          VARCHAR(120)    NULL,
  courier_note          VARCHAR(255)    NULL,
  exchange_of_order_id  BIGINT UNSIGNED NULL,
  created_at            DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at            DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_number (number),
  UNIQUE KEY uq_orders_tracking (tracking_token),
  UNIQUE KEY uq_orders_idempotency (idempotency_key),
  KEY ix_orders_status_placed (status, placed_at, id),
  KEY ix_orders_placed (placed_at),
  KEY ix_orders_delivered (delivered_at),
  KEY ix_orders_customer (customer_id, placed_at),
  KEY ix_orders_phone (phone),
  KEY ix_orders_area (area_id),
  KEY ix_orders_offer (order_offer_id),
  KEY ix_orders_code (code_id),
  KEY ix_orders_exchange (exchange_of_order_id),
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id)          REFERENCES customers (id),
  CONSTRAINT fk_orders_area     FOREIGN KEY (area_id)              REFERENCES delivery_areas (id),
  CONSTRAINT fk_orders_offer    FOREIGN KEY (order_offer_id)       REFERENCES promotions (id),
  CONSTRAINT fk_orders_code     FOREIGN KEY (code_id)              REFERENCES promo_codes (id),
  CONSTRAINT fk_orders_exchange FOREIGN KEY (exchange_of_order_id) REFERENCES orders (id),
  CONSTRAINT ck_orders_total CHECK (total_cents + order_offer_cents + code_discount_cents
                                    = subtotal_cents + delivery_fee_cents),
  CONSTRAINT ck_orders_phone CHECK (REGEXP_LIKE(phone, '^\\+[1-9][0-9]{6,14}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE order_items (
  id                    BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  order_id              BIGINT UNSIGNED   NOT NULL,
  product_id            BIGINT UNSIGNED   NOT NULL,
  colour_id             BIGINT UNSIGNED   NULL,
  size_id               BIGINT UNSIGNED   NOT NULL,
  title_snapshot        VARCHAR(200)      NOT NULL,
  colour_snapshot       VARCHAR(60)       NOT NULL,
  size_snapshot         VARCHAR(20)       NOT NULL,
  qty                   SMALLINT UNSIGNED NOT NULL,
  unit_price_cents      INT UNSIGNED      NOT NULL,     -- paid, after promotion
  original_price_cents  INT UNSIGNED      NOT NULL,
  line_total_cents      INT UNSIGNED      NOT NULL,
  promotion_id          BIGINT UNSIGNED   NULL,
  created_at            DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_order_items_order (order_id),
  KEY ix_order_items_product (product_id, order_id),
  KEY ix_order_items_colour (colour_id),
  KEY ix_order_items_size (size_id),
  KEY ix_order_items_promotion (promotion_id),
  CONSTRAINT fk_order_items_order     FOREIGN KEY (order_id)     REFERENCES orders (id),
  CONSTRAINT fk_order_items_product   FOREIGN KEY (product_id)   REFERENCES products (id),
  CONSTRAINT fk_order_items_colour    FOREIGN KEY (colour_id)    REFERENCES colours (id) ON DELETE SET NULL,
  CONSTRAINT fk_order_items_size      FOREIGN KEY (size_id)      REFERENCES sizes (id),
  CONSTRAINT fk_order_items_promotion FOREIGN KEY (promotion_id) REFERENCES promotions (id),
  CONSTRAINT ck_order_items_qty   CHECK (qty BETWEEN 1 AND 100),
  CONSTRAINT ck_order_items_price CHECK (unit_price_cents <= original_price_cents),
  CONSTRAINT ck_order_items_total CHECK (line_total_cents = qty * unit_price_cents)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE order_status_history (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id        BIGINT UNSIGNED NOT NULL,
  from_status     ENUM('new','confirmed','shipped','delivered','cancelled','refused','returned') NULL,
  to_status       ENUM('new','confirmed','shipped','delivered','cancelled','refused','returned') NOT NULL,
  reason          VARCHAR(255)    NULL,
  actor_type      ENUM('staff','assistant','system','customer') NOT NULL,
  actor_staff_id  BIGINT UNSIGNED NULL,
  created_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_order_status_history_order (order_id, created_at),
  KEY ix_order_status_history_actor (actor_staff_id),
  CONSTRAINT fk_order_status_history_order FOREIGN KEY (order_id)       REFERENCES orders (id),
  CONSTRAINT fk_order_status_history_actor FOREIGN KEY (actor_staff_id) REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE returns (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id              BIGINT UNSIGNED NOT NULL,
  kind                  ENUM('return','exchange') NOT NULL,
  reason                VARCHAR(255)    NULL,
  replacement_order_id  BIGINT UNSIGNED NULL,
  created_by_staff_id   BIGINT UNSIGNED NULL,
  created_at            DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_returns_order (order_id),
  KEY ix_returns_replacement (replacement_order_id),
  KEY ix_returns_created_by (created_by_staff_id),
  CONSTRAINT fk_returns_order       FOREIGN KEY (order_id)             REFERENCES orders (id),
  CONSTRAINT fk_returns_replacement FOREIGN KEY (replacement_order_id) REFERENCES orders (id),
  CONSTRAINT fk_returns_created_by  FOREIGN KEY (created_by_staff_id)  REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE return_items (
  id             BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  return_id      BIGINT UNSIGNED   NOT NULL,
  order_item_id  BIGINT UNSIGNED   NOT NULL,
  qty            SMALLINT UNSIGNED NOT NULL,
  restocked      TINYINT(1)        NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_return_items_line (return_id, order_item_id),
  KEY ix_return_items_order_item (order_item_id),
  CONSTRAINT fk_return_items_return     FOREIGN KEY (return_id)     REFERENCES returns (id),
  CONSTRAINT fk_return_items_order_item FOREIGN KEY (order_item_id) REFERENCES order_items (id),
  CONSTRAINT ck_return_items_qty CHECK (qty >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE code_redemptions (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code_id     BIGINT UNSIGNED NOT NULL,
  order_id    BIGINT UNSIGNED NOT NULL,
  phone       VARCHAR(20)     NOT NULL,
  voided_at   DATETIME(3)     NULL,          -- set when the order is cancelled
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_code_redemptions_code_order (code_id, order_id),
  KEY ix_code_redemptions_code_phone (code_id, phone, voided_at),
  KEY ix_code_redemptions_order (order_id),
  CONSTRAINT fk_code_redemptions_code  FOREIGN KEY (code_id)  REFERENCES promo_codes (id),
  CONSTRAINT fk_code_redemptions_order FOREIGN KEY (order_id) REFERENCES orders (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- promo_codes and orders point at each other, so this key is added once both exist
ALTER TABLE promo_codes
  ADD CONSTRAINT fk_promo_codes_source_order FOREIGN KEY (source_order_id) REFERENCES orders (id);

CREATE TABLE home_slides (
  id            BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  image_key     VARCHAR(255)      NOT NULL,
  title         VARCHAR(160)      NOT NULL,
  text          VARCHAR(400)      NULL,
  button_text   VARCHAR(60)       NULL,
  link_url      VARCHAR(400)      NULL,
  promotion_id  BIGINT UNSIGNED   NULL,             -- shows its countdown
  starts_at     DATETIME(3)       NULL,
  ends_at       DATETIME(3)       NULL,
  sort_order    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active     TINYINT(1)        NOT NULL DEFAULT 1,
  created_at    DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_home_slides_active_order (is_active, sort_order),
  KEY ix_home_slides_promotion (promotion_id),
  CONSTRAINT fk_home_slides_promotion FOREIGN KEY (promotion_id) REFERENCES promotions (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE pages (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug           VARCHAR(80)     NOT NULL,
  title          VARCHAR(160)    NOT NULL,
  body_markdown  MEDIUMTEXT      NOT NULL,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pages_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE settings (
  `key`                VARCHAR(80)     NOT NULL,
  value_json           JSON            NOT NULL,
  updated_by_staff_id  BIGINT UNSIGNED NULL,
  updated_at           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`key`),
  KEY ix_settings_updated_by (updated_by_staff_id),
  CONSTRAINT fk_settings_updated_by FOREIGN KEY (updated_by_staff_id) REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE assistant_threads (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  staff_id    BIGINT UNSIGNED NOT NULL,
  title       VARCHAR(160)    NULL,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_assistant_threads_staff (staff_id, updated_at),
  KEY ix_assistant_threads_updated (updated_at),
  CONSTRAINT fk_assistant_threads_staff FOREIGN KEY (staff_id) REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE assistant_messages (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  thread_id     BIGINT UNSIGNED NOT NULL,
  role          ENUM('user','assistant','tool') NOT NULL,
  content_json  JSON            NOT NULL,
  tokens_in     INT UNSIGNED    NOT NULL DEFAULT 0,
  tokens_out    INT UNSIGNED    NOT NULL DEFAULT 0,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_assistant_messages_thread (thread_id, id),
  CONSTRAINT fk_assistant_messages_thread FOREIGN KEY (thread_id) REFERENCES assistant_threads (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE assistant_actions (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  thread_id           BIGINT UNSIGNED NOT NULL,
  staff_id            BIGINT UNSIGNED NOT NULL,
  tool                VARCHAR(60)     NOT NULL,
  args_json           JSON            NOT NULL,
  preview_json        JSON            NOT NULL,
  status              ENUM('proposed','confirmed','cancelled','expired','failed','undone')
                      NOT NULL DEFAULT 'proposed',
  confirm_token_hash  BINARY(32)      NOT NULL,
  expires_at          DATETIME(3)     NOT NULL,
  confirmed_at        DATETIME(3)     NULL,
  result_json         JSON            NULL,
  undo_json           JSON            NULL,
  created_at          DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_assistant_actions_thread (thread_id),
  KEY ix_assistant_actions_status_expiry (status, expires_at),
  KEY ix_assistant_actions_staff (staff_id, created_at),
  CONSTRAINT fk_assistant_actions_thread FOREIGN KEY (thread_id) REFERENCES assistant_threads (id) ON DELETE CASCADE,
  CONSTRAINT fk_assistant_actions_staff  FOREIGN KEY (staff_id)  REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ai_usage_monthly (
  month           CHAR(7)         NOT NULL,   -- 2026-12
  tokens_in       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  tokens_out      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  cost_micro_usd  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (month)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE job_locks (
  name          VARCHAR(60) NOT NULL,
  locked_until  DATETIME(3) NOT NULL,
  locked_by     VARCHAR(80) NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Reporting roll-ups: rebuilt nightly from orders, so no foreign keys
CREATE TABLE report_daily (
  day                  DATE            NOT NULL,
  orders_placed        INT UNSIGNED    NOT NULL DEFAULT 0,
  orders_delivered     INT UNSIGNED    NOT NULL DEFAULT 0,
  orders_cancelled     INT UNSIGNED    NOT NULL DEFAULT 0,
  orders_refused       INT UNSIGNED    NOT NULL DEFAULT 0,
  orders_returned      INT UNSIGNED    NOT NULL DEFAULT 0,
  gross_cents          BIGINT UNSIGNED NOT NULL DEFAULT 0,
  promo_savings_cents  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  code_discount_cents  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  delivery_fee_cents   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  net_cents            BIGINT UNSIGNED NOT NULL DEFAULT 0,
  new_customers        INT UNSIGNED    NOT NULL DEFAULT 0,
  returning_customers  INT UNSIGNED    NOT NULL DEFAULT 0,
  updated_at           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE report_daily_items (
  day            DATE            NOT NULL,
  product_id     BIGINT UNSIGNED NOT NULL,
  colour_name    VARCHAR(60)     NOT NULL,
  size_label     VARCHAR(20)     NOT NULL,
  category_id    BIGINT UNSIGNED NOT NULL,
  qty_sold       INT UNSIGNED    NOT NULL DEFAULT 0,
  revenue_cents  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (day, product_id, colour_name, size_label),
  KEY ix_report_items_product (product_id, day),
  KEY ix_report_items_category (category_id, day),
  KEY ix_report_items_size (size_label, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
