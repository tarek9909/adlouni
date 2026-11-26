-- 3. Delivery, customers, promotions, loyalty, promo codes

CREATE TABLE delivery_areas (
  id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  name        VARCHAR(120)      NOT NULL,
  fee_cents   INT UNSIGNED      NOT NULL,
  is_active   TINYINT(1)        NOT NULL DEFAULT 1,
  sort_order  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at  DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_delivery_areas_name (name),
  KEY ix_delivery_areas_active_order (is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE customers (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  phone              VARCHAR(20)     NOT NULL,
  name               VARCHAR(120)    NOT NULL,
  order_count        INT UNSIGNED    NOT NULL DEFAULT 0,
  delivered_count    INT UNSIGNED    NOT NULL DEFAULT 0,
  refused_count      INT UNSIGNED    NOT NULL DEFAULT 0,
  total_spent_cents  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  first_order_at     DATETIME(3)     NULL,
  last_order_at      DATETIME(3)     NULL,
  is_blocked         TINYINT(1)      NOT NULL DEFAULT 0,
  block_reason       VARCHAR(255)    NULL,
  blocked_at         DATETIME(3)     NULL,
  created_at         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_customers_phone (phone),
  KEY ix_customers_last_order (last_order_at),
  KEY ix_customers_segment (delivered_count, total_spent_cents),
  KEY ix_customers_blocked (is_blocked, refused_count),
  CONSTRAINT ck_customers_phone CHECK (REGEXP_LIKE(phone, '^\\+[1-9][0-9]{6,14}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE customer_addresses (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id   BIGINT UNSIGNED NOT NULL,
  area_id       BIGINT UNSIGNED NOT NULL,
  address       VARCHAR(500)    NOT NULL,
  note          VARCHAR(500)    NULL,
  last_used_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_customer_addresses_customer (customer_id, last_used_at),
  KEY ix_customer_addresses_area (area_id),
  CONSTRAINT fk_customer_addresses_customer FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT fk_customer_addresses_area     FOREIGN KEY (area_id)     REFERENCES delivery_areas (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE promotions (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name                 VARCHAR(120)    NOT NULL,
  kind                 ENUM('percent','fixed','order_amount') NOT NULL,
  value                INT UNSIGNED    NOT NULL,           -- percent 1-100, or cents
  min_order_cents      INT UNSIGNED    NULL,               -- required for order_amount
  target               ENUM('products','categories','store') NOT NULL DEFAULT 'store',
  starts_at            DATETIME(3)     NOT NULL,
  ends_at              DATETIME(3)     NULL,               -- NULL = open-ended
  is_paused            TINYINT(1)      NOT NULL DEFAULT 0,
  created_by_staff_id  BIGINT UNSIGNED NULL,
  created_at           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_promotions_window (is_paused, starts_at, ends_at),
  KEY ix_promotions_created_by (created_by_staff_id),
  CONSTRAINT fk_promotions_created_by FOREIGN KEY (created_by_staff_id) REFERENCES staff (id),
  CONSTRAINT ck_promotions_value   CHECK (value > 0 AND (kind <> 'percent' OR value <= 100)),
  CONSTRAINT ck_promotions_window  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT ck_promotions_min     CHECK (kind <> 'order_amount' OR min_order_cents IS NOT NULL),
  CONSTRAINT ck_promotions_target  CHECK (kind <> 'order_amount' OR target = 'store')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE promotion_products (
  promotion_id  BIGINT UNSIGNED NOT NULL,
  product_id    BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (promotion_id, product_id),
  KEY ix_promotion_products_product (product_id),
  CONSTRAINT fk_promotion_products_promotion FOREIGN KEY (promotion_id) REFERENCES promotions (id) ON DELETE CASCADE,
  CONSTRAINT fk_promotion_products_product   FOREIGN KEY (product_id)   REFERENCES products (id)   ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE promotion_categories (
  promotion_id  BIGINT UNSIGNED NOT NULL,
  category_id   BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (promotion_id, category_id),
  KEY ix_promotion_categories_category (category_id),
  CONSTRAINT fk_promotion_categories_promotion FOREIGN KEY (promotion_id) REFERENCES promotions (id) ON DELETE CASCADE,
  CONSTRAINT fk_promotion_categories_category  FOREIGN KEY (category_id)  REFERENCES categories (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE loyalty_rules (
  id               BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  name             VARCHAR(120)      NOT NULL,
  kind             ENUM('next_order','milestone') NOT NULL,
  order_number     SMALLINT UNSIGNED NULL,          -- milestone: Nth delivered order
  reward_kind      ENUM('percent','fixed','free_delivery') NOT NULL,
  reward_value     INT UNSIGNED      NOT NULL DEFAULT 0,
  min_order_cents  INT UNSIGNED      NULL,
  valid_days       SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  is_active        TINYINT(1)        NOT NULL DEFAULT 1,
  created_at       DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_loyalty_rules_active (is_active, kind, order_number),
  CONSTRAINT ck_loyalty_rules_kind   CHECK ((kind = 'next_order' AND order_number IS NULL)
                                          OR (kind = 'milestone' AND order_number >= 1)),
  CONSTRAINT ck_loyalty_rules_reward CHECK ((reward_kind = 'free_delivery')
                                          OR (reward_kind = 'percent' AND reward_value BETWEEN 1 AND 100)
                                          OR (reward_kind = 'fixed' AND reward_value > 0)),
  CONSTRAINT ck_loyalty_rules_days   CHECK (valid_days >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE campaigns (
  id                   BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  name                 VARCHAR(120)      NOT NULL,
  filter_json          JSON              NOT NULL,
  reward_kind          ENUM('percent','fixed','free_delivery') NOT NULL,
  reward_value         INT UNSIGNED      NOT NULL DEFAULT 0,
  min_order_cents      INT UNSIGNED      NULL,
  valid_days           SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  issued_count         INT UNSIGNED      NOT NULL DEFAULT 0,
  created_by_staff_id  BIGINT UNSIGNED   NULL,
  created_at           DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_campaigns_created (created_at),
  KEY ix_campaigns_created_by (created_by_staff_id),
  CONSTRAINT fk_campaigns_created_by FOREIGN KEY (created_by_staff_id) REFERENCES staff (id),
  CONSTRAINT ck_campaigns_reward CHECK ((reward_kind = 'free_delivery')
                                     OR (reward_kind = 'percent' AND reward_value BETWEEN 1 AND 100)
                                     OR (reward_kind = 'fixed' AND reward_value > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE promo_codes (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code                 VARCHAR(40)     NOT NULL,
  kind                 ENUM('percent','fixed','free_delivery') NOT NULL,
  value                INT UNSIGNED    NOT NULL DEFAULT 0,
  min_order_cents      INT UNSIGNED    NULL,
  applies_to           ENUM('order','categories') NOT NULL DEFAULT 'order',
  starts_at            DATETIME(3)     NULL,
  expires_at           DATETIME(3)     NULL,
  max_uses             INT UNSIGNED    NULL,                 -- NULL = unlimited
  max_uses_per_phone   INT UNSIGNED    NULL,
  phone                VARCHAR(20)     NULL,                 -- set = personal code
  customer_id          BIGINT UNSIGNED NULL,
  source               ENUM('manual','loyalty','campaign','welcome') NOT NULL DEFAULT 'manual',
  loyalty_rule_id      BIGINT UNSIGNED NULL,
  campaign_id          BIGINT UNSIGNED NULL,
  source_order_id      BIGINT UNSIGNED NULL,                 -- order that earned a loyalty code
  status               ENUM('active','disabled','expired') NOT NULL DEFAULT 'active',
  used_count           INT UNSIGNED    NOT NULL DEFAULT 0,
  sent_at              DATETIME(3)     NULL,
  created_by_staff_id  BIGINT UNSIGNED NULL,
  created_at           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_promo_codes_code (code),
  UNIQUE KEY uq_promo_codes_reward (source_order_id, loyalty_rule_id),
  KEY ix_promo_codes_phone (phone, status, expires_at),
  KEY ix_promo_codes_customer (customer_id),
  KEY ix_promo_codes_status_expiry (status, expires_at),
  KEY ix_promo_codes_campaign (campaign_id, sent_at),
  KEY ix_promo_codes_rule (loyalty_rule_id),
  KEY ix_promo_codes_source (source, created_at),
  KEY ix_promo_codes_created_by (created_by_staff_id),
  CONSTRAINT fk_promo_codes_customer   FOREIGN KEY (customer_id)         REFERENCES customers (id),
  CONSTRAINT fk_promo_codes_rule       FOREIGN KEY (loyalty_rule_id)     REFERENCES loyalty_rules (id),
  CONSTRAINT fk_promo_codes_campaign   FOREIGN KEY (campaign_id)         REFERENCES campaigns (id),
  CONSTRAINT fk_promo_codes_created_by FOREIGN KEY (created_by_staff_id) REFERENCES staff (id),
  CONSTRAINT ck_promo_codes_value  CHECK ((kind = 'free_delivery')
                                       OR (kind = 'percent' AND value BETWEEN 1 AND 100)
                                       OR (kind = 'fixed' AND value > 0)),
  CONSTRAINT ck_promo_codes_uses   CHECK (max_uses IS NULL OR used_count <= max_uses),
  CONSTRAINT ck_promo_codes_window CHECK (expires_at IS NULL OR starts_at IS NULL OR expires_at > starts_at),
  CONSTRAINT ck_promo_codes_code   CHECK (REGEXP_LIKE(code, '^[A-Z0-9-]{4,40}$', 'c'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE promo_code_categories (
  code_id      BIGINT UNSIGNED NOT NULL,
  category_id  BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (code_id, category_id),
  KEY ix_promo_code_categories_category (category_id),
  CONSTRAINT fk_promo_code_categories_code     FOREIGN KEY (code_id)     REFERENCES promo_codes (id) ON DELETE CASCADE,
  CONSTRAINT fk_promo_code_categories_category FOREIGN KEY (category_id) REFERENCES categories (id)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
