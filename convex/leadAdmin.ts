import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { clean, cleanAll, fail, getByUuid, manyBy, newId, nowIso } from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));
const STATUSES = new Set(['new', 'contacted', 'qualified', 'converted', 'lost', 'spam']);

function cleanLead(row: any) {
  const lead = clean(row);
  return {
    id: lead.id,
    name: lead.name,
    email: lead.email,
    company: lead.company,
    phone: lead.phone_e164,
    trade: lead.trade,
    message: lead.message,
    source: lead.source,
    landingPath: lead.landing_path,
    referrer: lead.referrer,
    utmSource: lead.utm_source,
    utmMedium: lead.utm_medium,
    utmCampaign: lead.utm_campaign,
    utmContent: lead.utm_content,
    utmTerm: lead.utm_term,
    consentMarketing: lead.consent_marketing,
    consentAt: lead.consent_at,
    status: lead.status,
    adminNotes: lead.admin_notes,
    ownerUserId: lead.owner_user_id,
    lastContactedAt: lead.last_contacted_at,
    convertedOrgId: lead.converted_org_id,
    createdAt: lead.created_at,
    updatedAt: lead.updated_at,
  };
}

export const list = query({
  args: {
    status: nullableString,
    q: nullableString,
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query('landing_lead').collect();
    const needle = (args.q ?? '').trim().toLowerCase();
    const filtered = rows
      .filter((row) => !args.status || row.status === args.status)
      .filter((row) => {
        if (!needle) return true;
        return [row.name, row.email, row.company, row.phone_e164, row.trade, row.message]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(needle));
      })
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const counts = rows.reduce<Record<string, number>>((out, row) => {
      out[row.status] = (out[row.status] ?? 0) + 1;
      return out;
    }, {});
    return {
      items: cleanAll(filtered.slice(0, Math.min(Math.max(Math.trunc(args.limit ?? 100), 1), 500))).map(cleanLead),
      counts,
      total: rows.length,
    };
  },
});

export const get = query({
  args: { id: v.string() },
  handler: async (ctx, args) => {
    const lead = await getByUuid(ctx, 'landing_lead', args.id);
    if (!lead) return null;
    const events = await manyBy(ctx, 'landing_lead_event', 'by_lead', { lead_id: args.id });
    return {
      lead: cleanLead(lead),
      events: cleanAll(
        events.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
      ),
    };
  },
});

export const update = mutation({
  args: {
    id: v.string(),
    status: v.optional(v.string()),
    adminNotes: nullableString,
    ownerUserId: nullableString,
    actorId: nullableString,
  },
  handler: async (ctx, args) => {
    const lead = await getByUuid(ctx, 'landing_lead', args.id);
    if (!lead) fail('not_found', 'lead not found');
    const now = nowIso();
    const patch: Record<string, unknown> = { updated_at: now };
    if (args.status !== undefined) {
      if (!STATUSES.has(args.status)) fail('bad_request', 'status is not supported');
      patch.status = args.status;
      if (args.status === 'contacted') patch.last_contacted_at = now;
    }
    if (args.adminNotes !== undefined) patch.admin_notes = args.adminNotes ?? null;
    if (args.ownerUserId !== undefined) patch.owner_user_id = args.ownerUserId ?? null;
    await ctx.db.patch(lead._id, patch);
    const changed = Object.keys(patch).filter((key) => key !== 'updated_at');
    if (changed.length > 0) {
      await ctx.db.insert('landing_lead_event', {
        id: newId(),
        lead_id: lead.id,
        type: args.status !== undefined ? 'status_changed' : 'updated',
        actor_type: 'admin',
        actor_id: args.actorId ?? null,
        detail: {
          status: args.status ?? null,
          adminNotes: args.adminNotes ?? null,
          ownerUserId: args.ownerUserId ?? null,
        },
        created_at: now,
      });
    }
    return cleanLead(await ctx.db.get(lead._id));
  },
});

export const addNote = mutation({
  args: { id: v.string(), note: v.string(), actorId: nullableString },
  handler: async (ctx, args) => {
    const lead = await getByUuid(ctx, 'landing_lead', args.id);
    if (!lead) fail('not_found', 'lead not found');
    const note = args.note.trim();
    if (!note) fail('bad_request', 'note is required');
    if (note.length > 4000) fail('bad_request', 'note must be 4000 characters or fewer');
    const now = nowIso();
    await ctx.db.insert('landing_lead_event', {
      id: newId(),
      lead_id: lead.id,
      type: 'note',
      actor_type: 'admin',
      actor_id: args.actorId ?? null,
      detail: { note },
      created_at: now,
    });
    await ctx.db.patch(lead._id, {
      admin_notes: note,
      updated_at: now,
    });
    return { id: lead.id, note, createdAt: now };
  },
});
