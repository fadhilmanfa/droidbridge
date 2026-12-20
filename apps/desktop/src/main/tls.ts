import { createHash } from 'node:crypto';
import https from 'node:https';
import type { ClientRequestArgs, IncomingHttpHeaders, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import tls, { type TLSSocket } from 'node:tls';
import { DroidBridgeError, errorCode, errorMessage } from './errors.js';

export interface DevicePin {
  certPem: string;
  fingerprint: string;
}

export interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  stream: IncomingMessage;
  /** Hanya terisi jika request TLS berhasil membaca sertifikat peer. */
  pin?: DevicePin;
}

export interface HttpsRequestOptions {
  host: string;
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
  agent?: https.Agent;
  pin?: DevicePin;
  /** Hanya untuk pairing awal: terima sertifikat yang belum di-pin lalu pin hasilnya. */
  allowUntrusted?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export function normalizeFingerprint(fingerprint: string): string {
  return fingerprint.replace(/:/g, '').trim().toLowerCase();
}

export function certToPem(raw: Buffer): string {
  const base64 = raw.toString('base64');
  const lines = base64.match(/.{1,64}/g) ?? [base64];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

export function fingerprintOfRawCert(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function fingerprintOfPem(certPem: string): string {
  const body = certPem
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '');
  return fingerprintOfRawCert(Buffer.from(body, 'base64'));
}

export function formatFingerprintForDisplay(fingerprint: string): string {
  const normalized = normalizeFingerprint(fingerprint);
  return normalized.match(/.{1,4}/g)?.join(' ').toUpperCase() ?? normalized.toUpperCase();
}

/**
 * Agent HTTPS yang mem-pin sertifikat HP lewat sidik SHA-256-nya.
 *
 * Verifikasi rantai bawaan (`ca`) tidak dipakai: BoringSSL di Electron menolak sertifikat
 * self-signed non-CA sebagai trust anchor ("unable to verify the first certificate"), padahal
 * sertifikatnya cocok. Sidik dicek tepat setelah handshake, sebelum socket diserahkan ke request,
 * jadi token tidak pernah terkirim ke server yang sertifikatnya berbeda.
 */
class PinnedAgent extends https.Agent {
  private readonly expected: string;

  constructor(pin: DevicePin, options: https.AgentOptions) {
    super({ ...options, maxCachedSessions: 0 });
    this.expected = normalizeFingerprint(pin.fingerprint);
  }

  override createConnection(
    options: ClientRequestArgs,
    oncreate?: (err: Error | null, socket: Duplex) => void,
  ): Duplex {
    const socket = tls.connect({
      ...(options as tls.ConnectionOptions),
      rejectUnauthorized: false,
      ca: undefined,
      session: undefined,
      checkServerIdentity: () => undefined,
    });
    let done = false;
    const finish = (err: Error | null) => {
      if (done) return;
      done = true;
      oncreate?.(err, socket);
    };
    socket.once('secureConnect', () => {
      const raw = socket.getPeerCertificate(true)?.raw;
      const actual = raw ? fingerprintOfRawCert(raw) : '';
      if (actual !== this.expected) {
        socket.destroy();
        finish(new DroidBridgeError('Sertifikat HP berubah. Sambungkan ulang HP ini.', 'CERT_MISMATCH'));
        return;
      }
      finish(null);
    });
    socket.once('error', (err) => finish(err));
    // Socket diserahkan lewat `oncreate` setelah sidik terverifikasi.
    return undefined as unknown as Duplex;
  }
}

/** Agent HTTPS keep-alive yang mem-pin sertifikat self-signed perangkat. */
export function createPinnedAgent(pin: DevicePin, keepAlive = true): https.Agent {
  return new PinnedAgent(pin, {
    keepAlive,
    keepAliveMsecs: 15_000,
    maxSockets: 16,
    maxFreeSockets: 8,
  });
}

const TLS_VERIFY_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_SIGNATURE_FAILURE',
  'CERT_UNTRUSTED',
]);

function wrapNetworkError(err: unknown, signal?: AbortSignal): Error {
  if (err instanceof DroidBridgeError) return err;
  const name = (err as { name?: string } | null)?.name;
  if (signal?.aborted || name === 'AbortError') return err as Error;
  const code = errorCode(err);
  return new DroidBridgeError(errorMessage(err), code ?? 'NETWORK');
}

export function httpsRequest(options: HttpsRequestOptions): Promise<RawResponse> {
  return new Promise<RawResponse>((resolve, reject) => {
    if (!options.pin && !options.allowUntrusted) {
      reject(new DroidBridgeError('Sertifikat perangkat belum di-pin', 'NO_PIN'));
      return;
    }

    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    let body: Buffer | undefined;
    if (options.body !== undefined) {
      body = Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body, 'utf8');
      headers['Content-Length'] = String(body.length);
    }

    const pin = options.pin;
    const requestOptions: https.RequestOptions = {
      host: options.host,
      port: options.port,
      method: options.method ?? 'GET',
      path: options.path,
      headers,
      // Request yang di-pin wajib lewat PinnedAgent (cek sidik sertifikat).
      agent: pin ? (options.agent ?? createPinnedAgent(pin, false)) : options.agent,
      timeout: options.timeoutMs ?? 20_000,
      signal: options.signal,
    };

    if (!pin) requestOptions.rejectUnauthorized = false;

    let settled = false;
    const req = https.request(requestOptions, (res) => {
      let capturedPin: DevicePin | undefined;
      try {
        const socket = res.socket as TLSSocket;
        if (typeof socket.getPeerCertificate === 'function') {
          const peer = socket.getPeerCertificate(true);
          if (peer?.raw) {
            capturedPin = {
              certPem: certToPem(peer.raw),
              fingerprint: fingerprintOfRawCert(peer.raw),
            };
          }
        }
      } catch {
        // Biarkan undefined; pemanggil bisa menolak jika pin tidak didapat.
      }

      settled = true;
      resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        stream: res,
        pin: capturedPin,
      });
    });

    req.on('timeout', () => {
      req.destroy(new DroidBridgeError('Waktu koneksi ke perangkat habis.', 'TIMEOUT'));
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        // Sertifikat HP tidak cocok dengan yang di-pin: laporkan sebagai CERT_MISMATCH, bukan pesan mentah Node.
        if (pin && TLS_VERIFY_CODES.has(errorCode(err) ?? '')) {
          reject(new DroidBridgeError('Sertifikat HP berubah. Sambungkan ulang HP ini.', 'CERT_MISMATCH'));
          return;
        }
        reject(wrapNetworkError(err, options.signal));
      }
    });

    if (body) req.write(body);
    req.end();
  });
}

export async function readResponseBuffer(stream: IncomingMessage, maxBytes = 64 * 1024 * 1024): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    stream.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        stream.destroy(new DroidBridgeError(`Respons terlalu besar (> ${maxBytes} byte)`, 'RESPONSE_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    stream.on('aborted', () => reject(new DroidBridgeError('Koneksi terputus saat membaca respons.', 'ECONNRESET')));
  });
}
