import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import {
  AuthService,
  hashToken,
  newSessionToken,
  sessionTtlMs,
  type CreatedSession,
} from '../auth/auth.service.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { optionalEnv } from '../config/env.js';
import { ConvexService } from '../db/convex.service.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = new Set(['owner', 'office', 'bookkeeper']);
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface InviteRow {
  id: string;
  orgId: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
  orgName: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
}

export interface CreateInviteInput {
  email?: unknown;
  role?: unknown;
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new BadRequestException(`${field} is required`);
  const trimmed = value.trim();
  if (!trimmed) throw new BadRequestException(`${field} is required`);
  if (trimmed.length > max) throw new BadRequestException(`${field} must be ${max} characters or fewer`);
  return trimmed;
}

function email(value: unknown): string {
  const normalized = text(value, 'email', 254).toLowerCase();
  if (!EMAIL.test(normalized)) throw new BadRequestException('email must be a valid email address');
  return normalized;
}

function role(value: unknown): string {
  if (typeof value !== 'string' || !ROLES.has(value)) {
    throw new BadRequestException('role must be owner, office or bookkeeper');
  }
  return value;
}

function password(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8) {
    throw new BadRequestException('password must be at least 8 characters');
  }
  if (value.length > 128) throw new BadRequestException('password must be 128 characters or fewer');
  return value;
}

@Injectable()
export class TeamService {
  constructor(
    private readonly convex: ConvexService,
    private readonly auth: AuthService,
  ) {}

  async create(orgId: string, actorId: string | null, input: CreateInviteInput | undefined) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('body must be an object');
    }
    const invitedEmail = email(input.email);
    const invitedRole = role(input.role);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    const invite = await this.convex.mutation<InviteRow>('team:createInvite', {
      orgId,
      email: invitedEmail,
      role: invitedRole,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt,
      invitedBy: actorId,
    });
    const base = optionalEnv('WEB_APP_URL') ?? 'http://localhost:3000';
    return {
      invite,
      acceptUrl: `${base.replace(/\/$/, '')}/accept-invite?token=${encodeURIComponent(token)}`,
      expiresAt,
    };
  }

  list(orgId: string) {
    return this.convex.query<InviteRow[]>('team:listInvites', { orgId });
  }

  async revoke(orgId: string, inviteId: string, actorId: string | null) {
    if (!UUID.test(inviteId)) throw new BadRequestException('inviteId must be a UUID');
    return this.convex.mutation('team:revokeInvite', { orgId, inviteId, actorId });
  }

  async accept(
    tokenInput: unknown,
    input: { name?: unknown; password?: unknown } | undefined,
    meta: { userAgent?: string | null; ip?: string | null } = {},
  ): Promise<CreatedSession> {
    const token = text(tokenInput, 'token', 300);
    const tokenHash = hashToken(token);
    const invite = await this.convex.query<InviteRow | null>('team:inviteByToken', { tokenHash });
    if (!invite || invite.status !== 'pending') {
      throw new BadRequestException('invite is invalid or no longer pending');
    }
    if (new Date(invite.expiresAt).getTime() <= Date.now()) {
      throw new BadRequestException('invite has expired');
    }

    const existing = await this.convex.query<UserRow | null>('auth:findUserByEmail', {
      email: invite.email,
    });
    const sessionToken = newSessionToken();
    const expiresAt = new Date(Date.now() + sessionTtlMs());
    const lastSeenAt = new Date();
    if (existing) {
      if (!verifyPassword(password(input?.password), existing.password_hash)) {
        throw new UnauthorizedException('Password does not match this account');
      }
      await this.convex.mutation('team:acceptExisting', {
        inviteId: invite.id,
        tokenHash,
        userId: existing.id,
        sessionTokenHash: hashToken(sessionToken),
        userAgent: meta.userAgent ?? null,
        ip: meta.ip ?? null,
        expiresAt: expiresAt.toISOString(),
        lastSeenAt: lastSeenAt.toISOString(),
      });
    } else {
      await this.convex.mutation('team:acceptNew', {
        inviteId: invite.id,
        tokenHash,
        name: text(input?.name, 'name', 120),
        passwordHash: hashPassword(password(input?.password)),
        sessionTokenHash: hashToken(sessionToken),
        userAgent: meta.userAgent ?? null,
        ip: meta.ip ?? null,
        expiresAt: expiresAt.toISOString(),
        lastSeenAt: lastSeenAt.toISOString(),
      });
    }

    const session = await this.auth.resolveToken(sessionToken);
    if (!session) throw new ConflictException('invite was accepted but the session could not be created');
    return { token: sessionToken, session: this.auth.toPublic(session) };
  }
}
