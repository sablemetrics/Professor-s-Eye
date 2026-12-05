import type { Player, SavedTeam, SavedTeamSummary, TeamSlot } from './types';
import { TEAM_VERSIONS, sameTeam } from './teamDiff';
import { sortTeamSlots } from './paste';

/** Team Builder teams and Users (player profiles): the store behind /api/saved-teams… and /api/players…. */
export interface TeamStore {
  teams: SavedTeam[];
  players: Player[];
  nextTeam: number;
  nextPlayer: number;
}

/** Is this address the team store's? */
export const isTeamStoreUrl = (url: string) => /^\/api\/(saved-teams|players)(\/|$|\?)/.test(url);

/** An error with the HTTP status the server would give (400 bad input, 404 not found). */
export class StoreError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}


const species = (slots: TeamSlot[]) => slots.map((s) => s.species).filter((s): s is string => !!s);
const summary = (t: SavedTeam): SavedTeamSummary => ({
  id: t.id,
  name: t.name,
  formatId: t.formatId,
  species: t.species,
  updatedAt: t.updatedAt,
});

interface TeamBody {
  name?: string;
  formatId?: number | null;
  slots?: TeamSlot[];
  notes?: string;
}
type PlayerBody = Partial<Omit<Player, 'id' | 'createdAt' | 'updatedAt'>>;

function teamFields(b: TeamBody) {
  const name = (b.name ?? '').trim();
  if (!name || name.length > 80) throw new StoreError(400, 'Give the team a name (up to 80 characters).');
  if (!Array.isArray(b.slots) || b.slots.length < 1 || b.slots.length > 6)
    throw new StoreError(400, 'A team has 1 to 6 slots.');
  const slots = sortTeamSlots(b.slots);
  return { name, formatId: b.formatId ?? null, slots, species: species(slots), notes: (b.notes ?? '').slice(0, 5000) };
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime());

function playerFields(b: PlayerBody) {
  const playerName = (b.playerName ?? '').trim();
  if (!playerName) throw new StoreError(400, 'A user needs a player name.');
  if (b.dateOfBirth != null && !isDate(b.dateOfBirth)) throw new StoreError(400, 'Date of birth is not a valid date.');
  const t = (v: string | undefined) => (v ?? '').trim();
  return {
    playerName,
    ageDivision: t(b.ageDivision),
    inGameTrainerName: t(b.inGameTrainerName),
    playerId: t(b.playerId),
    dateOfBirth: b.dateOfBirth ?? null,
    switchProfileName: t(b.switchProfileName),
    supportId: t(b.supportId),
  };
}

/**
 * The team store as a little API (/api/saved-teams…, /api/players…, the same results and errors the server's routes
 * gave): `s` is changed in place and `write` called after a change. The browser keeps it in localStorage
 * (web lib/localStore.ts); the local apps keep it as files in the shared save folder (server routes/teamFolder.ts).
 */
export function storeRequest(s: TeamStore, method: string, url: string, body: unknown, write: (s: TeamStore) => void, stamp = new Date().toISOString()): unknown {
  const path = url.split('?')[0]!;
  const [, , kind, rawId] = path.split('/'); // '', 'api', kind, id
  const id = rawId ? Number(rawId) : null;

  if (kind === 'saved-teams') {
    const at = id == null ? -1 : s.teams.findIndex((t) => t.id === id);
    if (id != null && at < 0) throw new StoreError(404, 'Team not found.');
    if (method === 'GET')
      return id == null
        ? [...s.teams].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id).map(summary)
        : s.teams[at];
    if (method === 'POST' && id == null) {
      const t: SavedTeam = { id: s.nextTeam++, ...teamFields(body as TeamBody), createdAt: stamp, updatedAt: stamp };
      s.teams.push(t);
      write(s);
      return t;
    }
    if (method === 'PUT' && id != null) {
      const prev = s.teams[at]!;
      const next = teamFields(body as TeamBody);
      // A save that changes the team keeps the version before it (team versions).
      const versions = sameTeam(prev.slots, next.slots)
        ? prev.versions
        : [...(prev.versions ?? []), { at: prev.updatedAt, name: prev.name, slots: prev.slots }].slice(-TEAM_VERSIONS);
      s.teams[at] = { ...prev, ...next, ...(versions && { versions }), updatedAt: stamp };
      write(s);
      return s.teams[at];
    }
    if (method === 'PATCH' && id != null) {
      const name = String((body as { name?: string })?.name ?? '').trim();
      if (!name) throw new StoreError(400, 'Give the team a name.');
      s.teams[at] = { ...s.teams[at]!, name, updatedAt: stamp };
      write(s);
      return s.teams[at];
    }
    if (method === 'DELETE' && id != null) {
      s.teams.splice(at, 1);
      write(s);
      return { deleted: true };
    }
  }

  if (kind === 'players') {
    const at = id == null ? -1 : s.players.findIndex((p) => p.id === id);
    if (id != null && at < 0) throw new StoreError(404, 'User not found.');
    if (method === 'GET')
      return id == null
        ? [...s.players].sort((a, b) => a.playerName.toLowerCase().localeCompare(b.playerName.toLowerCase()) || a.id - b.id)
        : s.players[at];
    if (method === 'POST' && id == null) {
      const p: Player = { id: s.nextPlayer++, ...playerFields(body as PlayerBody), createdAt: stamp, updatedAt: stamp };
      s.players.push(p);
      write(s);
      return p;
    }
    if (method === 'PUT' && id != null) {
      s.players[at] = { ...s.players[at]!, ...playerFields(body as PlayerBody), updatedAt: stamp };
      write(s);
      return s.players[at];
    }
    if (method === 'DELETE' && id != null) {
      s.players.splice(at, 1);
      write(s);
      return { deleted: true };
    }
  }
  throw new StoreError(404, 'Not found.');
}
