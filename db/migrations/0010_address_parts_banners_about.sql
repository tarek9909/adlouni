-- Address in parts at checkout: Region (the delivery area, which sets the fee), Street,
-- Building, Floor and Reference point. `address` keeps the combined text, so messages,
-- slips, saved addresses and orders placed before this change read as before.
ALTER TABLE orders
  ADD COLUMN street          VARCHAR(150) NULL AFTER address,
  ADD COLUMN building        VARCHAR(100) NULL AFTER street,
  ADD COLUMN floor           VARCHAR(30)  NULL AFTER building,
  ADD COLUMN reference_point VARCHAR(150) NULL AFTER floor;

ALTER TABLE customer_addresses
  ADD COLUMN street          VARCHAR(150) NULL AFTER address,
  ADD COLUMN building        VARCHAR(100) NULL AFTER street,
  ADD COLUMN floor           VARCHAR(30)  NULL AFTER building,
  ADD COLUMN reference_point VARCHAR(150) NULL AFTER floor;

-- Home page photos: the carousel at the top, or a full-width lifestyle banner between sections.
ALTER TABLE home_slides
  ADD COLUMN placement ENUM('carousel', 'banner') NOT NULL DEFAULT 'carousel' AFTER id;

-- The About us page linked from the menu; the owner rewrites it under Info pages.
INSERT IGNORE INTO pages (slug, title, body_markdown) VALUES
  ('about-us', 'About us', 'Adlouni has been dressing Saida''s families since 1977, from the eldest to the youngest.\n\n[Write your story here.]');
