import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService, type AuthenticatedSession } from '../auth/auth.service.js';
import { sessionTokenFromRequest } from '../auth/session-token.js';
import {
  getRequestContext,
  type MemberRole,
} from '../observability/request-context.js';

export type { MemberRole } from '../observability/request-context.js';

export const ROLES_KEY = 'roles';

/** Restrict a route or controller to the listed membership roles. */
export const Roles = (...roles: MemberRole[]) => SetMetadata(ROLES_KEY, roles);

export interface OrgRequest extends Request {
  orgId?: string;
  userId?: string;
  role?: MemberRole;
  sessionId?: string;
  authSession?: AuthenticatedSession;
}

export const OrgId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const request = ctx.switchToHttp().getRequest<OrgRequest>();
  if (!request.orgId) throw new UnauthorizedException('missing org context');
  return request.orgId;
});

export const ActorId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string | null => {
  const request = ctx.switchToHttp().getRequest<OrgRequest>();
  return request.userId ?? null;
});

export const ActorRole = createParamDecorator((_data: unknown, ctx: ExecutionContext): MemberRole | null => {
  const request = ctx.switchToHttp().getRequest<OrgRequest>();
  return request.role ?? null;
});

/**
 * Resolve the active org from the session cookie or bearer token. Every route
 * behind this guard is still scoped by row level security, so the guard is
 * authentication and role gating rather than the tenant boundary itself.
 */
@Injectable()
export class OrgGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<OrgRequest>();
    const token = sessionTokenFromRequest(request);
    if (!token) throw new UnauthorizedException('Authentication required');
    const session = await this.auth.resolveToken(token);
    if (!session) throw new UnauthorizedException('Session is invalid or expired');

    const required = this.reflector.getAllAndOverride<MemberRole[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (required && !required.includes(session.activeOrg.role)) {
      throw new ForbiddenException(
        `This action requires ${required.join(' or ')} access`,
      );
    }

    request.orgId = session.activeOrg.id;
    request.userId = session.user.id;
    request.role = session.activeOrg.role;
    request.sessionId = session.sessionId;
    request.authSession = session;

    const requestContext = getRequestContext();
    if (requestContext) {
      requestContext.orgId = session.activeOrg.id;
      requestContext.userId = session.user.id;
      requestContext.role = session.activeOrg.role;
      requestContext.sessionId = session.sessionId;
    }

    await this.auth.touch(session).catch(() => undefined);
    return true;
  }
}
