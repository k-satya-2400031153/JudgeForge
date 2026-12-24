import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { InMemoryStore } from '../src/db/memoryStore';
import { InMemoryEventBus } from '../src/services/eventBus';
import { IdempotencyService, InMemoryIdempotencyStore } from '../src/services/idempotency';
import { InMemorySubmissionQueue } from '../src/services/queue';
import { InMemorySlidingWindowRateLimiter } from '../src/services/rateLimiter';
import { WsHub } from '../src/services/wsHub';
import type { SubmissionEvent } from '../src/types';

interface Harness {
  app: ReturnType<typeof createApp>['app'];
  store: InMemoryStore;
  queue: InMemorySubmissionQueue;
  bus: InMemoryEventBus;
}

function build(limit = 30, now?: () => number): Harness {
  const store = new InMemoryStore();
  const queue = new InMemorySubmissionQueue();
  const bus = new InMemoryEventBus();
  const { app } = createApp({
    store,
    queue,
    bus,
    limiter: new InMemorySlidingWindowRateLimiter(limit, 60_000, now),
    idempotency: new IdempotencyService(new InMemoryIdempotencyStore(), 86_400, 30, 10, 500),
  });
  return { app, store, queue, bus };
}

const validBody = {
  problemSlug: 'two-sum',
  language: 'python',
  sourceCode: 'print("0 1")',
  mode: 'submit',
};

describe('problems API', () => {
  it('lists the 8 seeded problems', async () => {
    const { app } = build();
    const res = await request(app).get('/api/problems');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(8);
    expect(res.body[0]).toEqual({ slug: 'two-sum', title: 'Two Sum', difficulty: 'EASY' });
  });

  it('never exposes hidden test cases', async () => {
    const { app } = build();
    const res = await request(app).get('/api/problems/two-sum');
    expect(res.status).toBe(200);
    expect(res.body.testCases).toHaveLength(2);
    expect(res.body.totalTestCases).toBe(6);
    expect(JSON.stringify(res.body)).not.toContain('-1 -2 -3 -4 -5'); // a hidden input
    expect(Object.keys(res.body.starterCode).sort()).toEqual(['cpp', 'java', 'python']);
  });

  it('returns 404 for an unknown slug', async () => {
    const { app } = build();
    expect((await request(app).get('/api/problems/nope')).status).toBe(404);
  });
});

describe('POST /api/submissions validation', () => {
  it.each([
    ['missing fields', {}],
    ['bad language', { ...validBody, language: 'ruby' }],
    ['empty source', { ...validBody, sourceCode: '' }],
    ['oversized source', { ...validBody, sourceCode: 'x'.repeat(65 * 1024) }],
    ['bad mode', { ...validBody, mode: 'debug' }],
  ])('rejects %s with 400', async (_name, body) => {
    const { app, queue } = build();
    const res = await request(app).post('/api/submissions').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(queue.jobs).toHaveLength(0);
  });

  it('returns 404 for unknown problem', async () => {
    const { app } = build();
    const res = await request(app).post('/api/submissions').send({ ...validBody, problemSlug: 'nope' });
    expect(res.status).toBe(404);
  });

  it('returns 400 for malformed JSON', async () => {
    const { app } = build();
    const res = await request(app).post('/api/submissions').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
  });

  it('accepts a valid submission with 202, queues it and echoes X-Correlation-ID', async () => {
    const { app, queue, store } = build();
    const res = await request(app).post('/api/submissions').set('X-Correlation-ID', 'cid-123').send(validBody);
    expect(res.status).toBe(202);
    expect(res.body.status).toBe('QUEUED');
    expect(res.body.correlationId).toBe('cid-123');
    expect(res.headers['x-correlation-id']).toBe('cid-123');
    expect(queue.jobs).toHaveLength(1);
    expect(queue.jobs[0].submissionId).toBe(res.body.submissionId);
    const stored = await store.getSubmission(res.body.submissionId);
    expect(stored?.status).toBe('QUEUED');
  });
});

describe('Sliding-window rate limiter', () => {
  it('returns 429 with Retry-After after the limit is exceeded', async () => {
    let t = 1_000_000;
    const { app } = build(3, () => t);
    for (let i = 0; i < 3; i++) {
      const ok = await request(app).post('/api/submissions').set('X-Forwarded-For', '9.9.9.9').send(validBody);
      expect(ok.status).toBe(202);
    }
    const blocked = await request(app).post('/api/submissions').set('X-Forwarded-For', '9.9.9.9').send(validBody);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
    expect(blocked.body.error).toBe('RATE_LIMITED');

    // a different client is unaffected
    const other = await request(app).post('/api/submissions').set('X-Forwarded-For', '8.8.8.8').send(validBody);
    expect(other.status).toBe(202);

    // window slides: after 61s the first client is allowed again
    t += 61_000;
    const again = await request(app).post('/api/submissions').set('X-Forwarded-For', '9.9.9.9').send(validBody);
    expect(again.status).toBe(202);
  });
});

describe('Idempotency-Key', () => {
  it('replays the original response and does not double-queue', async () => {
    const { app, queue } = build();
    const first = await request(app).post('/api/submissions').set('Idempotency-Key', 'k-1').send(validBody);
    const second = await request(app).post('/api/submissions').set('Idempotency-Key', 'k-1').send(validBody);
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(first.body.replayed).toBe(false);
    expect(second.body.replayed).toBe(true);
    expect(second.body.submissionId).toBe(first.body.submissionId);
    expect(queue.jobs).toHaveLength(1);
  });

  it('rejects key reuse with a different payload (400)', async () => {
    const { app } = build();
    await request(app).post('/api/submissions').set('Idempotency-Key', 'k-2').send(validBody);
    const res = await request(app)
      .post('/api/submissions')
      .set('Idempotency-Key', 'k-2')
      .send({ ...validBody, sourceCode: 'print("different")' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('handles concurrent duplicates with a single submission', async () => {
    const { app, queue } = build();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post('/api/submissions').set('Idempotency-Key', 'k-3').send(validBody)),
    );
    expect(results.every((r) => r.status === 202)).toBe(true);
    expect(new Set(results.map((r) => r.body.submissionId)).size).toBe(1);
    expect(queue.jobs).toHaveLength(1);
  });

  it('rejects an invalid Idempotency-Key header', async () => {
    const { app } = build();
    const res = await request(app).post('/api/submissions').set('Idempotency-Key', 'bad key!').send(validBody);
    expect(res.status).toBe(400);
  });
});

describe('GET submissions', () => {
  it('masks hidden failed test case data', async () => {
    const { app, store } = build();
    const created = await request(app).post('/api/submissions').send(validBody);
    store.patch(created.body.submissionId, {
      status: 'COMPLETED',
      verdict: 'WRONG_ANSWER',
      failedTestCase: { ordinal: 4, isHidden: true, input: 'SECRET', expectedOutput: 'SECRET', actualOutput: 'SECRET' },
    });
    const res = await request(app).get(`/api/submissions/${created.body.submissionId}`);
    expect(res.status).toBe(200);
    expect(res.body.failedTestCase).toEqual({ ordinal: 4, isHidden: true });
    expect(JSON.stringify(res.body)).not.toContain('SECRET');
  });

  it('shows visible failed test case diff', async () => {
    const { app, store } = build();
    const created = await request(app).post('/api/submissions').send(validBody);
    store.patch(created.body.submissionId, {
      status: 'COMPLETED',
      verdict: 'WRONG_ANSWER',
      failedTestCase: { ordinal: 1, isHidden: false, input: '1', expectedOutput: '2', actualOutput: '3' },
    });
    const res = await request(app).get(`/api/submissions/${created.body.submissionId}`);
    expect(res.body.failedTestCase.expectedOutput).toBe('2');
  });

  it('validates id format and 404s unknown ids; lists recent submissions', async () => {
    const { app } = build();
    expect((await request(app).get('/api/submissions/not-a-uuid')).status).toBe(400);
    expect((await request(app).get('/api/submissions/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    await request(app).post('/api/submissions').send(validBody);
    const list = await request(app).get('/api/submissions?problemSlug=two-sum');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].sourceCode).toBeUndefined();
  });
});

describe('telemetry & metrics', () => {
  it('serves health, telemetry and Prometheus metrics', async () => {
    const { app } = build();
    await request(app).post('/api/submissions').send(validBody);
    expect((await request(app).get('/api/health')).status).toBe(200);
    const tel = await request(app).get('/api/telemetry');
    expect(tel.body.queue.waiting).toBe(1);
    expect(tel.body.totalSubmissions).toBe(1);
    const m = await request(app).get('/metrics');
    expect(m.status).toBe(200);
    expect(m.text).toContain('judgeforge_http_request_duration_seconds');
    expect(m.text).toContain('judgeforge_submissions_total{language="python",mode="submit"');
    expect(m.text).toContain('judgeforge_queue_depth');
  });
});

describe('WebSocket verdict streaming', () => {
  let server: http.Server;
  let hub: WsHub;
  let h: Harness;
  let port: number;

  beforeEach(async () => {
    h = build();
    server = http.createServer(h.app);
    hub = new WsHub(server, h.bus, h.store);
    await hub.start();
    await new Promise<void>((r) => server.listen(0, r));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await hub.close();
    await new Promise<void>((r) => server.close(() => r()));
  });

  function collect(id: string) {
    const events: SubmissionEvent[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/submissions/${id}`);
    const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
    ws.on('message', (m) => events.push(JSON.parse(m.toString())));
    const opened = new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    return { ws, events, closed, opened };
  }

  const waitFor = async (cond: () => boolean) => {
    for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 20));
    expect(cond()).toBe(true);
  };

  it('streams QUEUED -> COMPILING -> RUNNING -> COMPLETED live over Redis-style pub/sub', async () => {
    const created = await request(h.app).post('/api/submissions').send(validBody);
    const id: string = created.body.submissionId;
    const c = collect(id);
    await c.opened;
    await waitFor(() => c.events.length >= 1);
    expect(c.events[0].status).toBe('QUEUED'); // snapshot

    const ts = () => new Date().toISOString();
    await h.bus.publish(id, { submissionId: id, status: 'COMPILING', timestamp: ts() });
    await h.bus.publish(id, { submissionId: id, status: 'RUNNING', currentTest: 1, totalTests: 6, timestamp: ts() });
    await h.bus.publish(id, { submissionId: id, status: 'RUNNING', currentTest: 2, totalTests: 6, timestamp: ts() });
    await h.bus.publish(id, { submissionId: id, status: 'COMPLETED', verdict: 'ACCEPTED', passedTests: 6, totalTests: 6, runtimeMs: 12, timestamp: ts() });

    expect(await c.closed).toBe(1000);
    expect(c.events.map((e) => e.status)).toEqual(['QUEUED', 'COMPILING', 'RUNNING', 'RUNNING', 'COMPLETED']);
    expect(c.events[2].currentTest).toBe(1);
    expect(c.events[4].verdict).toBe('ACCEPTED');
  });

  it('only delivers events for the subscribed submission', async () => {
    const a = (await request(h.app).post('/api/submissions').send(validBody)).body.submissionId as string;
    const b = (await request(h.app).post('/api/submissions').send(validBody)).body.submissionId as string;
    const ca = collect(a);
    await ca.opened;
    await waitFor(() => ca.events.length >= 1);
    await h.bus.publish(b, { submissionId: b, status: 'COMPILING', timestamp: new Date().toISOString() });
    await new Promise((r) => setTimeout(r, 100));
    expect(ca.events).toHaveLength(1);
    ca.ws.close();
  });

  it('sends a terminal snapshot immediately for already-finished submissions', async () => {
    const created = await request(h.app).post('/api/submissions').send(validBody);
    const id: string = created.body.submissionId;
    h.store.patch(id, { status: 'COMPLETED', verdict: 'TLE', passedTests: 1, totalTests: 6 });
    const c = collect(id);
    await c.opened;
    expect(await c.closed).toBe(1000);
    expect(c.events[0]).toMatchObject({ status: 'COMPLETED', verdict: 'TLE' });
  });

  it('closes with 4404 for an unknown submission and rejects bad paths', async () => {
    const c = collect('00000000-0000-4000-8000-000000000000');
    await c.opened;
    expect(await c.closed).toBe(4404);

    const bad = new WebSocket(`ws://127.0.0.1:${port}/ws/other`);
    await new Promise<void>((resolve) => {
      bad.on('error', () => resolve());
      bad.on('close', () => resolve());
    });
  });
});
