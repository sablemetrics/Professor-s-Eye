import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_DATABASE_SOURCE } from '@sablemetrics/shared';
import { SHARED_FOLDER, dataRoot } from './dataFolder';
import type { Dex, DexMon } from './reverse';

/**
 * The published database, pulled and used as it is: the Pokedex app publishes it to github.com/sablemetrics/database
 * (data/: CSV files and manifest.json), and Professor's Eye copies the files it reads, unchanged, into the shared save
 * folder's Database/data/, one copy for every app on the computer. The screen reader reads them there (sim/db.py, through
 * PROFEYE_GAME_DATA) and so does View Opponent's Team (`publishedDex`). Pulled at start when the last check is over
 * PULL_EVERY old (index.ts, app/src/main.ts), and on request.
 *
 * GET  /api/game-data          GameDataStatus
 * POST /api/game-data/update   pull now → GameDataStatus
 *
 * PROFEYE_GAME_DATA: another folder (tests). .pulled.json in the folder: which commit it is and when it was checked.
 */
export const GAME_DATA_FILES = ['pokemon', 'abilities', 'items', 'moves', 'pokemon_abilities', 'learnsets'].map((t) => `${t}.csv`);
export const PULL_EVERY = 12 * 3600_000;

export interface GameDataStatus {
  source: string;
  /** The commit the files here are from, null before the first pull. */
  version: string | null;
  publishedAt: string | null;
  pulledAt: string | null;
  checkedAt: string | null;
  /** The last pull's problem (offline, GitHub's limit), else null. */
  error: string | null;
  hasData: boolean;
  running: boolean;
}

export const gameDataDir = () =>
  process.env.PROFEYE_GAME_DATA ?? path.join(dataRoot('professorseye'), SHARED_FOLDER.database, DEFAULT_DATABASE_SOURCE.folder);
const stateFile = () => path.join(gameDataDir(), '.pulled.json');
const hasData = () => GAME_DATA_FILES.every((f) => fs.existsSync(path.join(gameDataDir(), f)));
let running: Promise<GameDataStatus> | null = null;

export function gameDataStatus(): GameDataStatus {
  let s: Partial<GameDataStatus> = {};
  try {
    s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    /* never pulled */
  }
  const { repo, folder } = DEFAULT_DATABASE_SOURCE;
  return {
    source: `${repo}/${folder}`,
    version: s.version ?? null,
    publishedAt: s.publishedAt ?? null,
    pulledAt: s.pulledAt ?? null,
    checkedAt: s.checkedAt ?? null,
    error: s.error ?? null,
    hasData: hasData(),
    running: !!running,
  };
}

/** Pull the published files when GitHub has a newer commit (or they're missing here); one pull at a time. */
export function pullGameData(get: typeof fetch = fetch): Promise<GameDataStatus> {
  running ??= pull(get).finally(() => (running = null));
  return running;
}

async function pull(get: typeof fetch): Promise<GameDataStatus> {
  const { repo, branch, folder } = DEFAULT_DATABASE_SOURCE;
  const before = gameDataStatus();
  const save = (s: Partial<GameDataStatus>) => {
    fs.mkdirSync(gameDataDir(), { recursive: true });
    const { version, publishedAt, pulledAt } = before;
    fs.writeFileSync(stateFile(), JSON.stringify({ version, publishedAt, pulledAt, checkedAt: new Date().toISOString(), error: null, ...s }, null, 2));
  };
  try {
    const headers = { 'User-Agent': 'professors-eye', Accept: 'application/vnd.github+json' };
    const res = await get(`https://api.github.com/repos/${repo}/commits?sha=${branch}&path=${folder}&per_page=1`, { headers });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for the database's latest version`);
    const [last] = (await res.json()) as { sha: string; commit: { committer: { date: string } } }[];
    if (!last) throw new Error('GitHub has no published database');
    if (last.sha === before.version && before.hasData) {
      save({});
    } else {
      // Every file first, then into place: a failed pull leaves the last good copy.
      const files: [string, Buffer][] = [];
      for (const f of [...GAME_DATA_FILES, 'manifest.json']) {
        const r = await get(`https://raw.githubusercontent.com/${repo}/${last.sha}/${folder}/${f}`, { headers: { 'User-Agent': 'professors-eye' } });
        if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${f}`);
        files.push([f, Buffer.from(await r.arrayBuffer())]);
      }
      fs.mkdirSync(gameDataDir(), { recursive: true });
      for (const [f, body] of files) {
        const to = path.join(gameDataDir(), f);
        fs.writeFileSync(`${to}.part`, body);
        fs.renameSync(`${to}.part`, to);
      }
      save({ version: last.sha, publishedAt: last.commit.committer.date, pulledAt: new Date().toISOString() });
    }
  } catch (e) {
    save({ error: e instanceof Error ? e.message : String(e) });
  }
  return gameDataStatus();
}

/** At start: pull when the files are missing or the last check is old (in the background; failures are kept for the page). */
export function pullIfDue(get: typeof fetch = fetch) {
  const s = gameDataStatus();
  if (!s.hasData || !s.checkedAt || Date.now() - Date.parse(s.checkedAt) > PULL_EVERY) void pullGameData(get);
}

/** A CSV file's rows by its header (RFC 4180: quoted fields may hold commas, quotes and line breaks). */
export function readCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endRow = () => {
    row.push(field);
    rows.push(row);
    row = [];
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else field += c;
  }
  if (field || row.length) endRow();
  const [head = [], ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

let cache: { key: string; dex: Dex } | null = null;
/** View Opponent's Team's game data from the pulled files, or null when there are none. */
export function publishedDex(): Dex | null {
  if (!hasData()) return null;
  const file = (f: string) => path.join(gameDataDir(), f);
  const key = GAME_DATA_FILES.map((f) => fs.statSync(file(f)).mtimeMs).join(':');
  if (cache?.key === key) return cache.dex;
  const csv = (t: string) => readCsv(fs.readFileSync(file(`${t}.csv`), 'utf8'));
  const abilities: Record<string, string[]> = {};
  for (const r of csv('pokemon_abilities')) (abilities[r.pokemon!] ??= []).push(r.ability!);
  const learnsets: Record<string, string[]> = {};
  for (const r of csv('learnsets')) (learnsets[r.pokemon!] ??= []).push(r.move!);
  const pokemon: DexMon[] = csv('pokemon').map((r) => ({
    slug: r.slug!,
    name: r.name!,
    form: r.form || null,
    types: [r.type1, r.type2].filter((t): t is string => !!t),
    base: { hp: +r.hp!, atk: +r.atk!, def: +r.def!, spa: +r.spa!, spd: +r.spd!, spe: +r.spe! },
    ...(r.is_mega === '1' ? { megaOf: r.mega_base!, stone: r.mega_stone!, ability: abilities[r.slug!]?.[0] } : {}),
  }));
  const dex: Dex = { pokemon, learnsets, items: csv('items').map((r) => r.name!) };
  cache = { key, dex };
  return dex;
}

export function gameDataRoutes(app: FastifyInstance) {
  app.get('/api/game-data', async () => gameDataStatus());
  app.post('/api/game-data/update', async () => pullGameData());
}
