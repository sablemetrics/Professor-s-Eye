import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { parsePaste, type TutorGameLog } from '@sablemetrics/shared';
import { byName, linkNames, loadDex, matchYourTeam, type Dex } from './reverse';
import { readMyTeams, type MyTeam } from './opponent';

/**
 * Results Log (it moved here from Sablemetrics' Tools): your own games, filled in from your match footage. Every
 * recording the reader has turned into a turn log (`<recording>.log.json`, from a recording, a stream or watching live)
 * is one game: the result, both sixes from team preview, the Pokémon each side brought (seen in battle), and which of
 * your saved teams it was (the one that matches most of your Pokémon, as View Opponent's Team picks it). You can
 * correct a game (result, team, notes) or hide it; those edits live in `results.json` beside the saved teams.
 * Who knocked out whom comes along too (`kos`), for the page's matchups.
 *
 * GET /api/results               → ResultsGame[] (newest first)
 * PUT /api/results/:file         { result?, team?, notes?, hidden? } → the game
 */

export type GameResult = 'win' | 'loss' | 'tie';

export interface ResultsGame {
  /** The recording it came from (its file name: also when it was played). */
  file: string;
  at: string | null;
  result: GameResult | null;
  /** Your six and theirs, from team preview (names as the game shows them). */
  yours: string[];
  theirs: string[];
  /** The Pokémon each side brought (seen in battle). */
  brought: string[];
  theirBrought: string[];
  /** Knockouts by a move, once per Pokémon (`foe`: theirs knocked out yours). */
  kos: Knockout[];
  /** Your saved team it matches (null: none saved, or none close), and whether you picked it by hand. */
  team: { id: number; name: string } | null;
  teamPicked: boolean;
  notes: string;
  hidden: boolean;
}

export interface Knockout {
  by: string;
  target: string;
  foe: boolean;
}

interface Edit {
  result?: GameResult | null;
  team?: number | null;
  notes?: string;
  hidden?: boolean;
}

/** "2026-11-04 21-11-33.log.json" → "2026-11-04T21:11:33" (local time, as the recorder names files). */
export function playedAt(file: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T_](\d{2})-(\d{2})-(\d{2})/.exec(file);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}` : null;
}

const RESULT: Record<string, GameResult> = { won: 'win', lost: 'loss', win: 'win', loss: 'loss', tie: 'tie', draw: 'tie' };

/** The closest of `names` to a misread one, at least `min` alike (1 − edits / length). */
function closest(text: string, names: string[], min: number): string | undefined {
  const a = text.toLowerCase();
  let best: string | undefined;
  for (const n of names) {
    const b = n.toLowerCase();
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    const alike = 1 - row[b.length]! / Math.max(a.length, b.length);
    if (alike >= min && (best === undefined || alike > min)) [best, min] = [n, alike];
  }
  return best;
}

/** A name as the screen reader read it: "he opposing Kingambit" is theirs, whichever side it was filed under. */
const readName = (raw: string, foe: boolean) => {
  const m = /opposing\b(.*)$/i.exec(raw);
  return { foe: !!m || foe, text: (m ? m[1]! : raw).replace(/^[^\p{L}]+/u, '').trim() };
};

/**
 * Who each name in the battle text is: the Pokémon by that name, your nickname for it (the saved team's), the one it's a
 * misread of ("Atmarouge", "Regicleki": one already in this battle first), or their nickname by its moves (when team
 * preview was read). Anything else stays as read; null when there's no name in it.
 */
export function battleNames(log: TutorGameLog, dex: Dex, paste = '') {
  const read = (['you', 'foe'] as const).flatMap((side) =>
    Object.entries(log.sides?.[side]?.seen ?? {}).map(([raw, m]) => ({ ...readName(raw, side === 'foe'), moves: m.moves ?? [] })),
  );
  const nicknames = new Map(parsePaste(paste).flatMap((p) => (p.nickname ? [[p.nickname.toLowerCase(), byName(dex, p.species)?.name ?? p.species] as const] : [])));
  const all = [...new Set(dex.pokemon.map((p) => p.name))];
  const names = new Map<string, string>();
  for (const foe of [false, true]) {
    const side = read.filter((r) => r.foe === foe && r.text);
    const sure = (text: string) => (foe ? undefined : nicknames.get(text.toLowerCase())) ?? byName(dex, text)?.name;
    const here = side.flatMap((r) => sure(r.text) ?? []);
    const known = side.map((r) => ({ ...r, name: sure(r.text) ?? closest(r.text, here, 0.6) ?? closest(r.text, all, 0.7) }));
    const six = foe ? (log.preview?.foe ?? []).map((key) => ({ key, species: byName(dex, key) })) : [];
    const linked = linkNames(dex, [...new Set(known.map((r) => r.name ?? r.text))], six, (a) => known.filter((r) => r.text === a).flatMap((r) => r.moves));
    for (const r of known) {
      const key = linked.get(r.text);
      names.set(`${foe}:${r.text}`, r.name ?? (key ? byName(dex, key)?.name ?? key : r.text));
    }
  }
  return (raw: string, foe: boolean): { name: string; foe: boolean } | null => {
    const r = readName(raw, foe);
    return r.text ? { name: names.get(`${r.foe}:${r.text}`) ?? r.text, foe: r.foe } : null;
  };
}

/** What can come between a move and the knockout it made. Anything else (recoil, an item, a switch) ends the move. */
const MOVE_RESULTS = new Set(['hp', 'effective', 'crit', 'fainted', 'protected', 'avoided', 'immune']);

/**
 * Knockouts by the other side's move. Recoil, an ally's move and other causes the game's text names aren't credited.
 *
 * ponytail: end-of-turn damage the text doesn't name (a misread burn line) right after a move counts as that move's.
 * Upgrade path: tell residual damage apart in the reader (tracker.py).
 */
export function knockouts(log: TutorGameLog, nameOf: ReturnType<typeof battleNames>): Knockout[] {
  const out: Knockout[] = [];
  const down = new Set<string>();
  for (const t of log.log ?? []) {
    let by: { name: string; foe: boolean } | null = null;
    for (const e of t.events) {
      if (e.type === 'move_used') by = nameOf(String(e.actor), !!e.foe);
      else if (!MOVE_RESULTS.has(e.type)) by = null;
      else if (e.type === 'fainted') {
        const x = nameOf(String(e.actor), !!e.foe);
        if (!x || down.has(`${x.foe}:${x.name}`)) continue; // the same faint read twice
        down.add(`${x.foe}:${x.name}`);
        if (by && by.foe !== x.foe) out.push({ by: by.name, target: x.name, foe: by.foe });
      }
    }
  }
  return out;
}

/** One recording's log as a game (null: no battle in it). */
export function gameFrom(file: string, log: TutorGameLog, teams: MyTeam[], edit: Edit = {}, dex?: Dex): ResultsGame | null {
  const yours = (log.preview?.you ?? []).filter(Boolean);
  const theirs = (log.preview?.foe ?? []).filter(Boolean);
  if (!yours.length && !theirs.length && !Array.isArray(log.log)) return null;
  const auto = (() => {
    if (!teams.length || !yours.length) return null;
    const ranked = teams
      .map((t) => ({ t, m: matchYourTeam(log, t.paste, dex) }))
      .sort((a, b) => a.m.missing.length - b.m.missing.length || b.m.matched - a.m.matched);
    const best = ranked[0];
    // Close enough to call it that team: at least four of your six are on it.
    return best && best.m.matched >= 4 ? best.t : null;
  })();
  const picked = edit.team == null ? null : teams.find((t) => t.id === edit.team) ?? null;
  const team = picked ?? auto;
  const nameOf = battleNames(log, dex ?? loadDex(), team?.paste);
  const seen = (['you', 'foe'] as const).flatMap((side) => Object.keys(log.sides?.[side]?.seen ?? {}).flatMap((raw) => nameOf(raw, side === 'foe') ?? []));
  const brought = (foe: boolean) => [...new Set(seen.filter((x) => x.foe === foe).map((x) => x.name))];
  const result = edit.result !== undefined ? edit.result : (RESULT[String(log.result ?? '').toLowerCase()] ?? null);
  return {
    file,
    at: playedAt(file),
    result,
    yours,
    theirs,
    brought: brought(false),
    theirBrought: brought(true),
    kos: knockouts(log, nameOf),
    team: team && { id: team.id, name: team.name },
    teamPicked: !!picked,
    notes: edit.notes ?? '',
    hidden: !!edit.hidden,
  };
}

export function resultsRoutes(app: FastifyInstance, opts: { dataDir: string; teamsDir: string; recordingsDir: () => string; dex?: Dex }) {
  const editsFile = path.join(opts.dataDir, 'results.json');
  const readJson = <T>(f: string, fallback: T): T => {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8')) as T;
    } catch {
      return fallback;
    }
  };
  let dex: Dex | undefined = opts.dex;
  const getDex = () => (dex ??= loadDex());
  const one = (file: string, teams: MyTeam[], edits: Record<string, Edit>) => {
    const log = readJson<TutorGameLog | null>(path.join(opts.recordingsDir(), file), null);
    return log ? gameFrom(file.replace(/\.log\.json$/, ''), log, teams, edits[file.replace(/\.log\.json$/, '')], getDex()) : null;
  };

  app.get('/api/results', async () => {
    const dir = opts.recordingsDir();
    let files: string[];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.log.json'));
    } catch {
      return [];
    }
    const teams = readMyTeams(opts.teamsDir);
    const edits = readJson<Record<string, Edit>>(editsFile, {});
    return files
      .map((f) => one(f, teams, edits))
      .filter((g): g is ResultsGame => !!g)
      .sort((a, b) => (b.at ?? b.file).localeCompare(a.at ?? a.file));
  });

  app.put<{ Params: { file: string }; Body: Edit }>(
    '/api/results/:file',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            result: { anyOf: [{ type: 'null' }, { type: 'string', enum: ['win', 'loss', 'tie'] }] },
            team: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 1 }] },
            notes: { type: 'string', maxLength: 2000 },
            hidden: { type: 'boolean' },
          },
        },
      },
    },
    async (req, reply) => {
      const file = path.basename(req.params.file);
      if (!fs.existsSync(path.join(opts.recordingsDir(), `${file}.log.json`)))
        return reply.code(404).send({ error: 'not_found', message: 'No turn log for that recording.' });
      const edits = readJson<Record<string, Edit>>(editsFile, {});
      edits[file] = { ...edits[file], ...req.body };
      fs.mkdirSync(opts.dataDir, { recursive: true });
      fs.writeFileSync(editsFile, JSON.stringify(edits, null, 1));
      return one(`${file}.log.json`, readMyTeams(opts.teamsDir), edits);
    },
  );
}
