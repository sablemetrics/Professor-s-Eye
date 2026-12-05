#!/usr/bin/env node
/**
 * Keep Professor's Eye and Sablemetrics in step (scripts/shared-files.mjs lists what they share).
 *
 *   npm run sync -- status [<Sablemetrics folder>]   which shared files differ, and which side is newer
 *   npm run sync -- pull   [<Sablemetrics folder>]   Sablemetrics → Professor's Eye (take its recording code)
 *   npm run sync -- push   [<Sablemetrics folder>]   Professor's Eye → Sablemetrics (port changes made here back)
 *
 * The Sablemetrics folder defaults to $SABLEMETRICS_DIR, else the usual places (~/Desktop/Sablemetrics, …).
 * push / pull only copy the shared files; they never delete anything (a file removed on one side is
 * reported by status). Review the result with git in the receiving repo before committing.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHARED, SKIP } from './shared-files.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd = 'status', arg] = process.argv.slice(2);

function findSablemetrics(given) {
  const home = os.homedir();
  const tries = [given, process.env.SABLEMETRICS_DIR, ...['Desktop', 'Documents', '', 'Projects', 'code'].map((d) => path.join(home, d, "Sablemetrics"))];
  for (const t of tries) if (t && fs.existsSync(path.join(t, 'shared', 'src', 'index.ts'))) return path.resolve(t);
  return null;
}

/** Every shared file (relative path) under `root`. */
function listShared(root) {
  const out = new Set(SHARED.files.filter((f) => fs.existsSync(path.join(root, f))));
  const walk = (rel) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const r = path.join(rel, e.name);
      if (e.isDirectory()) walk(r);
      else out.add(r);
    }
  };
  SHARED.dirs.forEach(walk);
  return out;
}

const same = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

const sablemetrics = findSablemetrics(arg);
if (!sablemetrics) {
  console.error("Sablemetrics wasn't found: pass its folder, or set SABLEMETRICS_DIR.");
  process.exit(2);
}
const [from, to] = cmd === 'push' ? [HERE, sablemetrics] : [sablemetrics, HERE];
const files = [...new Set([...listShared(sablemetrics), ...listShared(HERE)])].sort();

if (cmd === 'status') {
  let n = 0;
  for (const f of files) {
    const a = path.join(sablemetrics, f);
    const b = path.join(HERE, f);
    if (same(a, b)) continue;
    n++;
    if (!fs.existsSync(b)) console.log(`only in Sablemetrics   ${f}`);
    else if (!fs.existsSync(a)) console.log(`only in Professor's Eye ${f}`);
    else console.log(`differs (${fs.statSync(a).mtimeMs > fs.statSync(b).mtimeMs ? "Sablemetrics" : "Professor's Eye"} newer)  ${f}`);
  }
  console.log(n ? `\n${n} shared file(s) differ (Sablemetrics: ${sablemetrics}).` : `In step with Sablemetrics (${sablemetrics}).`);
} else if (cmd === 'pull' || cmd === 'push') {
  let n = 0;
  for (const f of listShared(from)) {
    const src = path.join(from, f);
    const dst = path.join(to, f);
    if (same(src, dst)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    n++;
    console.log(`${cmd === 'push' ? '→' : '←'} ${f}`);
  }
  console.log(`${n} file(s) copied ${cmd === 'push' ? "to Sablemetrics" : 'from Sablemetrics'} (${sablemetrics}).`);
} else {
  console.error('usage: npm run sync -- status|pull|push [<Sablemetrics folder>]');
  process.exit(2);
}
