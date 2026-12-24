import { Router } from 'express';
import type { Store } from '../db/store';
import type { ApiMetrics } from '../metrics';
import type { SubmissionQueue } from '../services/queue';

export interface TelemetryDeps {
  store: Store;
  queue: SubmissionQueue;
  metrics: ApiMetrics;
  checkHealth?: () => Promise<Record<string, boolean>>;
}

export function telemetryRouter(deps: TelemetryDeps): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const checks = deps.checkHealth ? await deps.checkHealth().catch(() => ({ checks: false })) : {};
    const ok = Object.values(checks).every(Boolean);
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', checks });
  });

  router.get('/telemetry', async (_req, res, next) => {
    try {
      const [stats, queue] = await Promise.all([deps.store.getStats(), deps.queue.stats()]);
      res.json({
        queue,
        totalSubmissions: stats.total,
        avgRuntimeMs: stats.avgRuntimeMs,
        verdicts: stats.verdicts,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function metricsHandler(metrics: ApiMetrics) {
  return async (_req: unknown, res: import('express').Response) => {
    res.setHeader('Content-Type', metrics.registry.contentType);
    res.end(await metrics.registry.metrics());
  };
}
