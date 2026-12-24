import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Redis } from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimiter {
  consume(key: string): Promise<RateLimitResult>;
}

/**
 * Atomic sliding-window log in a single Redis round trip:
 * drop expired entries, count, and conditionally add the new hit.
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, window)
  return {1, limit - count - 1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local retry = 1
if oldest[2] then
  retry = math.ceil((tonumber(oldest[2]) + window - now) / 1000)
end
if retry < 1 then retry = 1 end
return {0, 0, retry}
`;

export class RedisSlidingWindowRateLimiter implements RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly prefix = 'jf:rl:',
  ) {}

  async consume(key: string): Promise<RateLimitResult> {
    const res = (await this.redis.eval(
      SLIDING_WINDOW_LUA,
      1,
      this.prefix + key,
      Date.now(),
      this.windowMs,
      this.limit,
      randomUUID(),
    )) as [number, number, number];
    return { allowed: res[0] === 1, limit: this.limit, remaining: res[1], retryAfterSec: res[2] };
  }
}

/** Same algorithm, in-process. Used by unit tests and as a documented reference implementation. */
export class InMemorySlidingWindowRateLimiter implements RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  async consume(key: string): Promise<RateLimitResult> {
    const now = this.now();
    const fresh = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (fresh.length < this.limit) {
      fresh.push(now);
      this.hits.set(key, fresh);
      return { allowed: true, limit: this.limit, remaining: this.limit - fresh.length, retryAfterSec: 0 };
    }
    this.hits.set(key, fresh);
    const retry = Math.max(1, Math.ceil((fresh[0] + this.windowMs - now) / 1000));
    return { allowed: false, limit: this.limit, remaining: 0, retryAfterSec: retry };
  }
}

/** First X-Forwarded-For entry (lets k6 simulate many clients), else the socket address. */
export function clientIp(req: Request): string {
  const xff = req.header('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0].trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

export function rateLimitMiddleware(limiter: RateLimiter, onReject?: () => void) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await limiter.consume(clientIp(req));
      res.setHeader('X-RateLimit-Limit', String(result.limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      if (!result.allowed) {
        onReject?.();
        res.setHeader('Retry-After', String(result.retryAfterSec));
        res.status(429).json({
          error: 'RATE_LIMITED',
          message: 'Too many submissions. Slow down and retry later.',
          retryAfterSec: result.retryAfterSec,
        });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
