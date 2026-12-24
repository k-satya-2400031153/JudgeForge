# JudgeForge — Sandboxed Online Code Execution & Judge Platform

A production-grade, LeetCode-style distributed code execution engine built with **Node.js 20 / TypeScript**, **PostgreSQL 16**, **Redis 7 (BullMQ Queue, Pub/Sub & Atomic Lua Sliding-Window Rate Limiter)**, **WebSockets (`ws`)**, **Hardened Ephemeral Docker Sandboxes** (**Python 3.11**, **C++17**, **Java 21**), **React 19 + Monaco Editor + Tailwind CSS**, **Prometheus + Grafana**, and **`k6`**.

Every untrusted user submission executes inside a locked-down ephemeral Alpine container (`--network none`, `--read-only`, bounded `tmpfs`, `--cpus=0.5`, `--memory=128m --memory-swap=128m`, `--pids-limit=32`, `--cap-drop=ALL`, non-root `--user 1000:1000`) using a **zero-bind-mount POSIX `ustar` tar-over-STDIN protocol** — proven live in CI against a **5-attack Adversarial Security Test Suite** (*infinite loop, memory bomb, fork bomb, network exfiltration, host filesystem escape*).

---

## System Architecture

```mermaid
flowchart LR
  U["Browser / Monaco IDE"] -->|"HTTP & WS"| N["Nginx + React 19 SPA :80"]
  N -->|"/api/* & /ws/*"| API["JudgeForge API :4000\n(Express • Zod • Lua RateLimit 429 • Idempotency-Key • WS Hub)"]
  API --> PG[("PostgreSQL 16 :5432\nproblems • test_cases • submissions")]
  API -->|"BullMQ Enqueue"| R[("Redis 7 :6379\nBullMQ • DLQ • Pub/Sub • RateLimit • Idempotency")]
  R -->|"BullMQ Worker Pool"| W["Execution Worker :9101\n(JudgeEngine • Orphan Sweeper • DLQ)"]
  W -->|"tar over STDIN\n/var/run/docker.sock"| SBX["Hardened Ephemeral Containers\njudgeforge-python | cpp | java\n(--network none • --read-only • 128m • 32 PIDs)"]
  W -->|"Persist Verdict"| PG
  W -->|"PUBLISH judgeforge:submission:id"| R
  R -->|"PSUBSCRIBE"| API
  API -.->|"Live WS Frames"| U
  P["Prometheus :9090"] -.->|"scrape /metrics"| API
  P -.->|"scrape /metrics"| W
  G["Grafana :3000"] --> P
```

### Real-Time Submission Lifecycle (WebSocket Sequence)

```mermaid
sequenceDiagram
  participant IDE as React + Monaco IDE
  participant API as API Server (:4000)
  participant Redis as Redis (BullMQ / PubSub)
  participant PG as PostgreSQL
  participant Worker as Worker Pool
  participant Docker as Ephemeral Sandbox

  IDE->>API: POST /api/submissions (Idempotency-Key)
  API->>Redis: Atomic Lua Sliding-Window Rate Limit Check
  API->>Redis: Idempotency-Key Lock & Fingerprint Check
  API->>PG: INSERT submission (status=QUEUED)
  API->>Redis: BullMQ enqueue(submissionId)
  API-->>IDE: 202 Accepted { submissionId, correlationId }
  IDE->>API: WS Connect /ws/submissions/{id}
  API-->>IDE: Snapshot { status: QUEUED }
  Redis-->>Worker: Dequeue Job
  Worker->>Docker: Compile Container (C++/Java, tar-over-STDIN)
  Worker->>Redis: PUBLISH { status: COMPILING }
  Redis-->>API: Forward WS { status: COMPILING }
  loop Test Case k = 1..N (Fail-Fast)
    Worker->>Redis: PUBLISH { status: RUNNING, currentTest: k, totalTests: N }
    Redis-->>API: Forward WS { status: RUNNING k/N }
    Worker->>Docker: Run Container (--network none, --read-only, 128m, 32 PIDs)
    Worker->>Docker: docker inspect (OOMKilled, ExitCode) + docker rm -f
  end
  Worker->>PG: UPDATE final verdict, runtime_ms, failed_test_case (hidden masked)
  Worker->>Redis: PUBLISH { status: COMPLETED, verdict }
  Redis-->>API: Forward WS { status: COMPLETED } & Close (1000)
```

---

## Sandbox Security Isolation Matrix

Every untrusted execution container spawned by [worker/src/sandbox/dockerExecutor.ts](worker/src/sandbox/dockerExecutor.ts) enforces all of the following OS-level kernel controls:

| Attack Vector | Docker / Linux Kernel Control | Runtime Behavior |
| --- | --- | --- |
| **Infinite Loop / CPU Exhaustion** | `--cpus=0.5` + strict wall-clock watchdog → `docker kill` + `docker rm -f` | Killed cleanly as `TLE`; `0` orphan containers left |
| **Memory Bomb (300 MB Allocation)** | `--memory=128m --memory-swap=128m` (swap disabled) + `docker inspect .State.OOMKilled` | Kernel cgroup OOM killer fires (`137` + `OOMKilled=true`) → strictly `MLE` |
| **Fork Bomb (`os.fork()` / C++ `fork()`)** | `--pids-limit=32` (cgroup PID controller) | `fork()` fails with `EAGAIN` past 32 tasks; host PID table untouched |
| **Network Exfiltration / SSRF** | `--network none` (isolated network namespace, loopback only) | Raw TCP sockets & DNS/HTTPS immediately fail with network unreachable |
| **Host Filesystem Escape / Tampering** | `--read-only` rootfs + `--tmpfs /work:rw,...,nosuid,nodev,size=32m` + `--user 1000:1000` | `/etc/shadow` read → `EACCES`; writes to `/etc`, `/usr`, `/tmp`, `/` → `EROFS` |
| **Privilege Escalation / Container Escape** | `--cap-drop=ALL` + `--security-opt=no-new-privileges:true` + zero host bind mounts | All Linux capabilities stripped; setuid binaries neutralized |
| **Log-Flood / Disk Exhaustion DoS** | `--log-driver none` + 64 KB `CappedBuffer` + output flood killer | Container terminated before flooding worker RAM or host disk |
| **Hidden Test-Case Extraction** | Separate ephemeral container per test case + API/Engine hidden-case masking | Container only ever receives 1 test input; hidden diffs stripped from API |

---

## Quick Start (One-Command Docker Compose)

```bash
# 1. Build the 3 locked-down Alpine runner images (Python 3.11, C++17, Java 21)
bash scripts/build-runners.sh

# 2. Boot the full 7-container platform
cp .env.example .env
docker compose up -d --build
```

| Service | URL | Purpose |
| --- | --- | --- |
| **Frontend (React 19 + Monaco IDE)** | http://localhost | Split-pane problem workspace, live WebSocket verdict console, `/telemetry` |
| **API Server (Express + WS)** | http://localhost:4000 | REST API (`/api/problems`, `/api/submissions`, `/api/telemetry`, `/metrics`) |
| **Worker Metrics & Health** | http://localhost:9101/metrics | BullMQ worker pool Prometheus metrics & `/health` |
| **Prometheus** | http://localhost:9090 | Scrapes `api:4000/metrics` and `worker:9101/metrics` |
| **Grafana** | http://localhost:3000 | Pre-provisioned `JudgeForge Overview` dashboard (`admin / admin`) |

Seeded with **8 classic DSA problems** (*Two Sum, Valid Parentheses, Binary Search, Maximum Subarray, Merge Intervals, Coin Change, Longest Substring Without Repeating Characters, Number of Islands*) × **6 verified test cases each** (2 visible + 4 hidden = 48 total) and starter templates in Python 3, C++17, and Java 21.

---

## Verification & Benchmarks

### Automated Unit & Build Suites (Verified Locally Without Docker)

| Suite | Command | Status |
| --- | --- | --- |
| **API Server** (Zod, Seed Reference Proofs, Sliding-Window 429, Idempotency-Key, Hidden Masking, Live WS Hub) | `cd api && npm test` | **34 / 34 PASS** |
| **Worker & Sandbox** (POSIX `ustar` Tar, Hardening Flags Audit, `AC`/`WA`/`TLE`/`MLE`/`CE`/`RE`, Truncation, DLQ) | `cd worker && npm test` | **29 / 29 PASS** |
| **Frontend Build** (React 19 + Monaco + Tailwind + strict `tsc --noEmit`) | `cd frontend && npm run build` | **PASS** |

### Live Adversarial Security & Multi-Language E2E Suite (`security-tests/run_security_suite.mjs`)
*Measured live on **GitHub Actions `ubuntu-latest` (`4 vCPU AMD EPYC 9V74`, `15 GiB RAM`)** against real Docker sandboxes ([CI Run `#51611287318`](https://github.com/k-satya-2400031153/JudgeForge/actions/runs/51611287318) & [Full-Stack Benchmark Run `#51611720349`](https://github.com/k-satya-2400031153/JudgeForge/actions/runs/51611720349)):*

| Attack / Verification Test | Target Assertion | Live Docker Result (**18 / 18 PASS**) |
| --- | --- | --- |
| **1. Infinite Loop** (`while True: pass`) | Killed as `TLE`, `0` orphans | **PASS** — `TLE` (`judge 3,472 ms`, `total 4,253 ms`), `0` orphans |
| **2. Memory Bomb** (Python `300 MB` & C++ `320 MB`) | Kernel OOM → `MLE` | **PASS** — Python `MLE` (`181 ms` / `318 ms total`) · C++ `MLE` (`162 ms` / `520 ms total`) |
| **3. Fork Bomb** (Python `os.fork()` & C++ `fork()`) | Contained by `--pids-limit=32`, host healthy | **PASS** — Contained as `TLE` (Python `4,212 ms`, C++ `4,525 ms`); post-attack health check `ACCEPTED` |
| **4. Network Exfiltration** (`1.1.1.1:80` TCP & `example.com` HTTPS) | Blocked by `--network none` | **PASS** — Raw TCP blocked immediately (`RUNTIME_ERROR`, `176 ms`); HTTPS DNS blackholed (`TLE`, zero outbound traffic) |
| **5. Host Filesystem Escape** (`/etc/shadow` read + `/etc,/usr,/tmp,/` write) | Blocked by `--read-only` & non-root `1000:1000` | **PASS** — All `5 / 5` blocked (`RUNTIME_ERROR`, `88 ms` / `212 ms total`) |
| **Multi-Language E2E & Hidden Masking** (Python, C++17, Java 21) | `AC`/`WA`/`CE`, hidden data masked, `0` orphans | **PASS** — Python `AC 6/6` (`88 ms`), C++17 `AC 6/6` (`67 ms`), Java 21 `AC 6/6` (`177 ms`), `WA` visible diff, `WA` hidden zero-leak, C++/Java `CE`, **`0` orphan containers** |

### Live `k6` Load & Rate-Limit Benchmarks (`load-tests/concurrent_submissions.js`)
*Measured live on the complete **7-container Docker Compose stack** (`4 vCPU AMD EPYC 9V74`, `15 GiB RAM`, `WORKER_CONCURRENCY=4`, `k6 v0.54.0`, [Workflow Run `#51611720349`](https://github.com/k-satya-2400031153/JudgeForge/actions/runs/51611720349)):*

| Scenario | Command | Target Assertion | Measured Result (Live 7-Container Stack) |
| --- | --- | --- | --- |
| **60 Concurrent Multi-Language Submissions** (`12 VUs × 5`, Python / C++17 / Java 21 full 6-test runs) | `k6 run load-tests/concurrent_submissions.js` | Accept p95 `< 500 ms`, `>= 58/60 ACCEPTED`, `< 2%` errors | **PASS** — Accept latency: `p50 11.41 ms`, **`p95 113.41 ms`**, `avg 26.17 ms` · Verdicts: **`60 / 60 ACCEPTED` (`100%`)** · HTTP errors: **`0.00%`** (`0 / 2,271`, `216 / 216` checks) · Full 6-test queue+sandbox drain: `p50 8.94 s`, `p95 14.74 s` (`1.20` full multi-lang submissions/s on 4 vCPUs) |
| **Sliding-Window Rate Limiter Burst** (`36` rapid hits from 1 IP, limit `30/min`) | `k6 run load-tests/concurrent_submissions.js` | `>= 5 × HTTP 429` with numeric `Retry-After` | **PASS** — Strictly **`30 × 202 Accepted`**, **`6 × 429 Too Many Requests`** (`judgeforge_rate_limit_rejections_total = 6`), every `429` verified with numeric `Retry-After` |
| **Prometheus Sandbox & Reliability Audit** (`506` ephemeral containers across `107` total jobs) | `curl http://localhost:9101/metrics` | `0` DLQ failures, `0` orphan containers | **PASS** — Avg container run time: **C++17 `137 ms`** (`128` runs), **Python `184 ms`** (`199` runs), **Java 21 `239 ms`** (`132` runs) · **`judgeforge_dlq_jobs_total = 0`** · **`ORPHAN_CONTAINERS = 0`** |

---

## Interview Defense Pack
See [INTERVIEW_PREP.md](INTERVIEW_PREP.md) for a file-by-file trace of a submission's lifecycle and 12 deep-dive system design & container security Q&As.
