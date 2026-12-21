#!/usr/bin/env node
/**
 * Kompilasi native/mtp-helper/MtpHelper.cs → resources/mtp-helper/mtp-helper.exe
 * memakai csc.exe bawaan .NET Framework 4 (ada di setiap Windows 10/11).
 * Di luar Windows script ini tidak melakukan apa-apa (mode MTP khusus Windows).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') {
  console.log('[mtp-helper] dilewati (hanya Windows).');
  process.exit(0);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'native', 'mtp-helper', 'MtpHelper.cs');
const outDir = join(root, 'resources', 'mtp-helper');
const output = join(outDir, 'mtp-helper.exe');

if (existsSync(output) && statSync(output).mtimeMs >= statSync(source).mtimeMs) {
  console.log('[mtp-helper] sudah terbaru.');
  process.exit(0);
}

const windir = process.env.WINDIR ?? 'C:\\Windows';
const csc = [
  join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
].find((candidate) => existsSync(candidate));
if (!csc) {
  console.error('[mtp-helper] csc.exe (.NET Framework 4) tidak ditemukan.');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
// Kompilasi ke file sementara lalu tukar: exe lama bisa sedang dipakai aplikasi yang berjalan
// (Windows mengizinkan rename exe yang sedang jalan, tapi tidak menimpanya).
const fresh = `${output}.new`;
const stale = `${output}.old`;
const result = spawnSync(
  csc,
  ['/nologo', '/optimize+', '/target:exe', '/platform:anycpu', '/r:System.Drawing.dll', `/out:${fresh}`, source],
  { stdio: 'inherit' },
);
if (result.status !== 0) {
  console.error('[mtp-helper] kompilasi gagal.');
  process.exit(result.status ?? 1);
}
try {
  rmSync(stale, { force: true });
} catch {
  // .old masih dipakai proses lama; biarkan, dicoba lagi pada build berikutnya.
}
if (existsSync(output)) {
  try {
    renameSync(output, existsSync(stale) ? `${output}.${Date.now()}.old` : stale);
  } catch (err) {
    console.error(`[mtp-helper] gagal mengganti exe lama: ${err.message}`);
    process.exit(1);
  }
}
renameSync(fresh, output);
console.log(`[mtp-helper] → ${output}`);
