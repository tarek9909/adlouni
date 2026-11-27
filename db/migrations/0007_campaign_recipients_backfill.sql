-- Campaigns created before background sending have codes but no recipient rows: list each
-- personal code as a WhatsApp recipient (already sent when the code was sent), so the
-- campaign page shows who got what and the rest can still be sent from there.
INSERT IGNORE INTO campaign_recipients (campaign_id, customer_id, code_id, channel, status, sent_at, created_at)
SELECT pc.campaign_id, pc.customer_id, pc.id, 'whatsapp', IF(pc.sent_at IS NULL, 'pending', 'sent'), pc.sent_at, pc.created_at
FROM promo_codes pc
WHERE pc.source = 'campaign' AND pc.campaign_id IS NOT NULL AND pc.customer_id IS NOT NULL;

UPDATE campaigns c
SET c.recipient_count = (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id),
    c.whatsapp_count  = (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.channel = 'whatsapp'),
    c.issued_at       = COALESCE(c.issued_at, c.created_at),
    c.started_at      = COALESCE(c.started_at, c.created_at),
    c.finished_at     = COALESCE(c.finished_at, c.created_at)
WHERE c.status = 'done';
