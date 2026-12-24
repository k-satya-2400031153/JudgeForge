import client from 'prom-client';
import http from 'node:http';
import type { Language } from './types';

export class WorkerMetrics {
  readonly registry = new client.Registry();
  private readonly jobs: client.Counter<'verdict'>;
  private readonly containerDuration: client.Histogram<'phase' | 'language'>;
  private readonly queueWait: client.Histogram<string>;
  private readonly activeWorkers: client.Gauge<string>;
  private readonly dlqJobs: client.Counter<string>;

  constructor() {
    this.registry.setDefaultLabels({ service: 'judgeforge-worker' });
    client.collectDefaultMetrics({ register: this.registry });
    this.jobs = new client.Counter({
      name: 'judgeforge_worker_jobs_total',
      help: 'Judged submissions by final verdict',
      labelNames: ['verdict'] as const,
      registers: [this.registry],
    });
    this.containerDuration = new client.Histogram({
      name: 'judgeforge_container_duration_seconds',
      help: 'Sandbox container wall time per phase',
      labelNames: ['phase', 'language'] as const,
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 16],
      registers: [this.registry],
    });
    this.queueWait = new client.Histogram({
      name: 'judgeforge_queue_wait_seconds',
      help: 'Time a submission waited in the queue before a worker picked it up',
      buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60],
      registers: [this.registry],
    });
    this.activeWorkers = new client.Gauge({
      name: 'judgeforge_active_workers',
      help: 'Jobs currently being judged by this worker process',
      registers: [this.registry],
    });
    this.dlqJobs = new client.Counter({
      name: 'judgeforge_dlq_jobs_total',
      help: 'Jobs moved to the dead-letter queue after exhausting retries',
      registers: [this.registry],
    });
  }

  jobFinished(verdict: string) {
    this.jobs.inc({ verdict });
  }
  observeContainer(phase: 'compile' | 'run', language: Language, durationMs: number) {
    this.containerDuration.observe({ phase, language }, durationMs / 1000);
  }
  observeQueueWait(ms: number) {
    this.queueWait.observe(Math.max(0, ms) / 1000);
  }
  activeInc() {
    this.activeWorkers.inc();
  }
  activeDec() {
    this.activeWorkers.dec();
  }
  dlqInc() {
    this.dlqJobs.inc();
  }
}

/** Tiny HTTP server: /metrics for Prometheus, /health for Docker healthchecks. */
export function startMetricsServer(metrics: WorkerMetrics, port: number): http.Server {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/metrics') {
      res.setHeader('Content-Type', metrics.registry.contentType);
      res.end(await metrics.registry.metrics());
    } else if (req.url === '/health') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ status: 'ok' }));
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  server.listen(port);
  return server;
}
