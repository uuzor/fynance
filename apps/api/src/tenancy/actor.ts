import type { PoolClient } from 'pg';
import { getRequestContext } from '../observability/request-context.js';

/**
 * Attribute office actions to the signed-in session when one is present.
 * Internal jobs (webhooks, workers) have no request context; Convex falls back
 * to the org's most senior member so audit rows still have an actor.
 */
export function requestActorId(orgId: string): string | null {
  const context = getRequestContext();
  if (context?.userId && context.orgId === orgId) return context.userId;
  return null;
}

/** Postgres fallback retained while the remaining domains finish moving. */
export async function resolveActorId(client: PoolClient, orgId: string): Promise<string | null> {
  const context = getRequestContext();
  if (context?.userId && context.orgId === orgId) return context.userId;
  const actor = await client.query<{ user_id: string }>(
    `select user_id from membership
      where org_id = $1
      order by case role when 'owner' then 0 when 'office' then 1 when 'bookkeeper' then 2 else 3 end, created_at
      limit 1`,
    [orgId],
  );
  return actor.rows[0]?.user_id ?? null;
}
