import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { ApiError, errorMessage } from './errors.js';
import type { AppDatabase } from './db.js';
import type { DeviceManager } from './deviceManager.js';
import { isSafeCacheKey, mimeFromFileName, resolveWithin, sanitizeSegment } from './pathUtils.js';

const THUMB_SIZES = new Set([128, 256, 512]);

function errorResponse(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export function parseRangeHeader(
  header: string | null,
  size: number,
): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (!startRaw && !endRaw) return 'invalid';

  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }
  const start = Number(startRaw);
  if (!Number.isFinite(start) || start < 0 || start >= size) return 'invalid';
  const end = endRaw === '' ? size - 1 : Math.min(size - 1, Number(endRaw));
  if (!Number.isFinite(end) || end < start) return 'invalid';
  return { start, end };
}

export class MediaCache {
  private readonly db: AppDatabase;
  private readonly devices: DeviceManager;

  constructor(db: AppDatabase, devices: DeviceManager) {
    this.db = db;
    this.devices = devices;
  }

  readonly handleRequest = async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url);
      if (url.hostname === 'thumb') return await this.handleThumb(url);
      if (url.hostname === 'file') return await this.handleFile(request, url);
      return errorResponse(404, 'NOT_FOUND', 'Resource tidak dikenal');
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return new Response(null, { status: 404 });
      }
      return errorResponse(502, 'MEDIA_CACHE_ERROR', errorMessage(err));
    }
  };

  private async handleThumb(url: URL): Promise<Response> {
    const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (segments.length !== 2) return new Response(null, { status: 404 });
    const [deviceId, mediaId] = segments as [string, string];
    if (!isSafeCacheKey(deviceId) || !isSafeCacheKey(mediaId)) return new Response(null, { status: 404 });

    const requested = Number(url.searchParams.get('size') ?? 256);
    const size = THUMB_SIZES.has(requested) ? requested : 256;

    const item = this.db.getMediaById(deviceId, mediaId);
    if (!item) return new Response(null, { status: 404 });

    const cacheDir = resolveWithin(this.devices.thumbDir, deviceId);
    mkdirSync(cacheDir, { recursive: true });
    const keyBase = `${sanitizeSegment(mediaId)}_${item.dateModified}_${size}`;
    const dataPath = resolveWithin(cacheDir, `${keyBase}.bin`);
    const metaPath = resolveWithin(cacheDir, `${keyBase}.json`);

    if (existsSync(dataPath)) {
      const data = readFileSync(dataPath);
      let contentType = 'image/jpeg';
      try {
        const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as { contentType?: string };
        if (meta.contentType) contentType = meta.contentType;
      } catch {
        // pakai default
      }
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    const client = this.devices.getClient(deviceId);
    const result = await client.getThumbnail(mediaId, size);
    const tmpPath = `${dataPath}.tmp-${process.pid}`;
    writeFileSync(tmpPath, result.bytes);
    renameSync(tmpPath, dataPath);
    writeFileSync(metaPath, JSON.stringify({ contentType: result.contentType, etag: result.etag }), 'utf8');

    return new Response(new Uint8Array(result.bytes), {
      status: 200,
      headers: {
        'Content-Type': result.contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  }

  private async handleFile(request: Request, url: URL): Promise<Response> {
    const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (segments.length !== 2) return errorResponse(404, 'NOT_FOUND', 'File tidak ditemukan');
    const [deviceId, fileName] = segments as [string, string];
    if (!isSafeCacheKey(deviceId) || !isSafeCacheKey(fileName)) {
      return errorResponse(404, 'NOT_FOUND', 'File tidak ditemukan');
    }
    const filePath = resolveWithin(this.devices.previewDir, deviceId, fileName);
    if (!existsSync(filePath)) return errorResponse(404, 'NOT_FOUND', 'File preview belum tersedia');

    const stats = statSync(filePath);
    const total = stats.size;
    const contentType = mimeFromFileName(fileName);
    const range = parseRangeHeader(request.headers.get('range'), total);
    const baseHeaders: Record<string, string> = {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
    };

    if (range === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'Content-Range': `bytes */${total}` },
      });
    }

    const isHead = request.method === 'HEAD';
    if (range) {
      const chunkLength = range.end - range.start + 1;
      const headers = {
        ...baseHeaders,
        'Content-Length': String(chunkLength),
        'Content-Range': `bytes ${range.start}-${range.end}/${total}`,
      };
      if (isHead) return new Response(null, { status: 206, headers });
      const nodeStream = createReadStream(filePath, { start: range.start, end: range.end });
      return new Response(Readable.toWeb(nodeStream) as never, { status: 206, headers });
    }

    const headers = { ...baseHeaders, 'Content-Length': String(total) };
    if (isHead) return new Response(null, { status: 200, headers });
    const nodeStream = createReadStream(filePath);
    return new Response(Readable.toWeb(nodeStream) as never, { status: 200, headers });
  }

  /** Path absolut thumbnail cache (untuk test/diagnostik). */
  thumbPath(deviceId: string, mediaId: string, dateModified: number, size: number): string {
    return join(this.devices.thumbDir, sanitizeSegment(deviceId), `${sanitizeSegment(mediaId)}_${dateModified}_${size}.bin`);
  }
}
