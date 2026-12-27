import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service.js';
import type { MemberRole } from '../observability/request-context.js';
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from './password.js';

export const SESSION_COOKIE = 'fynance_session';
const DEFAULT_SESSION_TTL_DAYS = 14;
const TOUCH_INTERVAL_MS = 60_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function requiredText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} is required`);
  }
  const trimmed = value.trim();
  if (!trimmed) throw new BadRequestException(`${field} is required`);
  if (trimmed.length > max) {
    throw new BadRequestException(`${field} must be ${max} characters or fewer`);
  }
  if (hasControlChars(trimmed)) {
    throw new BadRequestException(`${field} contains invalid characters`);
  }
  return trimmed;
}

function validPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8) {
    throw new BadRequestException('password must be at least 8 characters');
  }
  if (value.length > 128) {
    throw new BadRequestException('password must be 128 characters or fewer');
  }
  return value;
}

function normalisedEmail(value: unknown): string {
  if (typeof value !== 'string') {
    throw new BadRequestException('email is required');
  }
  const email = value.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL.test(email)) {
    throw new BadRequestException('email must be a valid email address');
  }
  return email;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthOrg {
  id: string;
  name: string;
  role: MemberRole;
}

export interface AuthSessionInfo {
  sessionId: string;
  user: AuthUser;
  activeOrg: AuthOrg;
  orgs: AuthOrg[];
  onboardingCompleted: boolean;
  expiresAt: string;
  lastSeenAt: string;
}

export interface SignupInput {
  name?: unknown;
  email?: unknown;
  password?: unknown;
  companyName?: unknown;
}

export interface AuthenticatedSession extends AuthSessionInfo {
  tokenHash: string;
}

export interface CreatedSession {
  token: string;
  session: AuthSessionInfo;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
}

interface OrgRow {
  id: string;
  name: string;
  role: MemberRole;
}

interface ResolvedRow {
  session_id: string;
  org_id: string;
  expires_at: Date;
  last_seen_at: Date;
  user_id: string;
  email: string;
  name: string;
  role: MemberRole;
  org_name: string;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sessionTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const days = Number(env.SESSION_TTL_DAYS ?? DEFAULT_SESSION_TTL_DAYS);
  const safe = Number.isFinite(days) && days > 0 ? days : DEFAULT_SESSION_TTL_DAYS;
  return safe * 24 * 60 * 60 * 1000;
}

async function loadOnboardingCompleted(
  client: PoolClient,
  orgId: string,
): Promise<boolean> {
  const result = await client.query<{ completed: boolean }>(
    `select coalesce(
       (select completed_at is not null from org_onboarding where org_id = $1),
       true
     ) as completed`,
    [orgId],
  );
  return result.rows[0]?.completed ?? true;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

async function loadOrgs(client: PoolClient, userId: string): Promise<AuthOrg[]> {
  const result = await client.query<OrgRow>(
    `select o.id, o.name, m.role::text as role
       from membership m
       join org o on o.id = m.org_id
      where m.user_id = $1
      order by case m.role when 'owner' then 0 when 'office' then 1
                          when 'bookkeeper' then 2 else 3 end,
               o.name, m.created_at`,
    [userId],
  );
  return result.rows;
}

@Injectable()
export class AuthService {
  constructor(private readonly db: DbService) {}

  /**
   * Create a new workspace: org, owner membership, default settings, a pending
   * first-run checklist and a signed-in session, all in one transaction.
   */
  async signup(
    input: SignupInput,
    meta: { userAgent?: string | null; ip?: string | null } = {},
  ): Promise<CreatedSession> {
    const name = requiredText(input?.name, 'name', 120);
    const email = normalisedEmail(input?.email);
    const password = validPassword(input?.password);
    const companyName = requiredText(input?.companyName, 'companyName', 120);

    const existing = await this.db.query<{ id: string }>(
      `select id from app_user where lower(email) = $1`,
      [email],
    );
    if (existing.rows[0]) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = hashPassword(password);
    const orgId = randomUUID();
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + sessionTtlMs());
    const lastSeenAt = new Date();

    try {
      const created = await this.db.withOrg(orgId, async (client) => {
        const org = await client.query<{ name: string }>(
          `insert into org (id, name) values ($1, $2) returning name`,
          [orgId, companyName],
        );
        const user = await client.query<AuthUser>(
          `insert into app_user (email, name, password_hash)
           values ($1, $2, $3)
           returning id, email, name`,
          [email, name, passwordHash],
        );
        const owner = user.rows[0];
        if (!owner) throw new Error('signup did not create a user');

        await client.query(
          `insert into membership (org_id, user_id, role) values ($1, $2, 'owner')`,
          [orgId, owner.id],
        );
        await client.query(
          `insert into org_settings (org_id, updated_by) values ($1, $2)`,
          [orgId, owner.id],
        );
        await client.query(
          `insert into org_onboarding (org_id) values ($1)`,
          [orgId],
        );
        const inserted = await client.query<{ id: string }>(
          `insert into auth_session
             (org_id, user_id, token_hash, user_agent, ip, expires_at, last_seen_at)
           values ($1, $2, $3, $4, $5, $6, $7)
           returning id`,
          [
            orgId,
            owner.id,
            hashToken(token),
            meta.userAgent ?? null,
            meta.ip ?? null,
            expiresAt,
            lastSeenAt,
          ],
        );
        return {
          owner,
          orgName: org.rows[0]?.name ?? companyName,
          sessionId: inserted.rows[0]?.id ?? '',
        };
      });

      const activeOrg: AuthOrg = {
        id: orgId,
        name: created.orgName,
        role: 'owner',
      };
      return {
        token,
        session: {
          sessionId: created.sessionId,
          user: created.owner,
          activeOrg,
          orgs: [activeOrg],
          onboardingCompleted: false,
          expiresAt: expiresAt.toISOString(),
          lastSeenAt: lastSeenAt.toISOString(),
        },
      };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  async login(
    emailInput: unknown,
    passwordInput: unknown,
    meta: { userAgent?: string | null; ip?: string | null } = {},
  ): Promise<CreatedSession | null> {
    const email = typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : '';
    const password = typeof passwordInput === 'string' ? passwordInput : '';
    if (!email || !password) return null;

    const users = await this.db.query<UserRow>(
      `select id, email, name, password_hash
         from app_user
        where lower(email) = $1`,
      [email],
    );
    const user = users.rows[0];
    // Always spend one scrypt verification so unknown emails do not leak by timing.
    const passwordOk = verifyPassword(
      password,
      user?.password_hash ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || !passwordOk) return null;

    const orgs = await this.db.withSessionLookup((client) =>
      loadOrgs(client, user.id),
    );
    if (orgs.length === 0) return null;

    const activeOrg = orgs[0];
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + sessionTtlMs());
    const lastSeenAt = new Date();
    const created = await this.db.withOrg(activeOrg.id, async (client) => {
      const onboardingCompleted = await loadOnboardingCompleted(client, activeOrg.id);
      const result = await client.query<{ id: string }>(
        `insert into auth_session
           (org_id, user_id, token_hash, user_agent, ip, expires_at, last_seen_at)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning id`,
        [
          activeOrg.id,
          user.id,
          hashToken(token),
          meta.userAgent ?? null,
          meta.ip ?? null,
          expiresAt,
          lastSeenAt,
        ],
      );
      return { id: result.rows[0]?.id ?? '', onboardingCompleted };
    });

    return {
      token,
      session: {
        sessionId: created.id,
        user: { id: user.id, email: user.email, name: user.name },
        activeOrg,
        orgs,
        onboardingCompleted: created.onboardingCompleted,
        expiresAt: expiresAt.toISOString(),
        lastSeenAt: lastSeenAt.toISOString(),
      },
    };
  }

  async resolveToken(token: string | null | undefined): Promise<AuthenticatedSession | null> {
    if (!token) return null;
    const tokenHash = hashToken(token);
    const resolved = await this.db.withSessionLookup(async (client) => {
      const result = await client.query<ResolvedRow>(
        `select s.id as session_id, s.org_id, s.expires_at, s.last_seen_at,
                u.id as user_id, u.email, u.name,
                m.role::text as role, o.name as org_name
           from auth_session s
           join app_user u on u.id = s.user_id
           join membership m on m.user_id = s.user_id and m.org_id = s.org_id
           join org o on o.id = s.org_id
          where s.token_hash = $1
            and s.revoked_at is null
            and s.expires_at > now()`,
        [tokenHash],
      );
      const row = result.rows[0];
      if (!row) return null;
      // The active org is now known, so tenant policies apply to the rest of
      // this transaction while listing the user's memberships for the switcher.
      await client.query("select set_config('app.org_id', $1, true)", [row.org_id]);
      const orgs = await loadOrgs(client, row.user_id);
      if (!orgs.some((org) => org.id === row.org_id)) return null;
      const activeOrg = orgs.find((org) => org.id === row.org_id) as AuthOrg;
      const onboardingCompleted = await loadOnboardingCompleted(client, row.org_id);
      return { row, orgs, activeOrg, onboardingCompleted };
    });
    if (!resolved) return null;
    const { row, orgs, activeOrg, onboardingCompleted } = resolved;
    return {
      sessionId: row.session_id,
      tokenHash,
      user: { id: row.user_id, email: row.email, name: row.name },
      activeOrg,
      orgs,
      onboardingCompleted,
      expiresAt: row.expires_at.toISOString(),
      lastSeenAt: row.last_seen_at.toISOString(),
    };
  }

  async touch(session: AuthenticatedSession): Promise<void> {
    const lastSeen = new Date(session.lastSeenAt).getTime();
    if (Number.isFinite(lastSeen) && Date.now() - lastSeen < TOUCH_INTERVAL_MS) {
      return;
    }
    await this.db.withOrg(session.activeOrg.id, (client) =>
      client.query(
        `update auth_session set last_seen_at = now()
          where id = $1 and revoked_at is null`,
        [session.sessionId],
      ),
    );
  }

  async logout(token: string | null | undefined): Promise<void> {
    const session = await this.resolveToken(token);
    if (!session) return;
    await this.db.withOrg(session.activeOrg.id, (client) =>
      client.query(
        `update auth_session set revoked_at = now()
          where id = $1 and revoked_at is null`,
        [session.sessionId],
      ),
    );
  }

  async switchOrg(
    token: string | null | undefined,
    targetOrgId: string,
  ): Promise<CreatedSession | null> {
    const current = await this.resolveToken(token);
    if (!current) return null;
    const target = current.orgs.find((org) => org.id === targetOrgId);
    if (!target) return null;
    if (target.id === current.activeOrg.id) {
      return {
        token: token as string,
        session: {
          sessionId: current.sessionId,
          user: current.user,
          activeOrg: current.activeOrg,
          orgs: current.orgs,
          onboardingCompleted: current.onboardingCompleted,
          expiresAt: current.expiresAt,
          lastSeenAt: current.lastSeenAt,
        },
      };
    }

    const tokenNext = newSessionToken();
    const expiresAt = new Date(Date.now() + sessionTtlMs());
    const now = new Date();
    const created = await this.db.withOrg(target.id, async (client) => {
      const onboardingCompleted = await loadOnboardingCompleted(client, target.id);
      const result = await client.query<{ id: string }>(
        `insert into auth_session
           (org_id, user_id, token_hash, expires_at, last_seen_at)
         values ($1, $2, $3, $4, $5)
         returning id`,
        [target.id, current.user.id, hashToken(tokenNext), expiresAt, now],
      );
      return { id: result.rows[0]?.id ?? '', onboardingCompleted };
    });
    await this.db.withOrg(current.activeOrg.id, (client) =>
      client.query(
        `update auth_session set revoked_at = now()
          where id = $1 and revoked_at is null`,
        [current.sessionId],
      ),
    );

    return {
      token: tokenNext,
      session: {
        sessionId: created.id,
        user: current.user,
        activeOrg: target,
        orgs: current.orgs,
        onboardingCompleted: created.onboardingCompleted,
        expiresAt: expiresAt.toISOString(),
        lastSeenAt: now.toISOString(),
      },
    };
  }

  toPublic(session: AuthenticatedSession | AuthSessionInfo) {
    return {
      sessionId: session.sessionId,
      user: session.user,
      activeOrg: session.activeOrg,
      orgs: session.orgs,
      onboardingCompleted: session.onboardingCompleted,
      expiresAt: session.expiresAt,
      lastSeenAt: session.lastSeenAt,
    };
  }
}
