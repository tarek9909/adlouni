-- 5. Database roles, users and grants (run as an administrator after the schema exists)
-- Replace the passwords with values from the server's secret store; never commit real ones.

CREATE ROLE IF NOT EXISTS 'role_app_rw', 'role_app_ro', 'role_migrator', 'role_backup';

-- Migrator: schema changes only, used by the deploy pipeline
GRANT ALL PRIVILEGES ON adlouni.* TO 'role_migrator';

-- Backup: consistent dumps with mysqldump --single-transaction --no-tablespaces
GRANT SELECT, SHOW VIEW, TRIGGER, LOCK TABLES, EVENT ON adlouni.* TO 'role_backup';

-- Application (read and write) -------------------------------------------------
-- Full access, rows may be deleted
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.sessions               TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.password_resets        TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.staff_permissions      TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.product_sizes          TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.product_slugs          TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.colours                TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.photos                 TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.stock                  TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.promotion_products     TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.promotion_categories   TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.promo_code_categories  TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.customer_addresses     TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.order_items            TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.home_slides            TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.pages                  TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.assistant_threads      TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.assistant_messages     TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.job_locks              TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.report_daily           TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.report_daily_items     TO 'role_app_rw';

-- Assistant sign-in (OAuth): expired codes and tokens are cleaned up; connections are revoked, not deleted
GRANT SELECT, INSERT, UPDATE ON adlouni.oauth_clients            TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.oauth_connections        TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.oauth_codes      TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.oauth_tokens     TO 'role_app_rw';

-- Never deleted: hidden, deactivated, paused or cancelled instead.
-- Exception (audit P9.1): categories, size sets, sizes and size charts may be deleted, but the API
-- refuses while a product, order or stock row uses them.
GRANT SELECT, INSERT, UPDATE ON adlouni.staff              TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.categories         TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.size_sets          TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.sizes              TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.size_charts        TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.products           TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.delivery_areas     TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.customers          TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.promotions         TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.loyalty_rules      TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.campaigns          TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE, DELETE ON adlouni.campaign_recipients TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.promo_codes        TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.orders             TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.returns            TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.return_items       TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.settings           TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.assistant_actions  TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.ai_usage_monthly   TO 'role_app_rw';
GRANT SELECT, INSERT, UPDATE ON adlouni.counters           TO 'role_app_rw';

-- Append-only history: rows can be added, never changed or removed
GRANT SELECT, INSERT ON adlouni.activity_log          TO 'role_app_rw';
GRANT SELECT, INSERT ON adlouni.order_status_history  TO 'role_app_rw';
GRANT SELECT, INSERT ON adlouni.code_redemptions      TO 'role_app_rw';
GRANT UPDATE (voided_at) ON adlouni.code_redemptions  TO 'role_app_rw';

-- Read-only (AI assistant read tools and reports) --------------------------------
-- No access to sessions, password resets, password hashes, emails or assistant conversations
GRANT SELECT (id, name, role, is_active) ON adlouni.staff TO 'role_app_ro';
GRANT SELECT ON adlouni.categories            TO 'role_app_ro';
GRANT SELECT ON adlouni.size_sets             TO 'role_app_ro';
GRANT SELECT ON adlouni.sizes                 TO 'role_app_ro';
GRANT SELECT ON adlouni.size_charts           TO 'role_app_ro';
GRANT SELECT ON adlouni.products              TO 'role_app_ro';
GRANT SELECT ON adlouni.product_sizes         TO 'role_app_ro';
GRANT SELECT ON adlouni.product_slugs         TO 'role_app_ro';
GRANT SELECT ON adlouni.colours               TO 'role_app_ro';
GRANT SELECT ON adlouni.photos                TO 'role_app_ro';
GRANT SELECT ON adlouni.stock                 TO 'role_app_ro';
GRANT SELECT ON adlouni.delivery_areas        TO 'role_app_ro';
GRANT SELECT ON adlouni.customers             TO 'role_app_ro';
GRANT SELECT ON adlouni.customer_addresses    TO 'role_app_ro';
GRANT SELECT ON adlouni.promotions            TO 'role_app_ro';
GRANT SELECT ON adlouni.promotion_products    TO 'role_app_ro';
GRANT SELECT ON adlouni.promotion_categories  TO 'role_app_ro';
GRANT SELECT ON adlouni.loyalty_rules         TO 'role_app_ro';
GRANT SELECT ON adlouni.campaigns             TO 'role_app_ro';
GRANT SELECT ON adlouni.campaign_recipients   TO 'role_app_ro';
GRANT SELECT ON adlouni.promo_codes           TO 'role_app_ro';
GRANT SELECT ON adlouni.promo_code_categories TO 'role_app_ro';
GRANT SELECT ON adlouni.orders                TO 'role_app_ro';
GRANT SELECT ON adlouni.order_items           TO 'role_app_ro';
GRANT SELECT ON adlouni.order_status_history  TO 'role_app_ro';
GRANT SELECT ON adlouni.returns               TO 'role_app_ro';
GRANT SELECT ON adlouni.return_items          TO 'role_app_ro';
GRANT SELECT ON adlouni.code_redemptions      TO 'role_app_ro';
GRANT SELECT ON adlouni.home_slides           TO 'role_app_ro';
GRANT SELECT ON adlouni.pages                 TO 'role_app_ro';
GRANT SELECT ON adlouni.activity_log          TO 'role_app_ro';
GRANT SELECT ON adlouni.report_daily          TO 'role_app_ro';
GRANT SELECT ON adlouni.report_daily_items    TO 'role_app_ro';

-- Users ----------------------------------------------------------------------------
-- Host '%' is acceptable only inside the private Docker network; on a shared network
-- use the API container's subnet instead, for example 'adlouni_api'@'172.18.%'.
CREATE USER IF NOT EXISTS 'adlouni_api'      @'%' IDENTIFIED BY 'CHANGE_ME_api'      DEFAULT ROLE 'role_app_rw';
CREATE USER IF NOT EXISTS 'adlouni_ai_ro'    @'%' IDENTIFIED BY 'CHANGE_ME_ai_ro'    DEFAULT ROLE 'role_app_ro';
CREATE USER IF NOT EXISTS 'adlouni_migrator' @'%' IDENTIFIED BY 'CHANGE_ME_migrator' DEFAULT ROLE 'role_migrator';
CREATE USER IF NOT EXISTS 'adlouni_backup'   @'%' IDENTIFIED BY 'CHANGE_ME_backup'   DEFAULT ROLE 'role_backup';

GRANT 'role_app_rw'   TO 'adlouni_api'@'%';
GRANT 'role_app_ro'   TO 'adlouni_ai_ro'@'%';
GRANT 'role_migrator' TO 'adlouni_migrator'@'%';
GRANT 'role_backup'   TO 'adlouni_backup'@'%';

-- Limits so one runaway client cannot exhaust the server
-- room for two API instances (pool 10 each) during a rolling deploy, plus admin scripts
ALTER USER 'adlouni_api'@'%'   WITH MAX_USER_CONNECTIONS 40;
ALTER USER 'adlouni_ai_ro'@'%' WITH MAX_USER_CONNECTIONS 5;
