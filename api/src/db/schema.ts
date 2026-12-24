/**
 * Schema applied idempotently at API start-up. Kept in sync with db/init.sql
 * (a unit test asserts both files are identical after whitespace normalisation).
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS problems (
  id            SERIAL PRIMARY KEY,
  slug          TEXT UNIQUE NOT NULL,
  title         TEXT NOT NULL,
  difficulty    TEXT NOT NULL CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
  statement     TEXT NOT NULL,
  constraints   TEXT NOT NULL,
  input_format  TEXT NOT NULL,
  output_format TEXT NOT NULL,
  starter_code  JSONB NOT NULL,
  time_limit_ms INTEGER NOT NULL DEFAULT 2000,
  memory_limit_mb INTEGER NOT NULL DEFAULT 128,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS test_cases (
  id              SERIAL PRIMARY KEY,
  problem_id      INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  ordinal         INTEGER NOT NULL,
  input           TEXT NOT NULL,
  expected_output TEXT NOT NULL,
  is_hidden       BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (problem_id, ordinal)
);

CREATE TABLE IF NOT EXISTS submissions (
  id               UUID PRIMARY KEY,
  problem_id       INTEGER NOT NULL REFERENCES problems(id),
  problem_slug     TEXT NOT NULL,
  language         TEXT NOT NULL CHECK (language IN ('python', 'cpp', 'java')),
  source_code      TEXT NOT NULL,
  mode             TEXT NOT NULL DEFAULT 'submit' CHECK (mode IN ('run', 'submit')),
  status           TEXT NOT NULL DEFAULT 'QUEUED',
  verdict          TEXT,
  passed_tests     INTEGER NOT NULL DEFAULT 0,
  total_tests      INTEGER NOT NULL DEFAULT 0,
  runtime_ms       INTEGER,
  memory_kb        INTEGER,
  stdout           TEXT,
  stderr           TEXT,
  failed_test_case JSONB,
  correlation_id   TEXT,
  idempotency_key  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_submissions_problem ON submissions (problem_slug, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_created ON submissions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_test_cases_problem ON test_cases (problem_id, ordinal);
`;
