export type Language = 'python' | 'cpp' | 'java';
export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type SubmissionMode = 'run' | 'submit';

/** Lifecycle status of a submission. `COMPLETED` carries a final `verdict`. */
export type SubmissionStatus = 'QUEUED' | 'COMPILING' | 'RUNNING' | 'COMPLETED';

export type Verdict =
  | 'ACCEPTED'
  | 'WRONG_ANSWER'
  | 'TLE'
  | 'MLE'
  | 'COMPILATION_ERROR'
  | 'RUNTIME_ERROR'
  | 'SYSTEM_ERROR';

/** Event streamed over Redis Pub/Sub -> WebSocket for every state transition. */
export interface SubmissionEvent {
  submissionId: string;
  status: SubmissionStatus;
  verdict?: Verdict | null;
  currentTest?: number;
  totalTests?: number;
  passedTests?: number;
  runtimeMs?: number | null;
  timestamp: string;
}

/** Payload placed on the BullMQ queue. */
export interface SubmissionJob {
  submissionId: string;
  correlationId: string;
  enqueuedAt: number;
}

export interface FailedTestCase {
  ordinal: number;
  isHidden: boolean;
  input?: string;
  expectedOutput?: string;
  actualOutput?: string;
}

export interface ProblemSummary {
  slug: string;
  title: string;
  difficulty: Difficulty;
}

export interface VisibleTestCase {
  ordinal: number;
  input: string;
  expectedOutput: string;
}

export interface ProblemDetail extends ProblemSummary {
  id: number;
  statement: string;
  constraints: string;
  inputFormat: string;
  outputFormat: string;
  starterCode: Record<Language, string>;
  timeLimitMs: number;
  memoryLimitMb: number;
  testCases: VisibleTestCase[];
  totalTestCases: number;
}

export interface Submission {
  id: string;
  problemId: number;
  problemSlug: string;
  language: Language;
  sourceCode: string;
  mode: SubmissionMode;
  status: SubmissionStatus;
  verdict: Verdict | null;
  passedTests: number;
  totalTests: number;
  runtimeMs: number | null;
  memoryKb: number | null;
  stdout: string | null;
  stderr: string | null;
  failedTestCase: FailedTestCase | null;
  correlationId: string | null;
  idempotencyKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewSubmission {
  id: string;
  problemId: number;
  problemSlug: string;
  language: Language;
  sourceCode: string;
  mode: SubmissionMode;
  correlationId: string;
  idempotencyKey: string | null;
}

export interface SubmissionStats {
  total: number;
  avgRuntimeMs: number | null;
  verdicts: Record<string, number>;
}

export interface QueueStats {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  dlq: number;
}

export const EVENT_CHANNEL_PREFIX = 'judgeforge:submission:';
export const SUBMISSION_QUEUE_NAME = 'judgeforge-submissions';
export const DLQ_NAME = 'judgeforge-dlq';
