-- Store restyle (docs/store-restyle-plan.md, section 3).

-- D1: a short line about each category, shown in the Shop menu and at the top of the category page.
ALTER TABLE categories
  ADD COLUMN blurb VARCHAR(200) NULL AFTER slug;

-- D2: product shots (on a plain background) or lifestyle photos (worn by a model). Lifestyle photos
-- are the second photo on product cards, the "On the body" section and the home page lookbook.
ALTER TABLE photos
  ADD COLUMN kind ENUM('product', 'lifestyle') NOT NULL DEFAULT 'product' AFTER colour_id;

-- the lookbook lists lifestyle photos of published products, newest first
CREATE INDEX ix_photos_kind ON photos (kind, product_id);
