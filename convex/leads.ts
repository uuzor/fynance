import { v } from 'convex/values';
import { internalQuery, mutation } from './_generated/server';
import { cleanAll, fail, manyBy, newId, nowIso, oneBy, type Ctx } from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const FIELD_LIMITS = {
  name: 120,
  email: 254,
  company: 160,
  phoneE164: 20,
  trade: 80,
  message: 2_000,
  source: 80,
  landingPath: 500,
  referrer: 1_000,
  utmSource: 120,
  utmMedium: 120,
  utmCampaign: 120,
  utmContent: 120,
  utmTerm: 120,
} as const;

function optionalText(value: string | null | undefined, field: keyof typeof FIELD_LIMITS): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > FIELD_LIMITS[field]) {
    fail('bad_request', `${field} is too long`);
  }
  return trimmed;
}

async function findLead(ctx: Ctx, emailLower: string) {
  return await oneBy(ctx, 'landing_lead', 'by_email_lower', { email_lower: emailLower });
}

async function syncMarketingConsent(
  ctx: Ctx,
  leadId: string,
  granted: boolean,
  source: string,
  now: string,
) {
  const rows = await manyBy(ctx, 'consent_record', 'by_subject', {
    subject_type: 'lead',
    subject_id: leadId,
  });
  const existing = rows.find((row) => row.kind === 'marketing_email' && row.org_id === null);
  if (existing) {
    await ctx.db.patch(existing._id, {
      granted,
      source,
      captured_at: now,
      revoked_at: granted ? null : now,
    });
    return;
  }
  await ctx.db.insert('consent_record', {
    id: newId(),
    org_id: null,
    subject_type: 'lead',
    subject_id: leadId,
    kind: 'marketing_email',
    granted,
    source,
    captured_at: now,
    revoked_at: granted ? null : now,
    created_at: now,
  });
}

export const submit = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    company: nullableString,
    phoneE164: nullableString,
    trade: nullableString,
    message: nullableString,
    source: nullableString,
    landingPath: nullableString,
    referrer: nullableString,
    utmSource: nullableString,
    utmMedium: nullableString,
    utmCampaign: nullableString,
    utmContent: nullableString,
    utmTerm: nullableString,
    consentMarketing: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const name = args.name.trim();
    if (name.length < 2) fail('bad_request', 'name is required');
    if (name.length > FIELD_LIMITS.name) fail('bad_request', 'name is too long');

    const email = args.email.trim();
    if (!EMAIL.test(email) || email.length > FIELD_LIMITS.email) {
      fail('bad_request', 'a valid email is required');
    }
    const emailLower = email.toLowerCase();

    const now = nowIso();
    const existing = await findLead(ctx, emailLower);
    const consentMarketing = args.consentMarketing === true;
    const fields = {
      name,
      email,
      email_lower: emailLower,
      company: optionalText(args.company, 'company'),
      phone_e164: optionalText(args.phoneE164, 'phoneE164'),
      trade: optionalText(args.trade, 'trade'),
      message: optionalText(args.message, 'message'),
      source: optionalText(args.source, 'source') ?? 'landing_form',
      landing_path: optionalText(args.landingPath, 'landingPath'),
      referrer: optionalText(args.referrer, 'referrer'),
      utm_source: optionalText(args.utmSource, 'utmSource'),
      utm_medium: optionalText(args.utmMedium, 'utmMedium'),
      utm_campaign: optionalText(args.utmCampaign, 'utmCampaign'),
      utm_content: optionalText(args.utmContent, 'utmContent'),
      utm_term: optionalText(args.utmTerm, 'utmTerm'),
      consent_marketing: consentMarketing,
      consent_at: consentMarketing ? now : null,
      updated_at: now,
    };

    if (existing) {
      const patch = Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== null),
      );
      if (!consentMarketing) patch.consent_at = null;
      await ctx.db.patch(existing._id, patch);
      await ctx.db.insert('landing_lead_event', {
        id: newId(),
        lead_id: existing.id,
        type: 'resubmitted',
        actor_type: 'lead',
        actor_id: existing.id,
        detail: {
          source: fields.source,
          landingPath: fields.landing_path,
          utmSource: fields.utm_source,
        },
        created_at: now,
      });
      await syncMarketingConsent(ctx, existing.id, consentMarketing, fields.source, now);
      return { id: existing.id, created: false, status: existing.status };
    }

    const id = newId();
    await ctx.db.insert('landing_lead', {
      id,
      ...fields,
      status: 'new',
      admin_notes: null,
      owner_user_id: null,
      last_contacted_at: null,
      converted_org_id: null,
      created_at: now,
    });
    await ctx.db.insert('landing_lead_event', {
      id: newId(),
      lead_id: id,
      type: 'submitted',
      actor_type: 'lead',
      actor_id: id,
      detail: {
        source: fields.source,
        landingPath: fields.landing_path,
        utmSource: fields.utm_source,
      },
      created_at: now,
    });
    await syncMarketingConsent(ctx, id, consentMarketing, fields.source, now);
    return { id, created: true, status: 'new' };
  },
});

export const recent = internalQuery({
  args: { limit: v.optional(v.number()), status: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.trunc(args.limit ?? 50), 1), 200);
    const rows = args.status
      ? await ctx.db
          .query('landing_lead')
          .withIndex('by_status', (q: any) => q.eq('status', args.status))
          .collect()
      : await ctx.db.query('landing_lead').collect();
    return cleanAll(
      rows
        .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, limit),
    );
  },
});
