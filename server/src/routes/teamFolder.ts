import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { formatPaste, sameTeam, storeRequest, StoreError, type Player, type SavedTeam, type TeamStore } from '@sablemetrics/shared';
import { calcSpeciesName } from '@sablemetrics/shared/damage';
import { writeAtomic } from '../dataFolder';
import { DATA_DIR, TEAMS_DIR } from '../paths';

/**
 * Team Builder teams and Users in the shared save folder (user request, 2026-11-23): each team a file,
 * Teams/<id>.json, that the other Sablemetrics apps read too (Professor's Eye's team matching, BillBot's Simulator); Users
 * in Sablemetrics/users.json. The same store logic as the browser's (shared teamStore.ts), so pages can't tell the
 * difference. A hosted Sablemetrics (SABLEMETRICS_TEAMS=browser) keeps them in each visitor's browser instead.
 *
 * GET  /api/storage                       { teams: 'folder' | 'browser' } (the page asks once, at start: lib/teamFolder.ts)
 * GET|POST|PUT|PATCH|DELETE /api/saved-teams[/:id], /api/players[/:id]   as the browser store answers them
 * POST /api/storage/import                { teams, players } a browser's teams and users, copied in once
 *
 * A team file also carries a Showdown paste of the team (`paste`) and which app wrote it (`app`), for the apps that
 * read pastes. One writer per file: an app only rewrites the teams it changes.
 */
export const teamsInFolder = (env: NodeJS.ProcessEnv = process.env) => env.SABLEMETRICS_TEAMS !== 'browser';

interface TeamFile extends SavedTeam {
  paste?: string;
  app?: string;
}

const pasteOf = (t: SavedTeam): string =>
  formatPaste(
    t.slots
      .filter((s) => s.species)
      .map((s) => ({
        species: calcSpeciesName(s.species!) ?? s.species!,
        nickname: s.nickname,
        item: s.item,
        ability: s.ability,
        nature: s.nature,
        sp: s.sp,
        moves: s.moves.filter((m) => m.trim()),
      })),
  );

export function teamFolderRoutes(app: FastifyInstance, opts: { teamsDir?: string; usersFile?: string } = {}) {
  const teamsDir = opts.teamsDir ?? TEAMS_DIR;
  const usersFile = opts.usersFile ?? path.join(DATA_DIR, 'users.json');
  const fileOf = (id: number) => path.join(teamsDir, `${id}.json`);

  /** The store as the files hold it now (a broken file is skipped, never fatal), with each team's text as read. */
  const load = (): { store: TeamStore; texts: Map<number, string>; usersText: string } => {
    const texts = new Map<number, string>();
    const teams: SavedTeam[] = [];
    let names: string[] = [];
    try {
      names = fs.readdirSync(teamsDir).filter((f) => /^\d+\.json$/.test(f));
    } catch {
      /* no folder yet */
    }
    for (const f of names) {
      try {
        const team = JSON.parse(fs.readFileSync(path.join(teamsDir, f), 'utf8')) as TeamFile;
        delete team.paste; // written for the other apps; the store keeps the team itself
        delete team.app;
        if (Number.isInteger(team.id) && Array.isArray(team.slots)) {
          teams.push(team);
          texts.set(team.id, JSON.stringify(team));
        }
      } catch {
        /* a half-synced or broken file: skipped */
      }
    }
    let usersText = '[]';
    try {
      usersText = fs.readFileSync(usersFile, 'utf8');
    } catch {
      /* none yet */
    }
    const players = ((): Player[] => {
      try {
        const p = JSON.parse(usersText) as unknown;
        return Array.isArray(p) ? (p as Player[]) : [];
      } catch {
        return [];
      }
    })();
    const next = (ids: number[]) => Math.max(0, ...ids) + 1;
    return { store: { teams, players, nextTeam: next(teams.map((t) => t.id)), nextPlayer: next(players.map((p) => p.id)) }, texts, usersText };
  };

  /** Write back only what changed: each changed team's file, a removed team's file deleted, users if changed. */
  const save = (s: TeamStore, before: Map<number, string>, usersBefore: string) => {
    fs.mkdirSync(teamsDir, { recursive: true });
    const now = new Set<number>();
    for (const t of s.teams) {
      now.add(t.id);
      if (before.get(t.id) !== JSON.stringify(t)) {
        const file: TeamFile = { ...t, paste: pasteOf(t), app: 'sablemetrics' };
        writeAtomic(fileOf(t.id), JSON.stringify(file, null, 1));
      }
    }
    for (const id of before.keys()) if (!now.has(id)) fs.rmSync(fileOf(id), { force: true });
    const users = JSON.stringify(s.players, null, 1);
    if (users !== usersBefore) writeAtomic(usersFile, users);
  };

  app.get('/api/storage', async () => ({ teams: teamsInFolder() ? 'folder' : 'browser' }));

  const handle = async (method: string, url: string, body: unknown, reply: import('fastify').FastifyReply) => {
    if (!teamsInFolder()) return reply.code(404).send({ error: 'not_found', message: 'Teams are kept in your browser here.' });
    const { store, texts, usersText } = load();
    try {
      return storeRequest(store, method, url, body ?? {}, (s) => save(s, texts, usersText));
    } catch (e) {
      if (e instanceof StoreError) return reply.code(e.status).send({ error: 'bad_request', message: e.message });
      throw e;
    }
  };
  for (const base of ['/api/saved-teams', '/api/players'])
    for (const url of [base, `${base}/:id`])
      app.route({ method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], url, handler: (req, reply) => handle(req.method, req.url, req.body, reply) });

  app.post<{ Body: { teams?: SavedTeam[]; players?: Player[] } }>('/api/storage/import', async (req, reply) => {
    if (!teamsInFolder()) return reply.code(404).send({ error: 'not_found', message: 'Teams are kept in your browser here.' });
    const { store, texts, usersText } = load();
    let teams = 0;
    let players = 0;
    // A browser's teams and users join the folder's with new ids; one already there (same name and team) isn't added again.
    for (const t of Array.isArray(req.body?.teams) ? req.body!.teams : []) {
      if (!t || !Array.isArray(t.slots) || store.teams.some((x) => x.name === t.name && sameTeam(x.slots, t.slots))) continue;
      store.teams.push({ ...t, id: store.nextTeam++ });
      teams++;
    }
    for (const p of Array.isArray(req.body?.players) ? req.body!.players : []) {
      if (!p || store.players.some((x) => x.playerName === p.playerName && x.playerId === p.playerId)) continue;
      store.players.push({ ...p, id: store.nextPlayer++ });
      players++;
    }
    if (teams || players) save(store, texts, usersText);
    return { teams, players };
  });
}
