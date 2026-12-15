/**
 * The apps connected to the assistant (MCP): OAuth connections (claude.ai, the phone app) and the
 * server's own access token once it has been used. An owner sees and can end every connection;
 * other staff see and end their own. (The assistant is owner-only for now, decision D7: the dashboard
 * never gives staff an Assistant permission, so in practice only owners have connections.)
 */
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { actorFrom } from '../lib/audit.ts';
import { forbidden, notFound, parse } from '../lib/errors.ts';
import { revokeConnection } from '../mcp/oauth.ts';

export const assistantConnectionsRouter = Router();

assistantConnectionsRouter.get('/', async (req, res) => {
  const me = req.staff!;
  let q = db
    .selectFrom('oauth_connections as k')
    .innerJoin('staff as s', 's.id', 'k.staff_id')
    .select(['k.id', 'k.client_name', 'k.client_id', 'k.created_at', 'k.last_used_at', 'k.revoked_at', 's.id as staff_id', 's.name as staff_name', 's.email as staff_email'])
    .where('k.revoked_at', 'is', null)
    .orderBy('k.id', 'desc');
  if (me.role !== 'owner') q = q.where('k.staff_id', '=', me.id);
  const rows = await q.execute();
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      app: r.client_name ?? 'Unnamed app',
      kind: r.client_id.startsWith('server-token-') ? 'server_token' : 'oauth',
      staff: { id: r.staff_id, name: r.staff_name, email: r.staff_email },
      connectedAt: r.created_at,
      lastUsedAt: r.last_used_at,
    })),
  });
});

assistantConnectionsRouter.post('/:id/revoke', async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  const k = await db.selectFrom('oauth_connections').select(['id', 'staff_id', 'revoked_at']).where('id', '=', id).executeTakeFirst();
  if (!k || k.revoked_at) throw notFound('Connection');
  if (req.staff!.role !== 'owner' && k.staff_id !== req.staff!.id) throw forbidden('Only an owner can end another person’s connection.');
  await revokeConnection(id, 'ended in the dashboard', actorFrom(req));
  res.status(204).end();
});
