import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Store } from '../db/store';
import type { ApiMetrics } from '../metrics';
import {
  IdempotencyConflictError,
  IdempotencyInFlightError,
  fingerprint,
  type IdempotencyService,
} from '../services/idempotency';
import type { EventBus } from '../services/eventBus';
import type { SubmissionQueue } from '../services/queue';
import { rateLimitMiddleware, type RateLimiter } from '../services/rateLimiter';
import type { FailedTestCase, Submission } from '../types';

export const MAX_SOURCE_BYTES = 64 * 1024;

export const submissionSchema = z.object({
  problemSlug: z.string().min(1).max(100),
  language: z.enum(['python', 'cpp', 'java']),
  sourceCode: z
    .string()
    .min(1, 'sourceCode must not be empty')
    .refine((s) => Buffer.byteLength(s, 'utf8') <= MAX_SOURCE_BYTES, 'sourceCode exceeds 64 KB'),
  mode: z.enum(['run', 'submit']).default('submit'),
});

export interface SubmissionRouteDeps {
  store: Store;
  queue: SubmissionQueue;
  bus: EventBus;
  limiter: RateLimiter;
  idempotency: IdempotencyService;
  metrics: ApiMetrics;
}

function maskFailedTestCase(f: FailedTestCase | null): FailedTestCase | null {
  if (!f) return null;
  if (f.isHidden) return { ordinal: f.ordinal, isHidden: true };
  return f;
}

/** API representation. Hidden test-case data is stripped even if a buggy worker stored it. */
export function toPublic(s: Submission, includeSource: boolean) {
  const { sourceCode, idempotencyKey: _ik, problemId: _pid, failedTestCase, ...rest } = s;
  return {
    ...rest,
    failedTestCase: maskFailedTestCase(failedTestCase),
    ...(includeSource ? { sourceCode } : {}),
  };
}

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function submissionsRouter(deps: SubmissionRouteDeps): Router {
  const { store, queue, bus, limiter, idempotency, metrics } = deps;
  const router = Router();

  router.post(
    '/',
    rateLimitMiddleware(limiter, () => metrics.rateLimitRejections.inc()),
    async (req, res, next) => {
      try {
        const parsed = submissionSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: 'VALIDATION_ERROR',
            details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          });
          return;
        }
        const body = parsed.data;

        const idemKey = req.header('idempotency-key') ?? null;
        if (idemKey !== null && !/^[\w.:-]{1,128}$/.test(idemKey)) {
          res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid Idempotency-Key header' });
          return;
        }

        const problem = await store.getProblemBySlug(body.problemSlug);
        if (!problem) {
          res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found' });
          return;
        }

        const create = async () => {
          const submissionId = randomUUID();
          await store.createSubmission({
            id: submissionId,
            problemId: problem.id,
            problemSlug: problem.slug,
            language: body.language,
            sourceCode: body.sourceCode,
            mode: body.mode,
            correlationId: req.correlationId,
            idempotencyKey: idemKey,
          });
          try {
            await queue.enqueue({ submissionId, correlationId: req.correlationId, enqueuedAt: Date.now() });
          } catch (err) {
            await store.failSubmission(submissionId, 'Failed to enqueue submission');
            throw err;
          }
          await bus.publish(submissionId, {
            submissionId,
            status: 'QUEUED',
            timestamp: new Date().toISOString(),
          });
          metrics.submissionsTotal.inc({ language: body.language, mode: body.mode });
          return { submissionId, status: 'QUEUED' as const, correlationId: req.correlationId };
        };

        if (idemKey) {
          const fp = fingerprint([body.problemSlug, body.language, body.mode, body.sourceCode]);
          const { response, replayed } = await idempotency.execute(idemKey, fp, create);
          res.status(202).json({ ...response, replayed });
        } else {
          res.status(202).json({ ...(await create()), replayed: false });
        }
      } catch (err) {
        if (err instanceof IdempotencyConflictError) {
          res.status(400).json({ error: 'IDEMPOTENCY_KEY_REUSED', message: err.message });
          return;
        }
        if (err instanceof IdempotencyInFlightError) {
          res.status(409).json({ error: 'IDEMPOTENCY_IN_FLIGHT', message: err.message });
          return;
        }
        next(err);
      }
    },
  );

  router.get('/:id', async (req, res, next) => {
    try {
      if (!UUID_RE.test(req.params.id)) {
        res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid submission id' });
        return;
      }
      const sub = await store.getSubmission(req.params.id);
      if (!sub) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Submission not found' });
        return;
      }
      res.json(toPublic(sub, true));
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (req, res, next) => {
    try {
      const slug = typeof req.query.problemSlug === 'string' ? req.query.problemSlug : undefined;
      const list = await store.listSubmissions(slug, 50);
      res.json(list.map((s) => toPublic(s, false)));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
