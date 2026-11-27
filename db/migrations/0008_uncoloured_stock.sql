-- Products without a colour still have one inventory variant per offered size.
ALTER TABLE stock MODIFY colour_id BIGINT UNSIGNED NULL;

INSERT IGNORE INTO stock (product_id, colour_id, size_id, on_hand, reserved)
SELECT ps.product_id, NULL, ps.size_id, 0, 0
FROM product_sizes ps
WHERE NOT EXISTS (SELECT 1 FROM colours c WHERE c.product_id = ps.product_id);
