import { BadRequestException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service.js';
import { resolveActorId } from '../tenancy/actor.js';

export const ALERT_TYPES = [
  'margin_deterioration',
  'unmatched_expense',
  'missing_receipt',
  'unbilled_extra',
  'duplicate',
] as const;

export type AlertType = (typeof ALERT_TYPES)[number];
export type DuplicateMode = 'auto' | 'confirm';
export type WriteOffMode = 'ignore' | 'write_off';
export type BatchMode = 'manual' | 'auto_on_close';
export type ChannelKind = 'sms' | 'whatsapp';

export interface OrgSettings {
  duplicateMode: DuplicateMode;
  duplicateWindowDays: number;
  autoProposeEnabled: boolean;
  autoProposeThreshold: number;
  askThreshold: number;
  unmatchedAfterHours: number;
  receiptRequiredAboveCents: number;
  marginDeteriorationPct: number;
  quietHoursStart: string;
  quietHoursEnd: string;
  remindersPerDay: number;
  notificationKinds: Partial<Record<AlertType, boolean>>;
  writeOffMode: WriteOffMode;
  writeOffRequiresReason: boolean;
  batchMode: BatchMode;
  defaultChannel: ChannelKind;
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

interface SettingsRow {
  duplicate_mode: string;
  duplicate_window_days: number;
  auto_propose_enabled: boolean;
  auto_propose_threshold: string;
  ask_threshold: string;
  unmatched_after_hours: number;
  receipt_required_above_cents: number;
  margin_deterioration_pct: string;
  quiet_hours_start: string;
  quiet_hours_end: string;
  reminders_per_day: number;
  notification_kinds: Partial<Record<AlertType, boolean>> | null;
  write_off_mode: string;
  write_off_requires_reason: boolean;
  batch_mode: string;
  default_channel: string;
  sms_enabled: boolean;
  whatsapp_enabled: boolean;
  updated_by: string | null;
  updated_at: Date;
}

const COLUMNS = `
  duplicate_mode, duplicate_window_days, auto_propose_enabled,
  auto_propose_threshold, ask_threshold, unmatched_after_hours,
  receipt_required_above_cents, margin_deterioration_pct,
  quiet_hours_start, quiet_hours_end, reminders_per_day, notification_kinds,
  write_off_mode, write_off_requires_reason, batch_mode,
  default_channel, sms_enabled, whatsapp_enabled, updated_by, updated_at`;

export const SETTINGS_DEFAULTS: OrgSettings = {
  duplicateMode: 'confirm',
  duplicateWindowDays: 3,
  autoProposeEnabled: true,
  autoProposeThreshold: 0.9,
  askThreshold: 0.55,
  unmatchedAfterHours: 24,
  receiptRequiredAboveCents: 5000,
  marginDeteriorationPct: 80,
  quietHoursStart: '19:00',
  quietHoursEnd: '07:00',
  remindersPerDay: 1,
  notificationKinds: {},
  writeOffMode: 'write_off',
  writeOffRequiresReason: true,
  batchMode: 'manual',
  defaultChannel: 'sms',
  smsEnabled: true,
  whatsappEnabled: true,
  updatedBy: null,
  updatedAt: null,
};

const EDITABLE_KEYS = [
  'duplicateMode',
  'duplicateWindowDays',
  'autoProposeEnabled',
  'autoProposeThreshold',
  'askThreshold',
  'unmatchedAfterHours',
  'receiptRequiredAboveCents',
  'marginDeteriorationPct',
  'quietHoursStart',
  'quietHoursEnd',
  'remindersPerDay',
  'notificationKinds',
  'writeOffMode',
  'writeOffRequiresReason',
  'batchMode',
  'defaultChannel',
  'smsEnabled',
  'whatsappEnabled',
] as const;

type EditableKey = (typeof EDITABLE_KEYS)[number];

function toTime(value: string): string {
  return value.slice(0, 5);
}

function toSettings(row: SettingsRow | null | undefined): OrgSettings {
  if (!row) return { ...SETTINGS_DEFAULTS, notificationKinds: {} };
  return {
    duplicateMode: row.duplicate_mode as DuplicateMode,
    duplicateWindowDays: Number(row.duplicate_window_days),
    autoProposeEnabled: row.auto_propose_enabled,
    autoProposeThreshold: Number(row.auto_propose_threshold),
    askThreshold: Number(row.ask_threshold),
    unmatchedAfterHours: Number(row.unmatched_after_hours),
    receiptRequiredAboveCents: Number(row.receipt_required_above_cents),
    marginDeteriorationPct: Number(row.margin_deterioration_pct),
    quietHoursStart: toTime(row.quiet_hours_start),
    quietHoursEnd: toTime(row.quiet_hours_end),
    remindersPerDay: Number(row.reminders_per_day),
    notificationKinds: row.notification_kinds ?? {},
    writeOffMode: row.write_off_mode as WriteOffMode,
    writeOffRequiresReason: row.write_off_requires_reason,
    batchMode: row.batch_mode as BatchMode,
    defaultChannel: row.default_channel as ChannelKind,
    smsEnabled: row.sms_enabled,
    whatsappEnabled: row.whatsapp_enabled,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at.toISOString(),
  };
}

function fail(key: string, message: string): never {
  throw new BadRequestException(`${key}: ${message}`);
}

function asBoolean(key: string, value: unknown): boolean {
  if (typeof value !== 'boolean') fail(key, 'must be true or false');
  return value;
}

function asInteger(key: string, value: unknown, min: number, max: number): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    fail(key, 'must be a whole number');
  }
  if (parsed < min || parsed > max) fail(key, `must be between ${min} and ${max}`);
  return parsed;
}

function asNumber(key: string, value: unknown, min: number, max: number): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) fail(key, 'must be a number');
  if (parsed < min || parsed > max) fail(key, `must be between ${min} and ${max}`);
  return parsed;
}

function asEnum<T extends string>(key: string, value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    fail(key, `must be one of ${allowed.join(', ')}`);
  }
  return value as T;
}

function asTime(key: string, value: unknown): string {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value)) {
    fail(key, 'must be a 24-hour time, HH:MM');
  }
  return value.slice(0, 5);
}

function asNotificationKinds(value: unknown): Partial<Record<AlertType, boolean>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('notificationKinds', 'must be an object of alert type to boolean');
  }
  const kinds: Partial<Record<AlertType, boolean>> = {};
  for (const [key, muted] of Object.entries(value)) {
    if (!ALERT_TYPES.includes(key as AlertType)) fail('notificationKinds', `unknown alert type ${key}`);
    if (typeof muted !== 'boolean') fail(`notificationKinds.${key}`, 'must be true or false');
    kinds[key as AlertType] = muted;
  }
  return kinds;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function normaliseSettingsPatch(
  body: unknown,
  current: OrgSettings,
): { settings: OrgSettings; changed: Partial<OrgSettings> } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('body must be an object');
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!EDITABLE_KEYS.includes(key as EditableKey)) {
      throw new BadRequestException(`unknown setting: ${key}`);
    }
  }

  const next: OrgSettings = { ...current, notificationKinds: { ...current.notificationKinds } };
  if ('duplicateMode' in input) next.duplicateMode = asEnum('duplicateMode', input.duplicateMode, ['auto', 'confirm']);
  if ('duplicateWindowDays' in input) {
    next.duplicateWindowDays = asInteger('duplicateWindowDays', input.duplicateWindowDays, 0, 90);
  }
  if ('autoProposeEnabled' in input) next.autoProposeEnabled = asBoolean('autoProposeEnabled', input.autoProposeEnabled);
  if ('autoProposeThreshold' in input) {
    next.autoProposeThreshold = asNumber('autoProposeThreshold', input.autoProposeThreshold, 0, 1);
  }
  if ('askThreshold' in input) next.askThreshold = asNumber('askThreshold', input.askThreshold, 0, 1);
  if ('unmatchedAfterHours' in input) {
    next.unmatchedAfterHours = asInteger('unmatchedAfterHours', input.unmatchedAfterHours, 1, 720);
  }
  if ('receiptRequiredAboveCents' in input) {
    next.receiptRequiredAboveCents = asInteger(
      'receiptRequiredAboveCents',
      input.receiptRequiredAboveCents,
      0,
      1_000_000_000,
    );
  }
  if ('marginDeteriorationPct' in input) {
    next.marginDeteriorationPct = asNumber('marginDeteriorationPct', input.marginDeteriorationPct, 0, 100);
  }
  if ('quietHoursStart' in input) next.quietHoursStart = asTime('quietHoursStart', input.quietHoursStart);
  if ('quietHoursEnd' in input) next.quietHoursEnd = asTime('quietHoursEnd', input.quietHoursEnd);
  if ('remindersPerDay' in input) {
    next.remindersPerDay = asInteger('remindersPerDay', input.remindersPerDay, 0, 10);
  }
  if ('notificationKinds' in input) {
    next.notificationKinds = asNotificationKinds(input.notificationKinds);
  }
  if ('writeOffMode' in input) {
    next.writeOffMode = asEnum('writeOffMode', input.writeOffMode, ['ignore', 'write_off']);
  }
  if ('writeOffRequiresReason' in input) {
    next.writeOffRequiresReason = asBoolean('writeOffRequiresReason', input.writeOffRequiresReason);
  }
  if ('batchMode' in input) next.batchMode = asEnum('batchMode', input.batchMode, ['manual', 'auto_on_close']);
  if ('defaultChannel' in input) {
    next.defaultChannel = asEnum('defaultChannel', input.defaultChannel, ['sms', 'whatsapp']);
  }
  if ('smsEnabled' in input) next.smsEnabled = asBoolean('smsEnabled', input.smsEnabled);
  if ('whatsappEnabled' in input) next.whatsappEnabled = asBoolean('whatsappEnabled', input.whatsappEnabled);

  if (next.askThreshold > next.autoProposeThreshold) {
    throw new BadRequestException('askThreshold must not exceed autoProposeThreshold');
  }
  if (next.defaultChannel === 'sms' && !next.smsEnabled) {
    throw new BadRequestException('defaultChannel is sms but smsEnabled is false');
  }
  if (next.defaultChannel === 'whatsapp' && !next.whatsappEnabled) {
    throw new BadRequestException('defaultChannel is whatsapp but whatsappEnabled is false');
  }

  const changed: Partial<OrgSettings> = {};
  for (const key of EDITABLE_KEYS) {
    if (!deepEqual(current[key], next[key])) {
      (changed as Record<string, unknown>)[key] = next[key];
    }
  }
  return { settings: next, changed };
}

@Injectable()
export class SettingsService {
  constructor(private readonly db: DbService) {}

  async get(orgId: string): Promise<OrgSettings> {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query<SettingsRow>(
        `select ${COLUMNS} from org_settings where org_id = $1`,
        [orgId],
      );
      return toSettings(result.rows[0]);
    });
  }

  async update(orgId: string, body: unknown): Promise<OrgSettings> {
    return this.db.withOrg(orgId, async (client) => {
      const current = await client.query<SettingsRow>(
        `select ${COLUMNS} from org_settings where org_id = $1 for update`,
        [orgId],
      );
      const before = toSettings(current.rows[0]);
      const { settings, changed } = normaliseSettingsPatch(body, before);
      if (Object.keys(changed).length === 0) return before;

      // Attribute the change to the signed-in session (or fallback for internal calls).
      const actorId = await resolveActorId(client, orgId);

      const saved = await client.query<SettingsRow>(
        `insert into org_settings (
           org_id, duplicate_mode, duplicate_window_days, auto_propose_enabled,
           auto_propose_threshold, ask_threshold, unmatched_after_hours,
           receipt_required_above_cents, margin_deterioration_pct,
           quiet_hours_start, quiet_hours_end, reminders_per_day, notification_kinds,
           write_off_mode, write_off_requires_reason, batch_mode,
           default_channel, sms_enabled, whatsapp_enabled, updated_by, updated_at
         ) values (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb,
           $14, $15, $16, $17, $18, $19, $20, now()
         )
         on conflict (org_id) do update set
           duplicate_mode = excluded.duplicate_mode,
           duplicate_window_days = excluded.duplicate_window_days,
           auto_propose_enabled = excluded.auto_propose_enabled,
           auto_propose_threshold = excluded.auto_propose_threshold,
           ask_threshold = excluded.ask_threshold,
           unmatched_after_hours = excluded.unmatched_after_hours,
           receipt_required_above_cents = excluded.receipt_required_above_cents,
           margin_deterioration_pct = excluded.margin_deterioration_pct,
           quiet_hours_start = excluded.quiet_hours_start,
           quiet_hours_end = excluded.quiet_hours_end,
           reminders_per_day = excluded.reminders_per_day,
           notification_kinds = excluded.notification_kinds,
           write_off_mode = excluded.write_off_mode,
           write_off_requires_reason = excluded.write_off_requires_reason,
           batch_mode = excluded.batch_mode,
           default_channel = excluded.default_channel,
           sms_enabled = excluded.sms_enabled,
           whatsapp_enabled = excluded.whatsapp_enabled,
           updated_by = excluded.updated_by,
           updated_at = now()
         returning ${COLUMNS}`,
        [
          orgId,
          settings.duplicateMode,
          settings.duplicateWindowDays,
          settings.autoProposeEnabled,
          settings.autoProposeThreshold,
          settings.askThreshold,
          settings.unmatchedAfterHours,
          settings.receiptRequiredAboveCents,
          settings.marginDeteriorationPct,
          settings.quietHoursStart,
          settings.quietHoursEnd,
          settings.remindersPerDay,
          JSON.stringify(settings.notificationKinds),
          settings.writeOffMode,
          settings.writeOffRequiresReason,
          settings.batchMode,
          settings.defaultChannel,
          settings.smsEnabled,
          settings.whatsappEnabled,
          actorId,
        ],
      );

      const beforeChanged = Object.fromEntries(
        Object.keys(changed).map((key) => [key, before[key as EditableKey]]),
      );
      await client.query(
        `insert into audit_log
           (org_id, actor_type, actor_id, action, entity_type, entity_id, before, after)
         values ($1, 'user', $2, 'org_settings.update', 'org_settings', $1, $3::jsonb, $4::jsonb)`,
        [orgId, actorId, JSON.stringify(beforeChanged), JSON.stringify(changed)],
      );

      return toSettings(saved.rows[0]);
    });
  }
}
