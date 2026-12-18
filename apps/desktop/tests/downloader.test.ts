import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadToFile, type DownloadOptions } from '../src/main/downloader.js';
import { httpsRequest, type DevicePin } from '../src/main/tls.js';
import { makePatternBuffer, makeTestCert, startRangeServer, type RangeServerHandle, type TestCert } from './helpers.js';

let cert: TestCert;
let otherCert: TestCert;

beforeAll(async () => {
  cert = await makeTestCert('DroidBridge Test A');
  otherCert = await makeTestCert('DroidBridge Test B');
}, 30_000);

function openStreamFor(port: number, pin: DevicePin): DownloadOptions['openStream'] {
  return (opts) =>
    httpsRequest({
      host: '127.0.0.1',
      port,
      method: 'GET',
      path: '/api/v1/media/1/content',
      headers: { Accept: '*/*', ...(opts.headers ?? {}) },
      pin,
      timeoutMs: 10_000,
      signal: opts.signal,
    });
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'db-download-'));
}

describe('TLS pinning', () => {
  it('menerima sertifikat yang cocok dan menolak sertifikat berbeda', async () => {
    const server = await startRangeServer(cert, { data: Buffer.from('hello') });
    try {
      const ok = await httpsRequest({
        host: '127.0.0.1',
        port: server.port,
        path: '/api/v1/handshake',
        pin: cert.pin,
      });
      expect(ok.status).toBe(200);
      ok.stream.resume();

      await expect(
        httpsRequest({
          host: '127.0.0.1',
          port: server.port,
          path: '/api/v1/handshake',
          pin: otherCert.pin,
        }),
      ).rejects.toThrow(/sertifikat|fingerprint|self-signed|altnames/i);
    } finally {
      await server.close();
    }
  });
});

describe('single-stream downloader', () => {
  it('mengunduh file, menulis .part → file final, dan menghapus meta', async () => {
    const data = makePatternBuffer(256 * 1024);
    const server = await startRangeServer(cert, { data });
    const dir = tempDir();
    const destination = join(dir, 'file.bin');
    const progress: number[] = [];
    try {
      const result = await downloadToFile({
        destination,
        openStream: openStreamFor(server.port, cert.pin),
        onProgress: (done, total) => {
          progress.push(done);
          expect(total).toBe(data.length);
        },
      });
      expect(result.totalBytes).toBe(data.length);
      expect(result.etag).toBe('"test-etag-1"');
      expect(result.resumedFrom).toBe(0);
      expect(readFileSync(destination).equals(data)).toBe(true);
      expect(existsSync(`${destination}.part`)).toBe(false);
      expect(existsSync(`${destination}.part.meta.json`)).toBe(false);
      expect(progress[progress.length - 1]).toBe(data.length);
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resume dari .part + Range/If-Range setelah koneksi putus', async () => {
    const data = makePatternBuffer(400 * 1024);
    const server = await startRangeServer(cert, { data, dropOnceAfterBytes: 120 * 1024 });
    const dir = tempDir();
    const destination = join(dir, 'resume.bin');
    const openStream = openStreamFor(server.port, cert.pin);
    try {
      // Percobaan pertama tanpa retry → putus di tengah, .part + meta tersimpan.
      await expect(
        downloadToFile({ destination, openStream, maxRetries: 0 }),
      ).rejects.toThrow();
      expect(existsSync(destination)).toBe(false);
      expect(existsSync(`${destination}.part`)).toBe(true);
      const partialSize = statSync(`${destination}.part`).size;
      expect(partialSize).toBeGreaterThan(0);
      expect(partialSize).toBeLessThan(data.length);

      // Percobaan kedua → server melihat Range mulai dari partialSize dan mengirim 206.
      const rangesBefore = server.stats.ranges.length;
      const result = await downloadToFile({ destination, openStream, maxRetries: 1 });
      expect(result.resumedFrom).toBe(partialSize);
      expect(result.totalBytes).toBe(data.length);
      expect(readFileSync(destination).equals(data)).toBe(true);
      expect(server.stats.ranges.length).toBeGreaterThan(rangesBefore);
      expect(server.stats.ranges[server.stats.ranges.length - 1]?.start).toBe(partialSize);
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('parallel chunked Range downloader', () => {
  let server: RangeServerHandle | null = null;
  afterAll(async () => {
    if (server) await server.close();
  });

  it('mengunduh file besar dengan beberapa koneksi paralel dan hasil byte-exact', async () => {
    const data = makePatternBuffer(5 * 1024 * 1024);
    server = await startRangeServer(cert, { data, failRangeStartOnce: 2 * 1024 * 1024 });
    const dir = tempDir();
    const destination = join(dir, 'big.bin');
    let lastProgress = 0;
    try {
      const result = await downloadToFile({
        destination,
        openStream: openStreamFor(server.port, cert.pin),
        expectedSize: data.length,
        parallelism: 4,
        chunkThresholdBytes: 1024 * 1024,
        chunkSizeBytes: 512 * 1024,
        maxRetries: 2,
        retryDelayMs: 50,
        onProgress: (done) => {
          lastProgress = done;
        },
      });
      expect(result.totalBytes).toBe(data.length);
      expect(result.etag).toBe('"test-etag-1"');
      expect(readFileSync(destination).equals(data)).toBe(true);
      expect(lastProgress).toBe(data.length);
      // 10 chunk (5MB / 512KB); satu chunk sempat gagal 500 lalu di-retry.
      expect(server.stats.rangeRequests).toBeGreaterThanOrEqual(11);
      expect(server.stats.maxConcurrent).toBeGreaterThan(1);
      expect(existsSync(`${destination}.part`)).toBe(false);
      expect(existsSync(`${destination}.part.meta.json`)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fallback ke single stream jika server mengabaikan Range (200)', async () => {
    const data = makePatternBuffer(2 * 1024 * 1024);
    const fallbackServer = await startRangeServer(cert, { data, ignoreRange: true });
    const dir = tempDir();
    const destination = join(dir, 'fallback.bin');
    try {
      const result = await downloadToFile({
        destination,
        openStream: openStreamFor(fallbackServer.port, cert.pin),
        expectedSize: data.length,
        parallelism: 4,
        chunkThresholdBytes: 512 * 1024,
        chunkSizeBytes: 512 * 1024,
        maxRetries: 1,
        retryDelayMs: 50,
      });
      expect(result.totalBytes).toBe(data.length);
      expect(readFileSync(destination).equals(data)).toBe(true);
      expect(fallbackServer.stats.rangeRequests).toBe(0);
    } finally {
      await fallbackServer.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('mengabaikan meta chunk yang tidak cocok (ukuran berubah)', async () => {
    const data = makePatternBuffer(1536 * 1024);
    const other = await startRangeServer(cert, { data, etag: '"other"' });
    const dir = tempDir();
    const destination = join(dir, 'remeta.bin');
    try {
      await downloadToFile({
        destination,
        openStream: openStreamFor(other.port, cert.pin),
        expectedEtag: '"other"',
        expectedSize: data.length,
        parallelism: 2,
        chunkThresholdBytes: 512 * 1024,
        chunkSizeBytes: 512 * 1024,
      });
      expect(readFileSync(destination).equals(data)).toBe(true);
    } finally {
      await other.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
