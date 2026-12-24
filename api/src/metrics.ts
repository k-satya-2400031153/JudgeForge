import type { NextFunction, Request, Response } from 'express';
import client from 'prom-client';
import type { SubmissionQueue } from './services/queue';

export interface ApiMetrics {
  registry: client.Registry;
  httpDuration: client.Histogram<'method' | 'route' | 'status'>;
  submissionsTotal: client.Counter<'language' | 'mode'>;
  rateLimitRejections: client.Counter<string>;
  wsConnections: client.Gauge<string>;
  middleware: (req: Request, res: Response, next: NextFunction) => void;
}

/** One registry per app instance so tests can create many apps without duplicate-metric errors. */
export function createMetrics(queue: SubmissionQueue): ApiMetrics {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service: 'judgeforge-api' });
  client.collectDefaultMetrics({ register: registry });

  const httpDuration = new client.Histogram({
    name: 'judgeforge_http_request_duration_seconds',
    help: 'HTTP request latency in seconds',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });
  const submissionsTotal = new client.Counter({
    name: 'judgeforge_submissions_total',
    help: 'Accepted submissions by language and mode',
    labelNames: ['language', 'mode'] as const,
    registers: [registry],
  });
  const rateLimitRejections = new client.Counter({
    name: 'judgeforge_rate_limit_rejections_total',
    help: 'Requests rejected by the sliding-window rate limiter',
    registers: [registry],
  });
  const wsConnections = new client.Gauge({
    name: 'judgeforge_ws_connections_active',
    help: 'Open WebSocket connections',
    registers: [registry],
  });
  new client.Gauge({
    name: 'judgeforge_queue_depth',
    help: 'Jobs waiting + active in the submissions queue',
    registers: [registry],
    async collect() {
      try {
        const s = await queue.stats();
        this.set(s.waiting + s.active);
      } catch {
        /* queue unavailable: leave previous value */
      }
    },
  });

  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched';
      end({ method: req.method, route, status: String(res.statusCode) });
    });
    next();
  };

  return { registry, httpDuration, submissionsTotal, rateLimitRejections, wsConnections, middleware };
}
