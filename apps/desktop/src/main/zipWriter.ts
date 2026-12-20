import { createReadStream } from 'node:fs';
import { open, rename, rm, stat } from 'node:fs/promises';
import { crc32 } from 'node:zlib';

/**
 * Penulis ZIP sederhana tanpa kompresi (metode "stored").
 *
 * Foto & video sudah terkompresi, jadi deflate hampir tidak mengecilkan ukuran tetapi
 * memakan CPU. Format ZIP64 dipakai otomatis bila ukuran/offset melewati batas 4 GB atau
 * jumlah entri melewati 65.535, sehingga arsip besar tetap bisa dibuka Windows Explorer.
 */

export interface ZipSource {
  /** Path file di disk. */
  path: string;
  /** Nama di dalam arsip (boleh UTF-8). */
  name: string;
}

export interface WriteZipOptions {
  signal?: AbortSignal;
  /** Dipanggil setelah satu entri selesai ditulis (mis. untuk menghapus file sumber). */
  onEntryDone?: (source: ZipSource, index: number) => void | Promise<void>;
}

interface CentralEntry {
  name: Buffer;
  crc: number;
  size: number;
  offset: number;
  dosTime: number;
  dosDate: number;
}

const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;
const FLAG_UTF8 = 0x0800;
const VERSION_ZIP64 = 45;
const VERSION_DEFAULT = 20;

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function toDos(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  return {
    dosTime: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    dosDate: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function writeU64(buf: Buffer, value: number, offset: number): void {
  buf.writeBigUInt64LE(BigInt(value), offset);
}

async function fileCrc(path: string, signal?: AbortSignal): Promise<number> {
  let crc = 0;
  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
    if (signal?.aborted) throw abortError();
    crc = crc32(chunk as Buffer, crc);
  }
  return crc;
}

export async function writeZip(destination: string, sources: ZipSource[], options: WriteZipOptions = {}): Promise<void> {
  const { signal } = options;
  const partPath = `${destination}.part`;
  const handle = await open(partPath, 'w');
  let position = 0;
  const write = async (data: Buffer) => {
    let written = 0;
    while (written < data.length) {
      const res = await handle.write(data, written, data.length - written, position);
      written += res.bytesWritten;
      position += res.bytesWritten;
    }
  };

  try {
    const entries: CentralEntry[] = [];
    for (const [index, source] of sources.entries()) {
      if (signal?.aborted) throw abortError();
      const info = await stat(source.path);
      const size = info.size;
      const crc = await fileCrc(source.path, signal);
      const { dosTime, dosDate } = toDos(info.mtime);
      const name = Buffer.from(source.name.replace(/\\/g, '/'), 'utf8');
      const offset = position;
      const zip64 = size >= U32_MAX;

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(zip64 ? VERSION_ZIP64 : VERSION_DEFAULT, 4);
      local.writeUInt16LE(FLAG_UTF8, 6);
      local.writeUInt16LE(0, 8); // stored
      local.writeUInt16LE(dosTime, 10);
      local.writeUInt16LE(dosDate, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(zip64 ? U32_MAX : size, 18);
      local.writeUInt32LE(zip64 ? U32_MAX : size, 22);
      local.writeUInt16LE(name.length, 26);
      let extra = Buffer.alloc(0);
      if (zip64) {
        extra = Buffer.alloc(20);
        extra.writeUInt16LE(0x0001, 0);
        extra.writeUInt16LE(16, 2);
        writeU64(extra, size, 4);
        writeU64(extra, size, 12);
      }
      local.writeUInt16LE(extra.length, 28);
      await write(Buffer.concat([local, name, extra]));

      let copied = 0;
      for await (const chunk of createReadStream(source.path, { highWaterMark: 1024 * 1024 })) {
        if (signal?.aborted) throw abortError();
        await write(chunk as Buffer);
        copied += (chunk as Buffer).length;
      }
      if (copied !== size) throw new Error(`Ukuran ${source.name} berubah saat dibuat ZIP.`);

      entries.push({ name, crc, size, offset, dosTime, dosDate });
      await options.onEntryDone?.(source, index);
    }

    const cdOffset = position;
    for (const entry of entries) {
      const zip64 = entry.size >= U32_MAX || entry.offset >= U32_MAX;
      let extra = Buffer.alloc(0);
      if (zip64) {
        extra = Buffer.alloc(28);
        extra.writeUInt16LE(0x0001, 0);
        extra.writeUInt16LE(24, 2);
        writeU64(extra, entry.size, 4);
        writeU64(extra, entry.size, 12);
        writeU64(extra, entry.offset, 20);
      }
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0);
      header.writeUInt16LE(VERSION_ZIP64, 4);
      header.writeUInt16LE(zip64 ? VERSION_ZIP64 : VERSION_DEFAULT, 6);
      header.writeUInt16LE(FLAG_UTF8, 8);
      header.writeUInt16LE(0, 10);
      header.writeUInt16LE(entry.dosTime, 12);
      header.writeUInt16LE(entry.dosDate, 14);
      header.writeUInt32LE(entry.crc, 16);
      header.writeUInt32LE(zip64 ? U32_MAX : entry.size, 20);
      header.writeUInt32LE(zip64 ? U32_MAX : entry.size, 24);
      header.writeUInt16LE(entry.name.length, 28);
      header.writeUInt16LE(extra.length, 30);
      header.writeUInt16LE(0, 32); // comment
      header.writeUInt16LE(0, 34); // disk
      header.writeUInt16LE(0, 36); // internal attr
      header.writeUInt32LE(0, 38); // external attr
      header.writeUInt32LE(zip64 ? U32_MAX : entry.offset, 42);
      await write(Buffer.concat([header, entry.name, extra]));
    }
    const cdSize = position - cdOffset;

    const needZip64End = entries.length >= U16_MAX || cdOffset >= U32_MAX || cdSize >= U32_MAX;
    if (needZip64End) {
      const zip64EndOffset = position;
      const record = Buffer.alloc(56);
      record.writeUInt32LE(0x06064b50, 0);
      writeU64(record, 44, 4);
      record.writeUInt16LE(VERSION_ZIP64, 12);
      record.writeUInt16LE(VERSION_ZIP64, 14);
      record.writeUInt32LE(0, 16);
      record.writeUInt32LE(0, 20);
      writeU64(record, entries.length, 24);
      writeU64(record, entries.length, 32);
      writeU64(record, cdSize, 40);
      writeU64(record, cdOffset, 48);
      const locator = Buffer.alloc(20);
      locator.writeUInt32LE(0x07064b50, 0);
      locator.writeUInt32LE(0, 4);
      writeU64(locator, zip64EndOffset, 8);
      locator.writeUInt32LE(1, 16);
      await write(Buffer.concat([record, locator]));
    }

    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(needZip64End ? U16_MAX : entries.length, 8);
    end.writeUInt16LE(needZip64End ? U16_MAX : entries.length, 10);
    end.writeUInt32LE(needZip64End ? U32_MAX : cdSize, 12);
    end.writeUInt32LE(needZip64End ? U32_MAX : cdOffset, 16);
    end.writeUInt16LE(0, 20);
    await write(end);

    await handle.close();
    await rename(partPath, destination);
  } catch (err) {
    await handle.close().catch(() => undefined);
    await rm(partPath, { force: true }).catch(() => undefined);
    throw err;
  }
}
