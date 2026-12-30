import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  clean,
  fail,
  getByUuid,
  getOrg,
  manyBy,
  newId,
  nowIso,
  oneBy,
  writeAudit,
  type Ctx,
} from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = new Set(['owner', 'office', 'bookkeeper']);

function normaliseEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) fail('bad_request', 'email must be a valid email address');
  return email;
}

function role(value: string): string {
  if (!ROLES.has(value)) fail('bad_request', 'role must be owner, office or bookkeeper');
  return value;
}

function cleanInvite(row: any) {
  const invite = clean(row);
  return {
    id: invite.id,
    orgId: invite.org_id,
    email: invite.email,
    role: invite.role,
    status: invite.status,
    invitedBy: invite.invited_by,
    expiresAt: invite.expires_at,
    acceptedAt: invite.accepted_at,
    createdAt: invite.created_at,
    updatedAt: invite.updated_at,
  };
}

export const createInvite = mutation({
  args: {
    orgId: v.string(),
    email: v.string(),
    role: v.string(),
    tokenHash: v.string(),
    expiresAt: v.string(),
    invitedBy: nullableString,
  },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const emailLower = normaliseEmail(args.email);
    const invitedRole = role(args.role);
    const user = await oneBy(ctx, 'app_user', 'by_email_lower', { email_lower: emailLower });
    if (user) {
      const member = await oneBy(ctx, 'membership', 'by_org_user', {
        org_id: args.orgId,
        user_id: user.id,
      });
      if (member) fail('conflict', 'That person is already a member of this organization');
    }
    const now = nowIso();
    const pending = (await manyBy(ctx, 'membership_invite', 'by_org_email', {
      org_id: args.orgId,
      email_lower: emailLower,
    }))
      .filter((row) => row.status === 'pending')
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    const id = pending?.id ?? newId();
    if (pending) {
      await ctx.db.patch(pending._id, {
        role: invitedRole,
        token_hash: args.tokenHash,
        expires_at: args.expiresAt,
        invited_by: args.invitedBy ?? null,
        updated_at: now,
      });
    } else {
      await ctx.db.insert('membership_invite', {
        id,
        org_id: args.orgId,
        email: args.email.trim(),
        email_lower: emailLower,
        role: invitedRole,
        token_hash: args.tokenHash,
        status: 'pending',
        invited_by: args.invitedBy ?? null,
        expires_at: args.expiresAt,
        accepted_at: null,
        accepted_user_id: null,
        created_at: now,
        updated_at: now,
      });
    }
    await ctx.db.insert('notification_delivery', {
      id: newId(),
      org_id: args.orgId,
      kind: 'team_invite',
      channel: 'email',
      recipient: args.email.trim(),
      subject: `You are invited to ${org.name} on JobOS`,
      body: `Open the JobOS invite link to join ${org.name}. The link expires ${args.expiresAt}.`,
      status: 'logged',
      provider: null,
      provider_message_id: null,
      attempts: 0,
      last_error: null,
      scheduled_for: null,
      sent_at: null,
      dedupe_key: `team_invite:${id}`,
      created_at: now,
      updated_at: now,
    });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId: args.invitedBy ?? null,
      action: pending ? 'membership_invite.refresh' : 'membership_invite.create',
      entityType: 'membership_invite',
      entityId: id,
      after: { email: args.email.trim(), role: invitedRole, expiresAt: args.expiresAt },
    });
    return cleanInvite(await getByUuid(ctx, 'membership_invite', id));
  },
});

export const listInvites = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'membership_invite', 'by_org', { org_id: args.orgId });
    return rows
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map(cleanInvite);
  },
});

export const revokeInvite = mutation({
  args: { orgId: v.string(), inviteId: v.string(), actorId: nullableString },
  handler: async (ctx, args) => {
    const invite = await getByUuid(ctx, 'membership_invite', args.inviteId);
    if (!invite || invite.org_id !== args.orgId) fail('not_found', 'invite not found');
    if (invite.status !== 'pending') fail('conflict', 'only a pending invite can be revoked');
    await ctx.db.patch(invite._id, { status: 'revoked', updated_at: nowIso() });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId: args.actorId ?? null,
      action: 'membership_invite.revoke',
      entityType: 'membership_invite',
      entityId: invite.id,
      before: { status: invite.status },
      after: { status: 'revoked' },
    });
    return { id: invite.id, status: 'revoked' };
  },
});

export const inviteByToken = query({
  args: { tokenHash: v.string() },
  handler: async (ctx, args) => {
    const invite = await oneBy(ctx, 'membership_invite', 'by_token_hash', {
      token_hash: args.tokenHash,
    });
    if (!invite) return null;
    const org = await getByUuid(ctx, 'org', invite.org_id);
    return {
      ...cleanInvite(invite),
      orgName: org?.name ?? '',
    };
  },
});

async function markAccepted(ctx: Ctx, invite: any, userId: string, orgId: string) {
  const now = nowIso();
  await ctx.db.patch(invite._id, {
    status: 'accepted',
    accepted_at: now,
    accepted_user_id: userId,
    updated_at: now,
  });
  await writeAudit(ctx, {
    orgId,
    actorType: 'user',
    actorId: userId,
    action: 'membership_invite.accept',
    entityType: 'membership_invite',
    entityId: invite.id,
    before: { status: invite.status },
    after: { status: 'accepted', userId },
  });
}

export const acceptNew = mutation({
  args: {
    inviteId: v.string(),
    tokenHash: v.string(),
    name: v.string(),
    passwordHash: v.string(),
    sessionTokenHash: v.string(),
    userAgent: nullableString,
    ip: nullableString,
    expiresAt: v.string(),
    lastSeenAt: v.string(),
  },
  handler: async (ctx, args) => {
    const invite = await getByUuid(ctx, 'membership_invite', args.inviteId);
    if (!invite || invite.token_hash !== args.tokenHash) fail('bad_request', 'invite is invalid');
    if (invite.status !== 'pending') fail('conflict', 'invite is no longer pending');
    if (invite.expires_at <= nowIso()) fail('bad_request', 'invite has expired');
    const existing = await oneBy(ctx, 'app_user', 'by_email_lower', { email_lower: invite.email_lower });
    if (existing) fail('conflict', 'An account already exists for this email; sign in to accept the invite');
    const now = nowIso();
    const userId = newId();
    const sessionId = newId();
    await ctx.db.insert('app_user', {
      id: userId,
      email: invite.email,
      email_lower: invite.email_lower,
      name: args.name.trim(),
      password_hash: args.passwordHash,
      email_verified_at: now,
      created_at: now,
    });
    await ctx.db.insert('membership', {
      id: newId(),
      org_id: invite.org_id,
      user_id: userId,
      role: invite.role,
      created_at: now,
    });
    await ctx.db.insert('auth_session', {
      id: sessionId,
      org_id: invite.org_id,
      user_id: userId,
      token_hash: args.sessionTokenHash,
      user_agent: args.userAgent ?? null,
      ip: args.ip ?? null,
      created_at: now,
      last_seen_at: args.lastSeenAt,
      expires_at: args.expiresAt,
      revoked_at: null,
    });
    await markAccepted(ctx, invite, userId, invite.org_id);
    return { userId, sessionId, orgId: invite.org_id, role: invite.role };
  },
});

export const acceptExisting = mutation({
  args: {
    inviteId: v.string(),
    tokenHash: v.string(),
    userId: v.string(),
    sessionTokenHash: v.string(),
    userAgent: nullableString,
    ip: nullableString,
    expiresAt: v.string(),
    lastSeenAt: v.string(),
  },
  handler: async (ctx, args) => {
    const invite = await getByUuid(ctx, 'membership_invite', args.inviteId);
    if (!invite || invite.token_hash !== args.tokenHash) fail('bad_request', 'invite is invalid');
    if (invite.status !== 'pending') fail('conflict', 'invite is no longer pending');
    if (invite.expires_at <= nowIso()) fail('bad_request', 'invite has expired');
    const user = await getByUuid(ctx, 'app_user', args.userId);
    if (!user || user.email_lower !== invite.email_lower) fail('forbidden', 'invite does not match this account');
    const existing = await oneBy(ctx, 'membership', 'by_org_user', {
      org_id: invite.org_id,
      user_id: user.id,
    });
    if (!existing) {
      await ctx.db.insert('membership', {
        id: newId(),
        org_id: invite.org_id,
        user_id: user.id,
        role: invite.role,
        created_at: nowIso(),
      });
    }
    const now = nowIso();
    const sessionId = newId();
    await ctx.db.insert('auth_session', {
      id: sessionId,
      org_id: invite.org_id,
      user_id: user.id,
      token_hash: args.sessionTokenHash,
      user_agent: args.userAgent ?? null,
      ip: args.ip ?? null,
      created_at: now,
      last_seen_at: args.lastSeenAt,
      expires_at: args.expiresAt,
      revoked_at: null,
    });
    await markAccepted(ctx, invite, user.id, invite.org_id);
    return { userId: user.id, sessionId, orgId: invite.org_id, role: invite.role };
  },
});
