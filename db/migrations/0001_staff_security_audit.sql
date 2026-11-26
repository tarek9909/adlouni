-- 1. Staff, permissions, sessions, password resets, activity log

CREATE TABLE staff (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name           VARCHAR(120)    NOT NULL,
  email          VARCHAR(190)    NOT NULL,
  password_hash  VARCHAR(255)    NOT NULL,
  role           ENUM('owner','staff') NOT NULL DEFAULT 'staff',
  is_active      TINYINT(1)      NOT NULL DEFAULT 1,
  last_login_at  DATETIME(3)     NULL,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_staff_email (email),
  KEY ix_staff_role_active (role, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE staff_permissions (
  staff_id    BIGINT UNSIGNED NOT NULL,
  area        ENUM('orders','products','catalog','content','promotions','codes_loyalty',
                   'customers','delivery','reports','assistant') NOT NULL,
  level       ENUM('view','edit') NOT NULL DEFAULT 'view',
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (staff_id, area),
  CONSTRAINT fk_staff_permissions_staff FOREIGN KEY (staff_id) REFERENCES staff (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE sessions (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  staff_id      BIGINT UNSIGNED NOT NULL,
  token_hash    BINARY(32)      NOT NULL,
  expires_at    DATETIME(3)     NOT NULL,
  last_seen_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ip            VARBINARY(16)   NULL,
  user_agent    VARCHAR(255)    NULL,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sessions_token (token_hash),
  KEY ix_sessions_staff (staff_id),
  KEY ix_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_staff FOREIGN KEY (staff_id) REFERENCES staff (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE password_resets (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  staff_id    BIGINT UNSIGNED NOT NULL,
  token_hash  BINARY(32)      NOT NULL,
  expires_at  DATETIME(3)     NOT NULL,
  used_at     DATETIME(3)     NULL,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_password_resets_token (token_hash),
  KEY ix_password_resets_staff (staff_id),
  KEY ix_password_resets_expires (expires_at),
  CONSTRAINT fk_password_resets_staff FOREIGN KEY (staff_id) REFERENCES staff (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE activity_log (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_type             ENUM('staff','assistant','system','customer') NOT NULL,
  actor_staff_id         BIGINT UNSIGNED NULL,
  on_behalf_of_staff_id  BIGINT UNSIGNED NULL,
  entity                 VARCHAR(40)     NOT NULL,
  entity_id              BIGINT UNSIGNED NULL,
  action                 VARCHAR(40)     NOT NULL,
  before_json            JSON            NULL,
  after_json             JSON            NULL,
  request_id             CHAR(26)        NULL,
  created_at             DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_activity_entity (entity, entity_id, created_at),
  KEY ix_activity_created (created_at),
  KEY ix_activity_actor (actor_staff_id, created_at),
  KEY ix_activity_behalf (on_behalf_of_staff_id),
  CONSTRAINT fk_activity_actor  FOREIGN KEY (actor_staff_id)        REFERENCES staff (id),
  CONSTRAINT fk_activity_behalf FOREIGN KEY (on_behalf_of_staff_id) REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
