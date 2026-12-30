import { Injectable, type NestMiddleware } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { sessionTokenFromRequest } from '../auth/session-token.js';
import { RateLimitService } from './rate-limit.service.js';

function clientIp(request: Request): string {
  const forwarded = request.headers['x-forwarded-for'];
  const supplied = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return (
    (process.env.TRUST_PROXY === 'true' && supplied?.split(',')[0]?.trim()) ||
    request.ip ||
    request.socket.remoteAddress ||
    'unknown'
  );
}

function clientKey(request: Request, includeToken = true): string {
  if (includeToken) {
    const token = sessionTokenFromRequest(request);
    if (token) {
      return `token:${createHash('sha256').update(token).digest('hex')}`;
    }
  }
  return `ip:${clientIp(request)}`;
}

@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  constructor(private readonly limits: RateLimitService) {}

  use(request: Request, response: Response, next: NextFunction): void {
    const rawPath = (request.originalUrl ?? request.url ?? '').split('?')[0] ?? '';
    const path = rawPath.replace(/\/+$/, '').toLowerCase();
    if (!path.startsWith('/api') || request.method === 'OPTIONS') {
      next();
      return;
    }
    const isCredentialAttempt =
      request.method === 'POST' &&
      [
        '/api/auth/login',
        '/api/auth/signup',
        '/api/auth/forgot-password',
        '/api/auth/reset-password',
        '/api/auth/verify-email',
        '/api/auth/accept-invite',
      ].includes(path);
    const isLeadSubmission = request.method === 'POST' && path === '/api/leads';
    const isMetrics = request.method === 'GET' && path === '/api/metrics';
    if (isMetrics) {
      next();
      return;
    }
    // Public credential and lead attempts are capped per IP, even with a stale cookie.
    const key = clientKey(request, !(isCredentialAttempt || isLeadSubmission));
    const decision = isCredentialAttempt
      ? this.limits.login(key)
      : isLeadSubmission
        ? this.limits.lead(key)
        : this.limits.api(key);
    response.setHeader('X-RateLimit-Remaining', String(decision.remaining));
    if (!decision.allowed) {
      response.setHeader('Retry-After', String(decision.retryAfterSeconds));
      response.status(429).json({
        statusCode: 429,
        message: 'Too many requests. Try again shortly.',
        retryAfterSeconds: decision.retryAfterSeconds,
      });
      return;
    }
    next();
  }
}
