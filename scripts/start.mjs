#!/usr/bin/env node
/** Jalankan aplikasi desktop hasil build produksi. Dipakai oleh `npm start`. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { desktopDir, electronExe } from './lib.mjs';

const mainFile = join(desktopDir, 'dist-electron', 'main', 'index.js');
const rendererFile = join(desktopDir, 'dist', 'renderer', 'index.html');
if (!existsSync(mainFile) || !existsSync(rendererFile)) {
  console.error('Build desktop belum ada. Jalankan "npm run build" terlebih dahulu.');
  process.exit(1);
}

const child = spawn(electronExe(), [desktopDir], {
  cwd: desktopDir,
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 0));
child.on('error', (err) => {
  console.error(err.message);
  process.exit(1);
});
