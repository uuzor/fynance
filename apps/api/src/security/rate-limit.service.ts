import { Injectable } from '@nestjs/common';
import {
  SlidingWindowRateLimiter,
  rateLimitConfigFromEnv,
  type RateLimitConfig,
  type RateLimitDecision,
} from './rate-limit.js';

@Injectable()
export class RateLimitService {
  private readonly limiter = new SlidingWindowRateLimiter();
  private readonly config: RateLimitConfig = rateLimitConfigFromEnv();

  api(key: string): RateLimitDecision {
    return this.limiter.check(`api:${key}`, this.config.apiMax, this.config.apiWindowMs);
  }

  login(key: string): RateLimitDecision {
    return this.limiter.check(`login:${key}`, this.config.loginMax, this.config.loginWindowMs);
  }

  lead(key: string): RateLimitDecision {
    return this.limiter.check(`lead:${key}`, this.config.leadMax, this.config.leadWindowMs);
  }

  reset(): void {
    this.limiter.reset();
  }
}
