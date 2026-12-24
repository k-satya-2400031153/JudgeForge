import type { Pool } from 'pg';
import type { FinalResult, JudgeRepo, JudgeTestCase, JudgeableSubmission } from '../engine/ports';
import type { SubmissionStatus } from '../types';

export class PgJudgeRepo implements JudgeRepo {
  constructor(private readonly pool: Pool) {}

  async getSubmission(id: string): Promise<JudgeableSubmission | null> {
    const { rows } = await this.pool.query(
      'SELECT id, problem_id, language, source_code, mode FROM submissions WHERE id = $1',
      [id],
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return { id: r.id, problemId: r.problem_id, language: r.language, sourceCode: r.source_code, mode: r.mode };
  }

  async getTestCases(problemId: number, visibleOnly: boolean): Promise<JudgeTestCase[]> {
    const { rows } = await this.pool.query(
      `SELECT ordinal, input, expected_output, is_hidden FROM test_cases
       WHERE problem_id = $1 ${visibleOnly ? 'AND is_hidden = FALSE' : ''} ORDER BY ordinal`,
      [problemId],
    );
    return rows.map((r) => ({
      ordinal: r.ordinal,
      input: r.input,
      expectedOutput: r.expected_output,
      isHidden: r.is_hidden,
    }));
  }

  async updateProgress(id: string, status: SubmissionStatus, passed: number, total: number): Promise<void> {
    await this.pool.query(
      'UPDATE submissions SET status = $2, passed_tests = $3, total_tests = $4, updated_at = NOW() WHERE id = $1',
      [id, status, passed, total],
    );
  }

  async saveFinalResult(id: string, r: FinalResult): Promise<void> {
    await this.pool.query(
      `UPDATE submissions
       SET status = 'COMPLETED', verdict = $2, passed_tests = $3, total_tests = GREATEST(total_tests, $4),
           runtime_ms = $5, stdout = $6, stderr = $7, failed_test_case = $8, updated_at = NOW()
       WHERE id = $1`,
      [
        id,
        r.verdict,
        r.passedTests,
        r.totalTests,
        r.runtimeMs,
        r.stdout,
        r.stderr,
        r.failedTestCase ? JSON.stringify(r.failedTestCase) : null,
      ],
    );
  }
}
