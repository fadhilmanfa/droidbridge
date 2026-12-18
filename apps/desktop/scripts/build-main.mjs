#!/usr/bin/env node
/**
 * Bundle Electron main + preload dengan esbuild.
 * - main  → dist-electron/main/index.js (ESM, semua kode lokal & @droidbridge/protocol ikut dibundel)
 * - preload → dist-electron/preload/index.cjs (CJS, aman untuk sandboxed preload)
 * Dependensi runtime besar/bermasalah saat dibundel tetap external dan diambil dari node_modules.
 */
import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
rmSync(resolve(root, 'dist-electron'), { recursive: true, force: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
  external: ['electron', 'electron-updater', 'bonjour-service'],
  define: { 'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production') },
};

await build({
  ...common,
  entryPoints: [resolve(root, 'src/main/index.ts')],
  format: 'esm',
  outfile: resolve(root, 'dist-electron/main/index.js'),
  banner: {
    js: "import { createRequire as __dbCreateRequire } from 'node:module'; const require = __dbCreateRequire(import.meta.url);",
  },
});

await build({
  ...common,
  entryPoints: [resolve(root, 'src/preload/index.cts')],
  format: 'cjs',
  outfile: resolve(root, 'dist-electron/preload/index.cjs'),
});
