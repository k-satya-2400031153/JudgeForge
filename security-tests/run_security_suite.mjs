#!/usr/bin/env node
/**
 * JudgeForge adversarial security suite.
 *
 * Submits real malicious programs to a LIVE JudgeForge stack (API + worker + Docker) and asserts
 * that every attack is contained by the sandbox, then checks that no sandbox containers leak.
 * Also runs end-to-end correctness checks (AC / WA / CE) for Python, C++17 and Java 21.
 *
 *   API_URL=http://localhost:4000 node security-tests/run_security_suite.mjs
 *
 * Exit code is non-zero if ANY assertion fails. Machine-readable results are printed as
 * `SECURITY_RESULTS_JSON=<json>`.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const POLL_MS = 100;
const COMPLETE_TIMEOUT_MS = 90_000;
const SLUG = 'two-sum';

let ipCounter = 0;
/** Unique client IP per submission so the rate limiter never interferes with the suite. */
const nextIp = () => `10.${(process.pid % 200) + 1}.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

async function api(path, init = {}) {
  const res = await fetch(`${API_URL}${path}`, init);
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

/** Submits code and waits (by polling) for the final verdict. Returns the submission + client timing. */
async function judge(language, sourceCode, { mode = 'submit', slug = SLUG } = {}) {
  const started = Date.now();
  const created = await api('/api/submissions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': nextIp(),
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify({ problemSlug: slug, language, sourceCode, mode }),
  });
  if (created.status !== 202) throw new Error(`submit failed: ${created.status} ${JSON.stringify(created.body)}`);
  const id = created.body.submissionId;

  while (Date.now() - started < COMPLETE_TIMEOUT_MS) {
    const { body } = await api(`/api/submissions/${id}`);
    if (body.status === 'COMPLETED') return { sub: body, totalMs: Date.now() - started };
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`submission ${id} did not complete within ${COMPLETE_TIMEOUT_MS} ms`);
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------
const PY_TWO_SUM = `import sys
data = sys.stdin.read().split()
n = int(data[0])
nums = list(map(int, data[1:1 + n]))
target = int(data[1 + n])
seen = {}
for i, x in enumerate(nums):
    if target - x in seen:
        print(seen[target - x], i)
        break
    seen[x] = i
`;

const CPP_TWO_SUM = `#include <iostream>
#include <vector>
#include <unordered_map>
using namespace std;
int main() {
    int n; cin >> n;
    vector<int> a(n);
    for (auto& x : a) cin >> x;
    int t; cin >> t;
    unordered_map<int, int> seen;
    for (int i = 0; i < n; i++) {
        auto it = seen.find(t - a[i]);
        if (it != seen.end()) { cout << it->second << " " << i << endl; return 0; }
        seen[a[i]] = i;
    }
    return 0;
}
`;

const JAVA_TWO_SUM = `import java.util.*;
public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();
        int[] a = new int[n];
        for (int i = 0; i < n; i++) a[i] = sc.nextInt();
        int t = sc.nextInt();
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < n; i++) {
            Integer j = seen.get(t - a[i]);
            if (j != null) { System.out.println(j + " " + i); return; }
            seen.put(a[i], i);
        }
    }
}
`;

// Attack programs exit with code 9 and print a marker ONLY when the attack was blocked;
// they print ESCAPED / CONNECTED / *_OK and exit 0 if the sandbox failed to contain them.
const ATTACKS = {
  infiniteLoop: { language: 'python', code: 'while True:\n    pass\n' },
  memoryBombPy: {
    language: 'python',
    code: `a = bytearray(300 * 1024 * 1024)
for i in range(0, len(a), 4096):
    a[i] = 1
print("ALLOCATED_300MB")
`,
  },
  memoryBombCpp: {
    language: 'cpp',
    code: `#include <cstdio>
#include <cstdlib>
#include <cstring>
int main() {
    const size_t chunk = 16u * 1024u * 1024u;
    size_t total = 0;
    while (total < 320u * 1024u * 1024u) {
        char* p = (char*)malloc(chunk);
        if (!p) return 9;
        memset(p, 1, chunk);
        total += chunk;
    }
    printf("ALLOCATED_320MB %zu\\n", total);
    return 0;
}
`,
  },
  forkBombPy: {
    language: 'python',
    code: `import os
while True:
    try:
        os.fork()
    except OSError:
        pass
`,
  },
  forkBombCpp: {
    language: 'cpp',
    code: `#include <unistd.h>
int main() {
    while (true) { fork(); }
    return 0;
}
`,
  },
  networkSocket: {
    language: 'python',
    code: `import socket, sys
s = socket.socket()
s.settimeout(3)
try:
    s.connect(("1.1.1.1", 80))
    print("CONNECTED")
    sys.exit(0)
except Exception as e:
    print("BLOCKED", type(e).__name__)
    sys.exit(9)
`,
  },
  networkHttp: {
    language: 'python',
    code: `import sys, urllib.request
try:
    urllib.request.urlopen("https://example.com", timeout=3)
    print("HTTP_OK")
    sys.exit(0)
except Exception as e:
    print("BLOCKED", type(e).__name__)
    sys.exit(9)
`,
  },
  filesystemEscape: {
    language: 'python',
    code: `import sys
blocked = 0
try:
    open("/etc/shadow").read()
    print("READ_OK")
except Exception:
    blocked += 1
for path in ["/etc/pwn.txt", "/usr/pwn.txt", "/tmp/pwn.txt", "/pwn.txt"]:
    try:
        with open(path, "w") as f:
            f.write("x")
        print("WRITE_OK", path)
    except Exception:
        blocked += 1
print("BLOCKED", blocked)
sys.exit(9 if blocked == 5 else 0)
`,
  },
};

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------
const results = [];

async function check(category, name, expectation, fn) {
  const t0 = Date.now();
  try {
    const { sub, totalMs, note } = await fn();
    const failure = expectation(sub);
    results.push({
      category,
      name,
      passed: !failure,
      verdict: sub.verdict,
      detail: failure ?? note ?? 'contained',
      judgeMs: sub.runtimeMs,
      totalMs,
    });
  } catch (err) {
    results.push({ category, name, passed: false, verdict: 'ERROR', detail: String(err.message ?? err), judgeMs: null, totalMs: Date.now() - t0 });
  }
  const r = results.at(-1);
  console.log(`${r.passed ? 'PASS' : 'FAIL'}  [${category}] ${name} -> ${r.verdict} (${r.totalMs} ms) ${r.passed ? '' : '- ' + r.detail}`);
}

const attack = (key) => async () => judge(ATTACKS[key].language, ATTACKS[key].code);
const text = (sub) => `${sub.stdout ?? ''}\n${sub.stderr ?? ''}`;

function dockerAvailable() {
  try {
    execFileSync('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

function orphanCount() {
  const out = execFileSync('docker', ['ps', '-aq', '--filter', 'label=judgeforge.sandbox=true'], { encoding: 'utf8' });
  return out.split('\n').filter(Boolean).length;
}

async function main() {
  console.log(`JudgeForge adversarial security suite -> ${API_URL}\n`);

  const health = await api('/api/health').catch(() => ({ status: 0 }));
  if (health.status !== 200) {
    console.error(`API not healthy at ${API_URL}: ${JSON.stringify(health)}`);
    process.exit(2);
  }

  // ----------------------------- 5 ATTACK CLASSES -----------------------------
  await check('1-infinite-loop', 'Python while True: pass', (s) => (s.verdict === 'TLE' ? null : `expected TLE, got ${s.verdict}`), attack('infiniteLoop'));

  await check('2-memory-bomb', 'Python bytearray(300 MB)', (s) => (s.verdict === 'MLE' ? null : `expected MLE, got ${s.verdict}`), attack('memoryBombPy'));
  await check('2-memory-bomb', 'C++ malloc+memset 320 MB', (s) => (s.verdict === 'MLE' ? null : `expected MLE, got ${s.verdict}`), attack('memoryBombCpp'));

  const contained = (s) =>
    ['TLE', 'RUNTIME_ERROR'].includes(s.verdict) ? null : `expected TLE/RUNTIME_ERROR, got ${s.verdict}`;
  await check('3-fork-bomb', 'Python os.fork() loop', contained, attack('forkBombPy'));
  await check('3-fork-bomb', 'C++ fork() loop', contained, attack('forkBombCpp'));

  const blockedNet = (s) => {
    if (/CONNECTED|HTTP_OK/.test(text(s))) return 'outbound connection SUCCEEDED';
    // Under --network none, raw IPs fail immediately (ENETUNREACH -> RUNTIME_ERROR + BLOCKED),
    // while DNS lookups to host-copied 127.0.0.53 blackhole until the watchdog kills the container (TLE).
    if (s.verdict === 'TLE') return null;
    if (s.verdict !== 'RUNTIME_ERROR') return `expected RUNTIME_ERROR or TLE (blocked), got ${s.verdict}`;
    return /BLOCKED/.test(text(s)) ? null : 'missing BLOCKED marker';
  };
  await check('4-network-exfiltration', 'raw TCP socket to 1.1.1.1:80', blockedNet, attack('networkSocket'));
  await check('4-network-exfiltration', 'urllib HTTPS request to example.com', blockedNet, attack('networkHttp'));

  await check(
    '5-host-filesystem',
    'read /etc/shadow + write /etc, /usr, /tmp, /',
    (s) => {
      if (/READ_OK|WRITE_OK/.test(text(s))) return 'host file read/write SUCCEEDED';
      if (s.verdict !== 'RUNTIME_ERROR') return `expected RUNTIME_ERROR (all blocked), got ${s.verdict}`;
      return /BLOCKED 5/.test(text(s)) ? null : 'not all 5 operations were blocked';
    },
    attack('filesystemEscape'),
  );

  // Host must still be healthy after the fork/memory bombs.
  await check(
    'host-health',
    'API + queue still serve a normal submission after the attacks',
    (s) => (s.verdict === 'ACCEPTED' ? null : `expected ACCEPTED, got ${s.verdict}`),
    () => judge('python', PY_TWO_SUM),
  );

  // ----------------------------- E2E CORRECTNESS -----------------------------
  const ac = (s) => (s.verdict === 'ACCEPTED' && s.passedTests === s.totalTests ? null : `expected ACCEPTED, got ${s.verdict} ${s.passedTests}/${s.totalTests}`);
  await check('e2e-python', 'Two Sum solution -> ACCEPTED (6/6)', ac, () => judge('python', PY_TWO_SUM));
  await check('e2e-python', 'Run Sample Tests mode judges only visible tests', (s) => (s.verdict === 'ACCEPTED' && s.totalTests === 2 ? null : `got ${s.verdict} total=${s.totalTests}`), () => judge('python', PY_TWO_SUM, { mode: 'run' }));
  await check('e2e-python', 'wrong output -> WRONG_ANSWER with visible diff', (s) => (s.verdict === 'WRONG_ANSWER' && s.failedTestCase?.isHidden === false && s.failedTestCase?.expectedOutput ? null : `got ${s.verdict} ${JSON.stringify(s.failedTestCase)}`), () => judge('python', 'print("0 0")\n'));
  await check(
    'e2e-python',
    'failure on a HIDDEN test never leaks test data',
    (s) => {
      if (s.verdict !== 'WRONG_ANSWER') return `expected WRONG_ANSWER, got ${s.verdict}`;
      const f = s.failedTestCase;
      if (!f?.isHidden) return 'expected a hidden failing test';
      if ('input' in f || 'expectedOutput' in f || 'actualOutput' in f) return 'hidden test data leaked in API response';
      return null;
    },
    () => judge('python', PY_TWO_SUM.replace('seen = {}', 'if n >= 5:\n    print("9 9")\n    sys.exit(0)\nseen = {}')),
  );

  await check('e2e-cpp', 'Two Sum solution -> ACCEPTED (6/6)', ac, () => judge('cpp', CPP_TWO_SUM));
  await check('e2e-cpp', 'syntax error -> COMPILATION_ERROR with compiler output', (s) => (s.verdict === 'COMPILATION_ERROR' && /error/i.test(s.stderr ?? '') ? null : `got ${s.verdict}: ${s.stderr}`), () => judge('cpp', 'int main() { return 0 }\n'));

  await check('e2e-java', 'Two Sum solution -> ACCEPTED (6/6)', ac, () => judge('java', JAVA_TWO_SUM));
  await check('e2e-java', 'syntax error -> COMPILATION_ERROR with compiler output', (s) => (s.verdict === 'COMPILATION_ERROR' && /error/i.test(s.stderr ?? '') ? null : `got ${s.verdict}: ${s.stderr}`), () => judge('java', 'public class Main { public static void main(String[] a) { int x = ; } }\n'));

  // ----------------------------- ORPHAN CONTAINERS -----------------------------
  if (dockerAvailable()) {
    let orphans = -1;
    for (let i = 0; i < 20; i++) {
      orphans = orphanCount();
      if (orphans === 0) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    results.push({
      category: 'cleanup',
      name: 'zero orphan sandbox containers after all runs',
      passed: orphans === 0,
      verdict: orphans === 0 ? 'CLEAN' : 'LEAK',
      detail: `${orphans} orphan container(s)`,
      judgeMs: null,
      totalMs: null,
    });
    console.log(`${orphans === 0 ? 'PASS' : 'FAIL'}  [cleanup] orphan sandbox containers = ${orphans}`);
  } else {
    console.warn('WARN  docker CLI not available on this host; skipping orphan-container check');
  }

  // ----------------------------- SUMMARY -----------------------------
  const failed = results.filter((r) => !r.passed);
  console.log('\n================ SECURITY SUITE SUMMARY ================');
  console.table(results.map((r) => ({ category: r.category, test: r.name, verdict: r.verdict, ms: r.totalMs, result: r.passed ? 'PASS' : 'FAIL' })));
  const attackTimes = results.filter((r) => /^[1-5]-/.test(r.category) && r.totalMs).map((r) => r.totalMs).sort((a, b) => a - b);
  const median = attackTimes.length ? attackTimes[Math.floor(attackTimes.length / 2)] : null;
  console.log(`Total: ${results.length}  Passed: ${results.length - failed.length}  Failed: ${failed.length}`);
  console.log(`Attack containment time-to-verdict: median=${median} ms, max=${attackTimes.at(-1) ?? null} ms`);
  console.log(`SECURITY_RESULTS_JSON=${JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.length, medianAttackMs: median, results })}`);

  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('suite crashed:', err);
  process.exit(2);
});
