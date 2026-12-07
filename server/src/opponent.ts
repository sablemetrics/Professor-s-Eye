import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { formatPaste, parsePaste, type PasteSet, type ReversedTeam, type TutorGameLog } from '@sablemetrics/shared';
import { matchYourTeam, readTeam, reverseOpponent, type Dex } from './reverse';
import { writeAtomic } from './dataFolder';

/**
 * Your teams and View Opponent's Team (Professor's Eye only, on its own: no Sablemetrics needed):
 *
 *   GET /api/my-teams                   your teams: every team in the shared Teams/ folder (Sablemetrics' too)
 *   POST /api/my-teams                  { name, paste } → the team (400 for a paste with Pokémon the game data lacks)
 *   PUT / DELETE /api/my-teams/:id      rename or replace / remove one
 *   POST /api/my-teams/match            { log } → { team: { id, name } | null }: the saved team with every one of your
 *                                       Pokémon the recording showed (the Match Viewer's "Your team"; null: Team Not Found)
 *   POST /api/opponent-team             { log, team?: id } → OpponentTeam: the team you picked, else the one that best
 *                                       matches the recording (your Pokémon in it), what the match showed of theirs and
 *                                       what it proves about their stats (reverse.ts); `mismatch`: your Pokémon in the
 *                                       recording that team doesn't have (shown as an error)
 */
export interface MyTeam {
  id: number;
  name: string;
  paste: string;
  species: string[];
  savedAt: string;
  /** When the team was first saved (its file's createdAt). */
  createdAt?: string;
}
export interface OpponentTeam {
  result: ReversedTeam;
  team: { id: number; name: string } | null;
  /** Chosen as the best match (no team was picked). */
  auto: boolean;
  mismatch: string[];
}

/** A team file in the shared Teams/ folder (Sablemetrics writes the same shape: server routes/teamFolder.ts). */
interface TeamFile {
  id: number;
  name: string;
  formatId?: number | null;
  slots?: { species: string | null; nickname: string | null; item: string | null; ability: string | null; nature: string | null; sp: Record<string, number>; moves: string[] }[];
  species?: string[];
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
  paste?: string;
  app?: string;
}

/**
 * Your saved teams: every team file in the shared Teams/ folder (yours from Sablemetrics' Team Builder and the ones
 * imported here), as a paste. A broken or half-synced file is skipped. The Results Log reads them too.
 */
export function readMyTeams(teamsDir: string): MyTeam[] {
  let names: string[];
  try {
    names = fs.readdirSync(teamsDir).filter((f) => /^\d+\.json$/.test(f));
  } catch {
    return [];
  }
  const out: MyTeam[] = [];
  for (const f of names) {
    try {
      const t = JSON.parse(fs.readFileSync(path.join(teamsDir, f), 'utf8')) as TeamFile;
      if (!Number.isInteger(t.id) || !t.paste) continue;
      out.push({ id: t.id, name: t.name, paste: t.paste, species: parsePaste(t.paste).map((x) => x.species), savedAt: t.updatedAt ?? t.createdAt ?? '', createdAt: t.createdAt ?? '' });
    } catch {
      /* skipped */
    }
  }
  return out.sort((a, b) => a.id - b.id);
}

/** Write one team file (a paste checked against the game data first), in the format Sablemetrics reads. */
export function writeTeamFile(teamsDir: string, team: MyTeam, dex: Dex | undefined, prev: TeamFile | null, notes = ''): void {
  const known = new Map(readTeam(team.paste, dex).mons.map((m) => [m.key, m.species.slug]));
  const slots = parsePaste(team.paste, { championsOnly: true }).flatMap((p) => {
    const slug = [...known].find(([k]) => sameName(k, p.species))?.[1];
    return slug ? [{ species: slug, nickname: p.nickname, item: p.item, ability: p.ability, nature: p.nature, sp: { ...p.sp }, moves: [...p.moves, '', '', '', ''].slice(0, 4) }] : [];
  });
  const now = new Date().toISOString();
  const file: TeamFile = {
    ...(prev ?? {}),
    id: team.id,
    name: team.name,
    formatId: prev?.formatId ?? null,
    slots,
    species: slots.map((x) => x.species),
    notes: prev?.notes ?? notes,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
    paste: team.paste,
    app: 'professorseye',
  };
  writeAtomic(path.join(teamsDir, `${team.id}.json`), JSON.stringify(file, null, 1));
}

const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * What a new read of a team adds to what was saved before: each Pokémon read keeps the details this read didn't show
 * (the team summary has no natures or stat points, the Box shows one build at a time), and Pokémon saved before but
 * not in this read stay, up to six (exported for tests).
 * ponytail: a Pokémon swapped out of the team in-game stays until the team is read with six Pokémon again.
 */
export function mergeTeam(now: PasteSet[], before: PasteSet[]): PasteSet[] {
  const merged = now.map((s) => {
    const old = before.find((b) => sameName(b.species, s.species));
    if (!old) return s;
    const moves = [...new Set([...s.moves, ...old.moves].filter(Boolean))].slice(0, 4);
    const sp = Object.values(s.sp).some((v) => v > 0) ? s.sp : old.sp;
    // The name read is the card's: no nickname in this read means none (a misread one isn't kept).
    return { ...s, item: s.item ?? old.item, ability: s.ability ?? old.ability, nature: s.nature ?? old.nature, sp, moves };
  });
  for (const old of before) if (merged.length < 6 && !merged.some((s) => sameName(s.species, old.species))) merged.push(old);
  return merged;
}

/**
 * A team read from Pokémon Champions (the Box, or a team summary): saved in the shared Teams/ folder under its name,
 * updating the team with that name (the newest, if there are several) rather than adding another. Returns its name.
 */
export function importTeam(teamsDir: string, name: string, paste: string, dex?: Dex): string | null {
  const title = name.trim().slice(0, 60);
  const read = parsePaste(paste, { championsOnly: true });
  if (!title || !read.length) return null;
  let prev: TeamFile | null = null;
  try {
    for (const f of fs.readdirSync(teamsDir).filter((x) => /^\d+\.json$/.test(x))) {
      try {
        const t = JSON.parse(fs.readFileSync(path.join(teamsDir, f), 'utf8')) as TeamFile;
        if (Number.isInteger(t.id) && t.name?.trim().toLowerCase() === title.toLowerCase() && (!prev || (t.updatedAt ?? '') > (prev.updatedAt ?? ''))) prev = t;
      } catch {
        /* skipped */
      }
    }
  } catch {
    fs.mkdirSync(teamsDir, { recursive: true });
  }
  const merged = formatPaste(mergeTeam(read, parsePaste(prev?.paste ?? '', { championsOnly: true })));
  const team: MyTeam = { id: prev?.id ?? nextTeamId(teamsDir), name: prev?.name ?? title, paste: merged, species: [], savedAt: '' };
  writeTeamFile(teamsDir, team, dex, prev, 'Imported from Pokémon Champions by the Match Recorder.');
  return team.name;
}

/** The saved team holding every one of your Pokémon the recording showed: the one matching most, else null. */
export function findYourTeam(log: TutorGameLog, teams: MyTeam[], dex?: Dex): MyTeam | null {
  return (
    teams
      .map((t) => ({ t, m: matchYourTeam(log, t.paste, dex) }))
      .filter(({ m }) => m.matched > 0 && !m.missing.length)
      .sort((a, b) => b.m.matched - a.m.matched || b.t.savedAt.localeCompare(a.t.savedAt))[0]?.t ?? null
  );
}

/** The next free team id across every app's team files. */
export const nextTeamId = (teamsDir: string): number => {
  try {
    return Math.max(0, ...fs.readdirSync(teamsDir).map((f) => Number(/^(\d+)\.json$/.exec(f)?.[1] ?? 0))) + 1;
  } catch {
    return 1;
  }
};

export function opponentRoutes(app: FastifyInstance, teamsDir: string, dex?: Dex) {
  const read = (): MyTeam[] => readMyTeams(teamsDir);
  const prevFile = (id: number): TeamFile | null => {
    try {
      return JSON.parse(fs.readFileSync(path.join(teamsDir, `${id}.json`), 'utf8')) as TeamFile;
    } catch {
      return null;
    }
  };
  /** A paste checked: every Pokémon known (else a 400 naming them). */
  const check = (paste: unknown): { paste: string; species: string[] } | { error: string } => {
    const text = typeof paste === 'string' ? paste.trim() : '';
    const sets = parsePaste(text, { championsOnly: true });
    if (!sets.length) return { error: 'Paste your team (a Showdown paste, as the Sablemetrics Team Builder exports it).' };
    const { unknown } = readTeam(text, dex);
    if (unknown.length) return { error: `Not a Pokémon in Pokémon Champions (check the spelling): ${unknown.join(', ')}.` };
    return { paste: text, species: sets.map((x) => x.species) };
  };
  const nameOf = (x: unknown, teams: MyTeam[]) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 60) : `Team ${teams.length + 1}`);

  app.get('/api/my-teams', async () => read());
  app.post<{ Body: { name?: unknown; paste?: unknown } }>('/api/my-teams', async (req, reply) => {
    const teams = read();
    const c = check(req.body?.paste);
    if ('error' in c) return reply.code(400).send({ error: 'bad_request', message: c.error });
    const team: MyTeam = { id: nextTeamId(teamsDir), name: nameOf(req.body?.name, teams), ...c, savedAt: new Date().toISOString() };
    writeTeamFile(teamsDir, team, dex, null);
    return team;
  });
  app.put<{ Params: { id: string }; Body: { name?: unknown; paste?: unknown } }>('/api/my-teams/:id', async (req, reply) => {
    const teams = read();
    const at = teams.findIndex((t) => t.id === Number(req.params.id));
    if (at < 0) return reply.code(404).send({ error: 'not_found', message: 'Team not found.' });
    const c = req.body?.paste === undefined ? { paste: teams[at]!.paste, species: teams[at]!.species } : check(req.body.paste);
    if ('error' in c) return reply.code(400).send({ error: 'bad_request', message: c.error });
    teams[at] = { ...teams[at]!, ...c, name: req.body?.name === undefined ? teams[at]!.name : nameOf(req.body.name, teams), savedAt: new Date().toISOString() };
    writeTeamFile(teamsDir, teams[at]!, dex, prevFile(teams[at]!.id));
    return teams[at];
  });
  app.delete<{ Params: { id: string } }>('/api/my-teams/:id', async (req) => {
    const id = Number(req.params.id);
    if (Number.isInteger(id) && id > 0) fs.rmSync(path.join(teamsDir, `${id}.json`), { force: true });
    return { deleted: true };
  });
  app.post<{ Body: { log?: TutorGameLog } }>('/api/my-teams/match', async (req, reply) => {
    const log = req.body?.log;
    if (!log || !Array.isArray(log.log)) return reply.code(400).send({ error: 'bad_request', message: 'Send log: the recording’s turn log.' });
    const team = findYourTeam(log, read(), dex);
    return { team: team && { id: team.id, name: team.name } };
  });
  app.post<{ Body: { log?: TutorGameLog; team?: unknown } }>('/api/opponent-team', async (req, reply): Promise<OpponentTeam | unknown> => {
    const log = req.body?.log;
    if (!log || !Array.isArray(log.log)) return reply.code(400).send({ error: 'bad_request', message: 'Send log: the recording’s turn log.' });
    const teams = read();
    const picked = req.body?.team == null ? null : teams.find((t) => t.id === Number(req.body?.team)) ?? null;
    // No team picked: the saved team that matches most of your Pokémon in the recording (fewest it lacks).
    const fit = (t: MyTeam) => matchYourTeam(log, t.paste, dex);
    const team =
      picked ??
      teams
        .map((t) => ({ t, m: fit(t) }))
        .sort((a, b) => a.m.missing.length - b.m.missing.length || b.m.matched - a.m.matched)[0]?.t ??
      null;
    const result = reverseOpponent(log, team?.paste ?? '', dex);
    return { result, team: team && { id: team.id, name: team.name }, auto: !picked, mismatch: team ? result.missing : [] } satisfies OpponentTeam;
  });
}
