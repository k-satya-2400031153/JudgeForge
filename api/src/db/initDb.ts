import type { Pool } from 'pg';
import { SCHEMA_SQL } from './schema';
import { SEED_PROBLEMS } from './seedProblems';

/** Applies the schema and seeds the 8 DSA problems. Safe to run on every boot. */
export async function initDb(pool: Pool): Promise<void> {
  await pool.query(SCHEMA_SQL);

  for (const p of SEED_PROBLEMS) {
    const { rows } = await pool.query(
      `INSERT INTO problems (slug, title, difficulty, statement, constraints, input_format, output_format, starter_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (slug) DO NOTHING
       RETURNING id`,
      [p.slug, p.title, p.difficulty, p.statement, p.constraints, p.inputFormat, p.outputFormat, JSON.stringify(p.starterCode)],
    );
    if (rows.length === 0) continue; // already seeded

    const problemId = rows[0].id as number;
    for (let i = 0; i < p.testCases.length; i++) {
      const t = p.testCases[i];
      await pool.query(
        `INSERT INTO test_cases (problem_id, ordinal, input, expected_output, is_hidden)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (problem_id, ordinal) DO NOTHING`,
        [problemId, i + 1, t.input, t.expectedOutput, t.hidden],
      );
    }
  }
}

/** Retries initDb while Postgres is still booting (Docker Compose start-up race). */
export async function initDbWithRetry(pool: Pool, attempts = 15, delayMs = 2000): Promise<void> {
  for (let i = 1; i <= attempts; i++) {
    try {
      await initDb(pool);
      return;
    } catch (err) {
      if (i === attempts) throw err;
      console.warn(`[db] init attempt ${i}/${attempts} failed: ${(err as Error).message}; retrying...`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
