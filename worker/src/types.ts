export type Language = 'python' | 'cpp' | 'java';
export type SubmissionMode = 'run' | 'submit';
export type SubmissionStatus = 'QUEUED' | 'COMPILING' | 'RUNNING' | 'COMPLETED';
export type Verdict =
  | 'ACCEPTED'
  | 'WRONG_ANSWER'
  | 'TLE'
  | 'MLE'
  | 'COMPILATION_ERROR'
  | 'RUNTIME_ERROR'
  | 'SYSTEM_ERROR';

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

export const EVENT_CHANNEL_PREFIX = 'judgeforge:submission:';
export const SUBMISSION_QUEUE_NAME = 'judgeforge-submissions';
export const DLQ_NAME = 'judgeforge-dlq';
