import Redis from 'ioredis';
import { Queue, Worker } from 'bullmq';
import { Pool } from 'pg';
import { loadConfig } from './config';
import { JudgeEngine } from './engine/judgeEngine';
import type { EventPublisher } from './engine/ports';
import { WorkerMetrics, startMetricsServer } from './metrics';
import { PgJudgeRepo } from './db/pgRepo';
import { SubmissionProcessor, type DeadLetterSink } from './processor';
import { DockerSandboxExecutor } from './sandbox/dockerExecutor';
import { DLQ_NAME, EVENT_CHANNEL_PREFIX, SUBMISSION_QUEUE_NAME } from './types';
import type { SubmissionEvent, SubmissionJob } from './types';

async function main(): Promise<void> {
  const config = loadConfig();
  const metrics = new WorkerMetrics();
  const metricsServer = startMetricsServer(metrics, config.WORKER_METRICS_PORT);

  const pool = new Pool({ connectionString: config.DATABASE_URL, max: config.WORKER_CONCURRENCY + 2 });
  const redisPub = new Redis(config.REDIS_URL);
  const bullConnection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

  const executor = new DockerSandboxExecutor({
    dockerBin: config.DOCKER_BIN,
    maxOutputBytes: config.MAX_OUTPUT_BYTES,
  });

  const removed = await executor.sweepOrphans();
  console.log(`[worker] startup orphan sweep removed ${removed} container(s)`);
  const sweeper = setInterval(() => {
    executor
      .sweepOrphans()
      .then((n) => n > 0 && console.log(`[worker] periodic sweep removed ${n} orphan container(s)`))
      .catch(() => undefined);
  }, config.SWEEP_INTERVAL_MS);
  sweeper.unref();

  const publisher: EventPublisher = {
    async publish(id: string, event: SubmissionEvent) {
      await redisPub.publish(EVENT_CHANNEL_PREFIX + id, JSON.stringify(event));
    },
  };
  const dlqQueue = new Queue(DLQ_NAME, { connection: bullConnection });
  const dlq: DeadLetterSink = {
    async add(entry) {
      await dlqQueue.add('dead-letter', entry, { jobId: `${entry.submissionId}-${Date.now()}` });
    },
  };

  const repo = new PgJudgeRepo(pool);
  const engine = new JudgeEngine(
    executor,
    repo,
    publisher,
    {
      execTimeoutMs: config.EXEC_TIMEOUT_MS,
      compileTimeoutMs: config.COMPILE_TIMEOUT_MS,
      languageTimeMultiplier: { python: 1, cpp: 1, java: 2 },
    },
    {
      onCompile: (language, ms) => metrics.observeContainer('compile', language, ms),
      onRun: (language, ms) => metrics.observeContainer('run', language, ms),
    },
  );
  const processor = new SubmissionProcessor(engine, dlq, repo, publisher, metrics);

  const worker = new Worker<SubmissionJob>(
    SUBMISSION_QUEUE_NAME,
    async (job) => {
      const cid = job.data.correlationId;
      console.log(`[worker] judging submission=${job.data.submissionId} cid=${cid} attempt=${job.attemptsMade + 1}`);
      const result = await processor.process(job);
      console.log(`[worker] done submission=${job.data.submissionId} cid=${cid} verdict=${result.verdict}`);
      return result.verdict;
    },
    { connection: bullConnection, concurrency: config.WORKER_CONCURRENCY },
  );

  worker.on('failed', (job, err) => {
    console.error(`[worker] job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`);
    processor.onFailed(job, err).catch((e) => console.error('[worker] DLQ handling failed', e));
  });
  worker.on('error', (err) => console.error('[worker] error', err));

  console.log(`[worker] ready: concurrency=${config.WORKER_CONCURRENCY} metrics=:${config.WORKER_METRICS_PORT}`);

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal} received, draining`);
    clearInterval(sweeper);
    await worker.close();
    await dlqQueue.close();
    metricsServer.close();
    redisPub.disconnect();
    bullConnection.disconnect();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[worker] fatal', err);
  process.exit(1);
});
