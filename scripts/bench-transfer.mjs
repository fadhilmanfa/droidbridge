#!/usr/bin/env node
/**
 * Benchmark throughput HTTP Range melalui ADB forward (USB) atau Wi-Fi.
 * Membandingkan 1 stream vs chunked Range paralel (2/4/8 koneksi) untuk satu file media.
 *
 * Contoh (USB):
 *   node scripts/bench-transfer.mjs --serial R58N123ABC --token "<token>" --media-id 1042 --read-port
 *   node scripts/bench-transfer.mjs --serial R58N123ABC --token "<token>" --media-id 1042 --port 51234
 *
 * Contoh (Wi-Fi):
 *   node scripts/bench-transfer.mjs --host 192.168.1.10 --port 51234 --token "<token>" --media-id 1042
 *
 * Catatan: benchmark memakai TLS tanpa verifikasi sertifikat (hanya untuk pengukuran lokal).
 */
import https from 'node:https';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = { connections: [1, 2, 4, 8], chunkMb: 8, readPort: false };
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    const next = argv[i + 1];
    if (key === '--serial') args.serial = next, i += 1;
    else if (key === '--host') args.host = next, i += 1;
    else if (key === '--port') args.port = Number(next), i += 1;
    else if (key === '--token') args.token = next, i += 1;
    else if (key === '--media-id') args.mediaId = next, i += 1;
    else if (key === '--chunk-mb') args.chunkMb = Number(next), i += 1;
    else if (key === '--connections') args.connections = next.split(',').map(Number), i += 1;
    else if (key === '--read-port') args.readPort = true;
    else if (key === '--help' || key === '-h') args.help = true;
    else if (key === '--adb') args.adb = next, i += 1;
  }
  return args;
}

const args = parseArgs(process.argv);
if (args.help || !args.token || !args.mediaId || (!args.host && !args.serial)) {
  console.log(`Benchmark transfer DroidBridge

Pemakaian (USB):
  node scripts/bench-transfer.mjs --serial <serial> --token <token> --media-id <id> [--read-port | --port <localPort>]
    --read-port  baca port server dari file di HP lewat adb shell + buat adb forward otomatis

Pemakaian (Wi-Fi / manual):
  node scripts/bench-transfer.mjs --host <ip> --port <port> --token <token> --media-id <id>

Opsi: --connections 1,2,4,8  --chunk-mb 8  --adb <path-ke-adb>`);
  process.exit(0);
}

function findAdb() {
  if (args.adb) return args.adb;
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const bundled = join(rootDir, 'apps', 'desktop', 'resources', 'platform-tools', exe);
  if (existsSync(bundled)) return bundled;
  return exe;
}

function adbRun(adb, adbArgs) {
  const res = spawnSync(adb, adbArgs, { encoding: 'utf8', windowsHide: true });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`adb ${adbArgs.join(' ')} gagal: ${res.stderr.trim()}`);
  return res.stdout.trim();
}

let host = args.host ?? '127.0.0.1';
let port = args.port;

if (args.serial) {
  const adb = findAdb();
  if (args.readPort || !port) {
    const remotePort = Number(
      adbRun(adb, ['-s', args.serial, 'shell', 'cat', '/sdcard/Android/data/com.droidbridge.app/files/server_port']),
    );
    if (!Number.isInteger(remotePort) || remotePort <= 0) throw new Error('Port server HP tidak valid.');
    const out = adbRun(adb, ['-s', args.serial, 'forward', 'tcp:0', `tcp:${remotePort}`]);
    port = Number(out.split(/\r?\n/).pop());
    console.log(`ADB forward USB: 127.0.0.1:${port} → HP:${remotePort}`);
  }
}
if (!port) throw new Error('--port wajib diisi (atau pakai --read-port dengan --serial).');

function httpStream({ range, signal, onData }) {
  return new Promise((resolvePromise, reject) => {
    const req = https.request(
      {
        host,
        port,
        method: 'GET',
        path: `/api/v1/media/${encodeURIComponent(args.mediaId)}/content`,
        headers: {
          Authorization: `Bearer ${args.token}`,
          Accept: '*/*',
          ...(range ? { Range: range } : {}),
        },
        rejectUnauthorized: false,
        timeout: 60_000,
        signal,
      },
      (res) => {
        if (res.statusCode !== 200 && res.statusCode !== 206) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        res.on('data', (chunk) => onData(chunk.length));
        res.on('end', () => resolvePromise({ status: res.statusCode, headers: res.headers }));
        res.on('error', reject);
        res.on('aborted', () => reject(new Error('Koneksi putus')));
      },
    );
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function probe() {
  // Ambil ukuran file dari respons pertama (stream dibatalkan setelah header).
  return new Promise((resolvePromise, reject) => {
    const req = https.request(
      {
        host,
        port,
        method: 'GET',
        path: `/api/v1/media/${encodeURIComponent(args.mediaId)}/content`,
        headers: { Authorization: `Bearer ${args.token}`, Range: 'bytes=0-0' },
        rejectUnauthorized: false,
        timeout: 20_000,
      },
      (res) => {
        res.destroy();
        const cr = String(res.headers['content-range'] ?? '');
        const m = /\/(\d+)$/.exec(cr);
        const total = m ? Number(m[1]) : res.statusCode === 200 ? Number(res.headers['content-length']) : NaN;
        if (!Number.isFinite(total) || total <= 0) reject(new Error(`Tidak bisa membaca ukuran file (HTTP ${res.statusCode})`));
        else resolvePromise(total);
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function benchSingle(total) {
  let received = 0;
  const started = performance.now();
  await httpStream({ onData: (n) => (received += n) });
  const seconds = (performance.now() - started) / 1000;
  report('1 stream (penuh)', received, seconds);
}

async function benchChunked(total, connections) {
  const chunkBytes = Math.max(1, Math.floor(args.chunkMb * 1024 * 1024));
  const chunks = [];
  for (let start = 0; start < total; start += chunkBytes) {
    chunks.push({ start, end: Math.min(total - 1, start + chunkBytes - 1) });
  }
  let received = 0;
  let next = 0;
  const started = performance.now();
  const workers = Array.from({ length: Math.min(connections, chunks.length) }, async () => {
    for (;;) {
      const idx = next;
      next += 1;
      if (idx >= chunks.length) return;
      const c = chunks[idx];
      await httpStream({
        range: `bytes=${c.start}-${c.end}`,
        onData: (n) => (received += n),
      });
    }
  });
  await Promise.all(workers);
  const seconds = (performance.now() - started) / 1000;
  report(`${connections} stream (chunked ${args.chunkMb} MB)`, received, seconds);
}

function report(label, bytes, seconds) {
  const mbps = bytes / (1024 * 1024) / Math.max(seconds, 0.001);
  console.log(`${label.padEnd(28)} ${(bytes / (1024 * 1024)).toFixed(1).padStart(8)} MB  ${seconds.toFixed(2).padStart(6)} dtk  ${mbps.toFixed(1).padStart(7)} MB/s`);
}

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const total = await probe();
console.log(`Target: ${host}:${port} · media ${args.mediaId} · ukuran ${(total / (1024 * 1024)).toFixed(1)} MB\n`);

await benchSingle(total);
for (const n of args.connections) {
  if (n <= 1) continue;
  await benchChunked(total, n);
}
console.log('\nCatatan: hasil dipengaruhi kabel/port (USB 2.0 vs 3.x), HP, dan storage. Pakai kabel data USB 3 untuk hasil terbaik.');
