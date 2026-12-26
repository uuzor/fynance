import type { PoolClient } from 'pg';

/**
 * Until sessions exist, attribute office actions to the org's most senior member.
 */
export async function resolveActorId(client: PoolClient, orgId: string): Promise<string | null> {
  const actor = await client.query<{ user_id: string }>(
    `select user_id from membership
      where org_id = $1
      order by case role when 'owner' then 0 when 'office' then 1 when 'bookkeeper' then 2 else 3 end, created_at
      limit 1`,
    [orgId],
  );
  return actor.rows[0]?.user_id ?? null;
}
