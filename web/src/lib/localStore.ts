import { isTeamStoreUrl, storeRequest, StoreError, type Player, type SavedTeam, type TeamSlot, type TeamStore } from '@sablemetrics/shared';

/**
 * The player's own data, kept in this browser only: Team Builder teams and Users (player profiles). The
 * server keeps none, so people using the same Sablemetrics on other devices never see each other's.
 *
 * It answers the same addresses the server used to (/api/saved-teams…, /api/players…) with the same
 * shapes, so pages call getJson / sendJson as before (lib/api.ts routes these here). Features that need a
 * team on the server send the team itself with the request.
 * Stored in localStorage; clearing the browser's site data erases it.
 */
const KEY = 'sablemetrics.local.v1';

type Store = TeamStore;

export { StoreError as LocalError } from '@sablemetrics/shared';

function read(): Store {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (raw) return JSON.parse(raw) as Store;
  } catch {
    /* unreadable: start empty */
  }
  return { teams: [], players: [], nextTeam: 1, nextPlayer: 1 };
}

function write(s: Store): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    throw new StoreError(507, 'This browser could not save (storage is full or blocked).');
  }
}

/** A team store address (/api/saved-teams…, /api/players…). */
export const isTeamUrl = isTeamStoreUrl;

// Where the team store is: the shared save folder, through the local server (lib/teamFolder.ts finds out at start), or
// this browser (a hosted Sablemetrics, or no answer from the server).
let inFolder = false;
export const setTeamsInFolder = (v: boolean) => {
  inFolder = v;
};
export const teamsInFolder = () => inFolder;

// The folder's teams in full, for the helpers below that must answer at once (teamParam): kept fresh by lib/teamFolder.ts
// (at start, after a team changes, and whenever a page lists the teams).
let folderTeams: SavedTeam[] = [];
export const setFolderTeams = (teams: SavedTeam[]) => {
  folderTeams = teams;
};

/** Is this address answered by the browser's own store? (Not when the teams are in the shared folder.) */
export const isLocal = (url: string) => !inFolder && isTeamStoreUrl(url);

/** The browser store as a little API: the same results (and errors) the server's routes gave. */
export function localRequest(method: string, url: string, body?: unknown): unknown {
  return storeRequest(read(), method, url, body, write);
}

/** What this browser holds (the one-time copy into the shared folder: lib/teamFolder.ts). */
export const browserStore = (): Store => read();

/**
 * Add teams and users (from the server, the one time they move over) to this browser. Each team / user
 * gets a new id here; nothing already in the browser is replaced. Returns how many were added.
 */
export function importIntoBrowser(teams: SavedTeam[], players: Player[]): { teams: number; players: number } {
  const s = read();
  for (const t of teams) s.teams.push({ ...t, id: s.nextTeam++ });
  for (const p of players) s.players.push({ ...p, id: s.nextPlayer++ });
  write(s);
  return { teams: teams.length, players: players.length };
}

/**
 * A saved team (in the shared folder, or this browser) as the server expects it ({ name, slots }), for features that play it there
 * Null when there's no such team in this browser.
 */
export function teamPayload(id: number): { name: string; slots: TeamSlot[] } | null {
  const t = (inFolder ? folderTeams : read().teams).find((x) => x.id === id);
  return t ? { name: t.name, slots: t.slots } : null;
}

/**
 * A team picker's value as a request field: "local:<id>" (a Team Builder team in this browser) → its
 * { name, slots }; a plain number (a tournament team id) → that number; empty → undefined.
 */
export function teamParam(value: string | undefined): number | { name: string; slots: TeamSlot[] } | undefined {
  const v = (value ?? '').trim();
  if (!v) return undefined;
  if (v.startsWith('local:')) return teamPayload(Number(v.slice(6))) ?? undefined;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
