import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SlidingWindowRateLimiter,
  rateLimitConfigFromEnv,
} from './rate-limit.js';
import { RateLimitMiddleware } from './rate-limit.middleware.js';
import { RateLimitService } from './rate-limit.service.js';

describe('SlidingWindowRateLimiter', () => {
  it('allows up to the limit then reports retry-after', () => {
    let now = 1_000;
    const limiter = new SlidingWindowRateLimiter(() => now);
    expect(limiter.check('key', 2, 60_000)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    expect(limiter.check('key', 2, 60_000)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });
    now = 1_500;
    const denied = limiter.check('key', 2, 60_000);
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSeconds).toBe(60);

    now = 61_001;
    expect(limiter.check('key', 2, 60_000).allowed).toBe(true);
  });

  it('keeps keys independent', () => {
    const limiter = new SlidingWindowRateLimiter(() => 10_000);
    expect(limiter.check('a', 1, 60_000).allowed).toBe(true);
    expect(limiter.check('b', 1, 60_000).allowed).toBe(true);
    expect(limiter.check('a', 1, 60_000).allowed).toBe(false);
  });
});

describe('rateLimitConfigFromEnv', () => {
  it('uses defaults and parses overrides', () => {
    expect(rateLimitConfigFromEnv({})).toEqual({
      apiMax: 300,
      apiWindowMs: 60_000,
      loginMax: 10,
      loginWindowMs: 900_000,
      leadMax: 5,
      leadWindowMs: 600_000,
    });
    expect(
      rateLimitConfigFromEnv({
        RATE_LIMIT_API_MAX: '12',
        RATE_LIMIT_API_WINDOW_SECONDS: '30',
        RATE_LIMIT_LOGIN_MAX: '0',
        RATE_LIMIT_LOGIN_WINDOW_SECONDS: '-5',
      }),
    ).toEqual({
      apiMax: 12,
      apiWindowMs: 30_000,
      loginMax: 10,
      loginWindowMs: 900_000,
      leadMax: 5,
      leadWindowMs: 600_000,
    });
  });
});

describe('RateLimitMiddleware', () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
  });

  function run(middleware: RateLimitMiddleware, path: string, count: number) {
    const results: Array<{ next: boolean; status: number | null }> = [];
    for (let i = 0; i < count; i += 1) {
      const response = {
        headers: {} as Record<string, string>,
        statusCode: 200,
        body: null as unknown,
        setHeader(name: string, value: string) {
          this.headers[name] = value;
        },
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(body: unknown) {
          this.body = body;
          return this;
        },
      };
      let called = false;
      const request = {
        originalUrl: path,
        url: path,
        method: 'POST',
        headers: {},
        ip: '127.0.0.1',
        socket: {},
      };
      middleware.use(
        request as never,
        response as never,
        () => {
          called = true;
        },
      );
      results.push({
        next: called,
        status: called ? null : response.statusCode,
      });
    }
    return results;
  }

  it('limits login attempts per IP with 429 and Retry-After', () => {
    process.env.RATE_LIMIT_LOGIN_MAX = '1';
    const middleware = new RateLimitMiddleware(new RateLimitService());
    expect(run(middleware, '/api/auth/login', 2)).toEqual([
      { next: true, status: null },
      { next: false, status: 429 },
    ]);
  });

  it('leaves login attempts out of the general API bucket', () => {
    process.env.RATE_LIMIT_API_MAX = '1';
    const middleware = new RateLimitMiddleware(new RateLimitService());
    expect(run(middleware, '/api/jobs', 2)).toEqual([
      { next: true, status: null },
      { next: false, status: 429 },
    ]);
    expect(run(middleware, '/api/auth/login', 1)).toEqual([
      { next: true, status: null },
    ]);
  });

  it('classifies login paths despite trailing slashes or case', () => {
    process.env.RATE_LIMIT_LOGIN_MAX = '1';
    const middleware = new RateLimitMiddleware(new RateLimitService());
    expect(run(middleware, '/api/auth/login/', 1)).toEqual([
      { next: true, status: null },
    ]);
    expect(run(middleware, '/API/AUTH/LOGIN', 1)).toEqual([
      { next: false, status: 429 },
    ]);
  });

  it('keys login limits by IP even when a session cookie is present', () => {
    process.env.RATE_LIMIT_API_MAX = '10';
    process.env.RATE_LIMIT_LOGIN_MAX = '1';
    const middleware = new RateLimitMiddleware(new RateLimitService());
    const request = (cookie: string) => ({
      originalUrl: '/api/auth/login',
      url: '/api/auth/login',
      method: 'POST',
      headers: { cookie },
      ip: '203.0.113.5',
      socket: {},
    });
    let allowed = 0;
    for (const cookie of ['fynance_session=one', 'fynance_session=two']) {
      const response = {
        setHeader: vi.fn(),
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
      };
      middleware.use(
        request(cookie) as never,
        response as never,
        () => {
          allowed += 1;
        },
      );
    }
    expect(allowed).toBe(1);
  });

  it('never counts CORS preflight requests', () => {
    process.env.RATE_LIMIT_API_MAX = '1';
    const middleware = new RateLimitMiddleware(new RateLimitService());
    const next = vi.fn();
    const response = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
    middleware.use(
      {
        originalUrl: '/api/jobs',
        url: '/api/jobs',
        method: 'OPTIONS',
        headers: {},
        ip: '127.0.0.1',
        socket: {},
      } as never,
      response as never,
      next,
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).not.toHaveBeenCalled();
  });
});
