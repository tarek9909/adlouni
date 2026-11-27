/**
 * OAuth 2.1 sign-in for the assistant, so claude.ai (and the Claude phone app) can connect to /mcp.
 *
 * The MCP SDK provides the standard endpoints (metadata, client registration, /authorize, /token,
 * /revoke, with PKCE checks); this file is the store behind them:
 * - a client registers itself (kept in oauth_clients);
 * - /authorize shows a sign-in page: a staff member signs in with their dashboard email and
 *   password and approves the app, which makes a connection (oauth_connections);
 * - the app trades the one-time code for an access token (1 hour) and a refresh token (30 days,
 *   replaced on every use; reusing an old one ends the connection);
 * - each /mcp call then acts as that staff member, with their permissions, logged as the assistant.
 * Only SHA-256 hashes of codes and tokens are stored. Revoking a connection ends all its tokens.
 *
 * The page is a plain form (no scripts), like the photo upload page. Signing in here does not
 * create a dashboard session.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import { InvalidGrantError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import { createOAuthMetadata, mcpAuthMetadataRouter, mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { config } from '../config.ts';
import { db, withTx } from '../db/index.ts';
import { logActivity } from '../lib/audit.ts';
import { logger } from '../lib/logger.ts';
import { randomToken, sha256 } from '../lib/util.ts';
import { loadStaff } from '../middleware/core.ts';
import { checkStaffPassword } from '../modules/auth.ts';
import { can } from '../types.ts';

export const ACCESS_TOKEN_SECONDS = 60 * 60;
export const REFRESH_TOKEN_DAYS = 30;
const CODE_MINUTES = 10;
const SIGN_IN_MINUTES = 15;
const SCOPE = 'mcp';

/** The public address of this API, for the OAuth documents; null when it cannot be known (production without PUBLIC_API_URL). */
export function oauthIssuer(): URL | null {
  if (config.PUBLIC_API_URL) return new URL(config.PUBLIC_API_URL.replace(/\/+$/, ''));
  if (config.NODE_ENV === 'production') return null;
  return new URL(`http://localhost:${config.PORT}`);
}

/**
 * The issuer exactly as clients compare it: the address the metadata is published under, with no
 * trailing slash (RFC 8414 section 3.3). URL.href always adds one ("https://host/"), and claude.ai
 * refuses to connect when the metadata's issuer and the iss sent back after sign-in differ.
 */
export function issuerId(): string | null {
  const iss = oauthIssuer();
  return iss ? iss.href.replace(/\/+$/, '') : null;
}

/** Where a client looks up how to sign in for /mcp (sent in the 401 of an unsigned /mcp call). */
export function resourceMetadataUrl(): string | null {
  const iss = oauthIssuer();
  return iss ? new URL('/.well-known/oauth-protected-resource/mcp', iss).href : null;
}

/* ------------------------------- the store ------------------------------- */

const clientsStore: OAuthRegisteredClientsStore = {
  async getClient(clientId) {
    const row = await db.selectFrom('oauth_clients').select('info_json').where('client_id', '=', clientId).executeTakeFirst();
    if (!row) return undefined;
    return (typeof row.info_json === 'string' ? JSON.parse(row.info_json) : row.info_json) as OAuthClientInformationFull;
  },
  async registerClient(client) {
    const full = client as OAuthClientInformationFull;
    await db.insertInto('oauth_clients').values({ client_id: full.client_id, info_json: JSON.stringify(full) }).execute();
    logger.info({ clientId: full.client_id, name: full.client_name }, 'assistant app registered');
    return full;
  },
};

async function issueTokens(connectionId: number): Promise<OAuthTokens> {
  const access = randomToken(32);
  const refresh = randomToken(32);
  const now = Date.now();
  await db
    .insertInto('oauth_tokens')
    .values([
      { token_hash: sha256(access), connection_id: connectionId, kind: 'access', expires_at: new Date(now + ACCESS_TOKEN_SECONDS * 1000) },
      { token_hash: sha256(refresh), connection_id: connectionId, kind: 'refresh', expires_at: new Date(now + REFRESH_TOKEN_DAYS * 86_400_000) },
    ])
    .execute();
  return { access_token: access, token_type: 'bearer', expires_in: ACCESS_TOKEN_SECONDS, refresh_token: refresh, scope: SCOPE };
}

/** Ends a connection and every token it has (revoked by its staff member, an owner, or because a token was misused). */
export async function revokeConnection(connectionId: number, why: string, actor: Parameters<typeof logActivity>[1] = { type: 'system', staffId: null }): Promise<boolean> {
  const r = await db.updateTable('oauth_connections').set({ revoked_at: new Date() }).where('id', '=', connectionId).where('revoked_at', 'is', null).executeTakeFirst();
  await db.deleteFrom('oauth_tokens').where('connection_id', '=', connectionId).execute();
  const changed = Number(r.numUpdatedRows) > 0;
  if (changed) await logActivity(db, actor, 'assistant_connection', connectionId, 'revoke', undefined, { why });
  return changed;
}

export const oauthProvider: OAuthServerProvider = {
  get clientsStore() {
    return clientsStore;
  },

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
    const request: SignInRequest = {
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      state: params.state,
      resource: params.resource?.href,
      exp: Date.now() + SIGN_IN_MINUTES * 60_000,
    };
    sendSignInPage(res, client, params.redirectUri, sealRequest(request));
  },

  async challengeForAuthorizationCode(client, code) {
    const row = await db
      .selectFrom('oauth_codes as c')
      .innerJoin('oauth_connections as k', 'k.id', 'c.connection_id')
      .select(['c.code_challenge', 'c.expires_at', 'c.used_at', 'k.client_id'])
      .where('c.code_hash', '=', sha256(code))
      .executeTakeFirst();
    if (!row || row.client_id !== client.client_id || row.used_at || row.expires_at <= new Date()) throw new InvalidGrantError('The sign-in code is not valid or has expired.');
    return row.code_challenge;
  },

  async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
    const connectionId = await withTx(async (trx) => {
      const row = await trx
        .selectFrom('oauth_codes as c')
        .innerJoin('oauth_connections as k', 'k.id', 'c.connection_id')
        .select(['c.connection_id', 'c.redirect_uri', 'c.expires_at', 'c.used_at', 'k.client_id', 'k.revoked_at'])
        .where('c.code_hash', '=', sha256(code))
        .forUpdate()
        .executeTakeFirst();
      if (!row || row.client_id !== client.client_id) throw new InvalidGrantError('The sign-in code is not valid.');
      if (row.used_at) return { reused: row.connection_id };
      if (row.expires_at <= new Date() || row.revoked_at) throw new InvalidGrantError('The sign-in code has expired.');
      if (redirectUri !== undefined && redirectUri !== row.redirect_uri) throw new InvalidGrantError('redirect_uri does not match the sign-in request.');
      await trx.updateTable('oauth_codes').set({ used_at: new Date() }).where('code_hash', '=', sha256(code)).execute();
      return row.connection_id;
    });
    if (typeof connectionId === 'object') {
      // a code used twice may have been stolen: end what the first use gave out (RFC 9700)
      await revokeConnection(connectionId.reused, 'sign-in code used twice');
      throw new InvalidGrantError('The sign-in code was already used.');
    }
    return issueTokens(connectionId);
  },

  async exchangeRefreshToken(client, refreshToken) {
    const hash = sha256(refreshToken);
    const result = await withTx(async (trx) => {
      const row = await trx
        .selectFrom('oauth_tokens as t')
        .innerJoin('oauth_connections as k', 'k.id', 't.connection_id')
        .select(['t.connection_id', 't.expires_at', 't.used_at', 'k.client_id', 'k.revoked_at'])
        .where('t.token_hash', '=', hash)
        .where('t.kind', '=', 'refresh')
        .forUpdate()
        .executeTakeFirst();
      if (!row || row.client_id !== client.client_id || row.revoked_at || row.expires_at <= new Date()) throw new InvalidGrantError('The refresh token is not valid. Connect again.');
      if (row.used_at) return { reused: row.connection_id };
      await trx.updateTable('oauth_tokens').set({ used_at: new Date() }).where('token_hash', '=', hash).execute();
      return row.connection_id;
    });
    if (typeof result === 'object') {
      // refresh tokens are replaced on every use; an old one coming back means it leaked
      await revokeConnection(result.reused, 'refresh token used twice');
      throw new InvalidGrantError('The refresh token was already used. Connect again.');
    }
    return issueTokens(result);
  },

  async verifyAccessToken(token): Promise<AuthInfo> {
    const found = await findAccessToken(token);
    if (!found) throw new InvalidTokenError('The access token is not valid or has expired.');
    return { token, clientId: found.clientId, scopes: [SCOPE], expiresAt: Math.floor(found.expiresAt.getTime() / 1000), resource: found.resource ? new URL(found.resource) : undefined, extra: { staffId: found.staffId, connectionId: found.connectionId } };
  },

  async revokeToken(client, request: OAuthTokenRevocationRequest) {
    const row = await db
      .selectFrom('oauth_tokens as t')
      .innerJoin('oauth_connections as k', 'k.id', 't.connection_id')
      .select(['t.connection_id', 'k.client_id'])
      .where('t.token_hash', '=', sha256(request.token))
      .executeTakeFirst();
    // an unknown or foreign token is ignored, as RFC 7009 asks
    if (row && row.client_id === client.client_id) await revokeConnection(row.connection_id, 'revoked by the app');
  },
};

export interface FoundToken {
  connectionId: number;
  staffId: number;
  clientId: string;
  resource: string | null;
  expiresAt: Date;
}

/** An access token's connection, or null when it is unknown, expired or revoked. Notes when it was last used. */
export async function findAccessToken(token: string): Promise<FoundToken | null> {
  const row = await db
    .selectFrom('oauth_tokens as t')
    .innerJoin('oauth_connections as k', 'k.id', 't.connection_id')
    .select(['t.connection_id', 't.expires_at', 'k.staff_id', 'k.client_id', 'k.resource', 'k.revoked_at', 'k.last_used_at'])
    .where('t.token_hash', '=', sha256(token))
    .where('t.kind', '=', 'access')
    .executeTakeFirst();
  if (!row || row.revoked_at || row.expires_at <= new Date()) return null;
  // once a minute at most: every tool call is a request
  if (!row.last_used_at || Date.now() - row.last_used_at.getTime() > 60_000) {
    await db.updateTable('oauth_connections').set({ last_used_at: new Date() }).where('id', '=', row.connection_id).execute();
  }
  return { connectionId: row.connection_id, staffId: row.staff_id, clientId: row.client_id, resource: row.resource, expiresAt: row.expires_at };
}

/* ------------------------------ sign-in page ------------------------------ */

interface SignInRequest {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  resource?: string;
  /** epoch ms: the page must be submitted within SIGN_IN_MINUTES */
  exp: number;
}

// the sign-in request travels in the form, sealed so it cannot be changed on the way back
const SEAL_KEY = createHmac('sha256', config.UPLOAD_LINK_SECRET ?? config.SETTINGS_SECRET ?? config.MCP_DEV_TOKEN ?? randomBytes(32).toString('hex'))
  .update('adlouni oauth sign-in v1')
  .digest();
const sealSig = (payload: string) => createHmac('sha256', SEAL_KEY).update(payload).digest('base64url');

function sealRequest(r: SignInRequest): string {
  const payload = Buffer.from(JSON.stringify(r)).toString('base64url');
  return `${payload}.${sealSig(payload)}`;
}

function openRequest(sealed: string): SignInRequest | null {
  const [payload, mac, extra] = String(sealed ?? '').split('.');
  if (!payload || !mac || extra !== undefined) return null;
  const a = Buffer.from(sealSig(payload));
  const b = Buffer.from(mac);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const r = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SignInRequest;
    return r.exp > Date.now() ? r : null;
  } catch {
    return null;
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(heading: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(heading)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f6f4f1;color:#1a1a1a}main{max-width:26rem;margin:10vh auto;padding:1.5rem;background:#fff;border:1px solid #e3ded7;border-radius:12px}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:.5rem 0;color:#555}label{display:block;margin:.75rem 0 .25rem;font-weight:600}input{box-sizing:border-box;width:100%;padding:.6rem;font:inherit;border:1px solid #cfc8be;border-radius:8px}.row{display:flex;gap:.5rem;margin-top:1rem}button{flex:1;font:inherit;padding:.75rem;border:0;border-radius:8px;background:#1a1a1a;color:#fff;cursor:pointer}button.no{background:#e9e4dc;color:#1a1a1a}.err{color:#a3261d}ul{color:#555;padding-left:1.2rem}</style>
</head><body><main>${body}</main></body></html>`;
}

/** The page may send its form back here and on to the app (Chrome checks form-action on the redirect too). */
function setPagePolicy(res: Response, redirectUri: string) {
  let target = "'self'";
  try {
    const u = new URL(redirectUri);
    // a custom scheme (a desktop or phone app) is allowed as a scheme, a web address as its origin
    target += ` ${u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : u.protocol}`;
  } catch {
    /* the SDK already checked the address */
  }
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; form-action ${target}; frame-ancestors 'none'; base-uri 'none'`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendSignInPage(res: Response, client: OAuthClientInformationFull, redirectUri: string, sealed: string, problem?: string, email = '', status = 200) {
  const app = client.client_name?.trim() || 'An app';
  const where = (() => {
    try {
      return new URL(redirectUri).host || redirectUri;
    } catch {
      return redirectUri;
    }
  })();
  setPagePolicy(res, redirectUri);
  res.status(status).send(
    page(
      'Connect to Adlouni',
      `<h1>Connect ${esc(app)} to Adlouni</h1>
<p><strong>${esc(app)}</strong> (${esc(where)}) wants to run the store as you: read and change products, orders, customers, codes and settings, as far as your account is allowed to.</p>
${problem ? `<p class="err">${esc(problem)}</p>` : ''}
<form method="post" action="/oauth/approve">
<input type="hidden" name="request" value="${esc(sealed)}">
<label for="email">Dashboard email</label><input id="email" name="email" type="email" autocomplete="username" value="${esc(email)}" required>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
<div class="row"><button type="submit" name="decision" value="deny" class="no" formnovalidate>Cancel</button><button type="submit" name="decision" value="approve">Sign in and allow</button></div>
</form>
<p>You can end this connection at any time in the dashboard: Settings, Assistant connections.</p>`,
    ),
  );
}

function redirectTo(res: Response, redirectUri: string, params: Record<string, string | undefined>) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  const iss = issuerId();
  if (iss) u.searchParams.set('iss', iss); // RFC 9207: says which server answered
  res.setHeader('Cache-Control', 'no-store');
  res.redirect(302, u.href);
}

const signInLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 5,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `${String(req.body?.email ?? '').toLowerCase()}|${req.ip}`,
  // the page shows the limit; a JSON error would strand the person on a blank screen
  handler: (req, res) => {
    const r = openRequest(req.body?.request);
    if (!r) return void res.status(429).send(page('Too many attempts', '<h1>Too many attempts</h1><p>Try again in 15 minutes.</p>'));
    void Promise.resolve(clientsStore.getClient(r.clientId)).then((c) =>
      c ? sendSignInPage(res, c, r.redirectUri, req.body.request, 'Too many attempts. Try again in 15 minutes.', '', 429) : res.status(429).end(),
    );
  },
  validate: { keyGeneratorIpFallback: false, xForwardedForHeader: false },
});

/** Sign-in and approval, then a one-time code back to the app. */
const approveRouter = Router();
approveRouter.post('/oauth/approve', express.urlencoded({ extended: false, limit: '20kb' }), signInLimiter, async (req: Request, res: Response) => {
  const sealed = String(req.body?.request ?? '');
  const r = openRequest(sealed);
  if (!r) {
    res.setHeader('Cache-Control', 'no-store');
    return void res.status(400).send(page('This sign-in has expired', `<h1>This sign-in has expired</h1><p>Go back to the app and connect again (the page works for ${SIGN_IN_MINUTES} minutes).</p>`));
  }
  const client = await clientsStore.getClient(r.clientId);
  if (!client) return void res.status(400).send(page('Unknown app', '<h1>Unknown app</h1><p>Go back to the app and connect again.</p>'));
  if (req.body?.decision !== 'approve') return void redirectTo(res, r.redirectUri, { error: 'access_denied', error_description: 'The person cancelled the connection.', state: r.state });

  const email = String(req.body?.email ?? '').slice(0, 190);
  const staffId = await checkStaffPassword(email, String(req.body?.password ?? '').slice(0, 200));
  if (!staffId) return void sendSignInPage(res, client, r.redirectUri, sealed, 'Email or password is not correct.', email, 401);
  const staff = await loadStaff({ id: staffId });
  if (!staff || !can(staff, 'assistant', 'view')) return void sendSignInPage(res, client, r.redirectUri, sealed, 'Your account is not allowed to use the assistant. Ask the owner.', email, 403);

  const code = randomToken(32);
  const actor = { type: 'staff' as const, staffId, requestId: req.id ? String(req.id) : null };
  await withTx(async (trx) => {
    const k = await trx
      .insertInto('oauth_connections')
      .values({ client_id: client.client_id, staff_id: staffId, client_name: client.client_name?.slice(0, 190) ?? null, scope: SCOPE, resource: r.resource ?? null })
      .executeTakeFirstOrThrow();
    const connectionId = Number(k.insertId);
    await trx.insertInto('oauth_codes').values({ code_hash: sha256(code), connection_id: connectionId, code_challenge: r.codeChallenge, redirect_uri: r.redirectUri, expires_at: new Date(Date.now() + CODE_MINUTES * 60_000) }).execute();
    await logActivity(trx, actor, 'assistant_connection', connectionId, 'approve', undefined, { app: client.client_name ?? client.client_id, redirect: new URL(r.redirectUri).host || r.redirectUri });
  });
  redirectTo(res, r.redirectUri, { code, state: r.state });
});

/**
 * Every OAuth route: /.well-known/oauth-authorization-server, /.well-known/oauth-protected-resource/mcp,
 * /register, /authorize, /token, /revoke (from the SDK) and /oauth/approve (the sign-in form above).
 * Off (an empty router) when the public address is unknown: production without PUBLIC_API_URL.
 */
export function oauthRouter(): Router {
  const router = Router();
  const issuer = oauthIssuer();
  if (!issuer) {
    logger.warn('assistant OAuth sign-in is off: set PUBLIC_API_URL (the https address of this API) to switch it on');
    return router;
  }
  router.use(approveRouter);
  const options = {
    provider: oauthProvider,
    issuerUrl: issuer,
    resourceServerUrl: new URL('/mcp', issuer),
    resourceName: 'Adlouni store',
    scopesSupported: [SCOPE],
  };
  // Both metadata documents with the slash-less issuer (see issuerId); mounted first, so they answer
  // before the SDK's own copies, which publish issuer.href
  router.use(mcpAuthMetadataRouter({ ...options, oauthMetadata: { ...createOAuthMetadata(options), issuer: issuerId()! } }));
  router.use(
    mcpAuthRouter({
      ...options,
      // apps register once and keep their secret; a 30-day expiry would break claude.ai's connection
      clientRegistrationOptions: { clientSecretExpirySeconds: 0, rateLimit: { validate: { xForwardedForHeader: false } } },
      authorizationOptions: { rateLimit: { validate: { xForwardedForHeader: false } } },
      tokenOptions: { rateLimit: { validate: { xForwardedForHeader: false } } },
      revocationOptions: { rateLimit: { validate: { xForwardedForHeader: false } } },
    }),
  );
  return router;
}

/** Cleanup for the daily job: codes and tokens past their time. */
export async function deleteExpiredOauth(): Promise<number> {
  const now = new Date();
  const a = await db.deleteFrom('oauth_codes').where('expires_at', '<', now).executeTakeFirst();
  const b = await db.deleteFrom('oauth_tokens').where('expires_at', '<', now).executeTakeFirst();
  return Number(a.numDeletedRows) + Number(b.numDeletedRows);
}
