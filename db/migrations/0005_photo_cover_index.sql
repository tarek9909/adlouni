-- Covering index for the cover-photo lookup used by every product card:
--   WHERE product_id IN (...) ORDER BY product_id, is_cover DESC, sort_order
-- The load test showed this query reading without an index.
ALTER TABLE photos ADD KEY ix_photos_cover (product_id, is_cover, sort_order, storage_key);
