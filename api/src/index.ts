import http from 'node:http';
import Redis from 'ioredis';
import { createApp } from './app';
import { loadConfig } from './config';
import { initDbWithRetry } from './db/initDb';
import { PgStore, createPool } from './db/pgStore';
import { RedisEventBus } from './services/eventBus';
import { IdempotencyService, RedisIdempotencyStore } from './services/idempotency';
import { BullSubmissionQueue } from './services/queue';
import { RedisSlidingWindowRateLimiter } from './services/rateLimiter';
import { WsHub } from './services/wsHub';

async function main(): Promise<void> {
  const config = loadConfig();

  const pool = createPool(config.DATABASE_URL);
  await initDbWithRetry(pool);
  const store = new PgStore(pool);

  const redis = new Redis(config.REDIS_URL);
  // BullMQ requires maxRetriesPerRequest: null on its connections.
  const bullConnection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new BullSubmissionQueue(bullConnection);
  const bus = new RedisEventBus(redis, () => new Redis(config.REDIS_URL));
  const limiter = new RedisSlidingWindowRateLimiter(redis, config.RATE_LIMIT_MAX, config.RATE_LIMIT_WINDOW_MS);
  const idempotency = new IdempotencyService(new RedisIdempotencyStore(redis), config.IDEMPOTENCY_TTL_SEC);

  const { app, metrics } = createApp({
    store,
    queue,
    bus,
    limiter,
    idempotency,
    checkHealth: async () => ({
      postgres: await pool.query('SELECT 1').then(() => true, () => false),
      redis: (await redis.ping().catch(() => 'FAIL')) === 'PONG',
    }),
  });

  const server = http.createServer(app);
  const hub = new WsHub(server, bus, store);
  hub.onConnectionsChanged = (n) => metrics.wsConnections.set(n);
  await hub.start();

  server.listen(config.PORT, () => console.log(`[api] listening on :${config.PORT}`));

  const shutdown = async (signal: string) => {
    console.log(`[api] ${signal} received, shutting down`);
    server.close();
    await hub.close();
    await queue.close();
    redis.disconnect();
    bullConnection.disconnect();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[api] fatal', err);
  process.exit(1);
});
