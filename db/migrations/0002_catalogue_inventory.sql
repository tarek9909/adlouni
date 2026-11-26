-- 2. Catalogue and inventory

CREATE TABLE categories (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  parent_id   BIGINT UNSIGNED NULL,
  name        VARCHAR(120)    NOT NULL,
  slug        VARCHAR(140)    NOT NULL,
  image_key   VARCHAR(255)    NULL,
  sort_order  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_visible  TINYINT(1)      NOT NULL DEFAULT 1,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_categories_slug (slug),
  KEY ix_categories_parent_order (parent_id, sort_order),
  KEY ix_categories_visible_order (is_visible, sort_order),
  CONSTRAINT fk_categories_parent FOREIGN KEY (parent_id) REFERENCES categories (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE size_sets (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(80)     NOT NULL,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_size_sets_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE sizes (
  id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  size_set_id  BIGINT UNSIGNED   NOT NULL,
  label        VARCHAR(20)       NOT NULL,
  sort_order   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sizes_set_label (size_set_id, label),
  KEY ix_sizes_set_order (size_set_id, sort_order),
  CONSTRAINT fk_sizes_set FOREIGN KEY (size_set_id) REFERENCES size_sets (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE size_charts (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(120)    NOT NULL,
  table_json  JSON            NOT NULL,
  notes       TEXT            NULL,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_size_charts_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE products (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  category_id    BIGINT UNSIGNED NOT NULL,
  size_set_id    BIGINT UNSIGNED NOT NULL,
  size_chart_id  BIGINT UNSIGNED NULL,
  title          VARCHAR(200)    NOT NULL,
  slug           VARCHAR(220)    NOT NULL,
  description    TEXT            NULL,
  fabric_care    TEXT            NULL,
  price_cents    INT UNSIGNED    NOT NULL,
  cost_cents     INT UNSIGNED    NULL,
  status         ENUM('draft','published','hidden') NOT NULL DEFAULT 'draft',
  is_featured    TINYINT(1)      NOT NULL DEFAULT 0,
  size_guide_on  TINYINT(1)      NOT NULL DEFAULT 0,
  search_text    VARCHAR(500)    NOT NULL DEFAULT '',
  published_at   DATETIME(3)     NULL,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_products_slug (slug),
  KEY ix_products_category (category_id),
  KEY ix_products_size_set (size_set_id),
  KEY ix_products_size_chart (size_chart_id),
  KEY ix_products_new (status, published_at, id),
  KEY ix_products_category_new (status, category_id, published_at, id),
  KEY ix_products_price (status, price_cents, id),
  KEY ix_products_category_price (status, category_id, price_cents, id),
  KEY ix_products_featured (status, is_featured, published_at),
  FULLTEXT KEY ft_products_search (title, search_text),
  CONSTRAINT fk_products_category   FOREIGN KEY (category_id)   REFERENCES categories (id),
  CONSTRAINT fk_products_size_set   FOREIGN KEY (size_set_id)   REFERENCES size_sets (id),
  CONSTRAINT fk_products_size_chart FOREIGN KEY (size_chart_id) REFERENCES size_charts (id),
  CONSTRAINT ck_products_price CHECK (price_cents > 0),
  CONSTRAINT ck_products_guide CHECK (size_guide_on = 0 OR size_chart_id IS NOT NULL),
  CONSTRAINT ck_products_published CHECK (status <> 'published' OR published_at IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE product_sizes (
  product_id  BIGINT UNSIGNED NOT NULL,
  size_id     BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (product_id, size_id),
  KEY ix_product_sizes_size (size_id, product_id),
  CONSTRAINT fk_product_sizes_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
  CONSTRAINT fk_product_sizes_size    FOREIGN KEY (size_id)    REFERENCES sizes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE colours (
  id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  product_id  BIGINT UNSIGNED   NOT NULL,
  name        VARCHAR(60)       NOT NULL,
  hex         CHAR(7)           NOT NULL,
  sort_order  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_colours_product_name (product_id, name),
  KEY ix_colours_name (name, product_id),
  CONSTRAINT fk_colours_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
  CONSTRAINT ck_colours_hex CHECK (REGEXP_LIKE(hex, '^#[0-9A-Fa-f]{6}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE photos (
  id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  product_id   BIGINT UNSIGNED   NOT NULL,
  colour_id    BIGINT UNSIGNED   NULL,
  storage_key  VARCHAR(255)      NOT NULL,
  width        SMALLINT UNSIGNED NOT NULL,
  height       SMALLINT UNSIGNED NOT NULL,
  sort_order   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_cover     TINYINT(1)        NOT NULL DEFAULT 0,
  created_at   DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_photos_product_order (product_id, sort_order),
  KEY ix_photos_colour (colour_id),
  CONSTRAINT fk_photos_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
  CONSTRAINT fk_photos_colour  FOREIGN KEY (colour_id)  REFERENCES colours (id)  ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE stock (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id  BIGINT UNSIGNED NOT NULL,
  colour_id   BIGINT UNSIGNED NOT NULL,
  size_id     BIGINT UNSIGNED NOT NULL,
  on_hand     INT NOT NULL DEFAULT 0,
  reserved    INT NOT NULL DEFAULT 0,
  available   INT AS (on_hand - reserved) STORED NOT NULL,
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_stock_variant (product_id, colour_id, size_id),
  KEY ix_stock_product_size (product_id, size_id, available),
  KEY ix_stock_size_available (size_id, available, product_id),
  KEY ix_stock_available (available, product_id),
  KEY ix_stock_colour (colour_id),
  CONSTRAINT fk_stock_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
  CONSTRAINT fk_stock_colour  FOREIGN KEY (colour_id)  REFERENCES colours (id)  ON DELETE CASCADE,
  CONSTRAINT fk_stock_size    FOREIGN KEY (size_id)    REFERENCES sizes (id),
  CONSTRAINT ck_stock_on_hand  CHECK (on_hand >= 0),
  CONSTRAINT ck_stock_reserved CHECK (reserved >= 0 AND reserved <= on_hand)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
