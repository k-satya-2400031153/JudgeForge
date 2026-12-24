import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().default('postgres://judgeforge:judgeforge@localhost:5432/judgeforge'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  WORKER_METRICS_PORT: z.coerce.number().int().positive().default(9101),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  EXEC_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  COMPILE_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  MAX_OUTPUT_BYTES: z.coerce.number().int().positive().default(65536),
  DOCKER_BIN: z.string().default('docker'),
  SWEEP_INTERVAL_MS: z.coerce.number().int().positive().default(60000),
});

export type WorkerConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return schema.parse(env);
}
