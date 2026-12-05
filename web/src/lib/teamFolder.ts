import type { SavedTeam, SavedTeamSummary, TeamSlot } from '@sablemetrics/shared';
import { browserStore, localRequest, setFolderTeams, setTeamsInFolder, teamsInFolder } from './localStore';

const COPIED = 'sablemetrics.local.v1.copiedToFolder';

/**
 * At start (main.tsx, before the pages draw): ask the server where Team Builder teams and Users live. A local
 * Sablemetrics keeps them in the shared save folder (server routes/teamFolder.ts), where the other apps see them; a
 * hosted one (or no answer) keeps them in this browser. The first time they're in the folder, this browser's teams and
 * users are copied in once (the browser keeps its copy).
 */
export async function detectTeamStorage(): Promise<void> {
  const folder = await fetch('/api/storage', { signal: AbortSignal.timeout(4000) })
    .then(async (r) => r.ok && ((await r.json()) as { teams?: string }).teams === 'folder')
    .catch(() => false);
  setTeamsInFolder(folder);
  if (folder) {
    await copyBrowserTeamsOnce();
    await refreshFolderTeams();
  }
}

const json = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, init);
  const body = (await r.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!r.ok) throw new Error(body?.message ?? `HTTP ${r.status}`);
  return body as T;
};

let refreshing: Promise<void> | null = null;
/**
 * The folder's teams in full (localStore's copy for teamParam): at start, after a team changes (lib/api.ts) and when
 * a page lists them (another app may have added one). One refresh at a time.
 */
export function refreshFolderTeams(): Promise<void> {
  if (!teamsInFolder()) return Promise.resolve();
  refreshing ??= (async () => {
    try {
      const list = await json<SavedTeamSummary[]>('/api/saved-teams');
      setFolderTeams(await Promise.all(list.map((t) => json<SavedTeam>(`/api/saved-teams/${t.id}`))));
    } catch {
      /* keep what we had */
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Save a team by name (create, or update the newest with that name), wherever teams live: the Box import's target. */
export async function saveTeamByName(name: string, slots: TeamSlot[], notes: string): Promise<SavedTeam> {
  const request = async (method: string, url: string, body?: unknown): Promise<unknown> =>
    teamsInFolder()
      ? json(url, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      : localRequest(method, url, body);
  const list = (await request('GET', '/api/saved-teams')) as SavedTeamSummary[];
  const existing = list.filter((t) => t.name === name.trim()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const saved = existing
    ? ((await request('PUT', `/api/saved-teams/${existing.id}`, { name, formatId: existing.formatId, slots, notes: ((await request('GET', `/api/saved-teams/${existing.id}`)) as SavedTeam).notes })) as SavedTeam)
    : ((await request('POST', '/api/saved-teams', { name, slots, notes })) as SavedTeam);
  await refreshFolderTeams();
  return saved;
}

async function copyBrowserTeamsOnce(): Promise<void> {
  try {
    if (localStorage.getItem(COPIED)) return;
    const s = browserStore();
    if (s.teams.length || s.players.length) {
      const r = await fetch('/api/storage/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teams: s.teams, players: s.players }),
      });
      if (!r.ok) return; // try again next time
    }
    localStorage.setItem(COPIED, new Date().toISOString());
  } catch {
    /* no storage or no server: try again next time */
  }
}
