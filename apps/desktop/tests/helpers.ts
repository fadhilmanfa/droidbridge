import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { generate } from 'selfsigned';
import { fingerprintOfPem, type DevicePin } from '../src/main/tls.js';

export interface TestCert {
  key: string;
  cert: string;
  pin: DevicePin;
}

export async function makeTestCert(commonName = 'DroidBridge Test'): Promise<TestCert> {
  const pems = await generate([{ name: 'commonName', value: commonName }], {
    days: 1,
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
    ],
  });
  return {
    key: pems.private,
    cert: pems.cert,
    pin: { certPem: pems.cert, fingerprint: fingerprintOfPem(pems.cert) },
  };
}

export interface RangeServerOptions {
  data: Buffer;
  etag?: string;
  /** Putuskan koneksi setelah N byte pada response pertama kali (simulasi kabel/Wi-Fi putus). */
  dropOnceAfterBytes?: number;
  /** Abaikan header Range dan selalu kirim 200 penuh. */
  ignoreRange?: boolean;
  /** Kembalikan 500 untuk range yang dimulai pada offset ini (sekali). */
  failRangeStartOnce?: number;
}

export interface RangeServerHandle {
  port: number;
  close(): Promise<void>;
  stats: {
    requests: number;
    rangeRequests: number;
    maxConcurrent: number;
    concurrent: number;
    ranges: { start: number; end: number }[];
  };
}

export async function startRangeServer(
  cert: TestCert,
  options: RangeServerOptions,
): Promise<RangeServerHandle> {
  const etag = options.etag ?? '"test-etag-1"';
  let dropped = false;
  let failedRange = false;
  const stats: RangeServerHandle['stats'] = {
    requests: 0,
    rangeRequests: 0,
    maxConcurrent: 0,
    concurrent: 0,
    ranges: [],
  };

  const server = https.createServer({ key: cert.key, cert: cert.cert }, (req, res) => {
    stats.requests += 1;
    stats.concurrent += 1;
    stats.maxConcurrent = Math.max(stats.maxConcurrent, stats.concurrent);
    const done = () => {
      stats.concurrent = Math.max(0, stats.concurrent - 1);
    };
    res.on('close', done);
    res.on('finish', () => {
      /* close juga terpanggil; jaga idempoten via close saja */
    });

    if (req.url?.startsWith('/api/v1/handshake')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"deviceId":"dev-1","deviceName":"Test Phone","protocolVersion":1,"appVersion":"0.1.0"}');
      return;
    }

    const total = options.data.length;
    res.setHeader('ETag', etag);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'application/octet-stream');

    const rangeHeader = req.headers.range;
    const ifRange = req.headers['if-range'];
    const ifRangeOk = !ifRange || String(ifRange).trim() === etag;

    if (rangeHeader && !options.ignoreRange && ifRangeOk) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(String(rangeHeader));
      if (!match) {
        res.writeHead(416);
        res.end();
        return;
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      if (start >= total || end < start) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      stats.rangeRequests += 1;
      stats.ranges.push({ start, end });
      if (options.failRangeStartOnce === start && !failedRange) {
        failedRange = true;
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'BOOM', message: 'Gagal sekali' } }));
        return;
      }
      const body = options.data.subarray(start, end + 1);
      res.writeHead(206, {
        'Content-Length': String(body.length),
        'Content-Range': `bytes ${start}-${end}/${total}`,
      });
      if (options.dropOnceAfterBytes && !dropped) {
        dropped = true;
        res.write(body.subarray(0, Math.min(body.length, options.dropOnceAfterBytes)), () => {
          // Beri jeda agar klien sempat menerima data sebelum koneksi diputus;
          // destroy langsung bisa mengirim RST lebih dulu (terjadi di macOS).
          setTimeout(() => res.destroy(), 100);
        });
        return;
      }
      res.end(body);
      return;
    }

    if (options.failRangeStartOnce !== undefined && !failedRange && rangeHeader) {
      // ignoreRange fallback path: langsung kirim 200
    }

    res.writeHead(200, { 'Content-Length': String(total) });
    if (options.dropOnceAfterBytes && !dropped) {
      dropped = true;
      res.write(options.data.subarray(0, Math.min(total, options.dropOnceAfterBytes)), () => {
        // Beri jeda agar klien sempat menerima data sebelum koneksi diputus;
        // destroy langsung bisa mengirim RST lebih dulu (terjadi di macOS).
        setTimeout(() => res.destroy(), 100);
      });
      return;
    }
    res.end(options.data);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    stats,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

export function makePatternBuffer(size: number): Buffer {
  const buf = Buffer.allocUnsafe(size);
  for (let i = 0; i < size; i += 1) buf[i] = (i * 31 + 7) & 0xff;
  return buf;
}
