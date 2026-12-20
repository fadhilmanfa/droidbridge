import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { writeZip } from '../src/main/zipWriter';

interface ReadEntry {
  name: string;
  data: Buffer;
  crc: number;
}

/** Pembaca ZIP minimal (stored, non-ZIP64) untuk memverifikasi hasil writeZip. */
function readZip(buf: Buffer): ReadEntry[] {
  const endOffset = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(endOffset).toBeGreaterThanOrEqual(0);
  const count = buf.readUInt16LE(endOffset + 10);
  let cursor = buf.readUInt32LE(endOffset + 16);
  const entries: ReadEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    expect(buf.readUInt32LE(cursor)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(cursor + 16);
    const size = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    expect(buf.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    entries.push({ name, crc, data: buf.subarray(dataStart, dataStart + size) });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

describe('writeZip', () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('membungkus beberapa file apa adanya beserta CRC yang benar', async () => {
    dir = mkdtempSync(join(tmpdir(), 'zipwriter-'));
    const files = [
      { name: 'IMG_0001.jpg', data: Buffer.from('foto pertama') },
      { name: 'Liburan pantai 🌊.mp4', data: Buffer.alloc(3 * 1024 * 1024, 7) },
      { name: 'kosong.txt', data: Buffer.alloc(0) },
    ];
    for (const file of files) writeFileSync(join(dir, file.name), file.data);

    const zipPath = join(dir, 'hasil.zip');
    const done: string[] = [];
    await writeZip(
      zipPath,
      files.map((file) => ({ path: join(dir, file.name), name: file.name })),
      { onEntryDone: (source) => void done.push(source.name) },
    );

    expect(existsSync(`${zipPath}.part`)).toBe(false);
    expect(done).toEqual(files.map((file) => file.name));
    const entries = readZip(readFileSync(zipPath));
    expect(entries.map((entry) => entry.name)).toEqual(files.map((file) => file.name));
    entries.forEach((entry, i) => {
      expect(entry.data.equals(files[i]!.data)).toBe(true);
      expect(entry.crc).toBe(crc32(files[i]!.data));
    });
  });

  it('membatalkan dan menghapus arsip setengah jadi saat dibatalkan', async () => {
    dir = mkdtempSync(join(tmpdir(), 'zipwriter-'));
    writeFileSync(join(dir, 'a.jpg'), Buffer.from('a'));
    const controller = new AbortController();
    controller.abort();
    const zipPath = join(dir, 'batal.zip');
    await expect(writeZip(zipPath, [{ path: join(dir, 'a.jpg'), name: 'a.jpg' }], { signal: controller.signal })).rejects.toThrow();
    expect(existsSync(zipPath)).toBe(false);
    expect(existsSync(`${zipPath}.part`)).toBe(false);
  });
});
