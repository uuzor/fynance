import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  ensureSettings,
  getSettingsDoc,
  getSettingsDto,
  nowIso,
  resolveActorId,
  settingsArgs,
  settingsDocToDto,
  writeAudit,
  type SettingsDto,
} from './lib';

const settingsValidator = v.object({
  duplicateMode: v.union(v.literal('auto'), v.literal('confirm')),
  duplicateWindowDays: v.number(),
  autoProposeEnabled: v.boolean(),
  autoProposeThreshold: v.number(),
  askThreshold: v.number(),
  unmatchedAfterHours: v.number(),
  receiptRequiredAboveCents: v.number(),
  marginDeteriorationPct: v.number(),
  quietHoursStart: v.string(),
  quietHoursEnd: v.string(),
  remindersPerDay: v.number(),
  notificationKinds: v.any(),
  writeOffMode: v.union(v.literal('ignore'), v.literal('write_off')),
  writeOffRequiresReason: v.boolean(),
  batchMode: v.union(v.literal('manual'), v.literal('auto_on_close')),
  batchExecution: v.union(v.literal('auto'), v.literal('live'), v.literal('dry_run')),
  receiptFollowUp: v.union(v.literal('nudge_sender'), v.literal('alert_only')),
  changeOrderMode: v.union(v.literal('manual'), v.literal('auto_draft'), v.literal('off')),
  defaultChannel: v.union(v.literal('sms'), v.literal('whatsapp')),
  smsEnabled: v.boolean(),
  whatsappEnabled: v.boolean(),
});

export const get = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    return await getSettingsDto(ctx, args.orgId);
  },
});

export const update = mutation({
  args: {
    orgId: v.string(),
    settings: settingsValidator,
    changed: v.any(),
    actorId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const currentDoc = await ensureSettings(ctx, args.orgId, null);
    const before = settingsDocToDto(currentDoc);
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    const now = nowIso();
    const next: SettingsDto = {
      ...(args.settings as SettingsDto),
      notificationKinds: args.settings.notificationKinds ?? {},
      updatedBy: actorId,
      updatedAt: now,
    };
    const nextDoc = settingsArgs(args.orgId, next);
    if (currentDoc) await ctx.db.patch(currentDoc._id, nextDoc);
    else await ctx.db.insert('org_settings', nextDoc);

    const changedRecord = (args.changed ?? {}) as Record<string, unknown>;
    const beforeChanged: Record<string, unknown> = {};
    for (const key of Object.keys(changedRecord)) {
      beforeChanged[key] = (before as unknown as Record<string, unknown>)[key];
    }
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'org_settings.update',
      entityType: 'org_settings',
      entityId: args.orgId,
      before: beforeChanged,
      after: changedRecord,
    });
    const saved = await getSettingsDoc(ctx, args.orgId);
    return settingsDocToDto(saved);
  },
});
