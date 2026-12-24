import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCHEMA_SQL } from '../src/db/schema';
import { SEED_PROBLEMS } from '../src/db/seedProblems';

type Solver = (input: string) => string;

const nums = (line: string) => line.trim().split(/\s+/).map(Number);

/** Independent JS reference solutions used to double-check every seeded expected output. */
const REFERENCE: Record<string, Solver> = {
  'two-sum': (input) => {
    const [, a, t] = input.trim().split('\n');
    const arr = nums(a);
    const target = Number(t);
    const found: string[] = [];
    for (let i = 0; i < arr.length; i++)
      for (let j = i + 1; j < arr.length; j++) if (arr[i] + arr[j] === target) found.push(`${i} ${j}`);
    if (found.length !== 1) throw new Error(`two-sum must have exactly one solution, got ${found.length}`);
    return found[0];
  },
  'valid-parentheses': (input) => {
    const stack: string[] = [];
    const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
    for (const c of input.trim()) {
      if ('([{'.includes(c)) stack.push(c);
      else if (stack.pop() !== pairs[c]) return 'false';
    }
    return stack.length === 0 ? 'true' : 'false';
  },
  'binary-search': (input) => {
    const [, a, t] = input.trim().split('\n');
    return String(nums(a).indexOf(Number(t)));
  },
  'maximum-subarray': (input) => {
    const arr = nums(input.trim().split('\n')[1]);
    let best = arr[0];
    let cur = arr[0];
    for (let i = 1; i < arr.length; i++) {
      cur = Math.max(arr[i], cur + arr[i]);
      best = Math.max(best, cur);
    }
    return String(best);
  },
  'merge-intervals': (input) => {
    const lines = input.trim().split('\n');
    const iv = lines.slice(1).map(nums).sort((x, y) => x[0] - y[0]);
    const out: number[][] = [];
    for (const [s, e] of iv) {
      if (out.length && s <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
      else out.push([s, e]);
    }
    return out.map((p) => p.join(' ')).join('\n');
  },
  'coin-change': (input) => {
    const [, c, a] = input.trim().split('\n');
    const coins = nums(c);
    const amount = Number(a);
    const dp = Array(amount + 1).fill(Infinity);
    dp[0] = 0;
    for (let x = 1; x <= amount; x++) for (const k of coins) if (k <= x) dp[x] = Math.min(dp[x], dp[x - k] + 1);
    return String(dp[amount] === Infinity ? -1 : dp[amount]);
  },
  'longest-substring-without-repeating': (input) => {
    const s = input.trim();
    let best = 0;
    let start = 0;
    const seen = new Map<string, number>();
    for (let i = 0; i < s.length; i++) {
      if (seen.has(s[i]) && seen.get(s[i])! >= start) start = seen.get(s[i])! + 1;
      seen.set(s[i], i);
      best = Math.max(best, i - start + 1);
    }
    return String(best);
  },
  'number-of-islands': (input) => {
    const lines = input.trim().split('\n');
    const [r, c] = nums(lines[0]);
    const grid = lines.slice(1).map((l) => l.split(''));
    let count = 0;
    const dfs = (i: number, j: number) => {
      if (i < 0 || j < 0 || i >= r || j >= c || grid[i][j] !== '1') return;
      grid[i][j] = '0';
      dfs(i + 1, j);
      dfs(i - 1, j);
      dfs(i, j + 1);
      dfs(i, j - 1);
    };
    for (let i = 0; i < r; i++)
      for (let j = 0; j < c; j++)
        if (grid[i][j] === '1') {
          count++;
          dfs(i, j);
        }
    return String(count);
  },
};

describe('seed data', () => {
  it('seeds exactly 8 problems with 6 test cases each (2 visible + 4 hidden)', () => {
    expect(SEED_PROBLEMS).toHaveLength(8);
    for (const p of SEED_PROBLEMS) {
      expect(p.testCases, p.slug).toHaveLength(6);
      expect(p.testCases.filter((t) => !t.hidden), p.slug).toHaveLength(2);
      expect(Object.keys(p.starterCode).sort()).toEqual(['cpp', 'java', 'python']);
      expect(p.starterCode.java).toContain('public class Main');
      expect(p.starterCode.cpp).not.toContain('bits/stdc++.h');
    }
  });

  it.each(SEED_PROBLEMS.map((p) => [p.slug, p] as const))(
    'every expected output of %s matches an independent reference solution',
    (slug, problem) => {
      const solve = REFERENCE[slug];
      expect(solve, `missing reference for ${slug}`).toBeDefined();
      for (const t of problem.testCases) expect(solve(t.input), `${slug}: ${JSON.stringify(t.input)}`).toBe(t.expectedOutput);
    },
  );

  it('keeps the embedded schema identical to db/init.sql', () => {
    const file = readFileSync(join(__dirname, '..', '..', 'db', 'init.sql'), 'utf8');
    const strip = (s: string) =>
      s
        .split('\n')
        .filter((l) => !l.trim().startsWith('--'))
        .join('\n')
        .replace(/\s+/g, ' ')
        .trim();
    expect(strip(SCHEMA_SQL)).toBe(strip(file));
  });
});
