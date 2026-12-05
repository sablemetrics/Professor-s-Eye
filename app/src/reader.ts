import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The screen reader's Python (sim/: Sablemetrics' tutor package). Professor's Eye doesn't ship Python: it
 * uses the computer's Python 3 and keeps its own virtual environment with numpy in the app's data folder,
 * set up on first start (a minute, once). Without it the app still records by hand and plays back;
 * auto recording and turn logs wait for it.
 *
 * ponytail: the system Python. Upgrade path: a bundled interpreter (python-build-standalone) per OS.
 */
export type Platform = NodeJS.Platform;

/** Python commands to try, most likely first. */
export function pythonCandidates(platform: Platform = process.platform): { cmd: string; args: string[] }[] {
  return platform === 'win32'
    ? [{ cmd: 'py', args: ['-3'] }, { cmd: 'python', args: [] }, { cmd: 'python3', args: [] }]
    : [{ cmd: 'python3', args: [] }, { cmd: '/opt/homebrew/bin/python3', args: [] }, { cmd: '/usr/local/bin/python3', args: [] }, { cmd: 'python', args: [] }];
}

/** The Python inside a virtual environment. */
export const venvPython = (venv: string, platform: Platform = process.platform) =>
  platform === 'win32' ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python');

/** The first Python 3.10+ found. */
export function findPython(platform: Platform = process.platform): { cmd: string; args: string[] } | null {
  for (const c of pythonCandidates(platform)) {
    const r = spawnSync(c.cmd, [...c.args, '-c', 'import sys; print(sys.version_info >= (3, 10))'], { encoding: 'utf8', timeout: 10000 });
    if (r.status === 0 && r.stdout.trim() === 'True') return c;
  }
  return null;
}

const run = (cmd: string, args: string[], log: (s: string) => void) =>
  new Promise<boolean>((resolve) => {
    const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', (d: Buffer) => log(d.toString()));
    c.stderr.on('data', (d: Buffer) => log(d.toString()));
    c.on('close', (code) => resolve(code === 0));
    c.on('error', () => resolve(false));
  });

/**
 * The reader's Python, ready: `venv` with numpy (created when missing). Resolves with its path, or
 * null (no Python 3.10+ on this computer, or pip failed: the reason goes to `log`).
 */
export async function ensureReader(venv: string, requirements: string, log: (s: string) => void): Promise<string | null> {
  const py = venvPython(venv);
  const ok = () => spawnSync(py, ['-c', 'import numpy'], { timeout: 20000 }).status === 0;
  if (fs.existsSync(py) && ok()) return py;
  const sys = findPython();
  if (!sys) {
    log('No Python 3.10 or newer found: install it from python.org to read the screen (auto recording, turn logs).');
    return null;
  }
  log('Setting up the screen reader (once)…');
  if (!fs.existsSync(py) && !(await run(sys.cmd, [...sys.args, '-m', 'venv', venv], log))) return null;
  if (!(await run(py, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', requirements], log))) return null;
  return ok() ? py : null;
}
