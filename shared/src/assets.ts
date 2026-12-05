import { NATIONAL_DEX_FORMAT_ID } from './constants';

/**
 * National Pokédex generation boundaries, by dex number. Settings > Assets offers importing one
 * generation's sprites at a time (plus Import All), and these ranges define what "a generation"
 * is. Dex numbers are contiguous across a generation, so a simple min/max split is exact.
 */
export interface PokemonGeneration {
  /** 1–9. */
  id: number;
  label: string;
  /** Inclusive lowest dex number in the generation. */
  min: number;
  /** Inclusive highest dex number in the generation. */
  max: number;
}

export const POKEMON_GENERATIONS: PokemonGeneration[] = [
  { id: 1, label: 'Generation I', min: 1, max: 151 },
  { id: 2, label: 'Generation II', min: 152, max: 251 },
  { id: 3, label: 'Generation III', min: 252, max: 386 },
  { id: 4, label: 'Generation IV', min: 387, max: 493 },
  { id: 5, label: 'Generation V', min: 494, max: 649 },
  { id: 6, label: 'Generation VI', min: 650, max: 721 },
  { id: 7, label: 'Generation VII', min: 722, max: 809 },
  { id: 8, label: 'Generation VIII', min: 810, max: 905 },
  { id: 9, label: 'Generation IX', min: 906, max: 1025 },
];

/** The `scrape_runs` source name asset imports are recorded under. */
export const ASSET_SOURCE = 'pokeapi-sprites';

/**
 * The Pokémon picture styles, in the fixed order Sablemetrics shows them (the first one a Pokémon has):
 *  - `animated`: PokeAPI's animated sprite (a .gif) — one per Pokémon, so a form or Mega gets its own.
 *  - `sprite`:   the PokeAPI standard front sprite — one per Pokémon, so a form or Mega gets
 *               its own (Mega Charizard X's sprite is its own file, not Charizard's).
 *  - `artwork`:  PokeAPI's official artwork (each form and Mega its own, when PokeAPI has it).
 */
export type AssetDisplay = 'animated' | 'sprite' | 'artwork';
/**
 * The one order Sablemetrics shows Pokémon pictures in (not a user setting): PokeAPI's animated GIF,
 * then its still sprite, then its artwork, whichever the Pokémon has first.
 */
export const ASSET_DISPLAYS: AssetDisplay[] = ['animated', 'sprite', 'artwork'];

/** Human-readable label for each asset style (Settings > Assets, the sprite gallery). */
export const ASSET_LABELS: Record<AssetDisplay, string> = {
  animated: 'PokeAPI animated',
  sprite: 'PokeAPI sprite',
  artwork: 'PokeAPI artwork',
};

/** One imported Pokémon asset that exists on disk (the sprite gallery on a Pokédex entry). */
export interface PokemonAsset {
  /** Which style it is (PokeAPI animated GIF / sprite / artwork). */
  kind: AssetDisplay;
  /** Human label for the style. */
  label: string;
  /** Path relative to the images dir (served at /images/<path>). */
  path: string;
}

/** GET /api/pokemon/:slug/assets — every imported picture for one Pokémon that exists on disk. */
export interface PokemonAssets {
  slug: string;
  name: string;
  /** The style currently shown on the page, or null if nothing is imported yet. */
  current: AssetDisplay | null;
  /** Imported assets that exist, in the display order (animated, sprite, artwork). */
  assets: PokemonAsset[];
}

/**
 * Where a sprite is stored, relative to the pictures folder (Pictures/ in the shared save folder) (served at /images/<path>). The PokeAPI
 * standard front sprite, keyed by slug — one per Pokémon, so a form or Mega gets its own file
 * (e.g. `charizard-mega-x.png`, not the species' shared sprite).
 */
export function spriteRel(slug: string): string {
  return `pokemon-sprites/${slug}.png`;
}

/**
 * Where a Pokémon's artwork is stored, relative to the pictures folder (Pictures/ in the shared save folder): PokeAPI's official artwork, keyed by
 * slug (a form or Mega has its own when PokeAPI does; never the species' picture in its place).
 */
export function artworkRel(slug: string): string {
  return `pokemon-artwork/${slug}.png`;
}

/** Where an item's icon is stored, relative to the pictures folder (Pictures/ in the shared save folder): Showdown's item icon (24 × 24), by slug. */
export function itemIconRel(slug: string): string {
  return `item-icons/${slug}.png`;
}

/** A Pokémon's menu icon (Showdown's 40 × 30 box icon, for compact lists), relative to the pictures folder, by slug. */
export function menuIconRel(slug: string): string {
  return `pokemon-icons/${slug}.png`;
}

/** A type's label icon (Showdown's 32 × 14 "Fire") and a move category's ("Physical"), relative to the pictures folder. */
export const typeIconRel = (type: string) => `type-icons/${type}.png`;
export const categoryIconRel = (category: string) => `category-icons/${category[0]!.toUpperCase()}${category.slice(1).toLowerCase()}.png`;

/**
 * Where a Pokémon's animated GIF is stored, relative to the pictures folder (Pictures/ in the shared save folder): PokeAPI's animated sprite, keyed by
 * slug (a form or Mega has its own when PokeAPI does).
 */
export function animatedRel(slug: string): string {
  return `pokemon-animated/${slug}.gif`;
}

/**
 * Which picture to show a Pokémon: its animated GIF, else its still sprite, else its artwork
 * (ASSET_DISPLAYS), by what's actually on disk. Not a user setting. Null = show nothing.
 */
export function pickAsset(has: Record<AssetDisplay, boolean>): AssetDisplay | null {
  return ASSET_DISPLAYS.find((s) => has[s]) ?? null;
}

/**
 * The SQL that selects the Pokémon an import covers for a regulation — every Pokémon whose base
 * form is in scope: the base forms themselves, their Megas (via `mega_base_id`), and their other
 * forms (via the slug prefix, e.g. `rotom-frost` → `rotom`). National Dex → every Pokémon. Both
 * asset imports (sprites and animated GIFs) and the status endpoint use this, so the definition
 * lives in one place. `dex_no` is the base form's number — a form/Mega's species, and the
 * fallback sprite when the Pokémon has no sprite of its own.
 */
export function allInScopeSql(
  formatId: number,
  generation: number | null,
): { sql: string; params: number[] } {
  const gen = generation === null ? null : POKEMON_GENERATIONS.find((g) => g.id === generation);
  const genClause = gen ? ` AND p.dex_no BETWEEN ${gen.min} AND ${gen.max}` : '';
  if (formatId === NATIONAL_DEX_FORMAT_ID) {
    return {
      sql: `SELECT p.id, p.dex_no, p.slug, p.name, (p.form IS NULL AND p.is_mega = 0) AS is_base
            FROM pokemon p WHERE 1 = 1${genClause}
            ORDER BY p.dex_no, p.id`,
      params: [],
    };
  }
  // A base form is in scope when it appears in the regulation's teams; a Mega when its base does;
  // another form when its base (the slug before the first hyphen) is one of those base forms.
  const inTeams = `(SELECT tm.pokemon_id
                    FROM team_members tm
                    JOIN teams t ON t.id = tm.team_id
                    JOIN tournaments tn ON tn.id = t.tournament_id
                    WHERE tn.format_id = ?)`;
  const baseSlug = `CASE WHEN INSTR(p.slug, '-') > 1 THEN SUBSTR(p.slug, 1, INSTR(p.slug, '-') - 1) ELSE p.slug END`;
  return {
    sql: `SELECT p.id, p.dex_no, p.slug, p.name, (p.form IS NULL AND p.is_mega = 0) AS is_base
          FROM pokemon p
          WHERE (p.form IS NULL AND p.id IN ${inTeams})
             OR (p.is_mega = 1 AND p.mega_base_id IN ${inTeams})
             OR (p.is_mega = 0 AND p.form IS NOT NULL
                 AND EXISTS (SELECT 1 FROM pokemon b
                             WHERE b.form IS NULL AND b.slug = ${baseSlug} AND b.id IN ${inTeams}))
          ${genClause}
          ORDER BY p.dex_no, p.id`,
    params: [formatId, formatId, formatId],
  };
}

/**
 * One asset kind's import state for a generation (the Assets panel): how many in-scope Pokémon
 * it covers, and how many of those already have the asset on disk.
 */
export interface AssetKind {
  /** In-scope Pokémon this kind covers. */
  count: number;
  /** Those already imported (asset present on disk). */
  have: number;
  /** Those still to import. */
  missing: number;
}

/**
 * One generation row in the Assets panel: per asset kind, how many in-scope Pokémon it covers
 * and how many already have the asset on disk. Both kinds cover every in-scope Pokémon (base +
 * Megas + forms), since each gets its own file:
 *  - `sprites`: the standard front sprites (PokeAPI, keyed by slug).
 *  - `gifs`:    PokeAPI's animated GIFs (keyed by slug).
 */
export interface AssetGeneration {
  id: number;
  label: string;
  sprites: AssetKind;
  gifs: AssetKind;
}

/** GET /api/assets: the state of the asset import (sprites + animated GIFs) for a regulation. */
export interface AssetStatus {
  /** The regulation this panel is scoped to (National Dex = every dex Pokémon). */
  formatId: number;
  formatName: string;
  /** A running import, or null. */
  running: {
    /** The generation being imported, or null for Import All. */
    generation: number | null;
    startedAt: string;
  } | null;
  /** Per generation (only those with ≥1 in-scope Pokémon). */
  generations: AssetGeneration[];
  /** In-scope assets (sprites + GIFs) already on disk (all generations). */
  have: number;
  /** In-scope assets (sprites + GIFs) still to import (all generations). */
  missing: number;
  /** The most recent import from the app, for a done/error banner. */
  lastRun: {
    generation: number | null;
    startedAt: string;
    finishedAt: string;
    ok: boolean;
    downloaded: number;
    failed: number;
  } | null;
}
