import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

const submissionAcceptMs = new Trend('submission_accept_ms', true);
const e2eJudgeMs = new Trend('e2e_judge_ms', true);
const verdictAccepted = new Counter('verdict_accepted');
const verdictOther = new Counter('verdict_other');
const rateLimit429Count = new Counter('rate_limit_429_count');

export const options = {
  scenarios: {
    // 12 VUs x 5 iterations = 60 concurrent multi-language submissions (Python, C++17, Java 21)
    concurrent_submissions: {
      executor: 'per-vu-iterations',
      exec: 'runSubmission',
      vus: 12,
      iterations: 5,
      maxDuration: '4m',
    },
    // Single fixed client IP firing 36 rapid requests to prove Redis Sliding-Window 429 enforcement
    rate_limit_verification: {
      executor: 'per-vu-iterations',
      exec: 'probeRateLimit',
      vus: 1,
      iterations: 36,
      startTime: '2s',
      maxDuration: '1m',
    },
  },
  thresholds: {
    'http_req_failed{scenario:concurrent_submissions}': ['rate<0.02'],
    submission_accept_ms: ['p(95)<500'],
    verdict_accepted: ['count>=58'],
    rate_limit_429_count: ['count>=5'],
  },
};

const SOLUTIONS = [
  {
    language: 'python',
    sourceCode: `import sys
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
`,
  },
  {
    language: 'cpp',
    sourceCode: `#include <iostream>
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
`,
  },
  {
    language: 'java',
    sourceCode: `import java.util.*;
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
`,
  },
];

export function runSubmission() {
  const sol = SOLUTIONS[(__VU + __ITER) % SOLUTIONS.length];
  const ip = `10.20.${__VU}.${__ITER + 1}`;
  const idemKey = `k6-load-${__VU}-${__ITER}-${Date.now()}`;

  const started = Date.now();
  const res = http.post(
    `${BASE_URL}/api/submissions`,
    JSON.stringify({
      problemSlug: 'two-sum',
      language: sol.language,
      sourceCode: sol.sourceCode,
      mode: 'submit',
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': ip,
        'Idempotency-Key': idemKey,
      },
    },
  );
  submissionAcceptMs.add(res.timings.duration);

  const accepted = check(res, {
    'POST /api/submissions -> 202': (r) => r.status === 202,
    'has submissionId': (r) => Boolean(r.json('submissionId')),
  });
  if (!accepted) return;

  const id = res.json('submissionId');
  const deadline = Date.now() + 120000;
  let finalVerdict = null;

  while (Date.now() < deadline) {
    sleep(0.25);
    const poll = http.get(`${BASE_URL}/api/submissions/${id}`);
    if (poll.status === 200 && poll.json('status') === 'COMPLETED') {
      finalVerdict = poll.json('verdict');
      break;
    }
  }

  e2eJudgeMs.add(Date.now() - started);
  if (finalVerdict === 'ACCEPTED') {
    verdictAccepted.add(1);
  } else {
    verdictOther.add(1);
  }
  check(finalVerdict, { 'verdict is ACCEPTED': (v) => v === 'ACCEPTED' });
}

export function probeRateLimit() {
  const res = http.post(
    `${BASE_URL}/api/submissions`,
    JSON.stringify({
      problemSlug: 'two-sum',
      language: 'python',
      sourceCode: SOLUTIONS[0].sourceCode,
      mode: 'run',
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '10.99.99.99',
        'Idempotency-Key': `k6-rl-${__ITER}-${Date.now()}`,
      },
      responseCallback: http.expectedStatuses(202, 429),
    },
  );

  if (res.status === 429) {
    rateLimit429Count.add(1);
    check(res, {
      '429 includes numeric Retry-After header': (r) => Number(r.headers['Retry-After']) >= 1,
    });
  } else {
    check(res, { 'rate-limit probe initial requests accepted (202)': (r) => r.status === 202 });
  }
}
