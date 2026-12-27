import { afterEach, describe, expect, it } from 'vitest';
import type { DbService } from '../db/db.service.js';
import {
  AuthService,
  hashToken,
  sessionTtlMs,
} from './auth.service.js';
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

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

interface SessionRecord {
  id: string;
  orgId: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  lastSeenAt: Date;
  revokedAt: Date | null;
}

function fakeDb(options: { onboardingByOrg?: Record<string, boolean> } = {}) {
  let sequence = 0;
  const sessions: SessionRecord[] = [];
  const insertedOrgs: string[] = [];
  const queryLog: string[] = [];
  const onboardingByOrg = new Map(
    Object.entries(options.onboardingByOrg ?? {}),
  );
  const signupUsers = new Map<string, { id: string; email: string; name: string; password_hash: string }>();

  const handler = async (sql: string, params: unknown[] = []) => {
    queryLog.push(sql);
    if (sql.includes('from org_onboarding')) {
      const orgId = asString(params[0]);
      return {
        rows: [{ completed: onboardingByOrg.get(orgId) ?? true }],
        rowCount: 1,
      };
    }
    if (sql.includes('from app_user') && sql.includes('where lower(email)')) {
      const email = asString(params[0]).toLowerCase();
      const signup = signupUsers.get(email);
      if (signup) return { rows: [signup], rowCount: 1 };
      return {
        rows: USER.email.toLowerCase() === email ? [USER] : [],
        rowCount: USER.email.toLowerCase() === email ? 1 : 0,
      };
    }
    if (sql.includes('insert into org (id, name)')) {
      return { rows: [{ name: asString(params[1]) }], rowCount: 1 };
    }
    if (sql.includes('insert into app_user')) {
      const email = asString(params[0]).toLowerCase();
      if (email === USER.email.toLowerCase() || signupUsers.has(email)) {
        const conflict = new Error('duplicate key value violates unique constraint');
        (conflict as Error & { code?: string }).code = '23505';
        throw conflict;
      }
      const record = {
        id: `signup-user-${++sequence}`,
        email,
        name: asString(params[1]),
        password_hash: asString(params[2]),
      };
      signupUsers.set(email, record);
      return { rows: [{ id: record.id, email: record.email, name: record.name }], rowCount: 1 };
    }
    if (sql.includes('insert into membership')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('insert into org_settings')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('insert into org_onboarding')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('select o.id, o.name, m.role')) {
      const userId = asString(params[0]);
      return {
        rows: userId === USER_ID ? MEMBERSHIPS : [],
        rowCount: userId === USER_ID ? MEMBERSHIPS.length : 0,
      };
    }
    if (sql.includes('insert into auth_session')) {
      const hasMeta = sql.includes('user_agent');
      const record: SessionRecord = {
        id: `session-${++sequence}`,
        orgId: asString(params[0]),
        userId: asString(params[1]),
        tokenHash: asString(params[2]),
        expiresAt: new Date(asString(hasMeta ? params[5] : params[3])),
        lastSeenAt: new Date(asString(hasMeta ? params[6] : params[4])),
        revokedAt: null,
      };
      sessions.push(record);
      insertedOrgs.push(record.orgId);
      return { rows: [{ id: record.id }], rowCount: 1 };
    }
    if (sql.includes('from auth_session s')) {
      const tokenHash = asString(params[0]);
      const session = sessions.find(
        (entry) =>
          entry.tokenHash === tokenHash &&
          !entry.revokedAt &&
          entry.expiresAt.getTime() > Date.now(),
      );
      if (!session) return { rows: [], rowCount: 0 };
      const org = MEMBERSHIPS.find((m) => m.id === session.orgId);
      if (!org) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            session_id: session.id,
            org_id: session.orgId,
            expires_at: session.expiresAt,
            last_seen_at: session.lastSeenAt,
            user_id: session.userId,
            email: USER.email,
            name: USER.name,
            role: org.role,
            org_name: org.name,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('update auth_session set revoked_at = now()')) {
      const id = asString(params[0]);
      const session = sessions.find((entry) => entry.id === id);
      if (session) session.revokedAt = new Date();
      return { rows: [], rowCount: session ? 1 : 0 };
    }
    if (sql.includes('update auth_session set last_seen_at = now()')) {
      const id = asString(params[0]);
      const session = sessions.find((entry) => entry.id === id);
      if (session) session.lastSeenAt = new Date();
      return { rows: [], rowCount: session ? 1 : 0 };
    }
    if (sql.includes('set_config')) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  };

  const client = { query: handler };
  const db = {
    query: handler,
    withOrg: async (_org: string, fn: (c: typeof client) => Promise<unknown>) =>
      fn(client),
    withSessionLookup: async (fn: (c: typeof client) => Promise<unknown>) =>
      fn(client),
  };
  return { db: db as unknown as DbService, sessions, insertedOrgs, queryLog };
}

describe('AuthService', () => {
  const originalTtl = process.env.SESSION_TTL_DAYS;
  afterEach(() => {
    if (originalTtl === undefined) delete process.env.SESSION_TTL_DAYS;
    else process.env.SESSION_TTL_DAYS = originalTtl;
  });

  it('logs in with email and password and stores only the token hash', async () => {
    const { db, sessions, insertedOrgs } = fakeDb();
    const service = new AuthService(db);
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
    const { db, sessions } = fakeDb();
    const service = new AuthService(db);
    await expect(
      service.login('nobody@gmoutdoor.test', 'demo1234'),
    ).resolves.toBeNull();
    await expect(
      service.login('gabe@gmoutdoor.test', 'wrong-password'),
    ).resolves.toBeNull();
    expect(sessions).toHaveLength(0);
  });

  it('resolves, touches and revokes a session by token', async () => {
    const { db, sessions } = fakeDb();
    const service = new AuthService(db);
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
    expect(sessions[0].lastSeenAt.getTime()).toBeGreaterThan(Date.now() - 60_000);

    await service.logout(token);
    expect(sessions[0].revokedAt).not.toBeNull();
    expect(await service.resolveToken(token)).toBeNull();
  });

  it('rotates the token when switching to another membership org', async () => {
    const { db, sessions, insertedOrgs } = fakeDb();
    const service = new AuthService(db);
    const created = await service.login('gabe@gmoutdoor.test', 'demo1234');

    const switched = await service.switchOrg(created!.token, ORG_B);
    expect(switched).not.toBeNull();
    expect(switched?.token).not.toBe(created!.token);
    expect(switched?.session.activeOrg).toMatchObject({ id: ORG_B, role: 'office' });
    expect(insertedOrgs).toEqual([ORG_A, ORG_B]);
    expect(sessions).toHaveLength(2);
    expect(sessions[0].revokedAt).not.toBeNull();
    expect(await service.resolveToken(created!.token)).toBeNull();
    expect((await service.resolveToken(switched!.token))?.activeOrg.id).toBe(ORG_B);

    await expect(
      service.switchOrg(
        switched!.token,
        'f1a2b3c4-0000-4000-8000-000000000099',
      ),
    ).resolves.toBeNull();
  });

  it('keeps the same token when switching to the already active org', async () => {
    const { db, sessions } = fakeDb();
    const service = new AuthService(db);
    const created = await service.login('gabe@gmoutdoor.test', 'demo1234');
    const same = await service.switchOrg(created!.token, ORG_A);
    expect(same?.token).toBe(created!.token);
    expect(sessions).toHaveLength(1);
  });

  it('signs up by creating org, owner, defaults, onboarding and a session', async () => {
    const { db, sessions, queryLog } = fakeDb();
    const service = new AuthService(db);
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
    for (const fragment of [
      'insert into org (id, name)',
      'insert into app_user',
      'insert into membership',
      'insert into org_settings',
      'insert into org_onboarding',
      'insert into auth_session',
    ]) {
      expect(queryLog.some((sql) => sql.includes(fragment))).toBe(true);
    }
  });

  it('rejects invalid signup input and duplicate emails', async () => {
    const { db, sessions } = fakeDb();
    const service = new AuthService(db);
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
    const { db } = fakeDb({ onboardingByOrg: { [ORG_A]: false, [ORG_B]: true } });
    const service = new AuthService(db);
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
    expect(sessionTtlMs({ SESSION_TTL_DAYS: '-1' })).toBe(
      14 * 24 * 60 * 60 * 1000,
    );
  });
});
