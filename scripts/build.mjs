#!/usr/bin/env node
/** Build desktop production: protocol → Electron main/preload → renderer. Dipakai oleh `npm run build`. */
import { spawnSync } from 'node:child_process';
import { buildMain, buildProtocol, buildRenderer } from './lib.mjs';

function run(label, step) {
  console.log(`\n▶ ${label}`);
  const result = spawnSync(step.cmd, step.args, { cwd: step.cwd, stdio: 'inherit' });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('Build protocol (@droidbridge/protocol)', buildProtocol());
run('Build Electron main + preload', buildMain());
run('Build renderer (React + Vite)', buildRenderer());
console.log('\n✓ Build desktop selesai. Jalankan "npm start" untuk membuka aplikasi.');
