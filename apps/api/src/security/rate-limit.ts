export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * In-process sliding-window limiter. One instance protects a single API
 * process; a shared store (Redis) replaces it when the API scales horizontally.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  check(key: string, limit: number, windowMs: number): RateLimitDecision {
    const timestamp = this.now();
    const cutoff = timestamp - windowMs;
    const previous = this.hits.get(key) ?? [];
    const active = previous.filter((entry) => entry > cutoff);
    if (active.length >= limit) {
      this.hits.set(key, active);
      const retryMs = active[0] + windowMs - timestamp;
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
      };
    }
    active.push(timestamp);
    this.hits.set(key, active);
    if (this.hits.size > 10_000) this.prune(cutoff, windowMs);
    return {
      allowed: true,
      remaining: Math.max(0, limit - active.length),
      retryAfterSeconds: 0,
    };
  }

  private prune(cutoff: number, windowMs: number): void {
    const floor = cutoff - windowMs;
    for (const [key, entries] of this.hits) {
      if (!entries.some((entry) => entry > floor)) this.hits.delete(key);
    }
  }

  reset(): void {
    this.hits.clear();
  }
}

export interface RateLimitConfig {
  apiMax: number;
  apiWindowMs: number;
  loginMax: number;
  loginWindowMs: number;
  leadMax: number;
  leadWindowMs: number;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback;
}

export function rateLimitConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RateLimitConfig {
  return {
    apiMax: positiveInt(env.RATE_LIMIT_API_MAX, 300),
    apiWindowMs:
      positiveInt(env.RATE_LIMIT_API_WINDOW_SECONDS, 60) * 1000,
    loginMax: positiveInt(env.RATE_LIMIT_LOGIN_MAX, 10),
    loginWindowMs:
      positiveInt(env.RATE_LIMIT_LOGIN_WINDOW_SECONDS, 900) * 1000,
    leadMax: positiveInt(env.RATE_LIMIT_LEAD_MAX, 5),
    leadWindowMs:
      positiveInt(env.RATE_LIMIT_LEAD_WINDOW_SECONDS, 600) * 1000,
  };
}
