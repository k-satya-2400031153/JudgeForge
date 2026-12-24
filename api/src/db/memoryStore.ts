import type {
  NewSubmission,
  ProblemDetail,
  ProblemSummary,
  Submission,
  SubmissionStats,
} from '../types';
import { SEED_PROBLEMS } from './seedProblems';
import type { Store } from './store';

/** In-memory Store used by unit tests (no Postgres needed). Seeds the same 8 problems. */
export class InMemoryStore implements Store {
  private submissions = new Map<string, Submission>();

  async listProblems(): Promise<ProblemSummary[]> {
    return SEED_PROBLEMS.map((p) => ({ slug: p.slug, title: p.title, difficulty: p.difficulty }));
  }

  async getProblemBySlug(slug: string): Promise<ProblemDetail | null> {
    const idx = SEED_PROBLEMS.findIndex((p) => p.slug === slug);
    if (idx < 0) return null;
    const p = SEED_PROBLEMS[idx];
    return {
      id: idx + 1,
      slug: p.slug,
      title: p.title,
      difficulty: p.difficulty,
      statement: p.statement,
      constraints: p.constraints,
      inputFormat: p.inputFormat,
      outputFormat: p.outputFormat,
      starterCode: p.starterCode,
      timeLimitMs: 2000,
      memoryLimitMb: 128,
      testCases: p.testCases
        .map((t, i) => ({ ordinal: i + 1, input: t.input, expectedOutput: t.expectedOutput, hidden: t.hidden }))
        .filter((t) => !t.hidden)
        .map(({ ordinal, input, expectedOutput }) => ({ ordinal, input, expectedOutput })),
      totalTestCases: p.testCases.length,
    };
  }

  async createSubmission(s: NewSubmission): Promise<void> {
    const now = new Date().toISOString();
    this.submissions.set(s.id, {
      ...s,
      status: 'QUEUED',
      verdict: null,
      passedTests: 0,
      totalTests: 0,
      runtimeMs: null,
      memoryKb: null,
      stdout: null,
      stderr: null,
      failedTestCase: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  async failSubmission(id: string, message: string): Promise<void> {
    const s = this.submissions.get(id);
    if (s) {
      s.status = 'COMPLETED';
      s.verdict = 'SYSTEM_ERROR';
      s.stderr = message;
    }
  }

  async getSubmission(id: string): Promise<Submission | null> {
    return this.submissions.get(id) ?? null;
  }

  /** Test helper: mutate a stored submission (simulates the worker persisting a verdict). */
  patch(id: string, patch: Partial<Submission>): void {
    const s = this.submissions.get(id);
    if (s) Object.assign(s, patch);
  }

  async listSubmissions(problemSlug?: string, limit = 50): Promise<Submission[]> {
    return [...this.submissions.values()]
      .filter((s) => !problemSlug || s.problemSlug === problemSlug)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async getStats(): Promise<SubmissionStats> {
    const all = [...this.submissions.values()];
    const verdicts: Record<string, number> = {};
    let sum = 0;
    let n = 0;
    for (const s of all) {
      if (s.verdict) verdicts[s.verdict] = (verdicts[s.verdict] ?? 0) + 1;
      if (s.runtimeMs !== null) {
        sum += s.runtimeMs;
        n++;
      }
    }
    return { total: all.length, avgRuntimeMs: n ? Math.round(sum / n) : null, verdicts };
  }
}
