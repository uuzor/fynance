import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ConvexService } from '../db/convex.service.js';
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

@Injectable()
export class AuthService {
  constructor(private readonly convex: ConvexService) {}

  /**
   * Create a new workspace: org, owner membership, default settings, a pending
   * first-run checklist and a signed-in session, all in one mutation.
   */
  async signup(
    input: SignupInput,
    meta: { userAgent?: string | null; ip?: string | null } = {},
  ): Promise<CreatedSession> {
    const name = requiredText(input?.name, 'name', 120);
    const email = normalisedEmail(input?.email);
    const password = validPassword(input?.password);
    const companyName = requiredText(input?.companyName, 'companyName', 120);

    const passwordHash = hashPassword(password);
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + sessionTtlMs());
    const lastSeenAt = new Date();

    const created = await this.convex.mutation<{
      owner: AuthUser;
      sessionId: string;
      org: { id: string; name: string };
    }>('auth:signup', {
      name,
      email,
      orgName: companyName,
      passwordHash,
      tokenHash: hashToken(token),
      userAgent: meta.userAgent ?? null,
      ip: meta.ip ?? null,
      expiresAt: expiresAt.toISOString(),
      lastSeenAt: lastSeenAt.toISOString(),
    });

    const verifyToken = newSessionToken();
    await this.convex
      .mutation('authTokens:issueEmailVerification', {
        userId: created.owner.id,
        tokenHash: hashToken(verifyToken),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      })
      .catch(() => undefined);

    const activeOrg: AuthOrg = {
      id: created.org.id,
      name: created.org.name,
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
  }

  async login(
    emailInput: unknown,
    passwordInput: unknown,
    meta: { userAgent?: string | null; ip?: string | null } = {},
  ): Promise<CreatedSession | null> {
    const email = typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : '';
    const password = typeof passwordInput === 'string' ? passwordInput : '';
    if (!email || !password) return null;

    const user = await this.convex.query<UserRow | null>('auth:findUserByEmail', { email });
    // Always spend one scrypt verification so unknown emails do not leak by timing.
    const passwordOk = verifyPassword(
      password,
      user?.password_hash ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || !passwordOk) {
      this.recordEvent('login_failed', { email, ip: meta.ip, userAgent: meta.userAgent });
      return null;
    }

    const orgs = await this.convex.query<AuthOrg[]>('auth:listUserOrgs', {
      userId: user.id,
    });
    if (orgs.length === 0) return null;

    const activeOrg = orgs[0];
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + sessionTtlMs());
    const lastSeenAt = new Date();
    const created = await this.convex.mutation<{
      id: string;
      onboardingCompleted: boolean;
    }>('auth:createSession', {
      orgId: activeOrg.id,
      userId: user.id,
      tokenHash: hashToken(token),
      userAgent: meta.userAgent ?? null,
      ip: meta.ip ?? null,
      expiresAt: expiresAt.toISOString(),
      lastSeenAt: lastSeenAt.toISOString(),
    });

    this.recordEvent('login_succeeded', {
      orgId: activeOrg.id,
      userId: user.id,
      email: user.email,
      ip: meta.ip,
      userAgent: meta.userAgent,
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
    const resolved = await this.convex.query<{
      sessionId: string;
      orgId: string;
      userId: string;
      email: string;
      name: string;
      role: MemberRole;
      orgName: string;
      orgs: AuthOrg[];
      onboardingCompleted: boolean;
      expiresAt: string;
      lastSeenAt: string;
    } | null>('auth:resolveToken', { tokenHash });
    if (!resolved) return null;
    const activeOrg =
      resolved.orgs.find((org) => org.id === resolved.orgId) ??
      ({
        id: resolved.orgId,
        name: resolved.orgName,
        role: resolved.role,
      } satisfies AuthOrg);
    if (!resolved.orgs.some((org) => org.id === resolved.orgId)) return null;
    return {
      sessionId: resolved.sessionId,
      tokenHash,
      user: { id: resolved.userId, email: resolved.email, name: resolved.name },
      activeOrg,
      orgs: resolved.orgs,
      onboardingCompleted: resolved.onboardingCompleted,
      expiresAt: resolved.expiresAt,
      lastSeenAt: resolved.lastSeenAt,
    };
  }

  async touch(session: AuthenticatedSession): Promise<void> {
    const lastSeen = new Date(session.lastSeenAt).getTime();
    if (Number.isFinite(lastSeen) && Date.now() - lastSeen < TOUCH_INTERVAL_MS) {
      return;
    }
    await this.convex.mutation('auth:touch', {
      orgId: session.activeOrg.id,
      sessionId: session.sessionId,
    });
  }

  async logout(token: string | null | undefined): Promise<void> {
    const session = await this.resolveToken(token);
    if (!session) return;
    await this.convex.mutation('auth:revoke', {
      orgId: session.activeOrg.id,
      sessionId: session.sessionId,
    });
    this.recordEvent('logout', {
      orgId: session.activeOrg.id,
      userId: session.user.id,
      email: session.user.email,
    });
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
    const created = await this.convex.mutation<{
      id: string;
      onboardingCompleted: boolean;
    }>('auth:createSession', {
      orgId: target.id,
      userId: current.user.id,
      tokenHash: hashToken(tokenNext),
      userAgent: null,
      ip: null,
      expiresAt: expiresAt.toISOString(),
      lastSeenAt: now.toISOString(),
    });
    await this.convex.mutation('auth:revoke', {
      orgId: current.activeOrg.id,
      sessionId: current.sessionId,
    });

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

  private recordEvent(
    type: string,
    meta: { orgId?: string | null; userId?: string | null; email?: string | null; ip?: string | null; userAgent?: string | null; detail?: unknown } = {},
  ): void {
    void this.convex
      .mutation('authTokens:recordEvent', {
        orgId: meta.orgId ?? null,
        userId: meta.userId ?? null,
        emailLower: meta.email ? meta.email.trim().toLowerCase() : null,
        type,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        detail: meta.detail,
      })
      .catch(() => undefined);
  }

  async requestPasswordReset(
    emailInput: unknown,
    meta: { userAgent?: string | null; ip?: string | null } = {},
  ): Promise<void> {
    const email = normalisedEmail(emailInput);
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await this.convex.mutation('authTokens:issuePasswordReset', {
      email,
      tokenHash: hashToken(token),
      expiresAt,
    });
    this.recordEvent('password_reset_requested', {
      email,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  async resetPassword(tokenInput: unknown, passwordInput: unknown): Promise<void> {
    if (typeof tokenInput !== 'string' || !tokenInput.trim()) {
      throw new BadRequestException('token is required');
    }
    const password = validPassword(passwordInput);
    await this.convex.mutation('authTokens:consume', {
      tokenHash: hashToken(tokenInput.trim()),
      type: 'password_reset',
      passwordHash: hashPassword(password),
      now: new Date().toISOString(),
    });
  }

  async verifyEmail(tokenInput: unknown): Promise<void> {
    if (typeof tokenInput !== 'string' || !tokenInput.trim()) {
      throw new BadRequestException('token is required');
    }
    await this.convex.mutation('authTokens:consume', {
      tokenHash: hashToken(tokenInput.trim()),
      type: 'email_verify',
      now: new Date().toISOString(),
    });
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
