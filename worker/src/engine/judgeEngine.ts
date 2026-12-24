import type { SandboxExecutor } from '../sandbox/types';
import type { Language, Verdict } from '../types';
import { outputsMatch, truncateText } from './outputCompare';
import type { EventPublisher, FinalResult, JudgeRepo, JudgeTestCase } from './ports';

export interface EngineLimits {
  execTimeoutMs: number;
  compileTimeoutMs: number;
  /** Per-language multiplier applied when comparing measured runtime with the limit. */
  languageTimeMultiplier: Record<Language, number>;
}

export const DEFAULT_LIMITS: EngineLimits = {
  execTimeoutMs: 2000,
  compileTimeoutMs: 15000,
  languageTimeMultiplier: { python: 1, cpp: 1, java: 2 },
};

export interface EngineHooks {
  onCompile?: (language: Language, durationMs: number) => void;
  onRun?: (language: Language, durationMs: number) => void;
}

const DIFF_PREVIEW_CHARS = 2000;

/**
 * Compiles once (cpp/java), runs each test case sequentially, streams progress, stops at the
 * first failure and persists exactly one final verdict.
 */
export class JudgeEngine {
  constructor(
    private readonly executor: SandboxExecutor,
    private readonly repo: JudgeRepo,
    private readonly publisher: EventPublisher,
    private readonly limits: EngineLimits = DEFAULT_LIMITS,
    private readonly hooks: EngineHooks = {},
  ) {}

  private now() {
    return new Date().toISOString();
  }

  async judge(submissionId: string): Promise<FinalResult> {
    const sub = await this.repo.getSubmission(submissionId);
    if (!sub) throw new Error(`submission ${submissionId} not found`);

    const tests = await this.repo.getTestCases(sub.problemId, sub.mode === 'run');
    const total = tests.length;
    if (total === 0) throw new Error(`problem ${sub.problemId} has no test cases`);

    let artifact: Buffer | undefined;

    if (sub.language !== 'python') {
      await this.repo.updateProgress(sub.id, 'COMPILING', 0, total);
      await this.publisher.publish(sub.id, {
        submissionId: sub.id,
        status: 'COMPILING',
        totalTests: total,
        timestamp: this.now(),
      });
      const compiled = await this.executor.compile({
        language: sub.language,
        sourceCode: sub.sourceCode,
        timeoutMs: this.limits.compileTimeoutMs,
      });
      this.hooks.onCompile?.(sub.language, compiled.durationMs);
      if (!compiled.ok || !compiled.artifact) {
        const message = compiled.timedOut ? 'Compilation timed out' : compiled.stderr || 'Compilation failed';
        return this.finish(sub.id, {
          verdict: 'COMPILATION_ERROR',
          passedTests: 0,
          totalTests: total,
          runtimeMs: null,
          stdout: null,
          stderr: truncateText(message, 8000),
          failedTestCase: null,
        });
      }
      artifact = compiled.artifact;
    }

    const timeLimit = this.limits.execTimeoutMs;
    const effectiveLimit = timeLimit * this.limits.languageTimeMultiplier[sub.language];
    let passed = 0;
    let maxRuntime = 0;
    let lastStdout = '';

    for (let i = 0; i < tests.length; i++) {
      const t = tests[i];
      await this.repo.updateProgress(sub.id, 'RUNNING', passed, total);
      await this.publisher.publish(sub.id, {
        submissionId: sub.id,
        status: 'RUNNING',
        currentTest: i + 1,
        totalTests: total,
        passedTests: passed,
        timestamp: this.now(),
      });

      const run = await this.executor.run({
        language: sub.language,
        sourceCode: sub.sourceCode,
        artifact,
        input: t.input,
        timeLimitMs: timeLimit,
      });
      this.hooks.onRun?.(sub.language, run.durationMs);
      maxRuntime = Math.max(maxRuntime, run.durationMs);
      lastStdout = run.stdout;

      const fail = (verdict: Verdict, stderr: string | null, includeDiff: boolean): Promise<FinalResult> =>
        this.finish(sub.id, {
          verdict,
          passedTests: passed,
          totalTests: total,
          runtimeMs: maxRuntime,
          stdout: truncateText(run.stdout, DIFF_PREVIEW_CHARS),
          stderr: stderr ? truncateText(stderr, 8000) : null,
          failedTestCase: this.describeFailure(t, includeDiff ? run.stdout : undefined),
        });

      // Order matters: OOM kills show up as exit 137 so they must be checked before exit codes.
      if (run.oomKilled) return fail('MLE', 'Memory limit exceeded (128 MB)', false);
      if (run.timedOut || run.durationMs > effectiveLimit) {
        return fail('TLE', `Time limit exceeded (${effectiveLimit} ms)`, false);
      }
      if (run.outputLimitExceeded) {
        return fail('RUNTIME_ERROR', 'Output limit exceeded: program produced too much output', false);
      }
      if (run.exitCode !== 0) {
        return fail('RUNTIME_ERROR', run.stderr || `Process exited with code ${run.exitCode}`, false);
      }
      if (!outputsMatch(run.stdout, t.expectedOutput)) {
        return fail('WRONG_ANSWER', run.stderr || null, true);
      }
      passed++;
    }

    return this.finish(sub.id, {
      verdict: 'ACCEPTED',
      passedTests: passed,
      totalTests: total,
      runtimeMs: maxRuntime,
      stdout: truncateText(lastStdout, DIFF_PREVIEW_CHARS),
      stderr: null,
      failedTestCase: null,
    });
  }

  /** Hidden tests expose only their ordinal; visible tests expose the full diff. */
  private describeFailure(t: JudgeTestCase, actual?: string) {
    if (t.isHidden) return { ordinal: t.ordinal, isHidden: true };
    return {
      ordinal: t.ordinal,
      isHidden: false,
      input: truncateText(t.input, DIFF_PREVIEW_CHARS),
      expectedOutput: truncateText(t.expectedOutput, DIFF_PREVIEW_CHARS),
      ...(actual !== undefined ? { actualOutput: truncateText(actual, DIFF_PREVIEW_CHARS) } : {}),
    };
  }

  private async finish(id: string, result: FinalResult): Promise<FinalResult> {
    await this.repo.saveFinalResult(id, result);
    await this.publisher.publish(id, {
      submissionId: id,
      status: 'COMPLETED',
      verdict: result.verdict,
      passedTests: result.passedTests,
      totalTests: result.totalTests,
      runtimeMs: result.runtimeMs,
      timestamp: this.now(),
    });
    return result;
  }
}
