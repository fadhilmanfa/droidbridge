import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { open as fsOpen } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ApiError, DroidBridgeError, isAbortError, isRetryableError, sleep } from './errors.js';
import { readResponseBuffer, type RawResponse } from './tls.js';

export interface StreamRequestOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export type OpenStream = (options: StreamRequestOptions) => Promise<RawResponse>;

export interface DownloadOptions {
  destination: string;
  openStream: OpenStream;
  signal?: AbortSignal;
  onProgress?: (bytesDone: number, totalBytes: number | null) => void;
  maxRetries?: number;
  retryDelayMs?: number;
  expectedEtag?: string | null;
  expectedSize?: number;
  /** Jumlah koneksi paralel untuk chunked Range (hanya untuk file besar). 1 = single stream. */
  parallelism?: number;
  /** Ukuran minimum file agar chunked Range dipakai. Default 16 MB. */
  chunkThresholdBytes?: number;
  /** Ukuran chunk; default dihitung dari ukuran file & parallelism (2–16 MB). */
  chunkSizeBytes?: number;
}

export interface DownloadResult {
  destination: string;
  /** Ukuran akhir file. */
  totalBytes: number;
  /** Bytes yang sudah ada di .part sebelum download ini dimulai. */
  resumedFrom: number;
  etag: string | null;
}

interface PartMeta {
  mode?: 'single' | 'chunks';
  etag: string | null;
  totalBytes: number | null;
  chunkSize?: number;
  completed?: number[];
}

const DEFAULT_CHUNK_THRESHOLD = 16 * 1024 * 1024;
const MIN_CHUNK_SIZE = 2 * 1024 * 1024;
const MAX_CHUNK_SIZE = 16 * 1024 * 1024;

class FallbackToSingleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FallbackToSingleError';
  }
}

class RestartDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RestartDownloadError';
  }
}

function readMeta(metaPath: string): PartMeta | null {
  try {
    if (!existsSync(metaPath)) return null;
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as Partial<PartMeta>;
    return {
      mode: parsed.mode === 'chunks' ? 'chunks' : 'single',
      etag: typeof parsed.etag === 'string' ? parsed.etag : null,
      totalBytes: typeof parsed.totalBytes === 'number' ? parsed.totalBytes : null,
      chunkSize: typeof parsed.chunkSize === 'number' ? parsed.chunkSize : undefined,
      completed: Array.isArray(parsed.completed)
        ? parsed.completed.filter((n): n is number => Number.isInteger(n) && n >= 0)
        : undefined,
    };
  } catch {
    return null;
  }
}

function fileSize(path: string): number {
  try {
    return existsSync(path) ? statSync(path).size : 0;
  } catch {
    return 0;
  }
}

function headerString(headers: RawResponse['headers'], name: string): string | null {
  const raw = headers[name.toLowerCase()];
  if (raw === undefined) return null;
  return Array.isArray(raw) ? raw[0] ?? null : raw;
}

export function parseContentRange(value: string | null): { start: number; end: number; total: number | null } | null {
  if (!value) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === '*' ? null : Number(match[3]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return null;
  return { start, end, total };
}

async function readErrorFromStream(stream: RawResponse['stream'], status: number): Promise<ApiError> {
  let errorBody: Buffer = Buffer.alloc(0);
  try {
    errorBody = await readResponseBuffer(stream, 64 * 1024);
  } catch {
    // abaikan
  }
  let code = `HTTP_${status}`;
  let message = `Download gagal (HTTP ${status})`;
  try {
    const parsed = JSON.parse(errorBody.toString('utf8')) as { error?: { code?: string; message?: string } };
    if (parsed.error?.code) code = parsed.error.code;
    if (parsed.error?.message) message = parsed.error.message;
  } catch {
    // bukan JSON
  }
  return new ApiError(status, code, message);
}

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

// ===========================================================================
// Single-stream downloader (dengan resume Range + If-Range)
// ===========================================================================
async function downloadSingle(options: DownloadOptions): Promise<DownloadResult> {
  const { destination, openStream, signal } = options;
  const partPath = `${destination}.part`;
  const metaPath = `${partPath}.meta.json`;
  mkdirSync(dirname(destination), { recursive: true });

  let savedMeta = readMeta(metaPath);
  if (savedMeta?.mode === 'chunks') {
    rmSync(partPath, { force: true });
    rmSync(metaPath, { force: true });
    savedMeta = null;
  }
  let activeEtag: string | null = savedMeta?.etag ?? options.expectedEtag ?? null;
  let expectedTotal: number | null = options.expectedSize ?? savedMeta?.totalBytes ?? null;

  if (fileSize(partPath) > 0 && !activeEtag) {
    rmSync(partPath, { force: true });
    rmSync(metaPath, { force: true });
  }
  const resumedFromAtStart = fileSize(partPath);
  const maxRetries = options.maxRetries ?? 3;
  const retryDelayMs = Math.max(50, options.retryDelayMs ?? 500);

  const attemptOnce = async (): Promise<DownloadResult> => {
    for (;;) {
      const partSize = fileSize(partPath);
      const resuming = partSize > 0 && Boolean(activeEtag);
      const headers: Record<string, string> = {};
      if (resuming) {
        headers['Range'] = `bytes=${partSize}-`;
        headers['If-Range'] = activeEtag as string;
      }

      const res = await openStream({ headers, signal });

      let append = false;
      let writeOffset = 0;
      let total: number | null = null;
      let etag: string | null = activeEtag;

      if (res.status === 200) {
        append = false;
        writeOffset = 0;
        etag = headerString(res.headers, 'etag') ?? null;
        const lenHeader = headerString(res.headers, 'content-length');
        const len = Number(lenHeader);
        total = lenHeader !== null && Number.isFinite(len) ? len : expectedTotal ?? null;
      } else if (res.status === 206) {
        const range = parseContentRange(headerString(res.headers, 'content-range'));
        const responseEtag = headerString(res.headers, 'etag');
        const etagMatches = !responseEtag || !activeEtag || responseEtag.trim() === activeEtag.trim();
        if (!range || range.start !== partSize || !etagMatches) {
          res.stream.resume();
          rmSync(partPath, { force: true });
          rmSync(metaPath, { force: true });
          activeEtag = null;
          expectedTotal = options.expectedSize ?? null;
          continue;
        }
        append = true;
        writeOffset = partSize;
        etag = responseEtag ?? activeEtag;
        total = range.total ?? expectedTotal ?? null;
      } else if (res.status === 416) {
        res.stream.resume();
        rmSync(partPath, { force: true });
        rmSync(metaPath, { force: true });
        activeEtag = null;
        expectedTotal = options.expectedSize ?? null;
        continue;
      } else {
        throw await readErrorFromStream(res.stream, res.status);
      }

      activeEtag = etag;
      expectedTotal = total;
      writeFileSync(
        metaPath,
        JSON.stringify({ mode: 'single', etag: activeEtag, totalBytes: total } satisfies PartMeta),
        'utf8',
      );

      let written = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          written += chunk.length;
          options.onProgress?.(writeOffset + written, total);
          callback(null, chunk);
        },
      });

      await pipeline(res.stream, counter, createWriteStream(partPath, { flags: append ? 'a' : 'w' }), { signal });

      const finalSize = fileSize(partPath);
      if (total !== null && finalSize !== total) {
        throw new DroidBridgeError(`Transfer tidak lengkap (${finalSize} dari ${total} byte).`, 'ECONNRESET');
      }
      if (total === null) expectedTotal = finalSize;

      if (existsSync(destination)) rmSync(destination, { force: true });
      renameSync(partPath, destination);
      rmSync(metaPath, { force: true });

      return { destination, totalBytes: finalSize, resumedFrom: resumedFromAtStart, etag: activeEtag };
    }
  };

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (signal?.aborted) throw abortError();
    try {
      return await attemptOnce();
    } catch (err) {
      if (signal?.aborted || isAbortError(err, signal)) throw abortError();
      lastError = err;
      const meta = readMeta(metaPath);
      if (meta?.etag) activeEtag = meta.etag;
      if (attempt >= maxRetries || !isRetryableError(err)) break;
      try {
        await sleep(retryDelayMs * (attempt + 1), signal);
      } catch {
        throw abortError();
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Download gagal');
}

// ===========================================================================
// Parallel chunked Range downloader (file besar, mis. video di USB 3)
// ===========================================================================
function defaultChunkSize(totalBytes: number, parallelism: number): number {
  const target = Math.ceil(totalBytes / (Math.max(1, parallelism) * 2));
  return Math.min(MAX_CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, target));
}

async function downloadParallel(
  options: DownloadOptions,
  parallelism: number,
  chunkSizeOption: number | undefined,
): Promise<DownloadResult> {
  const { destination, openStream, signal } = options;
  const totalBytes = options.expectedSize as number;
  const partPath = `${destination}.part`;
  const metaPath = `${partPath}.meta.json`;
  mkdirSync(dirname(destination), { recursive: true });
  const chunkSize = Math.max(256 * 1024, chunkSizeOption ?? defaultChunkSize(totalBytes, parallelism));
  const chunkCount = Math.ceil(totalBytes / chunkSize);
  const maxRetries = options.maxRetries ?? 3;
  const retryDelayMs = Math.max(50, options.retryDelayMs ?? 500);
  const expectedEtag = options.expectedEtag ?? null;
  const resumedFromAtStart = (() => {
    const meta = readMeta(metaPath);
    return meta?.mode === 'chunks' && meta.totalBytes === totalBytes && meta.chunkSize === chunkSize
      ? fileSize(partPath)
      : 0;
  })();

  const chunkBounds = (index: number): { start: number; end: number; length: number } => {
    const start = index * chunkSize;
    const endExclusive = Math.min(totalBytes, start + chunkSize);
    return { start, end: endExclusive - 1, length: endExclusive - start };
  };

  /** Siapkan/muat state chunk dari disk. Return null jika harus mulai dari awal. */
  const loadOrInitState = async (): Promise<{ completed: Set<number>; etag: string | null }> => {
    const meta = readMeta(metaPath);
    const reusable =
      meta?.mode === 'chunks' &&
      meta.totalBytes === totalBytes &&
      meta.chunkSize === chunkSize &&
      fileSize(partPath) === totalBytes &&
      (!expectedEtag || !meta.etag || meta.etag === expectedEtag);
    if (reusable && meta?.completed) {
      const completed = new Set(meta.completed.filter((i) => i >= 0 && i < chunkCount));
      return { completed, etag: meta.etag ?? expectedEtag };
    }
    rmSync(partPath, { force: true });
    rmSync(metaPath, { force: true });
    const handle = await fsOpen(partPath, 'w');
    try {
      await handle.truncate(totalBytes);
    } finally {
      await handle.close();
    }
    const etag = expectedEtag;
    writeFileSync(
      metaPath,
      JSON.stringify({ mode: 'chunks', etag, totalBytes, chunkSize, completed: [] } satisfies PartMeta),
      'utf8',
    );
    return { completed: new Set<number>(), etag };
  };

  let lastError: unknown;
  for (let outerAttempt = 0; outerAttempt <= maxRetries; outerAttempt += 1) {
    if (signal?.aborted) throw abortError();
    try {
      const state = await loadOrInitState();
      let activeEtag: string | null = state.etag;
      const completed = state.completed;
      let completedBytes = 0;
      for (const index of completed) completedBytes += chunkBounds(index).length;
      const activeReceived = new Map<number, number>();
      let metaDirty = false;
      let lastMetaWrite = 0;

      const reportProgress = () => {
        let active = 0;
        for (const value of activeReceived.values()) active += value;
        const done = Math.min(totalBytes, completedBytes + active);
        options.onProgress?.(done, totalBytes);
      };

      const persistMeta = (force = false) => {
        const now = Date.now();
        if (!force && now - lastMetaWrite < 400) {
          metaDirty = true;
          return;
        }
        lastMetaWrite = now;
        metaDirty = false;
        writeFileSync(
          metaPath,
          JSON.stringify({
            mode: 'chunks',
            etag: activeEtag,
            totalBytes,
            chunkSize,
            completed: [...completed].sort((a, b) => a - b),
          } satisfies PartMeta),
          'utf8',
        );
      };

      const missing: number[] = [];
      for (let i = 0; i < chunkCount; i += 1) if (!completed.has(i)) missing.push(i);
      if (missing.length === 0) {
        // Sudah lengkap dari sesi sebelumnya.
      }

      const localController = new AbortController();
      const onOuterAbort = () => localController.abort();
      if (signal?.aborted) localController.abort();
      signal?.addEventListener('abort', onOuterAbort, { once: true });

      const fetchChunk = async (index: number): Promise<void> => {
        const { start, end, length } = chunkBounds(index);
        let lastChunkError: unknown;
        for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
          if (localController.signal.aborted) throw abortError();
          activeReceived.set(index, 0);
          reportProgress();
          try {
            const headers: Record<string, string> = { Range: `bytes=${start}-${end}` };
            if (activeEtag) headers['If-Range'] = activeEtag;
            const res = await openStream({ headers, signal: localController.signal });

            if (res.status === 200) {
              res.stream.resume();
              throw new FallbackToSingleError('Server mengabaikan Range');
            }
            if (res.status !== 206) {
              throw await readErrorFromStream(res.stream, res.status);
            }
            const range = parseContentRange(headerString(res.headers, 'content-range'));
            if (!range || range.start !== start || range.end !== end || (range.total !== null && range.total !== totalBytes)) {
              res.stream.resume();
              throw new FallbackToSingleError('Content-Range tidak sesuai permintaan');
            }
            const responseEtag = headerString(res.headers, 'etag');
            if (responseEtag) {
              if (activeEtag && responseEtag.trim() !== activeEtag.trim()) {
                res.stream.resume();
                throw new RestartDownloadError('ETag file berubah saat transfer');
              }
              if (!activeEtag) {
                activeEtag = responseEtag;
                metaDirty = true;
              }
            }

            const handle = await fsOpen(partPath, 'r+');
            let position = start;
            let received = 0;
            try {
              for await (const rawChunk of res.stream) {
                if (localController.signal.aborted) throw abortError();
                const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as Uint8Array);
                if (buf.length === 0) continue;
                if (received + buf.length > length) {
                  throw new FallbackToSingleError('Server mengirim data melebihi ukuran chunk');
                }
                await handle.write(buf, 0, buf.length, position);
                position += buf.length;
                received += buf.length;
                activeReceived.set(index, received);
                reportProgress();
              }
            } finally {
              await handle.close();
            }
            if (received !== length) {
              throw new DroidBridgeError(`Chunk ${index} tidak lengkap (${received}/${length} byte)`, 'ECONNRESET');
            }
            activeReceived.delete(index);
            completed.add(index);
            completedBytes += length;
            activeEtag = responseEtag ?? activeEtag;
            persistMeta(true);
            reportProgress();
            return;
          } catch (err) {
            activeReceived.delete(index);
            if (
              localController.signal.aborted ||
              signal?.aborted ||
              err instanceof FallbackToSingleError ||
              err instanceof RestartDownloadError ||
              err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)
            ) {
              throw err;
            }
            lastChunkError = err;
            if (attempt >= maxRetries || !isRetryableError(err)) throw err;
            try {
              await sleep(retryDelayMs * (attempt + 1), localController.signal);
            } catch {
              throw abortError();
            }
          }
        }
        throw lastChunkError instanceof Error ? lastChunkError : new Error('Download chunk gagal');
      };

      let nextIndex = 0;
      let firstError: unknown = null;
      const workerCount = Math.max(1, Math.min(parallelism, missing.length));
      const workers = Array.from({ length: workerCount }, async () => {
        for (;;) {
          if (localController.signal.aborted) {
            if (firstError === null) firstError = abortError();
            return;
          }
          const current = nextIndex;
          nextIndex += 1;
          if (current >= missing.length) return;
          try {
            await fetchChunk(missing[current] as number);
          } catch (err) {
            if (firstError === null) firstError = err;
            localController.abort();
            return;
          }
        }
      });
      await Promise.all(workers);
      signal?.removeEventListener('abort', onOuterAbort);

      if (firstError !== null) {
        if (metaDirty) persistMeta(true);
        throw firstError;
      }
      if (metaDirty) persistMeta(true);

      // Semua chunk selesai → verifikasi lalu rename atomik.
      const finalSize = fileSize(partPath);
      if (finalSize !== totalBytes || completed.size !== chunkCount) {
        throw new DroidBridgeError('File hasil gabungan chunk tidak lengkap.', 'ECONNRESET');
      }
      if (existsSync(destination)) rmSync(destination, { force: true });
      renameSync(partPath, destination);
      rmSync(metaPath, { force: true });
      return { destination, totalBytes, resumedFrom: resumedFromAtStart, etag: activeEtag };
    } catch (err) {
      if (signal?.aborted || isAbortError(err, signal)) throw abortError();
      if (err instanceof FallbackToSingleError) {
        rmSync(partPath, { force: true });
        rmSync(metaPath, { force: true });
        return downloadSingle({ ...options, parallelism: 1 });
      }
      if (err instanceof RestartDownloadError) {
        rmSync(partPath, { force: true });
        rmSync(metaPath, { force: true });
        lastError = err;
        if (outerAttempt >= maxRetries) break;
        continue;
      }
      lastError = err;
      if (outerAttempt >= maxRetries || !isRetryableError(err)) break;
      try {
        await sleep(retryDelayMs * (outerAttempt + 1), signal);
      } catch {
        throw abortError();
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Download paralel gagal');
}

/**
 * Download dengan pemilihan otomatis:
 * - File besar (≥ chunkThresholdBytes) + parallelism > 1 → chunked Range paralel (resume per chunk).
 * - Selain itu → single stream dengan resume Range + If-Range.
 */
export async function downloadToFile(options: DownloadOptions): Promise<DownloadResult> {
  const parallelism = Math.max(1, Math.floor(options.parallelism ?? 1));
  const threshold = options.chunkThresholdBytes ?? DEFAULT_CHUNK_THRESHOLD;
  const size = options.expectedSize ?? 0;
  if (parallelism > 1 && size >= threshold) {
    return downloadParallel(options, parallelism, options.chunkSizeBytes);
  }
  return downloadSingle(options);
}
