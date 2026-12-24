import type { FinalResult, JudgeRepo, EventPublisher } from './engine/ports';
import type { JudgeEngine } from './engine/judgeEngine';
import type { WorkerMetrics } from './metrics';
import type { SubmissionJob } from './types';

export interface DeadLetterEntry {
  submissionId: string;
  correlationId: string;
  reason: string;
  attemptsMade: number;
}

export interface DeadLetterSink {
  add(entry: DeadLetterEntry): Promise<void>;
}

/** The subset of a BullMQ Job the processor needs (keeps unit tests free of Redis). */
export interface JobLike {
  data: SubmissionJob;
  attemptsMade: number;
  opts: { attempts?: number };
}

/**
 * Glue between the queue and the engine: queue-wait metrics, success path, and the
 * retry -> dead-letter-queue policy for unexpected infrastructure failures.
 */
export class SubmissionProcessor {
  constructor(
    private readonly engine: JudgeEngine,
    private readonly dlq: DeadLetterSink,
    private readonly repo: JudgeRepo,
    private readonly publisher: EventPublisher,
    private readonly metrics?: WorkerMetrics,
  ) {}

  async process(job: JobLike): Promise<FinalResult> {
    this.metrics?.observeQueueWait(Date.now() - job.data.enqueuedAt);
    this.metrics?.activeInc();
    try {
      const result = await this.engine.judge(job.data.submissionId);
      this.metrics?.jobFinished(result.verdict);
      return result;
    } finally {
      this.metrics?.activeDec();
    }
  }

  /**
   * Called on every failed attempt. Intermediate failures just let BullMQ retry with backoff.
   * When retries are exhausted the job goes to the DLQ and the submission is closed out with
   * SYSTEM_ERROR so the UI never spins forever.
   */
  async onFailed(job: JobLike | undefined, err: Error): Promise<'retrying' | 'dead-lettered'> {
    if (!job) return 'retrying';
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < maxAttempts) return 'retrying';

    const id = job.data.submissionId;
    await this.dlq.add({
      submissionId: id,
      correlationId: job.data.correlationId,
      reason: err.message,
      attemptsMade: job.attemptsMade,
    });
    this.metrics?.dlqInc();
    this.metrics?.jobFinished('SYSTEM_ERROR');

    const total = 0;
    await this.repo.saveFinalResult(id, {
      verdict: 'SYSTEM_ERROR',
      passedTests: 0,
      totalTests: total,
      runtimeMs: null,
      stdout: null,
      stderr: `Internal judge error after ${job.attemptsMade} attempts: ${err.message}`.slice(0, 2000),
      failedTestCase: null,
    });
    await this.publisher.publish(id, {
      submissionId: id,
      status: 'COMPLETED',
      verdict: 'SYSTEM_ERROR',
      timestamp: new Date().toISOString(),
    });
    return 'dead-lettered';
  }
}
