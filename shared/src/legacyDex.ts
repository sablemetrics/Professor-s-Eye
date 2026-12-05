import { slugify } from './slug';
import type { StatTable } from './types';

/** A Database "Not Available" entry (legacy_dex) as stored: its JSON data has a Pokémon's types and base stats. */
export interface LegacyDexRow {
  kind: string;
  slug: string;
  name: string;
  data: string;
}

/** What Champions has (the pokemon / moves / items / abilities tables), to test legacy entries against. */
export interface ChampionsEntries {
  pokemon: { slug: string; name: string; types: string[]; stats: StatTable; isMega: boolean }[];
  moves: { slug: string; name: string }[];
  items: { slug: string; name: string }[];
  abilities: { slug: string; name: string }[];
}

/** ChampionsEntries from a database (any SQLite handle with prepare().all(), e.g. better-sqlite3 / node:sqlite). */
export function championsEntries(db: { prepare(sql: string): { all(): unknown[] } }): ChampionsEntries {
  const rows = <T>(sql: string) => db.prepare(sql).all() as T[];
  return {
    pokemon: rows<{ slug: string; name: string; form: string | null; type1: string | null; type2: string | null; is_mega: number } & StatTable>(
      'SELECT slug, name, form, type1, type2, is_mega, hp, atk, def, spa, spd, spe FROM pokemon',
    ).map((p) => ({
      slug: p.slug,
      // A form is stored by its species' name ("Tauros", form "Paldea-Combat"): the name alone isn't this Pokémon.
      name: p.form ? `${p.name}-${p.form}` : p.name,
      types: [p.type1, p.type2].filter((t): t is string => !!t),
      stats: { hp: p.hp, atk: p.atk, def: p.def, spa: p.spa, spd: p.spd, spe: p.spe },
      isMega: !!p.is_mega,
    })),
    moves: rows('SELECT slug, name FROM moves'),
    items: rows('SELECT slug, name FROM items'),
    abilities: rows('SELECT slug, name FROM abilities'),
  };
}

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
const shape = (types: string[] | undefined, stats: Partial<StatTable> | undefined) =>
  `${(types ?? []).join('/')}|${STATS.map((k) => stats?.[k] ?? '?').join(',')}`;

/**
 * Which legacy entries Champions already has, so they aren't "Not Available" (nor offered twice, as "Not in
 * Champions", by unrestricted mode): same slug or name, or for a Pokémon, a form of one Champions has with the same
 * types and base stats (Tatsugiri-Droopy, Squawkabilly's plumages, Vivillon's patterns, Gigantamax and Totem forms).
 * A legacy list is built once (Pokedex's legacy:dex); a later regulation can add its entries to Champions (M-D's Dondozo,
 * Tatsugiri, the Regis), so this is checked again whenever Champions' data changes, and when the list is read.
 */
export function legacyCoverage(ours: ChampionsEntries): (row: Pick<LegacyDexRow, 'kind' | 'slug' | 'name' | 'data'>) => boolean {
  const names = (xs: { slug: string; name: string }[]) => new Set(xs.flatMap((x) => [x.slug, slugify(x.name)]));
  const sets: Record<string, Set<string>> = {
    pokemon: names(ours.pokemon),
    move: names(ours.moves),
    item: names(ours.items),
    ability: names(ours.abilities),
  };
  const bases = ours.pokemon.filter((p) => !p.isMega).map((p) => ({ prefix: `${p.slug}-`, shape: shape(p.types, p.stats) }));
  return (row) => {
    if (sets[row.kind]?.has(row.slug) || sets[row.kind]?.has(slugify(row.name))) return true;
    if (row.kind !== 'pokemon') return false;
    let d: { types?: string[]; baseStats?: Partial<StatTable> } = {};
    try {
      d = JSON.parse(row.data) as typeof d;
    } catch {
      return false;
    }
    if (!d.types?.length || !d.baseStats) return false;
    const s = shape(d.types, d.baseStats);
    return bases.some((b) => row.slug.startsWith(b.prefix) && b.shape === s);
  };
}
