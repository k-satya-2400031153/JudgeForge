export type Language = 'python' | 'cpp' | 'java';
export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type Mode = 'run' | 'submit';
export type Status = 'QUEUED' | 'COMPILING' | 'RUNNING' | 'COMPLETED';
export type Verdict =
  | 'ACCEPTED'
  | 'WRONG_ANSWER'
  | 'TLE'
  | 'MLE'
  | 'COMPILATION_ERROR'
  | 'RUNTIME_ERROR'
  | 'SYSTEM_ERROR';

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

export interface FailedTestCase {
  ordinal: number;
  isHidden: boolean;
  input?: string;
  expectedOutput?: string;
  actualOutput?: string;
}

export interface Submission {
  id: string;
  problemSlug: string;
  language: Language;
  mode: Mode;
  status: Status;
  verdict: Verdict | null;
  passedTests: number;
  totalTests: number;
  runtimeMs: number | null;
  memoryKb: number | null;
  stdout: string | null;
  stderr: string | null;
  failedTestCase: FailedTestCase | null;
  createdAt: string;
  sourceCode?: string;
}

export interface SubmissionEvent {
  submissionId: string;
  status: Status;
  verdict?: Verdict | null;
  currentTest?: number;
  totalTests?: number;
  passedTests?: number;
  runtimeMs?: number | null;
  timestamp: string;
}

export interface Telemetry {
  queue: { waiting: number; active: number; delayed: number; failed: number; dlq: number };
  totalSubmissions: number;
  avgRuntimeMs: number | null;
  verdicts: Record<string, number>;
}

/** Client-side state of the submission currently shown in the verdict console. */
export interface RunState {
  phase: 'submitting' | 'live' | 'done' | 'error';
  mode: Mode;
  language: Language;
  submissionId?: string;
  status?: Status;
  currentTest?: number;
  totalTests?: number;
  passedTests?: number;
  verdict?: Verdict | null;
  runtimeMs?: number | null;
  submission?: Submission;
  error?: string;
}
