import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

/**
 * The shared save folder every Sablemetrics app runs off (user request, 2026-11-23): one folder, by default
 * ~/Documents/Sablemetrics, holding what the apps share, plus a subfolder for each app's own data:
 *
 *   manifest.json            the folder's format version (an app refuses a newer format than it knows)
 *   Database/sablemetrics.db      the published database every app reads (the Pokedex app keeps its build database apart)
 *   Teams/<id>.json          saved teams, one file per team
 *   Pictures/                downloaded Pokémon pictures
 *   Sablemetrics/  ProfessorsEye/  PSS/  BillBot/  Pokedex/   each app's own data (Professor's Eye's replays: ProfessorsEye/Replays)
 *
 * Which folder: SABLEMETRICS_DATA_ROOT (developers, tests), else the app's own choice, else the choice shared by all the
 * apps, else the default. The choices live in folders.json in the OS's settings folder (never in the data folder, so
 * moving the data folder can't lose track of it). Caches and secrets (Python environments, repository clones, tokens)
 * stay in each app's system folder, not here.
 *
 * Shared with the other apps (their sync scripts copy this file): keep it free of Sablemetrics-only imports.
 */

export type AppId = 'sablemetrics' | 'professorseye' | 'pss' | 'billbot' | 'pokedex';

/** Each app's own subfolder. */
export const APP_FOLDER: Record<AppId, string> = {
  sablemetrics: 'Sablemetrics',
  professorseye: 'ProfessorsEye',
  pss: 'PSS',
  billbot: 'BillBot',
  pokedex: 'Pokedex',
};

/** The shared parts of the folder. */
export const SHARED_FOLDER = { database: 'Database', teams: 'Teams', pictures: 'Pictures' } as const;

/** The folder format this code reads and writes. */
export const FOLDER_FORMAT = 1;

export interface FolderManifest {
  format: number;
  createdAt: string;
  createdBy: AppId;
}

export interface FolderChoices {
  /** The folder every app uses unless it has its own choice. */
  shared?: string;
  /** An app's own choice. */
  apps?: Partial<Record<AppId, string>>;
  /** A folder change waiting for each app's next launch: its data moves from `from` (applyPendingMove). */
  pending?: { from: string; to: string; apps: AppId[] }[];
}

/** Where folders.json lives: the OS's per-user settings folder (SABLEMETRICS_CONFIG_DIR overrides it). */
export function configDir(env: NodeJS.ProcessEnv = process.env, platform = process.platform, home = os.homedir()): string {
  if (env.SABLEMETRICS_CONFIG_DIR) return env.SABLEMETRICS_CONFIG_DIR;
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Sablemetrics');
  if (platform === 'win32') return path.join(env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'Sablemetrics');
  return path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'sablemetrics');
}

/** The default data folder: Documents/Sablemetrics in the user's home (macOS, Windows, Linux alike). */
export function defaultDataRoot(env: NodeJS.ProcessEnv = process.env, platform = process.platform, home = os.homedir()): string {
  const userHome = platform === 'win32' ? (env.USERPROFILE ?? home) : home;
  return path.join(userHome, 'Documents', 'Sablemetrics');
}

const choicesFile = (env?: NodeJS.ProcessEnv) => path.join(configDir(env), 'folders.json');

export function readChoices(env: NodeJS.ProcessEnv = process.env): FolderChoices {
  try {
    const c = JSON.parse(fs.readFileSync(choicesFile(env), 'utf8')) as FolderChoices;
    return c && typeof c === 'object' ? c : {};
  } catch {
    return {};
  }
}

/** The data folder an app runs off, and where that choice came from. */
export function resolveDataRoot(app: AppId, env: NodeJS.ProcessEnv = process.env): { root: string; from: 'env' | 'app' | 'shared' | 'default' } {
  if (env.SABLEMETRICS_DATA_ROOT) return { root: path.resolve(env.SABLEMETRICS_DATA_ROOT), from: 'env' };
  const c = readChoices(env);
  const own = c.apps?.[app];
  if (typeof own === 'string' && path.isAbsolute(own)) return { root: own, from: 'app' };
  if (typeof c.shared === 'string' && path.isAbsolute(c.shared)) return { root: c.shared, from: 'shared' };
  return { root: defaultDataRoot(env), from: 'default' };
}

export const dataRoot = (app: AppId, env: NodeJS.ProcessEnv = process.env) => resolveDataRoot(app, env).root;
export const appDataDir = (app: AppId, env: NodeJS.ProcessEnv = process.env) => path.join(dataRoot(app, env), APP_FOLDER[app]);
export const sharedDir = (part: keyof typeof SHARED_FOLDER, app: AppId, env: NodeJS.ProcessEnv = process.env) =>
  path.join(dataRoot(app, env), SHARED_FOLDER[part]);

/**
 * Save an app's folder choice. `forAll`: it becomes the shared choice (and the app's own choice is cleared, so it follows
 * the shared one); else only this app uses it. `dir` null: back to the shared choice / the default.
 */
export function chooseDataRoot(app: AppId, dir: string | null, forAll: boolean, env: NodeJS.ProcessEnv = process.env): FolderChoices {
  if (dir != null && !path.isAbsolute(dir)) throw new Error('The data folder must be a full path.');
  const c = readChoices(env);
  const apps = { ...(c.apps ?? {}) };
  delete apps[app];
  const before = resolveDataRoot(app, env).root;
  const next: FolderChoices = forAll ? { ...c, shared: dir ?? undefined, apps } : { ...c, apps: dir ? { ...apps, [app]: dir } : apps };
  // The data follows on each app's next launch (when nothing has it open): every app for a shared change, else this one.
  const after = dir ?? (forAll ? defaultDataRoot(env) : (next.shared ?? defaultDataRoot(env)));
  if (path.resolve(after) !== path.resolve(before))
    next.pending = [...(c.pending ?? []).filter((p) => path.resolve(p.to) !== path.resolve(after)), { from: before, to: after, apps: forAll ? (Object.keys(APP_FOLDER) as AppId[]) : [app] }];
  fs.mkdirSync(configDir(env), { recursive: true });
  writeAtomic(choicesFile(env), JSON.stringify(next, null, 2));
  return next;
}

/**
 * On an app's launch, before it opens anything: a folder change waiting for it moves its data across. The shared parts
 * (database, teams, pictures) move with the first app to launch; each app moves its own subfolder. Nothing moves over
 * data already in the new folder. Returns what moved.
 */
export function applyPendingMove(app: AppId, env: NodeJS.ProcessEnv = process.env): string[] {
  const c = readChoices(env);
  const root = resolveDataRoot(app, env).root;
  const mine = (c.pending ?? []).filter((p) => p.apps.includes(app) && path.resolve(p.to) === path.resolve(root));
  if (!mine.length) return [];
  const moved: string[] = [];
  for (const p of mine) {
    for (const part of [...Object.values(SHARED_FOLDER), APP_FOLDER[app]]) {
      const from = path.join(p.from, part);
      const to = path.join(p.to, part);
      if (fs.existsSync(from) && (!fs.existsSync(to) || fs.readdirSync(to).length === 0)) {
        if (fs.existsSync(to)) fs.rmdirSync(to);
        if (moveInto(from, to)) moved.push(part);
      }
    }
  }
  const pending = (c.pending ?? [])
    .map((p) => (mine.includes(p) ? { ...p, apps: p.apps.filter((a) => a !== app) } : p))
    .filter((p) => p.apps.length);
  fs.mkdirSync(configDir(env), { recursive: true });
  writeAtomic(choicesFile(env), JSON.stringify({ ...c, pending: pending.length ? pending : undefined }, null, 2));
  return moved;
}

/** Write a file so a reader never sees half of it: to a temporary file beside it, then renamed into place. */
export function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/**
 * Make sure the folder has its layout (shared parts and this app's subfolder) and a manifest. Throws when the folder
 * was made by a newer version of the apps (a format this code doesn't know), so nothing writes over it.
 */
export function ensureDataFolder(root: string, app: AppId, now = new Date()): FolderManifest {
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, 'manifest.json');
  let manifest: FolderManifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as FolderManifest;
  } catch {
    manifest = { format: FOLDER_FORMAT, createdAt: now.toISOString(), createdBy: app };
    writeAtomic(file, JSON.stringify(manifest, null, 2));
  }
  if (typeof manifest.format === 'number' && manifest.format > FOLDER_FORMAT)
    throw new Error(`The data folder ${root} was set up by a newer version of the Sablemetrics apps (format ${manifest.format}). Update this app.`);
  for (const p of [...Object.values(SHARED_FOLDER), APP_FOLDER[app]]) fs.mkdirSync(path.join(root, p), { recursive: true });
  return manifest;
}

/** Move a file or folder, across disks too (rename, else copy and remove). Skips a source that doesn't exist. */
export function moveInto(from: string, to: string): boolean {
  if (!fs.existsSync(from)) return false;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch {
    fs.cpSync(from, to, { recursive: true, errorOnExist: false, force: false });
    fs.rmSync(from, { recursive: true, force: true });
  }
  return true;
}

/**
 * One-time move of an app's data from where it used to live into the shared folder. `moves` maps old paths to new
 * ones; each moves only when the new one doesn't exist yet (never over newer data). A database is copied to
 * `backupDir` first. A note in the old folder says where things went and lists what stayed behind for the user to
 * review. Returns what moved.
 */
export function migrateLegacy(opts: {
  oldDir: string;
  moves: { from: string; to: string; backup?: boolean; copy?: boolean }[];
  backupDir: string;
  now?: Date;
}): string[] {
  const moved: string[] = [];
  const stamp = (opts.now ?? new Date()).toISOString().slice(0, 10);
  for (const m of opts.moves) {
    if (!fs.existsSync(m.from)) continue;
    // A folder whose destination already exists (made empty by a first launch, or holding new files): merge it, item
    // by item, never over a file already there.
    if (fs.existsSync(m.to) && fs.statSync(m.from).isDirectory() && fs.statSync(m.to).isDirectory()) {
      const items = fs.readdirSync(m.from).filter((f) => !fs.existsSync(path.join(m.to, f)));
      for (const f of items) moveInto(path.join(m.from, f), path.join(m.to, f));
      if (items.length) moved.push(`${path.relative(opts.oldDir, m.from) || path.basename(m.from)} (${items.length} item${items.length === 1 ? '' : 's'})`);
      if (!fs.readdirSync(m.from).length) fs.rmdirSync(m.from);
      continue;
    }
    if (fs.existsSync(m.to)) continue;
    if (m.backup) {
      fs.mkdirSync(opts.backupDir, { recursive: true });
      fs.copyFileSync(m.from, path.join(opts.backupDir, `before-move-${stamp}-${path.basename(m.from)}`));
    }
    if (m.copy) {
      fs.mkdirSync(path.dirname(m.to), { recursive: true });
      fs.cpSync(m.from, m.to, { recursive: true });
      moved.push(`${path.relative(opts.oldDir, m.from) || path.basename(m.from)} (copied: another app had it open)`);
    } else if (moveInto(m.from, m.to)) moved.push(path.relative(opts.oldDir, m.from) || path.basename(m.from));
  }
  if (moved.length && fs.existsSync(opts.oldDir)) {
    const left = fs.readdirSync(opts.oldDir).filter((f) => !f.startsWith('.') && f !== 'MOVED.txt');
    const target = opts.moves[0] ? path.dirname(path.dirname(opts.moves[0].to)) : '';
    fs.appendFileSync(
      path.join(opts.oldDir, 'MOVED.txt'),
      `Moved on ${stamp} to the shared Sablemetrics folder (${target}):\n${moved.map((m) => `  ${m}`).join('\n')}\n\n` +
        `Still here, for you to review (left in place; delete what you don't need):\n${left.map((f) => `  ${f}`).join('\n') || '  (nothing)'}\n\n`,
    );
  }
  return moved;
}

/** Other programs that have a file open (macOS and Linux: lsof; elsewhere none known). */
export function openElsewhere(file: string): number[] {
  if (process.platform === 'win32' || !fs.existsSync(file)) return [];
  const r = spawnSync('lsof', ['-t', file], { encoding: 'utf8' });
  return (r.stdout ?? '').split('\n').map(Number).filter((p) => p && p !== process.pid);
}

/** The OS's folder picker (Finder on a Mac, PowerShell on Windows, zenity on Linux): the chosen folder, or null. */
export function pickFolder(prompt = 'Sablemetrics data folder:', platform = process.platform): Promise<string | null> {
  const [cmd, args]: [string, string[]] =
    platform === 'darwin'
      ? ['osascript', ['-e', `POSIX path of (choose folder with prompt ${JSON.stringify(prompt)})`]]
      : platform === 'win32'
        ? ['powershell', ['-NoProfile', '-Command',
          `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = ${JSON.stringify(prompt)}; if ($d.ShowDialog() -eq "OK") { $d.SelectedPath }`]]
        : ['zenity', ['--file-selection', '--directory', `--title=${prompt}`]];
  return new Promise((resolve) => {
    const c = spawn(cmd, args);
    let out = '';
    c.stdout.on('data', (d: Buffer) => (out += d.toString()));
    c.on('close', (code) => {
      const dir = out.trim().replace(/[\\/]$/, '');
      resolve(code === 0 && dir && fs.existsSync(dir) ? dir : null);
    });
    c.on('error', () => resolve(null));
  });
}

/** Show a folder in the OS's file manager. */
export function revealFolder(dir: string, platform = process.platform): void {
  const cmd = platform === 'darwin' ? 'open' : platform === 'win32' ? 'explorer' : 'xdg-open';
  spawn(cmd, [dir], { detached: true, stdio: 'ignore' }).unref();
}
