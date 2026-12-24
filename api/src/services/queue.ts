import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { DLQ_NAME, SUBMISSION_QUEUE_NAME } from '../types';
import type { QueueStats, SubmissionJob } from '../types';

export interface SubmissionQueue {
  enqueue(job: SubmissionJob): Promise<void>;
  stats(): Promise<QueueStats>;
  close(): Promise<void>;
}

/** BullMQ-backed queue. `connection` must be created with maxRetriesPerRequest: null. */
export class BullSubmissionQueue implements SubmissionQueue {
  private readonly queue: Queue;
  private readonly dlq: Queue;

  constructor(connection: Redis) {
    this.queue = new Queue(SUBMISSION_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 24 * 3600 },
      },
    });
    this.dlq = new Queue(DLQ_NAME, { connection });
  }

  async enqueue(job: SubmissionJob): Promise<void> {
    await this.queue.add('judge', job, { jobId: job.submissionId });
  }

  async stats(): Promise<QueueStats> {
    const c = await this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
    const d = await this.dlq.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed');
    return {
      waiting: c.waiting ?? 0,
      active: c.active ?? 0,
      delayed: c.delayed ?? 0,
      failed: c.failed ?? 0,
      dlq: (d.waiting ?? 0) + (d.active ?? 0) + (d.delayed ?? 0) + (d.completed ?? 0) + (d.failed ?? 0),
    };
  }

  async close(): Promise<void> {
    await this.queue.close();
    await this.dlq.close();
  }
}

/** Test double that just records jobs. */
export class InMemorySubmissionQueue implements SubmissionQueue {
  readonly jobs: SubmissionJob[] = [];
  async enqueue(job: SubmissionJob) {
    this.jobs.push(job);
  }
  async stats(): Promise<QueueStats> {
    return { waiting: this.jobs.length, active: 0, delayed: 0, failed: 0, dlq: 0 };
  }
  async close() {}
}
