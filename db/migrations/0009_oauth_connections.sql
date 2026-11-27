-- 9. OAuth sign-in for the assistant (MCP): claude.ai and other apps connect as one staff member.
-- A client registers itself; a staff member signs in and approves it (a connection); the client
-- then gets short-lived access tokens and a refresh token. Only hashes of codes and tokens are kept.

CREATE TABLE oauth_clients (
  client_id    VARCHAR(64)  NOT NULL,
  info_json    JSON         NOT NULL,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (client_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One approval: "this app may act as me". Revoking it ends every token it has.
CREATE TABLE oauth_connections (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id     VARCHAR(64)     NOT NULL,
  staff_id      BIGINT UNSIGNED NOT NULL,
  client_name   VARCHAR(190)    NULL,
  scope         VARCHAR(255)    NOT NULL DEFAULT '',
  resource      VARCHAR(400)    NULL,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_used_at  DATETIME(3)     NULL,
  revoked_at    DATETIME(3)     NULL,
  PRIMARY KEY (id),
  KEY ix_oauth_connections_staff (staff_id, revoked_at),
  CONSTRAINT fk_oauth_connections_client FOREIGN KEY (client_id) REFERENCES oauth_clients (client_id),
  CONSTRAINT fk_oauth_connections_staff FOREIGN KEY (staff_id) REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The one-time code handed to the app after approval (10 minutes, PKCE).
CREATE TABLE oauth_codes (
  code_hash       BINARY(32)      NOT NULL,
  connection_id   BIGINT UNSIGNED NOT NULL,
  code_challenge  VARCHAR(128)    NOT NULL,
  redirect_uri    VARCHAR(1000)   NOT NULL,
  expires_at      DATETIME(3)     NOT NULL,
  used_at         DATETIME(3)     NULL,
  PRIMARY KEY (code_hash),
  KEY ix_oauth_codes_expires (expires_at),
  CONSTRAINT fk_oauth_codes_connection FOREIGN KEY (connection_id) REFERENCES oauth_connections (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Access tokens (1 hour) and refresh tokens (30 days, replaced on every use).
CREATE TABLE oauth_tokens (
  token_hash     BINARY(32)      NOT NULL,
  connection_id  BIGINT UNSIGNED NOT NULL,
  kind           ENUM('access','refresh') NOT NULL,
  expires_at     DATETIME(3)     NOT NULL,
  used_at        DATETIME(3)     NULL,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (token_hash),
  KEY ix_oauth_tokens_connection (connection_id, kind),
  KEY ix_oauth_tokens_expires (expires_at),
  CONSTRAINT fk_oauth_tokens_connection FOREIGN KEY (connection_id) REFERENCES oauth_connections (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
