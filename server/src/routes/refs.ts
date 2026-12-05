import { unknownFacts, type PokemonRef } from '@sablemetrics/shared';

export type Row = Record<string, unknown>;

/**
 * Columns for pokemonRef() from table alias `t`, prefixed `<prefix>_`. `unknown` false: for a database read as it is
 * (the apps' read-only reader, readOnly.ts) that may predate migration 049's column.
 */
export const monColumns = (t: string, prefix: string, unknown = true) =>
  `${t}.id AS ${prefix}_id, ${t}.slug AS ${prefix}_slug, ${t}.name AS ${prefix}_name, ${t}.form AS ${prefix}_form,
  ${t}.dex_no AS ${prefix}_dex,
  ${t}.type1 AS ${prefix}_type1, ${t}.type2 AS ${prefix}_type2, ${t}.image_path AS ${prefix}_image${unknown ? `, ${t}.unknown AS ${prefix}_unknown` : ''}`;

export const MON_COLUMNS = monColumns('p', 'p');

/** `{ unknown }` from a row's `unknown` column when something isn't known yet, else nothing (for spreading into an info). */
export const unknownOf = (json: unknown): { unknown?: string[] } => {
  const u = unknownFacts(json);
  return u.length ? { unknown: u } : {};
};

/**
 * SQL: true when the Pokémon at alias `t` has its stats and types known (not placeholders, migration 049), so a tool that
 * reads them may use it. The SQL side of shared `analysable`.
 */
/** SQL: true when the move at alias `t` has its type, category, power and accuracy known (only its PP may be unknown). */
export const knownMoveSql = (t = 'm') => `(${t}.unknown IN ('[]', '["pp"]'))`;

export const knownSql = (t = 'p') => `(${t}.unknown NOT LIKE '%"stats"%' AND ${t}.unknown NOT LIKE '%"types"%')`;

/**
 * Chooses which image to send for a Pokémon: its `image_path` (artwork), the Pokémon's own
 * PokeAPI sprite (by slug, so a form or Mega gets its own), or its Showdown animated GIF (by
 * slug) — in the user's preference order, with the other styles as fallbacks per Pokémon, based
 * on what is actually on disk (Settings > Assets). The server installs this once (app.ts); where
 * it isn't installed (e.g. the analyze CLI) the raw `image_path` is sent, as before.
 */
export type ImageResolver = (
  artwork: string | null,
  dexNo: number | null,
  slug: string | null,
) => string | null;
let imageResolver: ImageResolver | null = null;
export function setImageResolver(r: ImageResolver | null) {
  imageResolver = r;
}

/** An image for a Pokémon by slug (the installed resolver: what's on disk), or the artwork given. */
export const resolveImage = (artwork: string | null, dexNo: number | null, slug: string | null): string | null =>
  imageResolver ? imageResolver(artwork, dexNo, slug) : artwork;

export function pokemonRef(r: Row, prefix = 'p'): PokemonRef {
  const artwork = r[`${prefix}_image`] == null ? null : String(r[`${prefix}_image`]);
  const dexNo = r[`${prefix}_dex`] == null ? null : Number(r[`${prefix}_dex`]);
  const slug = r[`${prefix}_slug`] == null ? null : String(r[`${prefix}_slug`]);
  const unknown = unknownFacts(r[`${prefix}_unknown`]);
  return {
    id: Number(r[`${prefix}_id`]),
    slug: String(r[`${prefix}_slug`]),
    name: String(r[`${prefix}_name`]),
    form: r[`${prefix}_form`] == null ? null : String(r[`${prefix}_form`]),
    types: [r[`${prefix}_type1`], r[`${prefix}_type2`]].filter(
      (t): t is string => typeof t === 'string',
    ),
    imagePath: imageResolver ? imageResolver(artwork, dexNo, slug) : artwork,
    dexNo,
    ...(unknown.length ? { unknown } : {}),
  };
}
