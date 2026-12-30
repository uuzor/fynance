import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  clean,
  ensureOnboarding,
  ensureSettings,
  fail,
  getByUuid,
  manyBy,
  newId,
  nowIso,
  onboardingCompleted,
  oneBy,
  type Ctx,
} from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));

type Role = 'owner' | 'office' | 'bookkeeper' | 'technician';

const ROLE_ORDER: Record<string, number> = {
  owner: 0,
  office: 1,
  bookkeeper: 2,
  technician: 3,
};

async function loadOrgs(ctx: Ctx, userId: string) {
  const memberships = await manyBy(ctx, 'membership', 'by_user', { user_id: userId });
  const rows = await Promise.all(
    memberships.map(async (membership: any) => {
      const org = await getByUuid(ctx, 'org', membership.org_id);
      if (!org) return null;
      return {
        id: org.id,
        name: org.name,
        role: membership.role as Role,
        created_at: membership.created_at as string,
      };
    }),
  );
  return rows
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => {
      const diff = ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
      if (diff !== 0) return diff;
      return (
        a.name.localeCompare(b.name) ||
        String(a.created_at).localeCompare(String(b.created_at))
      );
    })
    .map((row) => ({ id: row.id, name: row.name, role: row.role }));
}

export const signup = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    orgName: v.string(),
    passwordHash: v.string(),
    tokenHash: v.string(),
    userAgent: nullableString,
    ip: nullableString,
    expiresAt: v.string(),
    lastSeenAt: v.string(),
  },
  handler: async (ctx, args) => {
    const emailLower = args.email.trim().toLowerCase();
    const existing = await oneBy(ctx, 'app_user', 'by_email_lower', {
      email_lower: emailLower,
    });
    if (existing) fail('conflict', 'An account with this email already exists');

    const now = nowIso();
    const orgId = newId();
    const userId = newId();
    const sessionId = newId();
    const email = args.email.trim();

    await ctx.db.insert('org', {
      id: orgId,
      name: args.orgName,
      timezone: 'America/New_York',
      currency: 'USD',
      plan: null,
      loaded_rate_cents: null,
      created_at: now,
      updated_at: now,
    });
    await ctx.db.insert('app_user', {
      id: userId,
      email,
      email_lower: emailLower,
      name: args.name,
      password_hash: args.passwordHash,
      email_verified_at: null,
      created_at: now,
    });
    await ctx.db.insert('membership', {
      id: newId(),
      org_id: orgId,
      user_id: userId,
      role: 'owner',
      created_at: now,
    });
    await ensureSettings(ctx, orgId, userId);
    await ensureOnboarding(ctx, orgId);
    await ctx.db.insert('auth_session', {
      id: sessionId,
      org_id: orgId,
      user_id: userId,
      token_hash: args.tokenHash,
      user_agent: args.userAgent ?? null,
      ip: args.ip ?? null,
      created_at: now,
      last_seen_at: args.lastSeenAt,
      expires_at: args.expiresAt,
      revoked_at: null,
    });

    return {
      owner: { id: userId, email, name: args.name },
      sessionId,
      org: { id: orgId, name: args.orgName },
    };
  },
});

export const findUserByEmail = query({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const user = await oneBy(ctx, 'app_user', 'by_email_lower', {
      email_lower: args.email.trim().toLowerCase(),
    });
    return clean(user);
  },
});

export const listUserOrgs = query({
  args: { userId: v.string() },
  handler: async (ctx, args) => await loadOrgs(ctx, args.userId),
});

export const createSession = mutation({
  args: {
    orgId: v.string(),
    userId: v.string(),
    tokenHash: v.string(),
    userAgent: nullableString,
    ip: nullableString,
    expiresAt: v.string(),
    lastSeenAt: v.string(),
  },
  handler: async (ctx, args) => {
    const org = await getByUuid(ctx, 'org', args.orgId);
    if (!org) fail('not_found', 'organization not found');
    const membership = await oneBy(ctx, 'membership', 'by_org_user', {
      org_id: args.orgId,
      user_id: args.userId,
    });
    if (!membership) fail('forbidden', 'not a member of this organization');
    const sessionId = newId();
    const now = nowIso();
    await ctx.db.insert('auth_session', {
      id: sessionId,
      org_id: args.orgId,
      user_id: args.userId,
      token_hash: args.tokenHash,
      user_agent: args.userAgent ?? null,
      ip: args.ip ?? null,
      created_at: now,
      last_seen_at: args.lastSeenAt,
      expires_at: args.expiresAt,
      revoked_at: null,
    });
    return {
      id: sessionId,
      onboardingCompleted: await onboardingCompleted(ctx, args.orgId),
    };
  },
});

export const resolveToken = query({
  args: { tokenHash: v.string(), now: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const session = await oneBy(ctx, 'auth_session', 'by_token_hash', {
      token_hash: args.tokenHash,
    });
    if (!session || session.revoked_at) return null;
    const now = args.now ?? nowIso();
    if (session.expires_at <= now) return null;

    const [user, org, membership] = await Promise.all([
      getByUuid(ctx, 'app_user', session.user_id),
      getByUuid(ctx, 'org', session.org_id),
      oneBy(ctx, 'membership', 'by_org_user', {
        org_id: session.org_id,
        user_id: session.user_id,
      }),
    ]);
    if (!user || !org || !membership) return null;
    const orgs = await loadOrgs(ctx, session.user_id);
    const active = orgs.find((item) => item.id === session.org_id);
    if (!active) return null;
    return {
      sessionId: session.id,
      orgId: session.org_id,
      userId: user.id,
      email: user.email,
      name: user.name,
      role: membership.role as Role,
      orgName: org.name,
      orgs,
      onboardingCompleted: await onboardingCompleted(ctx, session.org_id),
      expiresAt: session.expires_at,
      lastSeenAt: session.last_seen_at,
    };
  },
});

export const touch = mutation({
  args: { orgId: v.string(), sessionId: v.string() },
  handler: async (ctx, args) => {
    const session = await getByUuid(ctx, 'auth_session', args.sessionId);
    if (!session || session.org_id !== args.orgId || session.revoked_at) return null;
    await ctx.db.patch(session._id, { last_seen_at: nowIso() });
    return true;
  },
});

export const revoke = mutation({
  args: { orgId: v.string(), sessionId: v.string() },
  handler: async (ctx, args) => {
    const session = await getByUuid(ctx, 'auth_session', args.sessionId);
    if (!session || session.org_id !== args.orgId) return null;
    if (!session.revoked_at) {
      await ctx.db.patch(session._id, { revoked_at: nowIso() });
    }
    return true;
  },
});
