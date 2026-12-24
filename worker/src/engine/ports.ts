import type { FailedTestCase, Language, SubmissionEvent, SubmissionMode, SubmissionStatus, Verdict } from '../types';

export interface JudgeableSubmission {
  id: string;
  problemId: number;
  language: Language;
  sourceCode: string;
  mode: SubmissionMode;
}

export interface JudgeTestCase {
  ordinal: number;
  input: string;
  expectedOutput: string;
  isHidden: boolean;
}

export interface FinalResult {
  verdict: Verdict;
  passedTests: number;
  totalTests: number;
  runtimeMs: number | null;
  stdout: string | null;
  stderr: string | null;
  failedTestCase: FailedTestCase | null;
}

/** Persistence used by the judge engine (Postgres in prod, in-memory in tests). */
export interface JudgeRepo {
  getSubmission(id: string): Promise<JudgeableSubmission | null>;
  getTestCases(problemId: number, visibleOnly: boolean): Promise<JudgeTestCase[]>;
  updateProgress(id: string, status: SubmissionStatus, passedTests: number, totalTests: number): Promise<void>;
  saveFinalResult(id: string, result: FinalResult): Promise<void>;
}

export interface EventPublisher {
  publish(submissionId: string, event: SubmissionEvent): Promise<void>;
}
