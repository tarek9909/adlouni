-- Campaigns run in the background and send their codes by email (WhatsApp for customers
-- without an email). Customers can leave an email at checkout and unsubscribe from offers.

ALTER TABLE customers
  ADD COLUMN email             VARCHAR(190) NULL AFTER name,
  ADD COLUMN email_opt_out_at  DATETIME(3)  NULL AFTER email,
  ADD KEY ix_customers_email (email);

ALTER TABLE campaigns
  ADD COLUMN code_mode           ENUM('personal','shared') NOT NULL DEFAULT 'personal' AFTER filter_json,
  ADD COLUMN shared_code_id      BIGINT UNSIGNED NULL AFTER code_mode,
  ADD COLUMN send_email          TINYINT(1)   NOT NULL DEFAULT 1 AFTER shared_code_id,
  -- existing campaigns were finished when they were created
  ADD COLUMN status              ENUM('queued','issuing','sending','done','failed') NOT NULL DEFAULT 'done' AFTER send_email,
  ADD COLUMN recipient_count     INT UNSIGNED NOT NULL DEFAULT 0 AFTER issued_count,
  ADD COLUMN emailed_count       INT UNSIGNED NOT NULL DEFAULT 0 AFTER recipient_count,
  ADD COLUMN email_failed_count  INT UNSIGNED NOT NULL DEFAULT 0 AFTER emailed_count,
  ADD COLUMN whatsapp_count      INT UNSIGNED NOT NULL DEFAULT 0 AFTER email_failed_count,
  ADD COLUMN error               VARCHAR(255) NULL AFTER whatsapp_count,
  ADD COLUMN started_at          DATETIME(3)  NULL AFTER error,
  ADD COLUMN issued_at           DATETIME(3)  NULL AFTER started_at,  -- every recipient has a code
  ADD COLUMN finished_at         DATETIME(3)  NULL AFTER started_at,
  ADD KEY ix_campaigns_status (status),
  ADD CONSTRAINT fk_campaigns_shared_code FOREIGN KEY (shared_code_id) REFERENCES promo_codes (id);

-- Who a campaign reached, with which code and how. One row per customer per campaign, so a
-- campaign that stops half way (server restart) carries on where it was.
CREATE TABLE campaign_recipients (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  campaign_id  BIGINT UNSIGNED NOT NULL,
  customer_id  BIGINT UNSIGNED NOT NULL,
  code_id      BIGINT UNSIGNED NULL,
  email        VARCHAR(190)    NULL,                       -- where it was sent (copied when queued)
  channel      ENUM('email','whatsapp') NOT NULL,
  status       ENUM('pending','sent','failed') NOT NULL DEFAULT 'pending',
  error        VARCHAR(255)    NULL,
  sent_at      DATETIME(3)     NULL,
  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_campaign_recipients (campaign_id, customer_id),
  KEY ix_campaign_recipients_queue (campaign_id, channel, status),
  KEY ix_campaign_recipients_customer (customer_id),
  KEY ix_campaign_recipients_code (code_id),
  CONSTRAINT fk_campaign_recipients_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE CASCADE,
  CONSTRAINT fk_campaign_recipients_customer FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT fk_campaign_recipients_code FOREIGN KEY (code_id) REFERENCES promo_codes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
