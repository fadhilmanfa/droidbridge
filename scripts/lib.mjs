import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const desktopDir = join(rootDir, 'apps', 'desktop');
export const protocolDir = join(rootDir, 'packages', 'protocol-ts');

export function resolveBin(candidates, label) {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`${label} tidak ditemukan. Jalankan "pnpm install" terlebih dahulu.`);
}

export function tscBin() {
  return resolveBin(
    [
      join(protocolDir, 'node_modules', 'typescript', 'bin', 'tsc'),
      join(desktopDir, 'node_modules', 'typescript', 'bin', 'tsc'),
      join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc'),
    ],
    'TypeScript (tsc)',
  );
}

export function viteBin() {
  return resolveBin(
    [join(desktopDir, 'node_modules', 'vite', 'bin', 'vite.js')],
    'Vite',
  );
}

export function electronExe() {
  const requireFromDesktop = createRequire(join(desktopDir, 'package.json'));
  return requireFromDesktop('electron');
}

export function buildProtocol() {
  return { cmd: process.execPath, args: [tscBin(), '-p', join(protocolDir, 'tsconfig.json')], cwd: rootDir };
}

export function buildMain() {
  return {
    cmd: process.execPath,
    args: [join(desktopDir, 'scripts', 'build-main.mjs')],
    cwd: desktopDir,
  };
}

export function buildRenderer() {
  return { cmd: process.execPath, args: [viteBin(), 'build'], cwd: desktopDir };
}
