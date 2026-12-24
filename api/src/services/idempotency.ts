import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';

export interface IdempotencyStore {
  get(key: string): Promise<string | null>;
  /** Set only if absent; returns true when the lock was acquired. */
  setNx(key: string, value: string, ttlSec: number): Promise<boolean>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  del(key: string): Promise<void>;
}

export class RedisIdempotencyStore implements IdempotencyStore {
  constructor(private readonly redis: Redis) {}
  get(key: string) {
    return this.redis.get(key);
  }
  async setNx(key: string, value: string, ttlSec: number) {
    return (await this.redis.set(key, value, 'EX', ttlSec, 'NX')) === 'OK';
  }
  async set(key: string, value: string, ttlSec: number) {
    await this.redis.set(key, value, 'EX', ttlSec);
  }
  async del(key: string) {
    await this.redis.del(key);
  }
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private data = new Map<string, { value: string; expires: number }>();

  private live(key: string) {
    const e = this.data.get(key);
    if (!e) return undefined;
    if (e.expires <= Date.now()) {
      this.data.delete(key);
      return undefined;
    }
    return e;
  }
  async get(key: string) {
    return this.live(key)?.value ?? null;
  }
  async setNx(key: string, value: string, ttlSec: number) {
    if (this.live(key)) return false;
    this.data.set(key, { value, expires: Date.now() + ttlSec * 1000 });
    return true;
  }
  async set(key: string, value: string, ttlSec: number) {
    this.data.set(key, { value, expires: Date.now() + ttlSec * 1000 });
  }
  async del(key: string) {
    this.data.delete(key);
  }
}

export class IdempotencyConflictError extends Error {
  readonly httpStatus = 400;
  constructor() {
    super('Idempotency-Key was already used with a different request payload');
  }
}

export class IdempotencyInFlightError extends Error {
  readonly httpStatus = 409;
  constructor() {
    super('A request with this Idempotency-Key is still being processed');
  }
}

export interface IdempotentResult<T> {
  response: T;
  replayed: boolean;
}

export function fingerprint(parts: string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex');
}

/**
 * Stores the first successful response under the key (24h TTL) and replays it
 * for retries. A short SET NX lock stops two concurrent retries racing.
 */
export class IdempotencyService {
  constructor(
    private readonly store: IdempotencyStore,
    private readonly ttlSec = 86_400,
    private readonly lockTtlSec = 30,
    private readonly pollMs = 50,
    private readonly maxWaitMs = 3000,
  ) {}

  private resultKey(key: string) {
    return `jf:idem:${key}:result`;
  }
  private lockKey(key: string) {
    return `jf:idem:${key}:lock`;
  }

  private async readResult<T>(key: string, fp: string): Promise<T | null> {
    const raw = await this.store.get(this.resultKey(key));
    if (!raw) return null;
    const cached = JSON.parse(raw) as { fingerprint: string; response: T };
    if (cached.fingerprint !== fp) throw new IdempotencyConflictError();
    return cached.response;
  }

  async execute<T>(key: string, fp: string, fn: () => Promise<T>): Promise<IdempotentResult<T>> {
    const existing = await this.readResult<T>(key, fp);
    if (existing) return { response: existing, replayed: true };

    const locked = await this.store.setNx(this.lockKey(key), '1', this.lockTtlSec);
    if (!locked) {
      const deadline = Date.now() + this.maxWaitMs;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, this.pollMs));
        const replay = await this.readResult<T>(key, fp);
        if (replay) return { response: replay, replayed: true };
      }
      throw new IdempotencyInFlightError();
    }

    try {
      const response = await fn();
      await this.store.set(this.resultKey(key), JSON.stringify({ fingerprint: fp, response }), this.ttlSec);
      return { response, replayed: false };
    } finally {
      await this.store.del(this.lockKey(key));
    }
  }
}
