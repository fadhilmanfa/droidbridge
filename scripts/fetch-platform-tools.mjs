#!/usr/bin/env node
/**
 * Unduh Android platform-tools (adb) untuk OS saat ini ke
 * apps/desktop/resources/platform-tools agar ikut dibundel Electron.
 *
 * Usage: node scripts/fetch-platform-tools.mjs [--force]
 */
import { createWriteStream, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import AdmZip from 'adm-zip';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const targetDir = join(rootDir, 'apps', 'desktop', 'resources', 'platform-tools');
const force = process.argv.includes('--force');

const platformSlug =
  process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux';
const archive = process.platform === 'win32' ? 'adb.exe' : 'adb';

if (!force && existsSync(join(targetDir, archive))) {
  console.log(`platform-tools sudah ada di ${targetDir} (pakai --force untuk mengunduh ulang).`);
  process.exit(0);
}

const url = `https://dl.google.com/android/repository/platform-tools-latest-${platformSlug}.zip`;
const tmpZip = join(targetDir, `platform-tools-${process.platform}.zip`);
mkdirSync(targetDir, { recursive: true });

console.log(`Mengunduh ${url} ...`);
const response = await fetch(url);
if (!response.ok || !response.body) {
  console.error(`Gagal mengunduh platform-tools: HTTP ${response.status}`);
  process.exit(1);
}
await pipeline(Readable.fromWeb(response.body), createWriteStream(tmpZip));

console.log('Mengekstrak adb + library pendukung ...');
const zip = new AdmZip(tmpZip);
const entries = zip.getEntries();
// Ekstrak semua file dari folder platform-tools/ (flat) termasuk NOTICE.txt.
for (const entry of entries) {
  if (entry.isDirectory) continue;
  const parts = entry.entryName.replace(/\\/g, '/').split('/');
  parts.shift(); // buang "platform-tools/"
  const rel = parts.join('/');
  if (!rel) continue;
  const outPath = join(targetDir, rel);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, entry.getData());
}
rmSync(tmpZip, { force: true });

if (!existsSync(join(targetDir, archive))) {
  console.error('adb tidak ditemukan setelah ekstrak.');
  process.exit(1);
}
console.log(`Selesai: ${join(targetDir, archive)}`);
