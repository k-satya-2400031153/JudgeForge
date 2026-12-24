import { describe, expect, it } from 'vitest';
import { normalizeOutput, outputsMatch, truncateText } from '../src/engine/outputCompare';
import { JudgeEngine } from '../src/engine/judgeEngine';
import type {
  EventPublisher,
  FinalResult,
  JudgeRepo,
  JudgeTestCase,
  JudgeableSubmission,
} from '../src/engine/ports';
import { SubmissionProcessor, type DeadLetterEntry, type JobLike } from '../src/processor';
import { MockSandboxExecutor, okRun } from '../src/sandbox/mockExecutor';
import type { RunResult } from '../src/sandbox/types';
import type { Language, SubmissionEvent, SubmissionMode, SubmissionStatus } from '../src/types';

const TESTS: JudgeTestCase[] = [
  { ordinal: 1, input: 'a', expectedOutput: 'A', isHidden: false },
  { ordinal: 2, input: 'b', expectedOutput: 'B', isHidden: false },
  { ordinal: 3, input: 'c', expectedOutput: 'C', isHidden: true },
  { ordinal: 4, input: 'd', expectedOutput: 'D', isHidden: true },
];

class FakeRepo implements JudgeRepo {
  progress: Array<{ status: SubmissionStatus; passed: number; total: number }> = [];
  final: FinalResult | null = null;
  visibleOnlyRequested: boolean | null = null;

  constructor(
    private readonly sub: JudgeableSubmission | null,
    private readonly tests: JudgeTestCase[] = TESTS,
  ) {}

  async getSubmission() {
    return this.sub;
  }
  async getTestCases(_problemId: number, visibleOnly: boolean) {
    this.visibleOnlyRequested = visibleOnly;
    return this.tests.filter((t) => !visibleOnly || !t.isHidden);
  }
  async updateProgress(_id: string, status: SubmissionStatus, passed: number, total: number) {
    this.progress.push({ status, passed, total });
  }
  async saveFinalResult(_id: string, result: FinalResult) {
    this.final = result;
  }
}

class FakePublisher implements EventPublisher {
  events: SubmissionEvent[] = [];
  async publish(_id: string, e: SubmissionEvent) {
    this.events.push(e);
  }
}

const sub = (language: Language = 'python', mode: SubmissionMode = 'submit'): JudgeableSubmission => ({
  id: 'sub-1',
  problemId: 1,
  language,
  sourceCode: 'code',
  mode,
});

/** Answers every test correctly: input 'a' -> 'A', etc. */
const correct = (req: { input: string }): RunResult => okRun(req.input.toUpperCase() + '\n');

function setup(
  run: ConstructorParameters<typeof MockSandboxExecutor>[0],
  language: Language = 'python',
  mode: SubmissionMode = 'submit',
  compile?: ConstructorParameters<typeof MockSandboxExecutor>[1],
) {
  const executor = new MockSandboxExecutor(run, compile);
  const repo = new FakeRepo(sub(language, mode));
  const publisher = new FakePublisher();
  const engine = new JudgeEngine(executor, repo, publisher, {
    execTimeoutMs: 2000,
    compileTimeoutMs: 15000,
    languageTimeMultiplier: { python: 1, cpp: 1, java: 2 },
  });
  return { executor, repo, publisher, engine };
}

describe('output comparison', () => {
  it('ignores trailing whitespace, CRLF and trailing blank lines', () => {
    expect(outputsMatch('1 2  \r\n3\r\n\r\n', '1 2\n3')).toBe(true);
    expect(outputsMatch('1 2', '1  2')).toBe(false);
    expect(normalizeOutput('a\n\n\n')).toBe('a');
  });
  it('truncates long text with a marker', () => {
    expect(truncateText('abcdef', 10)).toBe('abcdef');
    expect(truncateText('abcdefghij', 4)).toContain('[truncated 6 chars]');
  });
});

describe('JudgeEngine verdicts', () => {
  it('ACCEPTED: python runs all tests, no compile, streams RUNNING k/N then COMPLETED', async () => {
    const { engine, executor, publisher, repo } = setup(correct);
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('ACCEPTED');
    expect(r.passedTests).toBe(4);
    expect(executor.compileCalls).toHaveLength(0);
    expect(executor.runCalls).toHaveLength(4);
    expect(publisher.events.map((e) => e.status)).toEqual(['RUNNING', 'RUNNING', 'RUNNING', 'RUNNING', 'COMPLETED']);
    expect(publisher.events.filter((e) => e.status === 'RUNNING').map((e) => e.currentTest)).toEqual([1, 2, 3, 4]);
    expect(publisher.events.at(-1)).toMatchObject({ verdict: 'ACCEPTED', passedTests: 4, totalTests: 4 });
    expect(repo.final?.verdict).toBe('ACCEPTED');
  });

  it('compiles exactly once for cpp and java and passes the artifact to every run', async () => {
    for (const lang of ['cpp', 'java'] as const) {
      const { engine, executor, publisher } = setup(correct, lang);
      const r = await engine.judge('sub-1');
      expect(r.verdict).toBe('ACCEPTED');
      expect(executor.compileCalls).toHaveLength(1);
      expect(executor.runCalls.every((c) => c.artifact !== undefined)).toBe(true);
      expect(publisher.events[0].status).toBe('COMPILING');
    }
  });

  it('WRONG_ANSWER on a visible test exposes the full diff and stops at the first failure', async () => {
    const { engine, executor } = setup((req) => okRun(req.input === 'a' ? 'WRONG\n' : correct(req).stdout));
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('WRONG_ANSWER');
    expect(r.passedTests).toBe(0);
    expect(executor.runCalls).toHaveLength(1);
    expect(r.failedTestCase).toMatchObject({ ordinal: 1, isHidden: false, input: 'a', expectedOutput: 'A', actualOutput: 'WRONG\n' });
  });

  it('WRONG_ANSWER on a hidden test never leaks input/expected/actual', async () => {
    const { engine } = setup((req) => okRun(req.input === 'c' ? 'LEAK\n' : correct(req).stdout));
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('WRONG_ANSWER');
    expect(r.passedTests).toBe(2);
    expect(r.failedTestCase).toEqual({ ordinal: 3, isHidden: true });
    expect(JSON.stringify(r)).not.toContain('"c"');
    expect(r.stdout ?? '').toContain('LEAK'); // own stdout is the user's own output, not test data
  });

  it('TLE when the watchdog killed the container', async () => {
    const { engine } = setup(() => ({ ...okRun(''), timedOut: true, exitCode: 137, durationMs: 4000 }));
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('TLE');
    expect(r.failedTestCase).toMatchObject({ ordinal: 1 });
  });

  it('TLE when measured runtime exceeds the language-adjusted limit (java gets 2x)', async () => {
    const slow = (req: { input: string }) => okRun(req.input.toUpperCase() + '\n', 2500);
    expect((await setup(slow, 'python').engine.judge('sub-1')).verdict).toBe('TLE');
    expect((await setup(slow, 'java').engine.judge('sub-1')).verdict).toBe('ACCEPTED');
  });

  it('MLE takes precedence over the 137 exit code when the kernel OOM-killed the container', async () => {
    const { engine } = setup(() => ({ ...okRun(''), exitCode: 137, oomKilled: true }));
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('MLE');
    expect(r.stderr).toContain('Memory limit');
  });

  it('COMPILATION_ERROR returns compiler output and runs nothing', async () => {
    const { engine, executor, publisher } = setup(correct, 'cpp', 'submit', () => ({
      ok: false,
      stderr: "error: expected ';' before '}' token",
      timedOut: false,
      durationMs: 100,
    }));
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('COMPILATION_ERROR');
    expect(r.stderr).toContain("expected ';'");
    expect(executor.runCalls).toHaveLength(0);
    expect(publisher.events.map((e) => e.status)).toEqual(['COMPILING', 'COMPLETED']);
  });

  it('COMPILATION_ERROR on compile timeout', async () => {
    const { engine } = setup(correct, 'java', 'submit', () => ({ ok: false, stderr: '', timedOut: true, durationMs: 15000 }));
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('COMPILATION_ERROR');
    expect(r.stderr).toContain('timed out');
  });

  it('RUNTIME_ERROR on non-zero exit and surfaces stderr', async () => {
    const { engine } = setup(() => ({ ...okRun(''), exitCode: 1, stderr: 'Traceback: ZeroDivisionError' }));
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('RUNTIME_ERROR');
    expect(r.stderr).toContain('ZeroDivisionError');
  });

  it('RUNTIME_ERROR when the program floods output (log-flood DoS guard)', async () => {
    const { engine } = setup(() => ({ ...okRun('x'.repeat(65536)), stdoutTruncated: true, outputLimitExceeded: true, exitCode: 137 }));
    const r = await engine.judge('sub-1');
    expect(r.verdict).toBe('RUNTIME_ERROR');
    expect(r.stderr).toContain('Output limit');
  });

  it('truncates very large stdout/stderr stored in the verdict', async () => {
    const { engine } = setup(() => ({ ...okRun('x'.repeat(60_000)), exitCode: 1, stderr: 'e'.repeat(60_000) }));
    const r = await engine.judge('sub-1');
    expect((r.stdout ?? '').length).toBeLessThan(2100);
    expect((r.stderr ?? '').length).toBeLessThan(8100);
    expect(r.stdout).toContain('[truncated');
  });

  it("'run' mode judges only the visible sample tests", async () => {
    const { engine, executor, repo } = setup(correct, 'python', 'run');
    const r = await engine.judge('sub-1');
    expect(repo.visibleOnlyRequested).toBe(true);
    expect(executor.runCalls).toHaveLength(2);
    expect(r.totalTests).toBe(2);
    expect(r.verdict).toBe('ACCEPTED');
  });

  it('reports the max runtime across tests', async () => {
    let i = 0;
    const { engine } = setup((req) => okRun(req.input.toUpperCase(), [30, 120, 45, 10][i++]));
    expect((await engine.judge('sub-1')).runtimeMs).toBe(120);
  });

  it('throws for an unknown submission (so the queue can retry / dead-letter)', async () => {
    const engine = new JudgeEngine(new MockSandboxExecutor(), new FakeRepo(null), new FakePublisher());
    await expect(engine.judge('missing')).rejects.toThrow(/not found/);
  });
});

describe('SubmissionProcessor retry + dead-letter handling', () => {
  const job = (attemptsMade: number, attempts = 3): JobLike => ({
    data: { submissionId: 'sub-1', correlationId: 'cid-9', enqueuedAt: Date.now() - 50 },
    attemptsMade,
    opts: { attempts },
  });

  function make(failingExecutor = false) {
    const executor = new MockSandboxExecutor(
      failingExecutor
        ? () => {
            throw new Error('docker daemon unreachable');
          }
        : correct,
    );
    const repo = new FakeRepo(sub());
    const publisher = new FakePublisher();
    const dlq: DeadLetterEntry[] = [];
    const engine = new JudgeEngine(executor, repo, publisher);
    const processor = new SubmissionProcessor(engine, { add: async (e) => void dlq.push(e) }, repo, publisher);
    return { processor, repo, publisher, dlq };
  }

  it('processes a job end-to-end', async () => {
    const { processor, repo } = make();
    const r = await processor.process(job(0));
    expect(r.verdict).toBe('ACCEPTED');
    expect(repo.final?.verdict).toBe('ACCEPTED');
  });

  it('propagates infrastructure errors so BullMQ can retry', async () => {
    const { processor } = make(true);
    await expect(processor.process(job(0))).rejects.toThrow(/docker daemon/);
  });

  it('does not dead-letter while retries remain', async () => {
    const { processor, dlq, repo } = make(true);
    expect(await processor.onFailed(job(1), new Error('boom'))).toBe('retrying');
    expect(await processor.onFailed(job(2), new Error('boom'))).toBe('retrying');
    expect(dlq).toHaveLength(0);
    expect(repo.final).toBeNull();
  });

  it('routes to the DLQ after the final attempt and closes the submission as SYSTEM_ERROR', async () => {
    const { processor, dlq, repo, publisher } = make(true);
    expect(await processor.onFailed(job(3), new Error('docker daemon unreachable'))).toBe('dead-lettered');
    expect(dlq).toEqual([
      { submissionId: 'sub-1', correlationId: 'cid-9', reason: 'docker daemon unreachable', attemptsMade: 3 },
    ]);
    expect(repo.final?.verdict).toBe('SYSTEM_ERROR');
    expect(repo.final?.stderr).toContain('3 attempts');
    expect(publisher.events.at(-1)).toMatchObject({ status: 'COMPLETED', verdict: 'SYSTEM_ERROR' });
  });
});
