import { v } from 'convex/values';
import { mutation } from './_generated/server';
import { fail, getByUuid, newId, nowIso, oneBy, type Ctx } from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));

async function revokeSessions(ctx: Ctx, userId: string) {
  const sessions = await ctx.db
    .query('auth_session')
    .withIndex('by_user', (q: any) => q.eq('user_id', userId))
    .collect();
  const now = nowIso();
  for (const session of sessions) {
    if (!session.revoked_at) await ctx.db.patch(session._id, { revoked_at: now });
  }
}

async function queueTokenEmail(
  ctx: Ctx,
  input: {
    userId: string | null;
    email: string;
    kind: string;
    subject: string;
    body: string;
    dedupeKey: string;
  },
) {
  const now = nowIso();
  await ctx.db.insert('notification_delivery', {
    id: newId(),
    org_id: null,
    kind: input.kind,
    channel: 'email',
    recipient: input.email,
    subject: input.subject,
    body: input.body,
    status: 'logged',
    provider: null,
    provider_message_id: null,
    attempts: 0,
    last_error: null,
    scheduled_for: null,
    sent_at: null,
    dedupe_key: input.dedupeKey,
    created_at: now,
    updated_at: now,
  });
  await ctx.db.insert('auth_event', {
    id: newId(),
    org_id: null,
    user_id: input.userId,
    email_lower: input.email.toLowerCase(),
    type: input.kind,
    ip: null,
    user_agent: null,
    detail: { status: 'logged' },
    created_at: now,
  });
}

export const issuePasswordReset = mutation({
  args: { email: v.string(), tokenHash: v.string(), expiresAt: v.string() },
  handler: async (ctx, args) => {
    const emailLower = args.email.trim().toLowerCase();
    const user = await oneBy(ctx, 'app_user', 'by_email_lower', { email_lower: emailLower });
    if (!user) return { issued: false };
    const previous = await ctx.db
      .query('auth_token')
      .withIndex('by_user_type', (q: any) => q.eq('user_id', user.id).eq('type', 'password_reset'))
      .collect();
    for (const token of previous) {
      if (!token.used_at) await ctx.db.patch(token._id, { used_at: nowIso() });
    }
    await ctx.db.insert('auth_token', {
      id: newId(),
      user_id: user.id,
      email_lower: emailLower,
      type: 'password_reset',
      token_hash: args.tokenHash,
      expires_at: args.expiresAt,
      used_at: null,
      created_at: nowIso(),
    });
    await queueTokenEmail(ctx, {
      userId: user.id,
      email: user.email,
      kind: 'password_reset_email',
      subject: 'Reset your JobOS password',
      body: 'Open the JobOS password reset link. If you did not request it, ignore this email.',
      dedupeKey: `password_reset:${args.tokenHash.slice(0, 12)}`,
    });
    return { issued: true };
  },
});

export const issueEmailVerification = mutation({
  args: { userId: v.string(), tokenHash: v.string(), expiresAt: v.string() },
  handler: async (ctx, args) => {
    const user = await getByUuid(ctx, 'app_user', args.userId);
    if (!user) fail('not_found', 'user not found');
    if (user.email_verified_at) return { issued: false };
    await ctx.db.insert('auth_token', {
      id: newId(),
      user_id: user.id,
      email_lower: user.email_lower,
      type: 'email_verify',
      token_hash: args.tokenHash,
      expires_at: args.expiresAt,
      used_at: null,
      created_at: nowIso(),
    });
    await queueTokenEmail(ctx, {
      userId: user.id,
      email: user.email,
      kind: 'email_verification',
      subject: 'Verify your JobOS email',
      body: 'Open the JobOS verification link to confirm this email address.',
      dedupeKey: `email_verify:${user.id}`,
    });
    return { issued: true };
  },
});

export const consume = mutation({
  args: {
    tokenHash: v.string(),
    type: v.string(),
    passwordHash: v.optional(v.string()),
    now: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.type !== 'password_reset' && args.type !== 'email_verify') {
      fail('bad_request', 'token type is not supported');
    }
    const row = await oneBy(ctx, 'auth_token', 'by_token_hash', { token_hash: args.tokenHash });
    if (!row || row.type !== args.type) fail('bad_request', 'token is invalid');
    if (row.used_at) fail('conflict', 'token has already been used');
    if (row.expires_at <= args.now) fail('bad_request', 'token has expired');
    const user = await getByUuid(ctx, 'app_user', row.user_id);
    if (!user) fail('not_found', 'user not found');
    const now = nowIso();
    if (args.type === 'password_reset') {
      if (!args.passwordHash) fail('bad_request', 'passwordHash is required');
      await ctx.db.patch(user._id, { password_hash: args.passwordHash });
      await revokeSessions(ctx, user.id);
    } else {
      await ctx.db.patch(user._id, { email_verified_at: now });
    }
    await ctx.db.patch(row._id, { used_at: now });
    await ctx.db.insert('auth_event', {
      id: newId(),
      org_id: null,
      user_id: user.id,
      email_lower: user.email_lower,
      type: args.type === 'password_reset' ? 'password_reset_used' : 'email_verified',
      ip: null,
      user_agent: null,
      detail: null,
      created_at: now,
    });
    return { userId: user.id, email: user.email, name: user.name };
  },
});

export const recordEvent = mutation({
  args: {
    orgId: nullableString,
    userId: nullableString,
    emailLower: nullableString,
    type: v.string(),
    ip: nullableString,
    userAgent: nullableString,
    detail: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert('auth_event', {
      id: newId(),
      org_id: args.orgId ?? null,
      user_id: args.userId ?? null,
      email_lower: args.emailLower ?? null,
      type: args.type,
      ip: args.ip ?? null,
      user_agent: args.userAgent ?? null,
      detail: args.detail ?? null,
      created_at: nowIso(),
    });
    return true;
  },
});
