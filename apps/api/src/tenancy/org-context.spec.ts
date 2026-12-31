import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { AuthService, AuthenticatedSession } from '../auth/auth.service.js';
import {
  getRequestContext,
  runWithRequestContext,
} from '../observability/request-context.js';
import { SettingsController } from '../settings/settings.controller.js';
import { OrgGuard, ROLES_KEY, type OrgRequest } from './org-context.js';

const ORG = 'f1a2b3c4-0000-4000-8000-000000000001';

function session(role: AuthenticatedSession['activeOrg']['role']): AuthenticatedSession {
  return {
    sessionId: 'session-1',
    tokenHash: 'hash',
    user: { id: 'user-1', email: 'gabe@gmoutdoor.test', name: 'Gabe Mercer' },
    activeOrg: { id: ORG, name: 'G&M Outdoor', role },
    orgs: [{ id: ORG, name: 'G&M Outdoor', role }],
    onboardingCompleted: true,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    lastSeenAt: new Date().toISOString(),
  };
}

function contextFor(request: OrgRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe('OrgGuard', () => {
  it('requires a session token and a valid session', async () => {
    const auth = {
      resolveToken: vi.fn().mockResolvedValue(null),
      touch: vi.fn().mockResolvedValue(undefined),
    };
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(undefined) };
    const guard = new OrgGuard(
      auth as unknown as AuthService,
      reflector as unknown as Reflector,
    );
    const request = { headers: {} } as unknown as OrgRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(auth.resolveToken).not.toHaveBeenCalled();

    request.headers.cookie = 'fynance_session=abc';
    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(auth.resolveToken).toHaveBeenCalledWith('abc');
  });

  it('binds the session org, user and role to the request and context', async () => {
    const current = session('owner');
    const auth = {
      resolveToken: vi.fn().mockResolvedValue(current),
      touch: vi.fn().mockResolvedValue(undefined),
    };
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(undefined) };
    const guard = new OrgGuard(
      auth as unknown as AuthService,
      reflector as unknown as Reflector,
    );
    const request = {
      headers: { authorization: 'Bearer token-1' },
    } as unknown as OrgRequest;
    const store = { requestId: 'req-1' };

    await runWithRequestContext(store, async () => {
      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
      expect(getRequestContext()).toMatchObject({
        requestId: 'req-1',
        orgId: ORG,
        userId: 'user-1',
        role: 'owner',
        sessionId: 'session-1',
      });
    });
    expect(request.orgId).toBe(ORG);
    expect(request.userId).toBe('user-1');
    expect(request.role).toBe('owner');
    expect(auth.touch).toHaveBeenCalledWith(current);
  });

  it('requires owner role for PATCH /settings', () => {
    const handler = Object.getOwnPropertyDescriptor(
      SettingsController.prototype,
      'update',
    )?.value as object;
    const metadata = globalThis.Reflect as unknown as {
      getMetadata(key: string, target: object): unknown;
    };
    expect(metadata.getMetadata(ROLES_KEY, handler)).toEqual(['owner']);
  });

  it('rejects roles that are not allowed on the route', async () => {
    const auth = {
      resolveToken: vi.fn().mockResolvedValue(session('office')),
      touch: vi.fn().mockResolvedValue(undefined),
    };
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(['owner']) };
    const guard = new OrgGuard(
      auth as unknown as AuthService,
      reflector as unknown as Reflector,
    );
    const request = {
      headers: { authorization: 'Bearer token-1' },
    } as unknown as OrgRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(request.orgId).toBeUndefined();
  });
});
