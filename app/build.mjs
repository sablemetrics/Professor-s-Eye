/**
 * Build Professor's Eye's app into app/dist with esbuild (run `npm run build -w web` first for the page):
 *   main.cjs   Electron's main process, with the local server (server/src) bundled in
 *   preload.cjs  the page's link to the DLSS helper (Windows)
 *   bin/       ffmpeg and ffprobe for this OS (ffmpeg-static / ffprobe-static): build each OS's app on it
 *   On a Mac, the screen reader's Apple Vision helper is compiled into sim/tutor/.build/ (needs Xcode's
 *   command-line tools), so the packaged app doesn't need them.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildDlss } from '../native/dlss/build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const require = createRequire(import.meta.url);
fs.rmSync(dist, { recursive: true, force: true });

await build({
  entryPoints: [path.join(here, 'src/preload.ts')],
  outfile: path.join(dist, 'preload.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  logLevel: 'warning',
});

await build({
  entryPoints: [path.join(here, 'src/main.ts')],
  outfile: path.join(dist, 'main.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: 'linked',
  logLevel: 'warning',
  // server/src/paths.ts reads import.meta.url only without PROFEYE_ROOT (which main.ts always sets).
  define: { 'import.meta.url': '__profeyeUrl' },
  banner: { js: "const __profeyeUrl = require('node:url').pathToFileURL(__filename).href;" },
});

const bin = path.join(dist, 'bin');
fs.mkdirSync(bin, { recursive: true });
for (const p of [require('ffmpeg-static'), require('ffprobe-static').path]) {
  if (p && fs.existsSync(p)) fs.copyFileSync(p, path.join(bin, path.basename(p)));
  fs.chmodSync(path.join(bin, path.basename(p)), 0o755);
}

buildDlss(bin); // Windows: the DLSS helper

if (process.platform === 'darwin') {
  const tutor = path.join(here, '..', 'sim', 'tutor');
  fs.mkdirSync(path.join(tutor, '.build'), { recursive: true });
  const r = spawnSync('swiftc', ['-O', path.join(tutor, 'ocr.swift'), '-o', path.join(tutor, '.build', 'ocr')], { stdio: 'inherit' });
  if (r.status !== 0) console.warn('The Apple Vision helper did not build: the app will build it on first use (needs Xcode tools).');
}
console.log(`built ${path.relative(process.cwd(), dist)}`);
