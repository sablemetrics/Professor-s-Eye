import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Professor's Eye works on its own; with Sablemetrics on the same computer it also does what needs Sablemetrics:
 *
 *   - BillBot's review of a recording (`sim tutor log --team`): run by Sablemetrics' own screen reader and
 *     BillBot (its sim/.venv), on the recording in Professor's Eye's folder, writing the same .log.json.
 *   - Live Tutor: `sim tutor live` runs on BillBot's Python too (its advice is BillBot's); without BillBot
 *     the Live Tutor tab says so.
 *   (The game data, formats, names and your teams come from the shared save folder directly: sharedDb.ts,
 *   routes/teamFolder.ts. Sablemetrics doesn't need to be running.)
 *
 * Sablemetrics' folder: SABLEMETRICS_DIR, else the usual places (as scripts/sync-sablemetrics.mjs looks).
 */
export interface Sablemetrics {
  dir: string | null;
}

/**
 * The folder with BillBot (its sim/billbot and Python): BILLBOT_DIR or SABLEMETRICS_DIR, else a standalone
 * BillBot app or Sablemetrics in the usual places.
 */
export function findSablemetrics(given?: string | null): Sablemetrics {
  const home = os.homedir();
  const places = ['Desktop', 'Documents', '', 'Projects', 'code'];
  const tries = [
    given,
    process.env.BILLBOT_DIR,
    process.env.SABLEMETRICS_DIR,
    ...places.map((d) => path.join(home, d, 'BillBot')),
    ...places.map((d) => path.join(home, d, "Sablemetrics")),
  ];
  const dir = tries.find((t) => t && fs.existsSync(path.join(t, 'sim', 'billbot', 'player.py'))) ?? null;
  return { dir: dir ? path.resolve(dir) : null };
}

/** Sablemetrics' sidecar Python (with BillBot), when it's installed. */
export function sablemetricsPython(b: Sablemetrics): string | null {
  if (!b.dir) return null;
  const p = process.platform === 'win32' ? path.join(b.dir, 'sim', '.venv', 'Scripts', 'python.exe') : path.join(b.dir, 'sim', '.venv', 'bin', 'python');
  return fs.existsSync(p) ? p : null;
}

/**
 * How `sim tutor <args>` runs: Professor's Eye's own reader, except BillBot's review (`log … --team`),
 * which Sablemetrics runs when it's here. Its `sim` package is put first on Python's path (the command
 * runs in Professor's Eye's folder, whose `sim` is the reader alone).
 */
export function tutorCommand(python: string, b: Sablemetrics) {
  const botPython = sablemetricsPython(b);
  return (args: string[]): { cmd: string; args: string[] } => {
    // BillBot's review of a recording, and Live Tutor (its advice is BillBot's): run by BillBot's Python.
    if (botPython && b.dir && ((args[0] === 'log' && args.includes('--team')) || args[0] === 'live')) {
      const boot = `import sys, runpy; sys.path.insert(0, ${JSON.stringify(b.dir)}); sys.argv = ["sim", *sys.argv[1:]]; runpy.run_module("sim", run_name="__main__", alter_sys=True)`;
      return { cmd: botPython, args: ['-c', boot, 'tutor', ...args] };
    }
    return { cmd: python, args: ['-m', 'sim', 'tutor', ...args] };
  };
}
