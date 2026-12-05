import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { TutorGameLog } from '@sablemetrics/shared';
import { loadDex, matchYourTeam, type Dex } from './reverse';
import { readMyTeams, type MyTeam } from './opponent';

/**
 * Results Log (it moved here from Sablemetrics' Tools): your own games, filled in from your match footage. Every
 * recording the reader has turned into a turn log (`<recording>.log.json`, from a recording, a stream or watching live)
 * is one game: the result, both sixes from team preview, the Pokémon each side brought (seen in battle), and which of
 * your saved teams it was (the one that matches most of your Pokémon, as View Opponent's Team picks it). You can
 * correct a game (result, team, notes) or hide it; those edits live in `results.json` beside the saved teams.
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
  /** Your saved team it matches (null: none saved, or none close), and whether you picked it by hand. */
  team: { id: number; name: string } | null;
  teamPicked: boolean;
  notes: string;
  hidden: boolean;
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

/** One recording's log as a game (null: no battle in it). */
export function gameFrom(file: string, log: TutorGameLog, teams: MyTeam[], edit: Edit = {}, dex?: Dex): ResultsGame | null {
  const yours = (log.preview?.you ?? []).filter(Boolean);
  const theirs = (log.preview?.foe ?? []).filter(Boolean);
  const seen = (side: 'you' | 'foe') => Object.keys((log.sides as Record<string, { seen?: Record<string, unknown> }> | undefined)?.[side]?.seen ?? {});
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
  const result = edit.result !== undefined ? edit.result : (RESULT[String(log.result ?? '').toLowerCase()] ?? null);
  return {
    file,
    at: playedAt(file),
    result,
    yours,
    theirs,
    brought: seen('you'),
    theirBrought: seen('foe'),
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
    let files: string[] = [];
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
