import { useEffect, useState, useSyncExternalStore } from 'react';
import type {
  AnalysisSettings,
  AutoTuneReport,
  PokemonInfo,
  StatTable,
} from '@sablemetrics/shared';
import type { CalcInput, CalcMon } from '@sablemetrics/shared/damage';
import { noteResponse } from './online';
import { LocalError, isLocal, isTeamUrl, localRequest } from './localStore';
import { refreshFolderTeams } from './teamFolder';
import { VARIANT_HEADER, forgetVariant, localSettings, variantKey } from './analysisSettings';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Teams and Users live in this browser (localStore.ts): answered here, never sent to the server. */
async function local<T>(method: string, url: string, body?: unknown): Promise<T> {
  try {
    return localRequest(method, url, body) as T;
  } catch (e) {
    throw e instanceof LocalError ? new ApiError(e.status, e.message) : e;
  }
}

/**
 * fetch() with this browser's own analysis settings (lib/analysisSettings.ts): their key goes in a
 * header, so the server answers analysis requests from its copy built with them. If the server no longer
 * knows the key (it restarted), the settings are registered again and the request retried once.
 */
/** Unrestricted mode (lib/unrestricted.ts): the open calculator or Team Builder has it on, so the engine knows what Champions doesn't have yet. */
let unrestrictedRequests = 0;
export function holdUnrestrictedRequests(): () => void {
  unrestrictedRequests++;
  return () => void unrestrictedRequests--;
}

async function serverFetch(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const key = await variantKey(async (settings) => {
    const r = await fetch('/api/settings/variant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings }),
    });
    if (!r.ok) return { key: null }; // settings the server can't use: fall back to its own
    return (await r.json()) as { key: string | null };
  });
  const headers = new Headers(init.headers);
  if (key) headers.set(VARIANT_HEADER, key);
  if (unrestrictedRequests > 0) headers.set('X-Sablemetrics-Unrestricted', '1');
  const res = await fetch(url, { ...init, headers });
  if (res.status === 428 && retry) {
    forgetVariant();
    return serverFetch(url, init, false);
  }
  return res;
}

export async function getJson<T>(url: string): Promise<T> {
  if (isLocal(url)) return local<T>('GET', url);
  // Teams listed from the shared folder: another app may have added one, so teamParam's full copy follows.
  if (url.split('?')[0] === '/api/saved-teams') void refreshFolderTeams();
  // This browser's own settings, when it has saved some (`/api/settings?server` is always the server's).
  if (url === '/api/settings') {
    const mine = localSettings();
    if (mine) return mine as T;
  }
  const res = await serverFetch(url);
  noteResponse(res);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(res.status, body?.message ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

// Responses are cached for the session so switching pages and formats back and forth is instant.
// Analysis data only changes after a database update or a settings change; clearApiCache() resets it.
const cache = new Map<string, Promise<unknown>>();

export function clearApiCache() {
  cache.clear();
}

// Data version: bumped after a data refresh, so every useApi re-fetches in place (pages keep
// their state; the old data stays on screen until the new data arrives).
let dataVersion = 0;
const versionListeners = new Set<() => void>();
function notifyVersion() {
  dataVersion++;
  versionListeners.forEach((l) => l());
}
export function bumpDataVersion() {
  cache.clear();
  notifyVersion();
}
export function subscribeDataVersion(l: () => void) {
  versionListeners.add(l);
  return () => versionListeners.delete(l);
}

/**
 * Forget cached responses whose URL starts with `prefix` (after a write to that resource) and
 * tell mounted useApi readers to re-fetch in place — e.g. a deleted teamopt result drops off the
 * Sim page without a reload.
 */
export function invalidateApi(prefix: string) {
  let removed = false;
  for (const url of [...cache.keys()]) {
    if (url.startsWith(prefix)) {
      cache.delete(url);
      removed = true;
    }
  }
  if (removed) notifyVersion();
}

/** POST/PUT/DELETE with a JSON body; throws ApiError with the server's message. */
export async function sendJson<T>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body?: unknown,
): Promise<T> {
  if (isLocal(url)) {
    const out = await local<T>(method, url, body);
    notifyVersion(); // pages showing teams / users re-read them
    return out;
  }
  const res = await serverFetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new ApiError(res.status, data?.message ?? `HTTP ${res.status}`);
  if (isTeamUrl(url)) {
    notifyVersion(); // teams in the shared folder: pages showing teams / users re-read them
    void refreshFolderTeams(); // and the full copy teamParam reads
  }
  return data as T;
}

function cached<T>(url: string): Promise<T> {
  if (isTeamUrl(url)) return getJson<T>(url); // always fresh: teams change in this app and in the others
  let p = cache.get(url);
  if (!p) {
    p = getJson<T>(url);
    p.catch(() => cache.delete(url)); // don't cache failures
    cache.set(url, p);
  }
  return p as Promise<T>;
}

/** Fetch a species' detail (stone, Mega ability, stats, learnset) — session-cached. */
export function getPokemon(slug: string): Promise<PokemonInfo> {
  return cached<PokemonInfo>('/api/pokemon/' + encodeURIComponent(slug));
}

/**
 * A Pokémon's **effective stats** — the final values the engine actually uses after stat boosts,
 * held-item stat effects (Choice Scarf, …), ability stat mods and weather/terrain (Swift Swim, …).
 * The server runs this against @smogon/calc (kept out of the web bundle), so this is a POST of the
 * single Pokémon (plus the field, for weather/terrain) rather than a full matchup.
 */
export function fetchEffectiveStats(
  mon: CalcMon,
  field?: CalcInput['field'],
): Promise<{ stats: StatTable }> {
  return sendJson('POST', '/api/calc/stats', { mon, field });
}

/**
 * Auto-tune the team rating (Settings > Analysis): search the settings' GUI ranges for a
 * blend where the winning teams' lineups rate above the others'. Read-only — returns the
 * tuned values (for the draft to review and save) and a before/after margin report.
 */
export function autoTuneTeamRating(
  formatId?: number,
): Promise<{ teamRating: AnalysisSettings['teamRating']; report: AutoTuneReport }> {
  return sendJson('POST', '/api/settings/auto-tune', formatId ? { formatId } : undefined);
}

export interface ApiState<T> {
  data: T | undefined;
  error: ApiError | Error | null;
  loading: boolean;
}

/** Fetch `url` (null = skip). Re-fetches when the URL or `version` changes. */
export function useApi<T>(url: string | null, version = 0): ApiState<T> {
  const data = useSyncExternalStore(subscribeDataVersion, () => dataVersion);
  const [state, setState] = useState<ApiState<T> & { url: string | null }>({
    url: null,
    data: undefined,
    error: null,
    loading: url !== null,
  });
  useEffect(() => {
    if (url === null) return;
    let live = true;
    cached<T>(url).then(
      (data) => live && setState({ url, data, error: null, loading: false }),
      (error: Error) => live && setState({ url, data: undefined, error, loading: false }),
    );
    return () => {
      live = false;
    };
  }, [url, version, data]);
  // While a new URL loads, don't show the previous URL's data.
  if (state.url !== url) return { data: undefined, error: null, loading: url !== null };
  return state;
}
