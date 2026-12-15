-- Audit P9.2 (D6): renaming a product changes its web address, so the old address is kept here
-- and the store answers it with a 301 to the current one.
CREATE TABLE product_slugs (
  slug        VARCHAR(220)    NOT NULL,
  product_id  BIGINT UNSIGNED NOT NULL,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (slug),
  KEY ix_product_slugs_product (product_id),
  CONSTRAINT fk_product_slugs_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
