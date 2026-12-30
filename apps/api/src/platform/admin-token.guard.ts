import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { optionalEnv } from '../config/env.js';

function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class AdminTokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = optionalEnv('PLATFORM_ADMIN_TOKEN');
    if (!expected) {
      throw new ServiceUnavailableException('PLATFORM_ADMIN_TOKEN is not configured');
    }
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers['x-admin-token'];
    const bearer = request.headers.authorization?.startsWith('Bearer ')
      ? request.headers.authorization.slice(7)
      : null;
    const token = typeof header === 'string' && header ? header : bearer;
    if (!token || !sameSecret(token, expected)) {
      throw new UnauthorizedException('Admin token is invalid');
    }
    return true;
  }
}
