import type { DexIndex, LegacyDexIndex } from '@sablemetrics/shared';
import { eventYear, monName, speciesName } from './fmt';
import { useApi } from './api';
import { gameName } from './gameNames';

export type SearchHit = (
  | { kind: 'pokemon'; slug: string; name: string; entry: DexIndex['pokemon'][number] }
  | { kind: 'move'; slug: string; name: string; entry: DexIndex['moves'][number] }
  | { kind: 'item'; slug: string; name: string; entry: DexIndex['items'][number] }
  | { kind: 'ability'; slug: string; name: string; entry: DexIndex['abilities'][number] }
  | { kind: 'fieldEffect'; slug: string; name: string; entry: DexIndex['fieldEffects'][number] }
  | { kind: 'tournament'; slug: string; name: string; entry: DexIndex['tournaments'][number] }
  | { kind: 'trainer'; slug: string; name: string; entry: DexIndex['trainers'][number] }
) & {
  /** From another Pokémon game, not in Champions (yet): the Database shows it, nothing else uses it. */
  unavailable?: boolean;
};

export const HIT_PATH: Record<SearchHit['kind'], string> = {
  pokemon: '/pokemon',
  move: '/moves',
  item: '/items',
  ability: '/abilities',
  fieldEffect: '/field-effects',
  tournament: '/tournaments',
  trainer: '/trainers',
};

/** Everything searchable; loaded once and cached for the session. */
export const useDex = () => useApi<DexIndex>('/api/dex');
/** Other games' Pokémon, moves, abilities and items Champions doesn't have: search and Database entries only. */
export const useLegacyDex = () => useApi<LegacyDexIndex>('/api/legacy-dex');

const KIND_ORDER: Record<SearchHit['kind'], number> = {
  pokemon: 0,
  move: 1,
  item: 2,
  ability: 3,
  fieldEffect: 4,
  tournament: 5,
  trainer: 6,
};

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    // Letters and digits of any script (日本語, 한국어, 中文 search too).
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Rank: exact name, then prefix, then every query word starting some word of the name (any
 * order, so "mega raichu" finds Raichu-Mega-Y), then substring. Ties: Pokémon, moves, items,
 * abilities, field effects, tournaments, then shorter names.
 */
export function searchDex(dex: DexIndex, query: string, limit = 12, legacy: LegacyDexIndex = []): SearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const qWords = q.split(' ');
  const score = (name: string) => {
    const n = norm(name);
    if (n === q) return 0;
    if (n.startsWith(q)) return 1;
    const words = n.split(' ');
    if (qWords.every((qw) => words.some((w) => w.startsWith(qw)))) return 2;
    if (n.includes(q)) return 3;
    return -1;
  };
  const hits: { hit: SearchHit; s: number }[] = [];
  const add = (hit: SearchHit, name: string) => {
    const s = score(name);
    if (s >= 0) hits.push({ hit, s });
  };
  for (const p of dex.pokemon) {
    // Found by its readable name ("Mega Raichu Y") or its Showdown spelling ("Raichu-Mega-Y"), whichever
    // matches better (so "raichu" still lists the Mega with the other Raichu).
    const name = monName(p);
    const sc = [score(name), score(speciesName(p))].filter((x) => x >= 0).reduce((a, b) => Math.min(a, b), Infinity);
    // (lower is better: 0 = exact; a name that doesn't match at all is -1, so it's left out)
    if (sc !== Infinity) hits.push({ hit: { kind: 'pokemon', slug: p.slug, name, entry: p }, s: sc });
  }
  // Moves, items, abilities: shown in the page language, found by that name or the English one.
  const both = (hit: SearchHit, english: string) => {
    const sc = [score(hit.name), score(english)].filter((x) => x >= 0).reduce((a, b) => Math.min(a, b), Infinity);
    if (sc !== Infinity) hits.push({ hit, s: sc });
  };
  for (const m of dex.moves) both({ kind: 'move', slug: m.slug, name: gameName('move', m.name), entry: m }, m.name);
  for (const i of dex.items) both({ kind: 'item', slug: i.slug, name: gameName('item', i.name), entry: i }, i.name);
  for (const a of dex.abilities) both({ kind: 'ability', slug: a.slug, name: gameName('ability', a.name), entry: a }, a.name);
  for (const f of dex.fieldEffects)
    add({ kind: 'fieldEffect', slug: f.slug, name: f.name, entry: f }, f.name);
  for (const t of dex.tournaments)
    add(
      { kind: 'tournament', slug: String(t.id), name: eventYear(t.name, t.date), entry: t },
      t.name,
    );
  for (const tr of dex.trainers)
    add({ kind: 'trainer', slug: tr.slug, name: tr.name, entry: tr }, tr.name);
  // Not in Champions: listed after what is, at the same match quality.
  for (const x of legacy) {
    const s = score(x.name);
    if (s < 0) continue;
    const base = { slug: x.slug, name: x.name, unavailable: true } as const;
    const hit: SearchHit =
      x.kind === 'pokemon'
        ? { ...base, kind: 'pokemon', entry: { id: -1, slug: x.slug, name: x.name, form: null, types: x.types ?? [], imagePath: x.imagePath ?? null, dexNo: x.num ?? null, isMega: false } }
        : x.kind === 'move'
          ? { ...base, kind: 'move', entry: { id: -1, slug: x.slug, name: x.name, type: x.type ?? 'Normal', category: '' } }
          : x.kind === 'item'
            ? { ...base, kind: 'item', entry: { id: -1, slug: x.slug, name: x.name, imagePath: x.imagePath ?? null } }
            : { ...base, kind: 'ability', entry: { id: -1, slug: x.slug, name: x.name } };
    hits.push({ hit, s: s + 0.5 });
  }
  return hits
    .sort(
      (a, b) =>
        a.s - b.s ||
        KIND_ORDER[a.hit.kind] - KIND_ORDER[b.hit.kind] ||
        a.hit.name.length - b.hit.name.length ||
        a.hit.name.localeCompare(b.hit.name),
    )
    .slice(0, limit)
    .map((h) => h.hit);
}
