import { describe, expect, it } from 'vitest';
import {
  CappedBuffer,
  SANDBOX_LABEL,
  buildDockerArgs,
} from '../src/sandbox/dockerExecutor';
import { appendToTar, createTarBuffer, findEndOffset, parseTar, verifyHeaderChecksum } from '../src/sandbox/tar';

describe('tar builder', () => {
  it('writes valid ustar headers with correct checksum, size, mode and padding', () => {
    const tar = createTarBuffer([
      { name: 'solution.py', content: 'print(1)\n' },
      { name: 'solution', content: Buffer.from([1, 2, 3]), mode: 0o755 },
    ]);
    expect(tar.length % 512).toBe(0);
    expect(tar.toString('ascii', 257, 262)).toBe('ustar');
    expect(verifyHeaderChecksum(tar, 0)).toBe(true);
    const entries = parseTar(tar);
    expect(entries.map((e) => e.name)).toEqual(['solution.py', 'solution']);
    expect(entries[0].content.toString()).toBe('print(1)\n');
    expect(entries[1].mode).toBe(0o755);
    expect(entries[1].size).toBe(3);
    // ends with two zero blocks
    expect(tar.subarray(tar.length - 1024).every((b) => b === 0)).toBe(true);
  });

  it('rejects names longer than 100 bytes', () => {
    expect(() => createTarBuffer([{ name: 'x'.repeat(101), content: '' }])).toThrow(/too long/);
  });

  it('appendToTar keeps existing entries and adds new ones (even with GNU-style long zero padding)', () => {
    const base = createTarBuffer([{ name: 'solution', content: 'BIN', mode: 0o755 }]);
    const padded = Buffer.concat([base, Buffer.alloc(10240 - (base.length % 10240), 0)]);
    const merged = appendToTar(padded, [{ name: 'input.txt', content: '4\n2 7 11 15\n9\n' }]);
    const entries = parseTar(merged);
    expect(entries.map((e) => e.name)).toEqual(['solution', 'input.txt']);
    expect(entries[0].content.toString()).toBe('BIN');
    expect(entries[1].content.toString()).toBe('4\n2 7 11 15\n9\n');
    expect(merged.length % 512).toBe(0);
    expect(findEndOffset(createTarBuffer([]))).toBe(0);
  });
});

describe('DockerSandboxExecutor.buildDockerArgs hardening flags', () => {
  const base = { name: 'judgeforge-sbx-test', image: 'judgeforge-python:latest', language: 'python' as const, mode: 'run' as const };

  it('applies every isolation flag to a run container', () => {
    const args = buildDockerArgs(base);
    const joined = args.join(' ');
    expect(args[0]).toBe('run');
    expect(args).toContain('-i');
    expect(joined).toContain('--network none'); // zero network
    expect(args).toContain('--read-only'); // immutable root fs
    expect(args).toContain('--cpus=0.5');
    expect(args).toContain('--memory=128m');
    expect(args).toContain('--memory-swap=128m'); // no swap => hard OOM kill
    expect(args).toContain('--pids-limit=32'); // fork-bomb cap
    expect(args).toContain('--cap-drop=ALL');
    expect(args).toContain('--security-opt=no-new-privileges:true');
    expect(joined).toContain('--user 1000:1000'); // non-root
    expect(joined).toContain('--log-driver none');
    expect(joined).toContain(`--label ${SANDBOX_LABEL}`);
    expect(joined).toContain('--name judgeforge-sbx-test');
    expect(args).not.toContain('--rm'); // we rm -f explicitly after inspecting OOM state
    expect(args).not.toContain('--privileged');
    expect(joined).not.toContain('-v ');
    expect(joined).not.toContain('--volume');
    expect(joined).not.toContain('--mount');
  });

  it('uses a bounded 32 MB tmpfs for /work and keeps it noexec except for compiled C++ runs', () => {
    const tmpfsOf = (a: string[]) => a[a.indexOf('--tmpfs') + 1];
    expect(tmpfsOf(buildDockerArgs(base))).toMatch(/^\/work:rw,noexec,nosuid,nodev,size=32m/);
    expect(tmpfsOf(buildDockerArgs({ ...base, language: 'cpp', image: 'judgeforge-cpp:latest' }))).toMatch(
      /^\/work:rw,exec,nosuid,nodev,size=32m/,
    );
    expect(tmpfsOf(buildDockerArgs({ ...base, language: 'cpp', mode: 'compile', image: 'x' }))).toContain('noexec');
    expect(tmpfsOf(buildDockerArgs({ ...base, language: 'java', image: 'judgeforge-java:latest' }))).toContain('noexec');
  });

  it('passes the mode to cpp/java entrypoints but not to python, and gives compile more memory', () => {
    expect(buildDockerArgs(base).at(-1)).toBe('judgeforge-python:latest');
    const cppRun = buildDockerArgs({ ...base, language: 'cpp', image: 'judgeforge-cpp:latest' });
    expect(cppRun.slice(-2)).toEqual(['judgeforge-cpp:latest', 'run']);
    const javaCompile = buildDockerArgs({ ...base, language: 'java', mode: 'compile', image: 'judgeforge-java:latest' });
    expect(javaCompile.slice(-2)).toEqual(['judgeforge-java:latest', 'compile']);
    expect(javaCompile).toContain('--memory=256m');
    expect(javaCompile).toContain('--network');
    expect(javaCompile).toContain('--pids-limit=32');
  });
});

describe('CappedBuffer (log-flood protection)', () => {
  it('stores at most the cap but keeps counting and flags truncation', () => {
    const b = new CappedBuffer(10);
    b.push(Buffer.from('12345'));
    b.push(Buffer.from('67890ABC'));
    b.push(Buffer.from('more'));
    expect(b.buffer().toString()).toBe('1234567890');
    expect(b.total).toBe(17);
    expect(b.truncated).toBe(true);
  });

  it('is not truncated when under the cap', () => {
    const b = new CappedBuffer(100);
    b.push(Buffer.from('hello'));
    expect(b.truncated).toBe(false);
    expect(b.buffer().toString()).toBe('hello');
  });
});
