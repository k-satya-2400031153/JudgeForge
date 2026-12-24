import type {
  NewSubmission,
  ProblemDetail,
  ProblemSummary,
  Submission,
  SubmissionStats,
} from '../types';

/** Persistence boundary. Postgres in production, in-memory in unit tests. */
export interface Store {
  listProblems(): Promise<ProblemSummary[]>;
  /** Returns the problem with ONLY visible test cases (hidden ones never leave the DB). */
  getProblemBySlug(slug: string): Promise<ProblemDetail | null>;
  createSubmission(input: NewSubmission): Promise<void>;
  failSubmission(id: string, message: string): Promise<void>;
  getSubmission(id: string): Promise<Submission | null>;
  listSubmissions(problemSlug?: string, limit?: number): Promise<Submission[]>;
  getStats(): Promise<SubmissionStats>;
}
