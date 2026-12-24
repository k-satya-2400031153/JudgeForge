import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Language } from '../types';
import { appendToTar, createTarBuffer } from './tar';
import type { CompileRequest, CompileResult, RunRequest, RunResult, SandboxExecutor } from './types';

export const SANDBOX_LABEL = 'judgeforge.sandbox=true';
export const SANDBOX_NAME_PREFIX = 'judgeforge-sbx-';

export interface DockerExecutorOptions {
  dockerBin: string;
  maxOutputBytes: number;
  /** Extra wall-clock allowance for `docker run` + container start-up before the hard kill. */
  startupGraceMs: number;
  /** Per-language multiplier on the time limit (JVM start-up is slower). */
  languageTimeMultiplier: Record<Language, number>;
  imagePrefix: string;
}

export const DEFAULT_DOCKER_OPTIONS: DockerExecutorOptions = {
  dockerBin: 'docker',
  maxOutputBytes: 64 * 1024,
  startupGraceMs: 2000,
  languageTimeMultiplier: { python: 1, cpp: 1, java: 2 },
  imagePrefix: 'judgeforge-',
};

export interface BuildArgsInput {
  name: string;
  image: string;
  language: Language;
  mode: 'compile' | 'run';
}

/** Resource ceilings. Compile gets more headroom for STL headers / javac; execution is strict. */
const LIMITS = {
  compile: { memory: '256m', cpus: '1' },
  run: { memory: '128m', cpus: '0.5' },
};

/**
 * Builds the exact `docker run` argument vector. Exported and pure so unit tests can assert
 * every hardening flag without Docker. Arguments are passed as an array to spawn(): no shell,
 * no injection surface.
 */
export function buildDockerArgs(input: BuildArgsInput): string[] {
  const limits = LIMITS[input.mode];
  // Docker mounts tmpfs `noexec` by default. Only compiled C++ binaries must execute from /work.
  const needsExec = input.mode === 'run' && input.language === 'cpp';
  const tmpfs = `/work:rw,${needsExec ? 'exec' : 'noexec'},nosuid,nodev,size=32m,mode=1777,uid=1000,gid=1000`;

  const args = [
    'run',
    '-i',
    '--name', input.name,
    '--label', SANDBOX_LABEL,
    '--network', 'none',
    '--read-only',
    '--tmpfs', tmpfs,
    `--cpus=${limits.cpus}`,
    `--memory=${limits.memory}`,
    `--memory-swap=${limits.memory}`,
    '--pids-limit=32',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--user', '1000:1000',
    '--log-driver', 'none', // attached output only; stops log-flood filling the host disk
    input.image,
  ];
  // python image has a single mode; cpp/java entrypoints take `compile` or `run`.
  if (input.language !== 'python') args.push(input.mode);
  return args;
}

/** Accumulates at most `cap` bytes but keeps counting, so callers can detect truncation. */
export class CappedBuffer {
  private chunks: Buffer[] = [];
  total = 0;
  stored = 0;
  constructor(private readonly cap: number) {}
  push(chunk: Buffer): void {
    this.total += chunk.length;
    if (this.stored >= this.cap) return;
    const room = this.cap - this.stored;
    const slice = chunk.length > room ? chunk.subarray(0, room) : chunk;
    this.chunks.push(slice);
    this.stored += slice.length;
  }
  get truncated(): boolean {
    return this.total > this.cap;
  }
  buffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

interface ExecOutcome {
  stdout: CappedBuffer;
  stderr: CappedBuffer;
  timedOut: boolean;
  outputLimitExceeded: boolean;
  clientExitCode: number | null;
  wallMs: number;
}

export class DockerSandboxExecutor implements SandboxExecutor {
  private readonly active = new Set<string>();
  private readonly opts: DockerExecutorOptions;

  constructor(opts: Partial<DockerExecutorOptions> = {}) {
    this.opts = { ...DEFAULT_DOCKER_OPTIONS, ...opts };
  }

  private image(language: Language): string {
    return `${this.opts.imagePrefix}${language}:latest`;
  }

  async compile(req: CompileRequest): Promise<CompileResult> {
    if (req.language === 'python') {
      return { ok: true, stderr: '', timedOut: false, durationMs: 0 };
    }
    const fileName = req.language === 'cpp' ? 'solution.cpp' : 'Main.java';
    const stdin = createTarBuffer([{ name: fileName, content: req.sourceCode }]);
    const out = await this.execute({
      language: req.language,
      mode: 'compile',
      stdin,
      killAfterMs: req.timeoutMs,
      // the compile artifact is a tar on stdout, so allow more than the text cap
      stdoutCap: 8 * 1024 * 1024,
      stderrCap: this.opts.maxOutputBytes,
    });
    const stderr = out.stderr.buffer().toString('utf8');
    if (out.timedOut) {
      return { ok: false, stderr: stderr || 'Compilation timed out', timedOut: true, durationMs: out.wallMs };
    }
    if (out.exitCode !== 0) {
      return { ok: false, stderr, timedOut: false, durationMs: out.wallMs };
    }
    return { ok: true, artifact: out.stdout.buffer(), stderr, timedOut: false, durationMs: out.wallMs };
  }

  async run(req: RunRequest): Promise<RunResult> {
    let stdin: Buffer;
    if (req.language === 'python') {
      stdin = createTarBuffer([
        { name: 'solution.py', content: req.sourceCode },
        { name: 'input.txt', content: req.input },
      ]);
    } else {
      if (!req.artifact) throw new Error(`${req.language} run requires a compile artifact`);
      stdin = appendToTar(req.artifact, [{ name: 'input.txt', content: req.input }]);
    }
    const limit = req.timeLimitMs * this.opts.languageTimeMultiplier[req.language];
    const out = await this.execute({
      language: req.language,
      mode: 'run',
      stdin,
      killAfterMs: limit + this.opts.startupGraceMs,
      stdoutCap: this.opts.maxOutputBytes,
      stderrCap: this.opts.maxOutputBytes,
    });
    return {
      exitCode: out.exitCode,
      stdout: out.stdout.buffer().toString('utf8'),
      stderr: out.stderr.buffer().toString('utf8'),
      stdoutTruncated: out.stdout.truncated,
      stderrTruncated: out.stderr.truncated,
      timedOut: out.timedOut,
      oomKilled: out.oomKilled,
      outputLimitExceeded: out.outputLimitExceeded,
      durationMs: out.durationMs,
    };
  }

  private async execute(p: {
    language: Language;
    mode: 'compile' | 'run';
    stdin: Buffer;
    killAfterMs: number;
    stdoutCap: number;
    stderrCap: number;
  }): Promise<ExecOutcome & { oomKilled: boolean; exitCode: number | null; durationMs: number }> {
    const name = `${SANDBOX_NAME_PREFIX}${randomUUID()}`;
    const args = buildDockerArgs({ name, image: this.image(p.language), language: p.language, mode: p.mode });
    const stdout = new CappedBuffer(p.stdoutCap);
    const stderr = new CappedBuffer(p.stderrCap);
    // hard ceiling on streamed bytes: kill containers that flood output instead of just truncating
    const floodCeiling = Math.max(p.stdoutCap, this.opts.maxOutputBytes) * 8;

    this.active.add(name);
    const started = Date.now();
    try {
      const outcome = await new Promise<ExecOutcome>((resolve, reject) => {
        const child = spawn(this.opts.dockerBin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
        let timedOut = false;
        let outputLimitExceeded = false;

        const killContainer = () => {
          // `docker kill` stops the container; SIGKILL on the client unblocks us if the daemon hangs.
          const k = spawn(this.opts.dockerBin, ['kill', name], { stdio: 'ignore' });
          k.on('error', () => undefined);
          setTimeout(() => child.kill('SIGKILL'), 1500).unref();
        };

        const timer = setTimeout(() => {
          timedOut = true;
          killContainer();
        }, p.killAfterMs);

        child.stdout.on('data', (c: Buffer) => {
          stdout.push(c);
          if (!outputLimitExceeded && p.mode === 'run' && stdout.total > floodCeiling) {
            outputLimitExceeded = true;
            killContainer();
          }
        });
        child.stderr.on('data', (c: Buffer) => {
          stderr.push(c);
          if (!outputLimitExceeded && p.mode === 'run' && stderr.total > floodCeiling) {
            outputLimitExceeded = true;
            killContainer();
          }
        });
        child.stdin.on('error', () => undefined); // container may exit before reading all input (EPIPE)
        child.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({
            stdout,
            stderr,
            timedOut,
            outputLimitExceeded,
            clientExitCode: code,
            wallMs: Date.now() - started,
          });
        });
        child.stdin.end(p.stdin);
      });

      const info = await this.inspect(name);
      return {
        ...outcome,
        oomKilled: info?.oomKilled ?? false,
        exitCode: info ? info.exitCode : outcome.clientExitCode,
        durationMs: info && info.durationMs > 0 ? info.durationMs : outcome.wallMs,
      };
    } finally {
      // ALWAYS remove the container: zero orphans, even on timeout / OOM / daemon hiccups.
      await this.removeContainer(name);
      this.active.delete(name);
    }
  }

  private runDocker(args: string[]): Promise<{ code: number | null; stdout: string }> {
    return new Promise((resolve) => {
      const c = spawn(this.opts.dockerBin, args, { stdio: ['ignore', 'pipe', 'ignore'] });
      let out = '';
      c.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
      c.on('error', () => resolve({ code: -1, stdout: '' }));
      c.on('close', (code) => resolve({ code, stdout: out }));
    });
  }

  private async inspect(name: string): Promise<{ oomKilled: boolean; exitCode: number; durationMs: number } | null> {
    const fmt = '{{.State.OOMKilled}}|{{.State.ExitCode}}|{{.State.StartedAt}}|{{.State.FinishedAt}}';
    const { code, stdout } = await this.runDocker(['inspect', '--format', fmt, name]);
    if (code !== 0) return null;
    const [oom, exit, startedAt, finishedAt] = stdout.trim().split('|');
    const durationMs = Date.parse(finishedAt) - Date.parse(startedAt);
    return {
      oomKilled: oom === 'true',
      exitCode: Number.parseInt(exit, 10),
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
    };
  }

  private async removeContainer(name: string): Promise<void> {
    await this.runDocker(['rm', '-f', name]);
  }

  /**
   * Removes sandbox containers nobody is tracking. Run at start-up (removes everything) and
   * periodically (skips containers currently owned by this process).
   */
  async sweepOrphans(): Promise<number> {
    const { code, stdout } = await this.runDocker([
      'ps', '-a', '--filter', `label=${SANDBOX_LABEL}`, '--format', '{{.ID}} {{.Names}}',
    ]);
    if (code !== 0) return 0;
    const ids: string[] = [];
    for (const line of stdout.split('\n')) {
      const [id, name] = line.trim().split(/\s+/);
      if (id && name && !this.active.has(name)) ids.push(id);
    }
    if (ids.length > 0) await this.runDocker(['rm', '-f', ...ids]);
    return ids.length;
  }
}
