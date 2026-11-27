/**
 * /mcp: the store's actions as MCP tools, so Claude can run the dashboard from a chat.
 * /upload/:token: the page a person opens to add product photos (see uploadLinks.ts).
 *
 * For now the endpoint is for local testing only: one bearer token that acts as one
 * staff member (MCP_DEV_TOKEN, MCP_DEV_STAFF_EMAIL), and it is switched off in production.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config } from '../config.ts';
import { loadStaff } from '../middleware/core.ts';
import { can, type StaffContext } from '../types.ts';
import { adminApi, ApiError, type AdminApi } from './bridge.ts';
import { buildMcpServer } from './server.ts';
import { readUploadLink, type UploadLink } from './uploadLinks.ts';

export const mcpEnabled = (): boolean => (config.NODE_ENV !== 'production' || config.MCP_ALLOW_IN_PRODUCTION) && Boolean(config.MCP_DEV_TOKEN && config.MCP_DEV_STAFF_EMAIL);

const digest = (s: string) => createHash('sha256').update(s).digest();
const sameToken = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

const rpcError = (res: Response, status: number, message: string) => res.status(status).json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null });

async function staffFor(req: Request): Promise<{ staff: StaffContext } | { status: number; message: string }> {
  const header = req.get('authorization') ?? '';
  const token = /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, '').trim() : '';
  if (!token || !sameToken(token, config.MCP_DEV_TOKEN!)) return { status: 401, message: 'A valid access token is required.' };
  const staff = await loadStaff({ email: config.MCP_DEV_STAFF_EMAIL! });
  if (!staff) return { status: 403, message: 'The staff account for this connection does not exist or is switched off.' };
  if (!can(staff, 'assistant', 'view')) return { status: 403, message: 'This staff account is not allowed to use the assistant.' };
  return { staff };
}

export const mcpRouter = Router();

mcpRouter.post('/mcp', async (req, res) => {
  if (!mcpEnabled()) return void rpcError(res, 404, 'Not found.');
  const who = await staffFor(req);
  if ('status' in who) {
    if (who.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
    return void rpcError(res, who.status, who.message);
  }
  const port = req.socket.localPort!;
  const api = adminApi(port, who.staff);
  const server = buildMcpServer({
    staff: who.staff,
    api,
    publicOrigin: `${req.protocol}://${req.get('host') ?? `localhost:${port}`}`,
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

const formPage = (productTitle: string, problem?: string) =>
  page(
    `Add photos to ${productTitle}`,
    `${problem ? `<p class="err">${esc(problem)}</p>` : ''}<p>Choose up to 10 photos (JPEG, PNG, WebP or HEIC, 15 MB each).</p>
<form method="post" enctype="multipart/form-data"><input type="file" name="files" accept="image/*" multiple required><button type="submit">Upload</button></form>`,
  );

const uploadPhotos = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 10 } }).array('files', 10);

function uploadProblem(err: unknown): string {
  const code = (err as { code?: string })?.code;
  if (code === 'LIMIT_FILE_SIZE') return 'One of the photos is larger than 15 MB.';
  if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') return 'Upload up to 10 photos at a time.';
  return 'The upload could not be read. Try again.';
}

/** What a link stands for right now: the product's title and a client acting as the staff member who asked for it. */
async function openLink(req: Request, res: Response, token: string): Promise<{ link: UploadLink; title: string; api: AdminApi } | null> {
  const link = readUploadLink(token);
  const staff = link ? await loadStaff({ id: link.staffId }) : null;
  if (!link || !staff) return null;
  const api = adminApi(req.socket.localPort!, staff);
  res.on('close', () => api.close());
  try {
    return { link, title: (await api.get(`/products/${link.productId}`)).title as string, api };
  } catch {
    return null;
  }
}

mcpRouter.get('/upload/:token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const open = await openLink(req, res, req.params.token);
  if (!open) return void res.status(410).send(expiredPage());
  res.send(formPage(open.title));
});

mcpRouter.post('/upload/:token', async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  // Check the link before reading the body, so a dead link never makes the server buffer files
  const open = await openLink(req, res, req.params.token);
  if (!open) return void res.status(410).send(expiredPage());
  const { link, title, api } = open;
  uploadPhotos(req, res, async (err: unknown) => {
    try {
      if (err) return void res.status(400).send(formPage(title, uploadProblem(err)));
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (!files.length) return void res.status(422).send(formPage(title, 'Choose at least one photo.'));
      const form = new FormData();
      for (const f of files) form.append('files', new Blob([new Uint8Array(f.buffer)], { type: f.mimetype }), f.originalname);
      if (link.colourId) form.append('colourId', String(link.colourId));
      await api.upload('POST', `/products/${link.productId}/photos`, form);
      const n = files.length;
      res.status(201).send(
        page(`${n} photo${n === 1 ? '' : 's'} added`, `<p>${n === 1 ? 'It is' : 'They are'} now on ${esc(title)}. Go back to Claude and say you are done.</p><p><a href="">Add more photos</a></p>`),
      );
    } catch (e) {
      if (e instanceof ApiError) return void res.status(e.status).send(formPage(title, e.message));
      next(e);
    }
  });
});
