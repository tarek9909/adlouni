/**
 * /mcp: the store's actions as MCP tools, so Claude can run the dashboard from a chat.
 * /upload/:token: the page a person opens to add product photos (see uploadLinks.ts).
 *
 * Callers sign in with OAuth (see oauth.ts) and act as the staff member who approved them, or use
 * the server's own token (MCP_DEV_TOKEN, acting as MCP_DEV_STAFF_EMAIL). Off in production unless
 * MCP_ALLOW_IN_PRODUCTION is set (a hosted test server).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { findAccessToken, resourceMetadataUrl } from './oauth.ts';
import { loadStaff } from '../middleware/core.ts';
import { can, type StaffContext } from '../types.ts';
import { adminApi, ApiError, type AdminApi } from './bridge.ts';
import { buildMcpServer } from './server.ts';
import { isSpent, markSpent, readUploadLink, unmarkSpent, type UploadLink } from './uploadLinks.ts';

/**
 * On in development, and in production only with MCP_ALLOW_IN_PRODUCTION (a hosted test server).
 * Callers sign in with OAuth (claude.ai, the phone app) or, where it is set, the server's own
 * access token MCP_DEV_TOKEN (Claude Code, Codex).
 */
export const mcpEnabled = (): boolean => config.NODE_ENV !== 'production' || config.MCP_ALLOW_IN_PRODUCTION;
const devTokenSet = () => Boolean(config.MCP_DEV_TOKEN && config.MCP_DEV_STAFF_EMAIL);

const digest = (s: string) => createHash('sha256').update(s).digest();
const sameToken = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

const rpcError = (res: Response, status: number, message: string) => res.status(status).json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null });

/** The server token's own connection row, so it shows (with when it was last used) beside OAuth ones and can be revoked. */
const devClientId = () => `server-token-${digest(config.MCP_DEV_TOKEN!).toString('hex').slice(0, 12)}`;

async function devTokenAllowed(staffId: number): Promise<boolean> {
  const clientId = devClientId();
  const rows = await db.selectFrom('oauth_connections').select(['id', 'revoked_at', 'last_used_at']).where('client_id', '=', clientId).execute();
  if (rows.some((r) => r.revoked_at)) return false; // revoked in the dashboard: refused until the token itself is changed
  const row = rows[0];
  if (!row) {
    await db.insertInto('oauth_clients').values({ client_id: clientId, info_json: JSON.stringify({ client_id: clientId, client_name: 'Access token in the server settings', redirect_uris: [] }) }).ignore().execute();
    await db.insertInto('oauth_connections').values({ client_id: clientId, staff_id: staffId, client_name: 'Access token in the server settings (MCP_DEV_TOKEN)', last_used_at: new Date() }).execute();
  } else if (!row.last_used_at || Date.now() - row.last_used_at.getTime() > 60_000) {
    await db.updateTable('oauth_connections').set({ last_used_at: new Date() }).where('id', '=', row.id).execute();
  }
  return true;
}

type Who = { staff: StaffContext } | { status: number; message: string };

async function staffFor(req: Request): Promise<Who> {
  const header = req.get('authorization') ?? '';
  const token = /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, '').trim() : '';
  if (!token) return { status: 401, message: 'Sign in to use this store: an access token is required.' };
  let staff: StaffContext | null;
  if (devTokenSet() && sameToken(token, config.MCP_DEV_TOKEN!)) {
    if (config.MCP_DEV_TOKEN_EXPIRES_AT && config.MCP_DEV_TOKEN_EXPIRES_AT <= new Date()) return { status: 401, message: 'This access token has expired. Connect with sign-in instead.' };
    staff = await loadStaff({ email: config.MCP_DEV_STAFF_EMAIL! });
    if (staff && !(await devTokenAllowed(staff.id))) return { status: 401, message: 'This access token was revoked in the dashboard.' };
  } else {
    const found = await findAccessToken(token);
    if (!found) return { status: 401, message: 'The access token is not valid or has expired.' };
    // a token made for another server is not accepted here (RFC 8707)
    if (found.resource && !sameResource(found.resource, `${publicOrigin(req)}/mcp`)) return { status: 401, message: 'This access token is for another server.' };
    staff = await loadStaff({ id: found.staffId });
  }
  if (!staff) return { status: 403, message: 'The staff account for this connection does not exist or is switched off.' };
  if (!can(staff, 'assistant', 'view')) return { status: 403, message: 'This staff account is not allowed to use the assistant.' };
  return { staff };
}

const sameResource = (a: string, b: string) => a.replace(/#.*$/, '').replace(/\/$/, '') === b.replace(/#.*$/, '').replace(/\/$/, '');

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const first = (v: string | undefined) => v?.split(',')[0]?.trim() || undefined;

/**
 * The address people use to reach this API, for links handed out in a chat. PUBLIC_API_URL wins.
 * Otherwise it comes from the request; behind a reverse proxy on the same machine (nginx on the
 * test server, where TRUST_PROXY may be off) its X-Forwarded-Proto and -Host are believed, so
 * the link is https://<public host>/... and not http://127.0.0.1:4310/...
 */
export function publicOrigin(req: Request): string {
  if (config.PUBLIC_API_URL) return config.PUBLIC_API_URL.replace(/\/+$/, '');
  const fromProxy = config.TRUST_PROXY || LOOPBACK.has(req.socket.remoteAddress ?? '');
  const proto = (fromProxy && first(req.get('x-forwarded-proto'))) || req.protocol;
  const given = (fromProxy && first(req.get('x-forwarded-host'))) || req.get('host');
  // a host name and port only: anything else would make a broken (or misleading) link
  const host = given && /^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-fA-F:]+\](:\d{1,5})?$/.test(given) ? given : `localhost:${req.socket.localPort}`;
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

export const mcpRouter = Router();

mcpRouter.post('/mcp', async (req, res) => {
  if (!mcpEnabled()) return void rpcError(res, 404, 'Not found.');
  const who = await staffFor(req);
  if ('status' in who) {
    // tells claude.ai where to sign in (MCP authorization, RFC 9728)
    const meta = resourceMetadataUrl();
    if (who.status === 401) res.setHeader('WWW-Authenticate', `Bearer error="invalid_token", error_description="${who.message.replace(/"/g, "'")}"${meta ? `, resource_metadata="${meta}"` : ''}`);
    return void rpcError(res, who.status, who.message);
  }
  const port = req.socket.localPort!;
  const api = adminApi(port, who.staff);
  const server = buildMcpServer({
    staff: who.staff,
    api,
    publicOrigin: publicOrigin(req),
    localFiles: config.NODE_ENV !== 'production',
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    api.close();
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

// No server-to-client stream and no sessions to end: the transport is plain request and response
mcpRouter.all('/mcp', (_req, res) => {
  res.setHeader('Allow', 'POST');
  rpcError(res, mcpEnabled() ? 405 : 404, mcpEnabled() ? 'Method not allowed.' : 'Not found.');
});

/* ------------------------------ photo upload page ------------------------------ */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// No scripts: the page works as a plain form, which the API's content security policy requires
function page(heading: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(heading)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f6f4f1;color:#1a1a1a}main{max-width:26rem;margin:12vh auto;padding:1.5rem;background:#fff;border:1px solid #e3ded7;border-radius:12px}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:.5rem 0;color:#555}input[type=file]{display:block;width:100%;margin:1rem 0;font:inherit}button{font:inherit;width:100%;padding:.75rem;border:0;border-radius:8px;background:#1a1a1a;color:#fff;cursor:pointer}.err{color:#a3261d}</style>
</head><body><main><h1>${esc(heading)}</h1>${body}</main></body></html>`;
}

const expiredPage = () => page('This link has expired', '<p>Ask Claude for a new upload link and open it within 15 minutes.</p>');
const spentPage = () => page('This link was already used', '<p>The slide was created. Go back to Claude; ask for a new link to change its picture.</p>');

/** The page for one link: several photos for a product, one picture for a home slide. */
function formPage(link: UploadLink, title: string, problem?: string): string {
  const err = problem ? `<p class="err">${esc(problem)}</p>` : '';
  if (link.kind === 'product') {
    return page(
      `Add photos to ${title}`,
      `${err}<p>Choose up to 10 photos (JPEG, PNG, WebP or HEIC, 15 MB each).</p>
<form method="post" enctype="multipart/form-data"><input type="file" name="files" accept="image/*" multiple required><button type="submit">Upload</button></form>`,
    );
  }
  const what = link.slideId ? `Choose the new picture for the home slide "${esc(title)}".` : `Choose the picture for the new home slide "${esc(title)}". The slide is created when it arrives.`;
  return page(
    link.slideId ? 'Change a slide picture' : 'Add a home slide',
    `${err}<p>${what}</p><p>One picture, wide (about 16:9), JPEG, PNG, WebP or HEIC, up to 15 MB.</p>
<form method="post" enctype="multipart/form-data"><input type="file" name="files" accept="image/*" required><button type="submit">Upload</button></form>`,
  );
}

const uploadFiles = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 10 } }).array('files', 10);

function uploadProblem(err: unknown, max: number): string {
  const code = (err as { code?: string })?.code;
  if (code === 'LIMIT_FILE_SIZE') return 'One of the pictures is larger than 15 MB.';
  if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') return max === 1 ? 'Choose one picture.' : 'Upload up to 10 photos at a time.';
  return 'The upload could not be read. Try again.';
}

/** What a link stands for right now: what it adds to (its title) and a client acting as the staff member who asked for it. */
async function openLink(req: Request, res: Response, token: string): Promise<{ link: UploadLink; title: string; api: AdminApi } | null> {
  const link = readUploadLink(token);
  const staff = link ? await loadStaff({ id: link.staffId }) : null;
  if (!link || !staff) return null;
  const api = adminApi(req.socket.localPort!, staff);
  res.on('close', () => api.close());
  try {
    if (link.kind === 'product') return { link, title: (await api.get(`/products/${link.productId}`)).title as string, api };
    if (link.slideId === null) return link.slide?.title ? { link, title: link.slide.title, api } : null;
    const slides = (await api.get('/home-slides')).items as Array<{ id: number; title: string }>;
    const slide = slides.find((s) => s.id === link.slideId);
    return slide ? { link, title: slide.title, api } : null;
  } catch {
    return null;
  }
}

mcpRouter.get('/upload/:token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (isSpent(req.params.token)) return void res.status(410).send(spentPage());
  const open = await openLink(req, res, req.params.token);
  if (!open) return void res.status(410).send(expiredPage());
  res.send(formPage(open.link, open.title));
});

mcpRouter.post('/upload/:token', async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const token = req.params.token;
  if (isSpent(token)) return void res.status(410).send(spentPage());
  // Check the link before reading the body, so a dead link never makes the server buffer files
  const open = await openLink(req, res, token);
  if (!open) return void res.status(410).send(expiredPage());
  const { link, title, api } = open;
  const max = link.kind === 'product' ? 10 : 1;
  uploadFiles(req, res, async (err: unknown) => {
    try {
      if (err) return void res.status(400).send(formPage(link, title, uploadProblem(err, max)));
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (!files.length) return void res.status(422).send(formPage(link, title, max === 1 ? 'Choose a picture.' : 'Choose at least one photo.'));
      if (files.length > max) return void res.status(400).send(formPage(link, title, uploadProblem({ code: 'LIMIT_FILE_COUNT' }, max)));
      const blob = (f: Express.Multer.File) => new Blob([new Uint8Array(f.buffer)], { type: f.mimetype });

      if (link.kind === 'product') {
        const form = new FormData();
        for (const f of files) form.append('files', blob(f), f.originalname);
        if (link.colourId) form.append('colourId', String(link.colourId));
        await api.upload('POST', `/products/${link.productId}/photos`, form);
        const n = files.length;
        return void res
          .status(201)
          .send(page(`${n} photo${n === 1 ? '' : 's'} added`, `<p>${n === 1 ? 'It is' : 'They are'} now on ${esc(title)}. Go back to Claude and say you are done.</p><p><a href="">Add more photos</a></p>`));
      }

      const form = new FormData();
      form.append('image', blob(files[0]!), files[0]!.originalname);
      if (link.slideId) {
        await api.upload('PATCH', `/home-slides/${link.slideId}`, form);
        return void res.status(200).send(page('Picture changed', `<p>The slide "${esc(title)}" has its new picture. Go back to Claude and say you are done.</p>`));
      }
      // multipart cannot carry null, and a new slide has nothing to clear
      for (const [k, v] of Object.entries(link.slide ?? {})) if (v !== null && v !== undefined) form.append(k, String(v));
      markSpent(token, link.exp); // before the call: a second submit while this one runs must not make a second slide
      try {
        await api.upload('POST', '/home-slides', form);
      } catch (e) {
        unmarkSpent(token);
        throw e;
      }
      res.status(201).send(page('Slide added', `<p>The slide "${esc(title)}" is on the home page list${link.slide?.isActive === false ? ' (switched off for now)' : ''}. Go back to Claude and say you are done.</p>`));
    } catch (e) {
      if (e instanceof ApiError) return void res.status(e.status).send(formPage(link, title, e.message));
      next(e);
    }
  });
});
