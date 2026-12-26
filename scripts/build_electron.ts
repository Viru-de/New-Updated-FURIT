import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

/**
 * Bundles Electron main and preload scripts for production packaging (Stage 6).
 *
 * Outputs:
 * - dist-electron/main.mjs    (ESM main process; `electron` & `better-sqlite3` external)
 * - dist-electron/preload.cjs (CJS sandboxed preload; `electron` external, zero Node APIs)
 */

const OUT_DIR = path.resolve('dist-electron');

async function main(): Promise<void> {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1. Electron Main Process (ESM matching package.json "type": "module")
  await esbuild.build({
    entryPoints: ['electron/main.ts'],
    outfile: path.join(OUT_DIR, 'main.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['electron', 'better-sqlite3'],
    sourcemap: false,
    minify: false,
    logLevel: 'info',
  });

  // 2. Electron Sandboxed Preload Script (CJS required for sandbox: true)
  await esbuild.build({
    entryPoints: ['electron/preload.ts'],
    outfile: path.join(OUT_DIR, 'preload.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    sourcemap: false,
    minify: false,
    logLevel: 'info',
  });

  // Sanity guard: ensure preload bundle stays sandbox-safe with zero forbidden Node imports.
  const preloadCode = fs.readFileSync(path.join(OUT_DIR, 'preload.cjs'), 'utf8');
  for (const forbidden of [
    'node:fs',
    'node:crypto',
    'node:path',
    'node:child_process',
    'better-sqlite3',
    "require('fs')",
    'require("fs")',
    "require('crypto')",
    'require("crypto")',
  ]) {
    if (preloadCode.includes(forbidden)) {
      throw new Error(`Sandboxed preload bundle contains forbidden import: ${forbidden}`);
    }
  }

  console.log('Electron main (dist-electron/main.mjs) and preload (dist-electron/preload.cjs) built cleanly.');
}

main().catch((err) => {
  console.error('Failed to build Electron bundles:', err);
  process.exit(1);
});
