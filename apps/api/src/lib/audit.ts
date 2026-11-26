import type { Request } from 'express';
import type { Db, Tx } from '../db/index.ts';

export interface Actor {
  type: 'staff' | 'assistant' | 'system' | 'customer';
  staffId: number | null;
  onBehalfOf?: number | null;
  requestId?: string | null;
}

export const systemActor: Actor = { type: 'system', staffId: null };

export function actorFrom(req: Request): Actor {
  const requestId = req.id ? String(req.id) : null;
  // Changes made through the MCP bridge show as "Assistant", on behalf of the staff member it acts for
  if (req.viaAssistant) return { type: 'assistant', staffId: null, onBehalfOf: req.staff?.id ?? null, requestId };
  return { type: 'staff', staffId: req.staff?.id ?? null, requestId };
}

/** Appends to the activity log (append-only for the application user, backend plan section 10). */
export async function logActivity(
  q: Db | Tx,
  actor: Actor,
  entity: string,
  entityId: number | null,
  action: string,
  before?: unknown,
  after?: unknown,
): Promise<void> {
  await q
    .insertInto('activity_log')
    .values({
      actor_type: actor.type,
      actor_staff_id: actor.staffId,
      on_behalf_of_staff_id: actor.onBehalfOf ?? null,
      entity,
      entity_id: entityId,
      action,
      before_json: before === undefined ? null : JSON.stringify(before),
      after_json: after === undefined ? null : JSON.stringify(after),
      request_id: actor.requestId ?? null,
    })
    .execute();
}
