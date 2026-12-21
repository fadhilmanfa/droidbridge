import https from 'node:https';
import {
  API_PREFIX,
  DeleteResultSchema,
  DeviceInfoSchema,
  ErrorResponseSchema,
  FsEntriesResponseSchema,
  FsRootsResponseSchema,
  MediaPageSchema,
  PairResponseSchema,
  PROTOCOL_VERSION,
  type DeleteResult,
  type DeviceInfo,
  type FsEntriesResponse,
  type FsRootsResponse,
  type MediaKind,
  type MediaPage,
} from '@droidbridge/protocol';
import type { ZodType } from 'zod';
import { ApiError, DroidBridgeError, errorMessage } from './errors.js';
import {
  createPinnedAgent,
  httpsRequest,
  readResponseBuffer,
  type DevicePin,
  type RawResponse,
} from './tls.js';

export interface PairOptions {
  host: string;
  port: number;
  code: string;
  clientId: string;
  clientName: string;
}

export interface PairResult {
  token: string;
  device: DeviceInfo;
  pin: DevicePin;
}

export interface MediaQueryParams {
  kind?: MediaKind | 'all';
  cursor?: string;
  limit?: number;
  updatedAfter?: number;
}

export interface ThumbnailResult {
  bytes: Buffer;
  contentType: string;
  etag: string | null;
}

export interface ApiClientOptions {
  host: string;
  port: number;
  token: string;
  pin: DevicePin;
}

export class ApiClient {
  readonly host: string;
  readonly port: number;
  readonly token: string;
  readonly pin: DevicePin;
  readonly agent: https.Agent;

  constructor(options: ApiClientOptions) {
    this.host = options.host;
    this.port = options.port;
    this.token = options.token;
    this.pin = options.pin;
    this.agent = createPinnedAgent(options.pin);
  }

  close(): void {
    this.agent.destroy();
  }

  private authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      'X-Protocol-Version': String(PROTOCOL_VERSION),
      Accept: 'application/json',
      ...extra,
    };
  }

  async requestJson<T>(method: string, path: string, schema: ZodType<T>, body?: unknown): Promise<T> {
    const headers = this.authHeaders(
      body !== undefined ? { 'Content-Type': 'application/json' } : {},
    );
    const res = await httpsRequest({
      host: this.host,
      port: this.port,
      method,
      path: `${API_PREFIX}${path}`,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      agent: this.agent,
      pin: this.pin,
      timeoutMs: 20_000,
    });
    const buffer = await readResponseBuffer(res.stream);
    if (res.status < 200 || res.status >= 300) {
      throw parseApiError(res.status, buffer);
    }
    let json: unknown;
    try {
      json = JSON.parse(buffer.toString('utf8'));
    } catch {
      throw new DroidBridgeError('Respons perangkat bukan JSON yang valid.', 'INVALID_RESPONSE', res.status);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new DroidBridgeError(
        `Respons perangkat tidak sesuai protokol (${issue?.path.join('.') ?? '?'}: ${issue?.message ?? 'invalid'}).`,
        'INVALID_RESPONSE',
        res.status,
      );
    }
    return parsed.data;
  }

  /** Buka stream HTTP (dipakai downloader / preview). Pemanggil wajib menangani status non-2xx. */
  openStream(
    path: string,
    options: { headers?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<RawResponse> {
    return httpsRequest({
      host: this.host,
      port: this.port,
      method: 'GET',
      path: `${API_PREFIX}${path}`,
      headers: this.authHeaders({ Accept: '*/*', ...(options.headers ?? {}) }),
      agent: this.agent,
      pin: this.pin,
      timeoutMs: options.timeoutMs ?? 20_000,
      signal: options.signal,
    });
  }

  getInfo(): Promise<DeviceInfo> {
    return this.requestJson('GET', '/info', DeviceInfoSchema);
  }

  getMedia(params: MediaQueryParams = {}): Promise<MediaPage> {
    const query = new URLSearchParams();
    if (params.kind && params.kind !== 'all') query.set('kind', params.kind);
    if (params.cursor) query.set('cursor', params.cursor);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.updatedAfter !== undefined) query.set('updatedAfter', String(params.updatedAfter));
    const suffix = query.size > 0 ? `?${query.toString()}` : '';
    return this.requestJson('GET', `/media${suffix}`, MediaPageSchema);
  }

  async getThumbnail(id: string, size = 256): Promise<ThumbnailResult> {
    const res = await httpsRequest({
      host: this.host,
      port: this.port,
      method: 'GET',
      path: `${API_PREFIX}/media/${encodeURIComponent(id)}/thumbnail?size=${size}`,
      headers: this.authHeaders({ Accept: 'image/webp,image/jpeg' }),
      agent: this.agent,
      pin: this.pin,
      timeoutMs: 30_000,
    });
    if (res.status < 200 || res.status >= 300) {
      const body = await readResponseBuffer(res.stream, 1024 * 1024).catch(() => Buffer.alloc(0));
      throw parseApiError(res.status, body);
    }
    const bytes = await readResponseBuffer(res.stream, 16 * 1024 * 1024);
    const contentType = String(res.headers['content-type'] ?? 'image/jpeg').split(';')[0]?.trim() || 'image/jpeg';
    const etagRaw = res.headers.etag;
    const etag = Array.isArray(etagRaw) ? etagRaw[0] ?? null : etagRaw ?? null;
    return { bytes, contentType, etag };
  }

  getFsRoots(): Promise<FsRootsResponse> {
    return this.requestJson('GET', '/fs/roots', FsRootsResponseSchema);
  }

  getFsEntries(rootId: string, parentId?: string): Promise<FsEntriesResponse> {
    const query = new URLSearchParams({ rootId });
    if (parentId) query.set('parentId', parentId);
    return this.requestJson('GET', `/fs/entries?${query.toString()}`, FsEntriesResponseSchema);
  }

  deleteMedia(ids: string[]): Promise<DeleteResult> {
    return this.requestJson('POST', '/media/delete', DeleteResultSchema, { ids });
  }

  deleteFsEntries(rootId: string, docIds: string[]): Promise<DeleteResult> {
    return this.requestJson('POST', '/fs/delete', DeleteResultSchema, { rootId, docIds });
  }

  static async pair(options: PairOptions): Promise<PairResult> {
    const body = JSON.stringify({
      clientId: options.clientId,
      clientName: options.clientName,
      code: options.code,
    });
    const res = await httpsRequest({
      host: options.host,
      port: options.port,
      method: 'POST',
      path: `${API_PREFIX}/pair`,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Protocol-Version': String(PROTOCOL_VERSION),
      },
      body,
      allowUntrusted: true,
      timeoutMs: 15_000,
    });
    const buffer = await readResponseBuffer(res.stream);
    if (res.status < 200 || res.status >= 300) {
      throw parseApiError(res.status, buffer);
    }
    let json: unknown;
    try {
      json = JSON.parse(buffer.toString('utf8'));
    } catch {
      throw new DroidBridgeError('Respons saat menghubungkan bukan JSON yang valid.', 'INVALID_RESPONSE', res.status);
    }
    const parsed = PairResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new DroidBridgeError('Respons saat menghubungkan tidak sesuai protokol.', 'INVALID_RESPONSE', res.status);
    }
    if (!res.pin) {
      throw new DroidBridgeError('Tidak bisa membaca sertifikat perangkat untuk pinning.', 'NO_CERT');
    }
    return { token: parsed.data.token, device: parsed.data.device, pin: res.pin };
  }
}

export function parseApiError(status: number, body: Buffer): ApiError {
  let code = `HTTP_${status}`;
  let message = `Permintaan gagal (HTTP ${status})`;
  if (body.length > 0) {
    try {
      const json: unknown = JSON.parse(body.toString('utf8'));
      const parsed = ErrorResponseSchema.safeParse(json);
      if (parsed.success) {
        code = parsed.data.error.code;
        message = parsed.data.error.message;
      }
    } catch {
      // respons bukan JSON; pakai pesan default
    }
  }
  if (status === 401 && code === 'HTTP_401') {
    message = 'Token tidak valid atau sudah dicabut. Hubungkan ulang perangkat.';
  }
  return new ApiError(status, code, message);
}

export function isAuthError(err: unknown): boolean {
  return (err instanceof ApiError && err.status === 401) || (err instanceof DroidBridgeError && err.code === 'CERT_MISMATCH');
}

export function describeError(err: unknown): string {
  return errorMessage(err);
}
