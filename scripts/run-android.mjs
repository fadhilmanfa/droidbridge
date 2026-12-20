#!/usr/bin/env node
/**
 * Satu perintah untuk build, install APK debug, lalu membuka aplikasi di HP/emulator.
 * Usage: pnpm android:run
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';

function findAdb() {
  const candidates = [
    process.env.DROIDBRIDGE_ADB_PATH,
    join(rootDir, 'apps', 'desktop', 'resources', 'platform-tools', isWindows ? 'adb.exe' : 'adb'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  const probe = spawnSync('adb', ['version'], { stdio: 'ignore', shell: false });
  if (!probe.error && probe.status === 0) return 'adb';
  return null;
}

const adb = findAdb();
if (!adb) {
  console.error('adb tidak ditemukan. Jalankan "pnpm adb:fetch" atau pastikan adb ada di PATH.');
  process.exit(1);
}

const devicesResult = spawnSync(adb, ['devices'], { encoding: 'utf8' });
if (devicesResult.error || devicesResult.status !== 0) {
  console.error('Gagal menjalankan adb devices.');
  process.exit(1);
}

const devices = (devicesResult.stdout ?? '')
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.trim().split(/\s+/))
  .filter((parts) => parts.length >= 2)
  .map(([serial, state]) => ({ serial, state }));

const ready = devices.filter((d) => d.state === 'device');
if (ready.length === 0) {
  const unauthorized = devices.some((d) => d.state === 'unauthorized');
  console.error(
    unauthorized
      ? 'HP terdeteksi tapi belum diizinkan. Setujui prompt "Izinkan USB debugging" di HP, lalu jalankan lagi.'
      : 'Tidak ada HP/emulator yang terhubung. Colok HP, aktifkan USB debugging, lalu jalankan lagi.',
  );
  process.exit(1);
}
if (ready.length > 1 && !process.env.ANDROID_SERIAL) {
  console.error(
    `Ada ${ready.length} perangkat terhubung (${ready.map((d) => d.serial).join(', ')}). ` +
      'Set env ANDROID_SERIAL ke serial yang ingin dipakai, lalu jalankan lagi.',
  );
  process.exit(1);
}

console.log('▶ Build & install APK debug ke HP...');
const gradle = spawnSync(process.execPath, [join(rootDir, 'scripts', 'gradle.mjs'), ':app:installDebug'], {
  cwd: rootDir,
  stdio: 'inherit',
  env: process.env,
});
if (gradle.error) {
  console.error(gradle.error.message);
  process.exit(1);
}
if (gradle.status !== 0) {
  console.error('\nBuild/install gagal. Periksa pesan di atas.');
  process.exit(gradle.status ?? 1);
}

console.log('▶ Membuka aplikasi DroidBridge di HP...');
const launch = spawnSync(adb, ['shell', 'am', 'start', '-n', 'com.droidbridge.app/.MainActivity'], {
  cwd: rootDir,
  stdio: 'inherit',
});
if (launch.status !== 0) {
  console.error('Gagal membuka aplikasi di HP. Coba buka manual dari layar HP.');
  process.exit(launch.status ?? 1);
}
console.log('✓ DroidBridge sudah terbuka di HP.');
