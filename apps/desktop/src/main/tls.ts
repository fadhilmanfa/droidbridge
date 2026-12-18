import { createHash } from 'node:crypto';
import https from 'node:https';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import type { PeerCertificate, TLSSocket } from 'node:tls';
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

function makePinVerifier(pin: DevicePin) {
  const expected = normalizeFingerprint(pin.fingerprint);
  return (_hostname: string, cert: PeerCertificate): Error | undefined => {
    const actual = normalizeFingerprint(cert.fingerprint256 ?? '');
    if (!actual || actual !== expected) {
      return new DroidBridgeError(
        'Sertifikat perangkat berubah. Demi keamanan, koneksi ditolak. Lupakan perangkat lalu pairing ulang.',
        'CERT_MISMATCH',
      );
    }
    return undefined;
  };
}

/** Agent HTTPS keep-alive yang mem-pin sertifikat self-signed perangkat. */
export function createPinnedAgent(pin: DevicePin): https.Agent {
  return new https.Agent({
    keepAlive: true,
    keepAliveMsecs: 15_000,
    maxSockets: 16,
    maxFreeSockets: 8,
    ca: [pin.certPem],
    rejectUnauthorized: true,
    checkServerIdentity: makePinVerifier(pin),
  });
}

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
      agent: options.agent,
      timeout: options.timeoutMs ?? 20_000,
      signal: options.signal,
    };

    if (pin) {
      requestOptions.ca = [pin.certPem];
      requestOptions.rejectUnauthorized = true;
      requestOptions.checkServerIdentity = makePinVerifier(pin);
    } else {
      requestOptions.rejectUnauthorized = false;
    }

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
