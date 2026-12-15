import { resolve } from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import { sql } from 'kysely';
import { config } from './config.ts';
import { db } from './db/index.ts';
import { logger, requestLog } from './lib/logger.ts';
import { PERF_ON, perfMiddleware } from './lib/perf.ts';
import { attachRequestId, errorHandler, loadSession, notFoundHandler, requireCsrfHeader, requireStaff } from './middleware/core.ts';
import { oauthRouter } from './mcp/oauth.ts';
import { mcpEnabled, mcpRouter } from './mcp/router.ts';
import { assistantConnectionsRouter } from './modules/assistant-connections.ts';
import { authRouter } from './modules/auth.ts';
import { campaignsRouter } from './modules/campaigns.ts';
import { emailSettingsRouter, unsubscribeRouter } from './modules/email.ts';
import { categoriesRouter, sizeChartsRouter, sizeSetsRouter } from './modules/catalog.ts';
import { activityRouter, contentRouter, deliveryRouter } from './modules/content.ts';
import { codesRouter, loyaltyRouter, promotionsRouter } from './modules/marketing.ts';
import { customersRouter, ordersRouter } from './modules/orders-admin.ts';
import { productsRouter } from './modules/products.ts';
import { reportsRouter } from './modules/reports.ts';
import { seoRouter } from './modules/seo.ts';
import { staffRouter } from './modules/staff.ts';
import { storeRouter } from './modules/store.ts';

/** The photo storage's origin when it is on another host (an S3 bucket or a CDN), for media-src. */
function mediaOrigin(): string[] {
  try {
    return /^https?:\/\//.test(config.MEDIA_PUBLIC_URL) ? [new URL(config.MEDIA_PUBLIC_URL).origin] : [];
  } catch {
    return [];
  }
}

export function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY ? 1 : false);
  app.set('etag', false); // record ETags are set explicitly where they mean something

  if (PERF_ON) app.use(perfMiddleware); // first, so its clock covers every other middleware
  app.use(attachRequestId);
  if (config.NODE_ENV !== 'test') app.use(requestLog);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          // the home page's banner video is served from the photo storage (local /media or the S3 bucket)
          mediaSrc: ["'self'", ...mediaOrigin()],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/v1/health', async (_req, res) => {
    await sql`SELECT 1`.execute(db);
    res.json({ ok: true, time: new Date().toISOString() });
  });

  // Public store API: any origin of the store
  const store = Router();
  // admin paths skip the store router entirely: otherwise its CORS answers the dashboard's
  // preflights with the store's origin before the admin router's own CORS is reached
  store.use((req, _res, next) => (req.path === '/admin' || req.path.startsWith('/admin/') ? next('router') : next()));
  store.use(cors({ origin: config.STORE_ORIGIN, credentials: false }));
  store.use(unsubscribeRouter);
  store.use(storeRouter);
  app.use('/api/v1', store);

  // Admin API: only the admin app's origin, cookie session, CSRF header on writes
  const admin = Router();
  admin.use(cors({ origin: config.ADMIN_ORIGIN, credentials: true, exposedHeaders: ['ETag', 'X-Request-Id'] }));
  admin.use(requireCsrfHeader);
  admin.use(loadSession);
  admin.use('/auth', authRouter);
  admin.use(requireStaff);
  admin.use('/staff', staffRouter);
  admin.use('/categories', categoriesRouter);
  admin.use('/size-sets', sizeSetsRouter);
  admin.use('/size-charts', sizeChartsRouter);
  admin.use('/products', productsRouter);
  admin.use('/orders', ordersRouter);
  admin.use('/customers', customersRouter);
  admin.use('/promotions', promotionsRouter);
  admin.use('/codes', codesRouter);
  admin.use('/loyalty/campaigns', campaignsRouter);
  admin.use('/loyalty', loyaltyRouter);
  admin.use('/delivery-areas', deliveryRouter);
  admin.use('/activity', activityRouter);
  admin.use('/reports', reportsRouter);
  admin.use('/settings/email', emailSettingsRouter);
  admin.use('/assistant-connections', assistantConnectionsRouter);
  admin.use('/', contentRouter);
  app.use('/api/v1/admin', admin);
  app.use('/api', notFoundHandler);

  // The store's actions as MCP tools for Claude, and the photo upload page those tools link to.
  // OAuth sign-in for it (claude.ai): /.well-known/*, /register, /authorize, /token, /revoke, /oauth/approve
  if (mcpEnabled()) app.use(oauthRouter());
  app.use(mcpRouter);

  // Photos stored on local disk (development); production serves them from object storage
  if (config.MEDIA_DRIVER === 'local') {
    app.use('/media', express.static(resolve(config.MEDIA_DIR), { immutable: true, maxAge: '365d', fallthrough: false }));
  }

  app.use(seoRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
