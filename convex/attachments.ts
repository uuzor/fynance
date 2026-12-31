import { v } from 'convex/values';
import { query } from './_generated/server';
import { getByUuid } from './lib';

export const open = query({
  args: { orgId: v.string(), attachmentId: v.string() },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'attachment', args.attachmentId);
    if (!row || row.org_id !== args.orgId) return null;
    return {
      storage_key: row.storage_key,
      content_type: row.content_type,
      size_bytes: row.size_bytes,
    };
  },
});
