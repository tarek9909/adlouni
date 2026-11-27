import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  /** Application user (role_app_rw) */
  DATABASE_URL: z.string().url(),
  /** Read-only user (role_app_ro): reports and, later, assistant read tools */
  DATABASE_RO_URL: z.string().url(),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(10),
  // reports run up to 9 queries at once (the overview), which waited in turn on 3 connections;
  // 5 is the read-only user's own limit in db/roles.sql (MAX_USER_CONNECTIONS)
  DB_RO_POOL_SIZE: z.coerce.number().int().min(1).max(20).default(5),

  /** Public URLs */
  PUBLIC_STORE_URL: z.string().url().default('http://localhost:5175'),
  ADMIN_ORIGIN: z.string().url().default('http://localhost:5174'),
  STORE_ORIGIN: z.string().url().default('http://localhost:5175'),

  /** Sessions */
  SESSION_IDLE_HOURS: z.coerce.number().positive().default(12),
  COOKIE_SECURE: bool.default(false),

  /** Media storage */
  MEDIA_DRIVER: z.enum(['local', 's3']).default('local'),
  MEDIA_DIR: z.string().default('./uploads'),
  MEDIA_PUBLIC_URL: z.string().default('/media'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool.default(false),

  /** Email: an SMTP URL, or "json" to log messages instead of sending (development and tests) */
  SMTP_URL: z.string().default('json'),
  MAIL_FROM: z.string().default('Adlouni <no-reply@localhost>'),
  /** Encrypts secrets kept in the database (the Gmail app password) and signs unsubscribe links. Required in production. */
  SETTINGS_SECRET: z.string().min(32).optional(),

  /** Store HTML for SEO meta injection (the built store app's index.html) */
  STORE_INDEX_HTML: z.string().optional(),
  /** The store's server build (apps/store/dist-ssr/entry-server.js): pages arrive already drawn */
  STORE_SSR_ENTRY: z.string().optional(),

  /**
   * MCP endpoint (/mcp) for local testing: a bearer token that acts as one staff member.
   * Both must be set to switch the endpoint on. Never allowed in production, where the
   * endpoint stays off until it has a real sign-in.
   */
  MCP_DEV_TOKEN: z.string().min(32).optional(),
  MCP_DEV_STAFF_EMAIL: z.string().trim().toLowerCase().max(190).optional(),
  /** After this moment the token above is refused (OAuth sign-in keeps working), for example 2026-12-31T00:00:00Z */
  MCP_DEV_TOKEN_EXPIRES_AT: z.coerce.date().optional(),
  /**
   * Opt-in for a hosted test server: keeps /mcp on in production with the bearer token above
   * (HTTPS only, never for the client's live store). Reading photos from the server's disk
   * stays off in production either way.
   */
  MCP_ALLOW_IN_PRODUCTION: bool.default(false),
  /**
   * Where people reach the API from outside, for links the assistant hands out (photo and slide
   * upload pages), for example https://adlouni-testing.duckdns.org. When unset, the address is
   * worked out from the request (behind nginx on the same machine, its https address).
   */
  PUBLIC_API_URL: z.string().url().optional(),
  /** Signs upload links so they survive restarts; SETTINGS_SECRET or MCP_DEV_TOKEN is used when unset. */
  UPLOAD_LINK_SECRET: z.string().min(32).optional(),

  JOBS_ENABLED: bool.default(true),
  /** public cart-quote and order requests per IP per minute */
  CHECKOUT_RATE_PER_MIN: z.coerce.number().int().positive().default(60),
  /** password-reset requests per IP per 15 minutes (raised only in the speed benchmark's test settings) */
  FORGOT_RATE_PER_15MIN: z.coerce.number().int().positive().default(5),
  TRUST_PROXY: bool.default(false),
});

export type Config = z.infer<typeof EnvSchema>;

function load(): Config {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    // Refuse to start with a missing or wrong setting (TRD section 7)
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const c = parsed.data;
  if (c.MEDIA_DRIVER === 's3' && (!c.S3_BUCKET || !c.S3_ACCESS_KEY_ID || !c.S3_SECRET_ACCESS_KEY)) {
    throw new Error('MEDIA_DRIVER=s3 needs S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY');
  }
  if (c.NODE_ENV === 'production' && c.MCP_DEV_TOKEN && !c.MCP_ALLOW_IN_PRODUCTION) {
    throw new Error('MCP_DEV_TOKEN is for local testing only; remove it from the production environment (or set MCP_ALLOW_IN_PRODUCTION=true on a test server)');
  }
  return c;
}

export const config: Config = load();
