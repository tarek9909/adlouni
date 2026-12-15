-- A home slide linked to a promotion hides itself once that promotion has ended, unless the owner
-- ticks "keep after the sale" (audit P6.10).
ALTER TABLE home_slides
  ADD COLUMN keep_after_sale TINYINT(1) NOT NULL DEFAULT 0 AFTER promotion_id;
