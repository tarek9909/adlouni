-- Audit fix P2.6: the order body's fingerprint is stored with the Idempotency-Key, so a retry that
-- carries the same key but a different body is refused (409) instead of silently returning the
-- first order. Null for orders placed before this change (those retries are accepted as before).
ALTER TABLE orders
  ADD COLUMN idempotency_hash CHAR(64) NULL AFTER idempotency_key;
