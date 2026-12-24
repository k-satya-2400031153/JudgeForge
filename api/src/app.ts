import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Store } from './db/store';
import { createMetrics, type ApiMetrics } from './metrics';
import { correlationId } from './middleware/correlationId';
import { problemsRouter } from './routes/problems';
import { submissionsRouter } from './routes/submissions';
import { metricsHandler, telemetryRouter } from './routes/telemetry';
import type { EventBus } from './services/eventBus';
import type { IdempotencyService } from './services/idempotency';
import type { SubmissionQueue } from './services/queue';
import type { RateLimiter } from './services/rateLimiter';

export interface AppDeps {
  store: Store;
  queue: SubmissionQueue;
  bus: EventBus;
  limiter: RateLimiter;
  idempotency: IdempotencyService;
  checkHealth?: () => Promise<Record<string, boolean>>;
}

export interface CreatedApp {
  app: Express;
  metrics: ApiMetrics;
}

/** Factory with injected dependencies so tests can run without Postgres/Redis. */
export function createApp(deps: AppDeps): CreatedApp {
  const app = express();
  const metrics = createMetrics(deps.queue);

  app.disable('x-powered-by');
  app.use(correlationId);
  app.use(metrics.middleware);
  app.use(cors({ exposedHeaders: ['X-Correlation-ID', 'Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'] }));
  app.use(express.json({ limit: '256kb' }));

  app.use('/api/problems', problemsRouter(deps.store));
  app.use(
    '/api/submissions',
    submissionsRouter({
      store: deps.store,
      queue: deps.queue,
      bus: deps.bus,
      limiter: deps.limiter,
      idempotency: deps.idempotency,
      metrics,
    }),
  );
  app.use('/api', telemetryRouter({ store: deps.store, queue: deps.queue, metrics, checkHealth: deps.checkHealth }));
  app.get('/metrics', metricsHandler(metrics));

  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Route not found' });
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: Error & { type?: string; status?: number }, req: Request, res: Response, _next: NextFunction) => {
    if (err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Malformed JSON body' });
      return;
    }
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' });
      return;
    }
    console.error(`[api] ${req.method} ${req.originalUrl} cid=${req.correlationId}`, err);
    res.status(500).json({ error: 'INTERNAL_ERROR', correlationId: req.correlationId });
  });

  return { app, metrics };
}
