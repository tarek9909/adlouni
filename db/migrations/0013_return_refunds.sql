-- Audit fix P1.5: a return lowers revenue. Each return records what was given back, and the
-- reports subtract it on the day of the return.

ALTER TABLE returns
  ADD COLUMN refund_cents INT NOT NULL DEFAULT 0 AFTER reason;
ALTER TABLE return_items
  ADD COLUMN refund_cents INT NOT NULL DEFAULT 0 AFTER restocked,
  -- the units' share of the line total (before order-level discounts): what the item reports take off
  ADD COLUMN line_cents INT NOT NULL DEFAULT 0 AFTER refund_cents;

-- The roll-ups keep sales and refunds apart; a day's refunds can be larger than its sales, and the
-- item roll-up now holds negative rows for returned units.
ALTER TABLE report_daily
  ADD COLUMN refund_cents BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER net_cents;
ALTER TABLE report_daily_items
  MODIFY qty_sold INT NOT NULL DEFAULT 0,
  MODIFY revenue_cents BIGINT NOT NULL DEFAULT 0;

-- Backfill: a returned unit is refunded at the price the customer paid for it, which is the line's
-- price after item promotions, less the line's share of the order offer and the promo code.
-- Exchanges give nothing back.
UPDATE return_items ri
  JOIN returns r      ON r.id = ri.return_id AND r.kind = 'return'
  JOIN order_items oi ON oi.id = ri.order_item_id
  JOIN orders o       ON o.id = r.order_id
SET ri.refund_cents = ROUND(ri.qty * oi.line_total_cents / oi.qty * (o.subtotal_cents - o.order_offer_cents - o.code_discount_cents) / NULLIF(o.subtotal_cents, 0))
WHERE oi.qty > 0 AND o.subtotal_cents > 0;

UPDATE return_items ri
  JOIN returns r      ON r.id = ri.return_id AND r.kind = 'return'
  JOIN order_items oi ON oi.id = ri.order_item_id
SET ri.line_cents = ROUND(ri.qty * oi.line_total_cents / oi.qty)
WHERE oi.qty > 0;

UPDATE returns r
SET r.refund_cents = (SELECT COALESCE(SUM(ri.refund_cents), 0) FROM return_items ri WHERE ri.return_id = r.id)
WHERE r.kind = 'return';

-- The return that closed an order also gives back the delivery fee and any rounding, so the
-- refunds of a fully returned order add up to what the customer paid.
UPDATE returns r
  JOIN (SELECT order_id, MAX(id) AS last_id FROM returns WHERE kind = 'return' GROUP BY order_id) l ON l.last_id = r.id
  JOIN (SELECT order_id, SUM(refund_cents) AS paid_back FROM returns GROUP BY order_id) s ON s.order_id = r.order_id
  JOIN orders o ON o.id = r.order_id
SET r.refund_cents = r.refund_cents + GREATEST(0, o.total_cents - s.paid_back)
WHERE o.status = 'returned';

-- Orders that are still Delivered after a partial return: the customer's total spent drops by the
-- refunds (fully returned orders already dropped by their whole total).
UPDATE customers c
  JOIN (
    SELECT o.customer_id, SUM(r.refund_cents) AS amt
    FROM returns r JOIN orders o ON o.id = r.order_id
    WHERE o.status = 'delivered' AND r.refund_cents > 0
    GROUP BY o.customer_id
  ) x ON x.customer_id = c.id
SET c.total_spent_cents = GREATEST(c.total_spent_cents, x.amt) - x.amt;
