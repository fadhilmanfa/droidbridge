#!/usr/bin/env node
/**
 * Mode development desktop (hot reload renderer):
 * build protocol + main/preload → jalankan Vite dev server → buka Electron dengan VITE_DEV_SERVER_URL.
 * Dipakai oleh `npm run dev`.
 */
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { buildMain, buildProtocol, desktopDir, electronExe, viteBin } from './lib.mjs';

function runSync(label, step) {
  console.log(`▶ ${label}`);
  const result = spawnSync(step.cmd, step.args, { cwd: step.cwd, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function waitForPort(port, timeoutMs, isAborted) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (isAborted()) {
        reject(new Error('Vite berhenti sebelum siap.'));
        return;
      }
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`Vite tidak siap dalam ${timeoutMs / 1000} detik di port ${port}.`));
        } else {
          setTimeout(attempt, 180);
        }
      });
    };
    attempt();
  });
}

runSync('Build protocol', buildProtocol());
runSync('Build Electron main + preload', buildMain());

const DEV_URL = 'http://127.0.0.1:5173';
let viteExited = false;
const vite = spawn(process.execPath, [viteBin(), '--host', '127.0.0.1'], {
  cwd: desktopDir,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, FORCE_COLOR: '1' },
});
vite.on('exit', () => {
  viteExited = true;
});

let electron = null;
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    if (electron && !electron.killed) electron.kill();
  } catch {
    // abaikan
  }
  try {
    if (!vite.killed) vite.kill();
  } catch {
    // abaikan
  }
  setTimeout(() => process.exit(code), 150);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  await waitForPort(5173, 30_000, () => viteExited);
} catch (err) {
  console.error(err.message);
  shutdown(1);
}

if (!shuttingDown) {
  console.log(`▶ Menjalankan Electron (${DEV_URL})`);
  electron = spawn(electronExe(), [desktopDir], {
    cwd: desktopDir,
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: DEV_URL },
  });
  electron.on('exit', (code) => shutdown(code ?? 0));
  electron.on('error', (err) => {
    console.error(err.message);
    shutdown(1);
  });
}
