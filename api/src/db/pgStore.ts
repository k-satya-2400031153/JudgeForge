import { Pool } from 'pg';
import type {
  Difficulty,
  Language,
  NewSubmission,
  ProblemDetail,
  ProblemSummary,
  Submission,
  SubmissionMode,
  SubmissionStats,
  SubmissionStatus,
  Verdict,
} from '../types';
import type { Store } from './store';

export function createPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 10 });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapSubmission(r: any): Submission {
  return {
    id: r.id,
    problemId: r.problem_id,
    problemSlug: r.problem_slug,
    language: r.language as Language,
    sourceCode: r.source_code,
    mode: r.mode as SubmissionMode,
    status: r.status as SubmissionStatus,
    verdict: (r.verdict as Verdict | null) ?? null,
    passedTests: r.passed_tests,
    totalTests: r.total_tests,
    runtimeMs: r.runtime_ms,
    memoryKb: r.memory_kb,
    stdout: r.stdout,
    stderr: r.stderr,
    failedTestCase: r.failed_test_case ?? null,
    correlationId: r.correlation_id,
    idempotencyKey: r.idempotency_key,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export class PgStore implements Store {
  constructor(private readonly pool: Pool) {}

  async listProblems(): Promise<ProblemSummary[]> {
    const { rows } = await this.pool.query('SELECT slug, title, difficulty FROM problems ORDER BY id');
    return rows.map((r) => ({ slug: r.slug, title: r.title, difficulty: r.difficulty as Difficulty }));
  }

  async getProblemBySlug(slug: string): Promise<ProblemDetail | null> {
    const { rows } = await this.pool.query('SELECT * FROM problems WHERE slug = $1', [slug]);
    if (rows.length === 0) return null;
    const p = rows[0];
    const visible = await this.pool.query(
      'SELECT ordinal, input, expected_output FROM test_cases WHERE problem_id = $1 AND is_hidden = FALSE ORDER BY ordinal',
      [p.id],
    );
    const total = await this.pool.query('SELECT COUNT(*)::int AS c FROM test_cases WHERE problem_id = $1', [p.id]);
    return {
      id: p.id,
      slug: p.slug,
      title: p.title,
      difficulty: p.difficulty,
      statement: p.statement,
      constraints: p.constraints,
      inputFormat: p.input_format,
      outputFormat: p.output_format,
      starterCode: p.starter_code,
      timeLimitMs: p.time_limit_ms,
      memoryLimitMb: p.memory_limit_mb,
      testCases: visible.rows.map((t) => ({
        ordinal: t.ordinal,
        input: t.input,
        expectedOutput: t.expected_output,
      })),
      totalTestCases: total.rows[0].c,
    };
  }

  async createSubmission(s: NewSubmission): Promise<void> {
    await this.pool.query(
      `INSERT INTO submissions (id, problem_id, problem_slug, language, source_code, mode, status, correlation_id, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, 'QUEUED', $7, $8)`,
      [s.id, s.problemId, s.problemSlug, s.language, s.sourceCode, s.mode, s.correlationId, s.idempotencyKey],
    );
  }

  async failSubmission(id: string, message: string): Promise<void> {
    await this.pool.query(
      `UPDATE submissions SET status = 'COMPLETED', verdict = 'SYSTEM_ERROR', stderr = $2, updated_at = NOW() WHERE id = $1`,
      [id, message],
    );
  }

  async getSubmission(id: string): Promise<Submission | null> {
    const { rows } = await this.pool.query('SELECT * FROM submissions WHERE id = $1', [id]);
    return rows.length ? mapSubmission(rows[0]) : null;
  }

  async listSubmissions(problemSlug?: string, limit = 50): Promise<Submission[]> {
    const { rows } = problemSlug
      ? await this.pool.query(
          'SELECT * FROM submissions WHERE problem_slug = $1 ORDER BY created_at DESC LIMIT $2',
          [problemSlug, limit],
        )
      : await this.pool.query('SELECT * FROM submissions ORDER BY created_at DESC LIMIT $1', [limit]);
    return rows.map(mapSubmission);
  }

  async getStats(): Promise<SubmissionStats> {
    const verdicts = await this.pool.query(
      `SELECT verdict, COUNT(*)::int AS c FROM submissions WHERE verdict IS NOT NULL GROUP BY verdict`,
    );
    const agg = await this.pool.query(
      `SELECT COUNT(*)::int AS total, AVG(runtime_ms)::float AS avg_rt FROM submissions`,
    );
    const map: Record<string, number> = {};
    for (const r of verdicts.rows) map[r.verdict] = r.c;
    return {
      total: agg.rows[0].total,
      avgRuntimeMs: agg.rows[0].avg_rt === null ? null : Math.round(agg.rows[0].avg_rt),
      verdicts: map,
    };
  }
}
