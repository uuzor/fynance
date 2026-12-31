import { afterEach, describe, expect, it } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import { AuthService, hashToken, sessionTtlMs } from './auth.service.js';
import { hashPassword } from './password.js';

const ORG_A = 'f1a2b3c4-0000-4000-8000-000000000001';
const ORG_B = 'f1a2b3c4-0000-4000-8000-000000000002';
const USER_ID = 'f1a2b3c4-0000-4000-8000-000000000102';
const USER = {
  id: USER_ID,
  email: 'gabe@gmoutdoor.test',
  name: 'Gabe Mercer',
  password_hash: hashPassword('demo1234'),
};
const MEMBERSHIPS = [
  { id: ORG_A, name: 'G&M Outdoor', role: 'owner' as const },
  { id: ORG_B, name: 'G&M Hill Country', role: 'office' as const },
];

interface SessionRecord {
  id: string;
  orgId: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  lastSeenAt: string;
  revoked: boolean;
}

function fakeConvex(options: { onboardingByOrg?: Record<string, boolean> } = {}) {
  let sequence = 0;
  const sessions: SessionRecord[] = [];
  const insertedOrgs: string[] = [];
  const calls: string[] = [];
  const signupUsers = new Map<string, typeof USER>();
  const onboardingByOrg = new Map(Object.entries(options.onboardingByOrg ?? {}));

  const query = async (path: string, args: Record<string, unknown>) => {
    calls.push(path);
    if (path === 'auth:findUserByEmail') {
      const email = String(args.email ?? '').toLowerCase();
      return signupUsers.get(email) ?? (USER.email.toLowerCase() === email ? USER : null);
    }
    if (path === 'auth:listUserOrgs') {
      return args.userId === USER_ID ? MEMBERSHIPS : [];
    }
    if (path === 'auth:resolveToken') {
      const session = sessions.find(
        (entry) =>
          entry.tokenHash === args.tokenHash &&
          !entry.revoked &&
          new Date(entry.expiresAt).getTime() > Date.now(),
      );
      if (!session) return null;
      const org = MEMBERSHIPS.find((item) => item.id === session.orgId);
      if (!org) return null;
      return {
        sessionId: session.id,
        orgId: session.orgId,
        userId: session.userId,
        email: USER.email,
        name: USER.name,
        role: org.role,
        orgName: org.name,
        orgs: MEMBERSHIPS,
        onboardingCompleted: onboardingByOrg.get(session.orgId) ?? true,
        expiresAt: session.expiresAt,
        lastSeenAt: session.lastSeenAt,
      };
    }
    return null;
  };

  const mutation = async (path: string, args: Record<string, unknown>) => {
    calls.push(path);
    if (path === 'auth:signup') {
      const email = String(args.email ?? '').toLowerCase();
      if (email === USER.email.toLowerCase() || signupUsers.has(email)) {
        throw new Error('An account with this email already exists');
      }
      const orgId = `signup-org-${++sequence}`;
      const userId = `signup-user-${sequence}`;
      signupUsers.set(email, {
        id: userId,
        email,
        name: String(args.name),
        password_hash: String(args.passwordHash),
      });
      const session: SessionRecord = {
        id: `session-${++sequence}`,
        orgId,
        userId,
        tokenHash: String(args.tokenHash),
        expiresAt: String(args.expiresAt),
        lastSeenAt: String(args.lastSeenAt),
        revoked: false,
      };
      sessions.push(session);
      insertedOrgs.push(orgId);
      return {
        owner: { id: userId, email, name: String(args.name) },
        sessionId: session.id,
        org: { id: orgId, name: String(args.orgName) },
      };
    }
    if (path === 'auth:createSession') {
      const session: SessionRecord = {
        id: `session-${++sequence}`,
        orgId: String(args.orgId),
        userId: String(args.userId),
        tokenHash: String(args.tokenHash),
        expiresAt: String(args.expiresAt),
        lastSeenAt: String(args.lastSeenAt),
        revoked: false,
      };
      sessions.push(session);
      insertedOrgs.push(session.orgId);
      return {
        id: session.id,
        onboardingCompleted: onboardingByOrg.get(session.orgId) ?? true,
      };
    }
    if (path === 'auth:touch') {
      const session = sessions.find((entry) => entry.id === args.sessionId);
      if (session) session.lastSeenAt = new Date().toISOString();
      return true;
    }
    if (path === 'auth:revoke') {
      const session = sessions.find((entry) => entry.id === args.sessionId);
      if (session) session.revoked = true;
      return true;
    }
    return null;
  };

  const convex = { query, mutation } as unknown as ConvexService;
  return { convex, sessions, insertedOrgs, calls };
}

describe('AuthService', () => {
  const originalTtl = process.env.SESSION_TTL_DAYS;
  afterEach(() => {
    if (originalTtl === undefined) delete process.env.SESSION_TTL_DAYS;
    else process.env.SESSION_TTL_DAYS = originalTtl;
  });

  it('logs in with email and password and stores only the token hash', async () => {
    const { convex, sessions, insertedOrgs } = fakeConvex();
    const service = new AuthService(convex);
    const created = await service.login(' GABE@gmoutdoor.test ', 'demo1234', {
      userAgent: 'vitest',
      ip: '127.0.0.1',
    });
    expect(created).not.toBeNull();
    expect(created?.session.user).toMatchObject({ id: USER_ID, email: USER.email });
    expect(created?.session.activeOrg).toEqual({
      id: ORG_A,
      name: 'G&M Outdoor',
      role: 'owner',
    });
    expect(created?.session.orgs).toHaveLength(2);
    expect(insertedOrgs).toEqual([ORG_A]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].tokenHash).toBe(hashToken(created!.token));
    expect(sessions[0].tokenHash).not.toBe(created!.token);
  });

  it('rejects an unknown email or wrong password without creating a session', async () => {
    const { convex, sessions } = fakeConvex();
    const service = new AuthService(convex);
    await expect(service.login('nobody@gmoutdoor.test', 'demo1234')).resolves.toBeNull();
    await expect(service.login('gabe@gmoutdoor.test', 'wrong-password')).resolves.toBeNull();
    expect(sessions).toHaveLength(0);
  });

  it('resolves, touches and revokes a session by token', async () => {
    const { convex, sessions } = fakeConvex();
    const service = new AuthService(convex);
    const created = await service.login('gabe@gmoutdoor.test', 'demo1234');
    const token = created!.token;

    const resolved = await service.resolveToken(token);
    expect(resolved).not.toBeNull();
    expect(resolved?.sessionId).toBe(created?.session.sessionId);
    expect(resolved?.tokenHash).toBe(hashToken(token));
    expect(resolved?.user.email).toBe(USER.email);
    expect(resolved?.activeOrg.role).toBe('owner');
    expect(await service.resolveToken('not-a-token')).toBeNull();

    resolved!.lastSeenAt = new Date(Date.now() - 5 * 60_000).toISOString();
    await service.touch(resolved!);
    expect(new Date(sessions[0].lastSeenAt).getTime()).toBeGreaterThan(Date.now() - 60_000);

    await service.logout(token);
    expect(sessions[0].revoked).toBe(true);
    expect(await service.resolveToken(token)).toBeNull();
  });

  it('rotates the token when switching to another membership org', async () => {
    const { convex, sessions, insertedOrgs } = fakeConvex();
    const service = new AuthService(convex);
    const created = await service.login('gabe@gmoutdoor.test', 'demo1234');

    const switched = await service.switchOrg(created!.token, ORG_B);
    expect(switched).not.toBeNull();
    expect(switched?.token).not.toBe(created!.token);
    expect(switched?.session.activeOrg).toMatchObject({ id: ORG_B, role: 'office' });
    expect(insertedOrgs).toEqual([ORG_A, ORG_B]);
    expect(sessions).toHaveLength(2);
    expect(sessions[0].revoked).toBe(true);
    expect(await service.resolveToken(created!.token)).toBeNull();
    expect((await service.resolveToken(switched!.token))?.activeOrg.id).toBe(ORG_B);

    await expect(
      service.switchOrg(switched!.token, 'f1a2b3c4-0000-4000-8000-000000000099'),
    ).resolves.toBeNull();
  });

  it('keeps the same token when switching to the already active org', async () => {
    const { convex, sessions } = fakeConvex();
    const service = new AuthService(convex);
    const created = await service.login('gabe@gmoutdoor.test', 'demo1234');
    const same = await service.switchOrg(created!.token, ORG_A);
    expect(same?.token).toBe(created!.token);
    expect(sessions).toHaveLength(1);
  });

  it('signs up by creating org, owner, defaults, onboarding and a session', async () => {
    const { convex, sessions, calls } = fakeConvex();
    const service = new AuthService(convex);
    const created = await service.signup(
      {
        name: ' Dana Reed ',
        email: ' Dana@NewCo.test ',
        password: 'longenough1',
        companyName: ' Dana Roofing ',
      },
      { userAgent: 'vitest', ip: '127.0.0.1' },
    );
    expect(created.session.user).toMatchObject({
      email: 'dana@newco.test',
      name: 'Dana Reed',
    });
    expect(created.session.activeOrg).toMatchObject({
      name: 'Dana Roofing',
      role: 'owner',
    });
    expect(created.session.orgs).toHaveLength(1);
    expect(created.session.onboardingCompleted).toBe(false);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].tokenHash).toBe(hashToken(created.token));
    expect(sessions[0].tokenHash).not.toBe(created.token);
    expect(calls).toContain('auth:signup');
  });

  it('rejects invalid signup input and duplicate emails', async () => {
    const { convex, sessions } = fakeConvex();
    const service = new AuthService(convex);
    await expect(
      service.signup({
        name: '',
        email: 'new@example.test',
        password: 'longenough1',
        companyName: 'Co',
      }),
    ).rejects.toThrow('name is required');
    await expect(
      service.signup({
        name: 'Dana',
        email: 'not-an-email',
        password: 'longenough1',
        companyName: 'Co',
      }),
    ).rejects.toThrow('email must be a valid email address');
    await expect(
      service.signup({
        name: 'Dana',
        email: 'new@example.test',
        password: 'short',
        companyName: 'Co',
      }),
    ).rejects.toThrow('password must be at least 8 characters');
    await expect(
      service.signup({
        name: 'Dana',
        email: 'new@example.test',
        password: 'longenough1',
        companyName: '   ',
      }),
    ).rejects.toThrow('companyName is required');
    await expect(
      service.signup({
        name: 'Gabe',
        email: 'gabe@gmoutdoor.test',
        password: 'longenough1',
        companyName: 'Duplicate Co',
      }),
    ).rejects.toThrow('already exists');
    expect(sessions).toHaveLength(0);
  });

  it('reports onboarding state for the active org on login, resolve and switch', async () => {
    const { convex } = fakeConvex({ onboardingByOrg: { [ORG_A]: false, [ORG_B]: true } });
    const service = new AuthService(convex);
    const created = await service.login('gabe@gmoutdoor.test', 'demo1234');
    expect(created?.session.onboardingCompleted).toBe(false);
    expect(service.toPublic(created!.session).onboardingCompleted).toBe(false);

    const resolved = await service.resolveToken(created!.token);
    expect(resolved?.onboardingCompleted).toBe(false);

    const switched = await service.switchOrg(created!.token, ORG_B);
    expect(switched?.session.onboardingCompleted).toBe(true);
    expect(service.toPublic(switched!.session).onboardingCompleted).toBe(true);
  });

  it('bounds the session lifetime from the environment', () => {
    expect(sessionTtlMs({})).toBe(14 * 24 * 60 * 60 * 1000);
    expect(sessionTtlMs({ SESSION_TTL_DAYS: '2' })).toBe(2 * 24 * 60 * 60 * 1000);
    expect(sessionTtlMs({ SESSION_TTL_DAYS: '-1' })).toBe(14 * 24 * 60 * 60 * 1000);
  });
});
