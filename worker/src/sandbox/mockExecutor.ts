import type {
  CompileRequest,
  CompileResult,
  RunRequest,
  RunResult,
  SandboxExecutor,
} from './types';

export function okRun(stdout: string, durationMs = 10): RunResult {
  return {
    exitCode: 0,
    stdout,
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    timedOut: false,
    oomKilled: false,
    outputLimitExceeded: false,
    durationMs,
  };
}

type RunHandler = (req: RunRequest, callIndex: number) => RunResult | Promise<RunResult>;
type CompileHandler = (req: CompileRequest) => CompileResult | Promise<CompileResult>;

/**
 * Deterministic executor for unit tests: no Docker, no processes.
 * Behaviour is scripted through handlers; every call is recorded for assertions.
 */
export class MockSandboxExecutor implements SandboxExecutor {
  readonly compileCalls: CompileRequest[] = [];
  readonly runCalls: RunRequest[] = [];

  constructor(
    private readonly runHandler: RunHandler = (req) => okRun(req.input),
    private readonly compileHandler: CompileHandler = () => ({
      ok: true,
      artifact: Buffer.alloc(1024, 0),
      stderr: '',
      timedOut: false,
      durationMs: 5,
    }),
  ) {}

  async compile(req: CompileRequest): Promise<CompileResult> {
    this.compileCalls.push(req);
    return this.compileHandler(req);
  }

  async run(req: RunRequest): Promise<RunResult> {
    this.runCalls.push(req);
    return this.runHandler(req, this.runCalls.length - 1);
  }
}
