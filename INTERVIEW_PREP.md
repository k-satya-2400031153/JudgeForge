# JudgeForge — System Design & Container Security Interview Defense Pack

This guide maps every request path in `JudgeForge` to the exact files and engineering trade-offs, followed by 12 tough SDE interview cross-questions.

---

## 1. Exact Request Lifecycle (File-by-File Trace)

1. **Monaco IDE (`frontend/src/components/EditorPane.tsx` & `frontend/src/api.ts`)**
   - User clicks **Run Sample Tests** (`mode: "run"`) or **Submit** (`mode: "submit"`).
   - `createSubmission()` attaches a fresh UUID `Idempotency-Key` header per click so double-clicks or flaky retries never queue duplicate executions.
2. **Nginx Reverse Proxy (`frontend/nginx.conf`)**
   - Forwards `/api/*` and WebSocket `/ws/*` (with `Upgrade` / `Connection: upgrade` headers) to `api:4000`, preserving `X-Forwarded-For` and `X-Correlation-ID`.
3. **API Edge Guards (`api/src/middleware/correlationId.ts`, `api/src/services/rateLimiter.ts`, `api/src/services/idempotency.ts`, `api/src/routes/submissions.ts`)**
   - `correlationId` extracts or generates `X-Correlation-ID` and echoes it on every response.
   - `RedisSlidingWindowRateLimiter` executes a single atomic Redis Lua script (`ZREMRANGEBYSCORE` → `ZCARD` → `ZADD` → `PEXPIRE`) keyed by client IP. Exceeding `RATE_LIMIT_MAX` returns **`429 Too Many Requests`** + `Retry-After` + `X-RateLimit-Remaining: 0`.
   - Zod (`submissionSchema`) rejects invalid languages, empty code, or payloads `> 64 KB`.
   - `IdempotencyService` computes a SHA-256 fingerprint (`problemSlug|language|mode|sourceCode`), acquires a short `SET NX EX 30` in-flight lock, and caches the first `202` response for 24 hours. Exact retries replay `{ submissionId, replayed: true }` with zero duplicate DB/queue writes; mismatched payload reuse returns `400`.
4. **Persistence & Async Enqueue (`api/src/db/pgStore.ts`, `api/src/services/queue.ts`)**
   - Inserts a `QUEUED` submission row in PostgreSQL, enqueues `{ submissionId, correlationId, enqueuedAt }` onto BullMQ queue `judgeforge-submissions` (`attempts: 3`, exponential backoff), publishes an initial `QUEUED` event on Redis Pub/Sub channel `judgeforge:submission:<id>`, and immediately returns **`202 Accepted`**.
5. **Live WebSocket Streaming (`api/src/services/wsHub.ts`)**
   - Frontend opens `ws://<host>/ws/submissions/<id>`. `WsHub` immediately sends the current DB snapshot (avoiding race conditions if the job finishes fast!) and forwards every subsequent Redis `PSUBSCRIBE judgeforge:submission:*` frame (`COMPILING` → `RUNNING 1/6` → … → `COMPLETED`) until closing cleanly with code `1000`. If a WebSocket drops unexpectedly, `frontend/src/App.tsx` automatically falls back to polling so the UI never stalls.
6. **Hardened Sandbox Execution (`worker/src/index.ts`, `worker/src/engine/judgeEngine.ts`, `worker/src/sandbox/dockerExecutor.ts`, `worker/src/sandbox/tar.ts`)**
   - BullMQ worker (`concurrency: 4`) pulls the job, measures queue wait (`judgeforge_queue_wait_seconds`), and runs `JudgeEngine.judge(submissionId)`.
   - For C++17 / Java 21, `DockerSandboxExecutor.compile()` streams source code as an in-memory POSIX `ustar` tar archive over STDIN into an ephemeral Alpine compile container, receiving the compiled binary / `.class` tar archive back on STDOUT (compiler errors on STDERR).
   - For each test case `1..N`, `appendToTar()` appends `input.txt` to the artifact tar and pipes it over STDIN into a fresh locked-down execution container (`--network none`, `--read-only`, `--tmpfs /work:rw,...,nosuid,nodev,size=32m`, `--cpus=0.5`, `--memory=128m --memory-swap=128m`, `--pids-limit=32`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, `--user 1000:1000`, `--log-driver none`).
   - Entrypoint extracts `/work` and `exec`s user code as PID 1. A strict wall-clock watchdog fires `docker kill` on hang; `docker inspect` reads exact `State.OOMKilled`, `State.ExitCode`, and container duration; `finally` unconditionally executes `docker rm -f <name>`.
   - `JudgeEngine` evaluates verdict priority (`OOMKilled` → `MLE`, `timedOut` → `TLE`, output flood → `RUNTIME_ERROR`, non-zero exit → `RUNTIME_ERROR`, whitespace-normalized mismatch → `WRONG_ANSWER`), strips hidden test inputs/outputs before saving to Postgres, and publishes the terminal `COMPLETED` event.
   - Unexpected infra crashes retry up to 3 times with exponential backoff; on final exhaustion, `SubmissionProcessor.onFailed()` moves the job to `judgeforge-dlq` and marks the submission `SYSTEM_ERROR`.

---

## 2. Twelve Tough SDE & Container Security Interview Q&As

### Q1. How do Linux namespaces and cgroups v2 actually isolate untrusted code inside Docker?
- **Namespaces** isolate *visibility*: PID namespace hides host processes, NET namespace (`--network none`) leaves only loopback with no route out, MNT namespace + `--read-only` restricts filesystem writes exclusively to the 32 MB `/work` tmpfs, and USER/UID (`--user 1000:1000`) drops root privileges.
- **cgroups v2** isolate *resource consumption*: CPU quota (`--cpus=0.5`), hard RAM ceiling (`--memory=128m --memory-swap=128m`), and task count ceiling (`--pids-limit=32`). Together, a malicious submission can neither see the host nor starve it.

### Q2. Why is `--memory-swap=128m` mandatory alongside `--memory=128m` for detecting `MLE`?
- If `--memory-swap` is omitted, Docker defaults swap to `2 × --memory` (256 MB). A memory bomb allocating 200 MB would thrash disk swap and slow down until hitting `TLE` instead of being cleanly OOM-killed! Setting `--memory-swap` equal to `--memory` (`128m`) disables swap completely so the Linux kernel OOM killer triggers deterministically and sets `State.OOMKilled = true`.

### Q3. Why does `JudgeEngine` check `oomKilled` BEFORE `exitCode !== 0`, and why do we avoid `docker run --rm`?
- Both `docker kill` (SIGKILL) and the Linux kernel OOM killer terminate a container with exit code **`137`** (`128 + 9`). If you used `--rm`, Docker deletes container metadata the millisecond it exits, making it impossible to distinguish an OOM kill (`MLE`) from a signal kill (`RUNTIME_ERROR`/`TLE`). By naming containers explicitly (`judgeforge-sbx-<uuid>`), calling `docker inspect --format '{{.State.OOMKilled}}|...'` first, and removing via `docker rm -f` in `finally` (plus a startup/periodic orphan sweeper), we get 100% accurate `MLE` classification AND zero leaked containers.

### Q4. How does `--pids-limit=32` neutralize a C++ or Python fork bomb without crashing the host?
- A fork bomb (`while (true) fork();`) normally exhausts the host kernel's global PID table (`pid_max`) in milliseconds, freezing SSH and Docker itself. With `--pids-limit=32`, the kernel `pids` cgroup controller counts every process/thread inside the container and rejects the 33rd `clone()`/`fork()` with `EAGAIN` immediately. The sandbox either crashes or hits the 2s watchdog, and `docker rm -f` reaps the entire cgroup atomically.

### Q5. Why stream a POSIX `ustar` tar archive over STDIN instead of bind-mounting `-v /tmp/job:/work`?
- When the `worker` runs inside a Docker container and spawns sibling containers through `/var/run/docker.sock` (Docker-out-of-Docker), `-v /tmp/job:/work` tells the *host* Docker daemon to mount `/tmp/job` from the *host* filesystem — which doesn't exist there! Streaming an in-memory POSIX `ustar` tar (`worker/src/sandbox/tar.ts`) over `docker run -i` STDIN into `--tmpfs /work` requires **zero host bind mounts**, works identically on bare Linux and inside Docker Compose, leaves zero temp files on disk, and keeps `/work` strictly RAM-bounded (`32m`).

### Q6. Why did Java 21 need explicit JVM flags inside `--memory=128m --pids-limit=32`?
- On a multi-core host, default HotSpot G1GC + tiered C2 JIT spawns 20–35 OS threads and reserves large CodeCache/Metaspace, causing spurious `pthread_create (EAGAIN)` or OOM kills even on `Two Sum`. Passing `-XX:+UseSerialGC -XX:CICompilerCount=2 -XX:TieredStopAtLevel=1 -Xms16m -Xmx64m -XX:MaxMetaspaceSize=32m -XX:ReservedCodeCacheSize=16m -XX:-UsePerfData` (and `-J-...` to `javac`) drops thread count to ~12, keeps RSS under 60 MB, avoids `/tmp/hsperfdata` writes on the `--read-only` rootfs, and cuts JVM cold-start latency sharply.

### Q7. Why is `/work` mounted `noexec` for Python/Java/compile, but `exec` for C++ run?
- Docker mounts `tmpfs` with `noexec` by default. Python (`python3 /work/solution.py`) and Java (`java -cp /work Main`) only *read* files from `/work`, so keeping `noexec` prevents an attacker from writing and executing a dropped ELF binary. C++ runs the compiled native binary `/work/solution` directly, so ONLY the C++ `run` phase mounts `/work` with `exec` while retaining `nosuid,nodev,size=32m`.

### Q8. Why an atomic Redis Lua Sliding-Window Log instead of a Fixed-Window counter for rate limiting?
- A fixed 60-second window allows a **2× boundary burst** (30 requests at `t = 59s` + 30 requests at `t = 61s` = 60 requests in 2 seconds). Our Lua script (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` + `PEXPIRE`) evaluates a true rolling window atomically in 1 Redis round trip with zero TOCTOU races across multiple API replicas, and computes exact `Retry-After` from the oldest timestamp in the sorted set.

### Q9. Why BullMQ on Redis instead of Kafka for the submission queue?
- Online judges need **per-job retries with exponential backoff**, **job deduplication (`jobId: submissionId`)**, **visibility into waiting/active/delayed/failed counts**, and **Dead-Letter Queue routing** — all built natively into BullMQ while reusing the same Redis instance already powering Pub/Sub, rate limiting, and idempotency. Kafka shines for high-throughput replayable event streams (100k+ msg/s, multi-consumer fan-out), whereas BullMQ avoids operating a KRaft cluster and matches work-queue semantics cleanly.

### Q10. Why WebSockets (with polling fallback) instead of pure HTTP polling or SSE?
- Pure HTTP polling wastes bandwidth and adds up to 1s latency per test transition (`COMPILING` → `RUNNING 1/6` → `RUNNING 6/6`). SSE works for unidirectional server push, while WebSockets (`ws`) natively support clean terminal close codes (`1000` completed, `4404` unknown id), bidirectional extensibility (e.g., interactive debugging/cancellation), and trivial horizontal scaling via Redis `PSUBSCRIBE`. Keeping a polling fallback in `App.tsx` on unexpected socket drop ensures resilience through strict corporate proxies.

### Q11. How do you guarantee hidden test cases can never be leaked to users?
- Three defense-in-depth layers:
  1. `GET /api/problems/:slug` queries `WHERE is_hidden = FALSE` in SQL so hidden inputs never leave Postgres on problem load.
  2. Each test case runs in its own fresh container receiving ONLY that single test's `input.txt` — user code cannot inspect memory/filesystem for other tests.
  3. Both `JudgeEngine.describeFailure()` and `submissions.ts` (`maskFailedTestCase()`) strip `input`, `expectedOutput`, and `actualOutput` whenever `isHidden === true`, returning only `{ ordinal, isHidden: true }`.

### Q12. How would you scale JudgeForge from 1 host to 10,000 concurrent contest users and strengthen isolation even further?
- **Stronger Kernel Isolation:** Standard Docker containers share the host Linux kernel (a kernel 0-day could still escape). For multi-tenant public production at LeetCode scale, swap `DockerSandboxExecutor` (same `SandboxExecutor` interface!) to **gVisor (`runsc`)** (user-space kernel syscall interception) or **Firecracker microVMs** (hardware KVM isolation with ~125 ms boot time).
- **Cold-Start Optimization:** Pre-warm a pool of idle sandbox containers per language or run a **seccomp-bpf + `isolate`** (IOI sandbox) inside a locked-down worker VM to cut per-test execution overhead from ~250 ms (`docker run`) down to ~5 ms.
- **Horizontal Scaling:** API servers are stateless (scale behind an L7 load balancer with Redis Pub/Sub fanning out WS frames across replicas); Worker pods autoscale via KEDA on `judgeforge_queue_depth` with dedicated CPU-pinned node pools separate from the API/DB nodes.
