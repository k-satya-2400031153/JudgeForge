/**
 * Minimal POSIX ustar tar writer/reader helpers.
 *
 * The worker streams every sandbox's inputs (source, compiled artifacts, test input) as a tar
 * archive over the container's STDIN. That means NO bind mounts: it works unchanged when the
 * worker itself runs inside Docker and talks to the host daemon through /var/run/docker.sock.
 */

export interface TarEntry {
  name: string;
  content: Buffer | string;
  /** Unix permission bits, default 0o644 (use 0o755 for executables). */
  mode?: number;
}

const BLOCK = 512;

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  // length-1 octal digits followed by a NUL terminator.
  const str = value.toString(8).padStart(length - 1, '0');
  if (str.length > length - 1) throw new Error(`tar field overflow for value ${value}`);
  buf.write(str, offset, 'ascii');
  buf[offset + length - 1] = 0;
}

function header(entry: TarEntry, size: number): Buffer {
  const nameBytes = Buffer.from(entry.name, 'utf8');
  if (nameBytes.length > 100) throw new Error(`tar entry name too long: ${entry.name}`);

  const h = Buffer.alloc(BLOCK, 0);
  nameBytes.copy(h, 0);
  writeOctal(h, 100, 8, entry.mode ?? 0o644); // mode
  writeOctal(h, 108, 8, 1000); // uid
  writeOctal(h, 116, 8, 1000); // gid
  writeOctal(h, 124, 12, size); // size
  writeOctal(h, 136, 12, Math.floor(Date.now() / 1000)); // mtime
  h.fill(0x20, 148, 156); // checksum placeholder: 8 spaces
  h[156] = '0'.charCodeAt(0); // typeflag: regular file
  h.write('ustar', 257, 'ascii'); // magic "ustar\0"
  h[262] = 0;
  h.write('00', 263, 'ascii'); // version
  h.write('runner', 265, 'ascii'); // uname
  h.write('runner', 297, 'ascii'); // gname

  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += h[i];
  h.write(sum.toString(8).padStart(6, '0'), 148, 'ascii');
  h[154] = 0;
  h[155] = 0x20;
  return h;
}

function entryBlocks(entry: TarEntry): Buffer[] {
  const data = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content;
  const padding = (BLOCK - (data.length % BLOCK)) % BLOCK;
  return [header(entry, data.length), data, Buffer.alloc(padding, 0)];
}

const END_OF_ARCHIVE = () => Buffer.alloc(BLOCK * 2, 0);

export function createTarBuffer(entries: TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) parts.push(...entryBlocks(e));
  parts.push(END_OF_ARCHIVE());
  return Buffer.concat(parts);
}

/** Offset of the first all-zero header block, i.e. where new entries can be appended. */
export function findEndOffset(tar: Buffer): number {
  let off = 0;
  while (off + BLOCK <= tar.length) {
    const block = tar.subarray(off, off + BLOCK);
    if (block.every((b) => b === 0)) return off;
    const sizeStr = block.toString('ascii', 124, 136).replace(/\0.*$/, '').trim();
    const size = sizeStr ? parseInt(sizeStr, 8) : 0;
    if (Number.isNaN(size)) throw new Error('corrupt tar: bad size field');
    off += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return Math.min(off, tar.length);
}

/** Appends entries to an existing archive (e.g. add input.txt to a compile artifact). */
export function appendToTar(existing: Buffer, entries: TarEntry[]): Buffer {
  const end = findEndOffset(existing);
  const parts: Buffer[] = [existing.subarray(0, end)];
  for (const e of entries) parts.push(...entryBlocks(e));
  parts.push(END_OF_ARCHIVE());
  return Buffer.concat(parts);
}

export interface ParsedTarEntry {
  name: string;
  size: number;
  mode: number;
  content: Buffer;
}

/** Small reader used by tests to verify what we send to containers. */
export function parseTar(tar: Buffer): ParsedTarEntry[] {
  const out: ParsedTarEntry[] = [];
  let off = 0;
  while (off + BLOCK <= tar.length) {
    const block = tar.subarray(off, off + BLOCK);
    if (block.every((b) => b === 0)) break;
    const name = block.toString('utf8', 0, 100).replace(/\0.*$/, '');
    const mode = parseInt(block.toString('ascii', 100, 108).replace(/\0.*$/, '').trim() || '0', 8);
    const size = parseInt(block.toString('ascii', 124, 136).replace(/\0.*$/, '').trim() || '0', 8);
    out.push({ name, size, mode, content: tar.subarray(off + BLOCK, off + BLOCK + size) });
    off += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return out;
}

export function verifyHeaderChecksum(tar: Buffer, entryOffset = 0): boolean {
  const h = Buffer.from(tar.subarray(entryOffset, entryOffset + BLOCK));
  const stored = parseInt(h.toString('ascii', 148, 154).trim(), 8);
  h.fill(0x20, 148, 156);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += h[i];
  return sum === stored;
}
