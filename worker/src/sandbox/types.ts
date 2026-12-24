import type { Language } from '../types';

export interface CompileRequest {
  language: Language;
  sourceCode: string;
  timeoutMs: number;
}

export interface CompileResult {
  ok: boolean;
  /** tar archive of compiler output (binary / .class files) on success. */
  artifact?: Buffer;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface RunRequest {
  language: Language;
  /** Used for python (interpreted); ignored when an artifact is provided. */
  sourceCode: string;
  /** Compile output (cpp / java). */
  artifact?: Buffer;
  input: string;
  /** Per-test CPU/wall limit; the executor adds start-up grace on top for the hard kill. */
  timeLimitMs: number;
}

export interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  /** Killed by the wall-clock watchdog. */
  timedOut: boolean;
  /** Killed by the kernel OOM killer (memory cgroup). */
  oomKilled: boolean;
  /** Output volume exceeded the flood-protection ceiling and the container was killed. */
  outputLimitExceeded: boolean;
  durationMs: number;
}

/** Abstraction over where untrusted code runs. Docker in prod/CI, a mock in local unit tests. */
export interface SandboxExecutor {
  compile(req: CompileRequest): Promise<CompileResult>;
  run(req: RunRequest): Promise<RunResult>;
}
