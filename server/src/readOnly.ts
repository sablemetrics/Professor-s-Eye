import type { DatabaseSync } from 'node:sqlite';
import { FIELD_EFFECTS, NATIONAL_DEX_FORMAT_ID, displayName, type DexIndex, type FormatSummary, type GameNames, type StatTable } from '@sablemetrics/shared';
import { REGULATIONS } from './regulations';
import { monColumns, pokemonRef } from './routes/refs';

/**
 * Reading the shared database, nothing more: the formats, the Pokémon / move / item / ability lists and the game's
 * names in other languages. Sablemetrics' routes use these, and so does Professor's Eye, which reads the shared save
 * folder's database directly (read-only), so it works without Sablemetrics running. Synced to Professor's Eye: keep it
 * free of analysis code and of anything that writes.
 */
type Db = DatabaseSync;
const str = (v: unknown) => (v == null ? null : String(v));

/**
 * A tournament is "trackable" — counted in usage stats and listed in the results/search index —
 * only if it has BOTH a real sheet (a team with a matched Pokémon) AND a reported result (a team
 * W/L record or a recorded winner). Standings stubs (records but no Pokémon) and sheet dumps
 * (Pokémon but no standings, e.g. "Video") carry no usable signal. Expects the tournaments table
 * to be aliased `t`.
 */
export const TRACKABLE_TOURNAMENT = `(
  t.id IN (
    SELECT x.tournament_id FROM teams x JOIN team_members y ON y.team_id = x.id
     WHERE y.pokemon_id IS NOT NULL
  )
  AND t.id IN (
    SELECT x.tournament_id FROM teams x
     WHERE x.record_w IS NOT NULL OR x.record_l IS NOT NULL OR x.placement = 1
  )
)`;

/**
 * A team only "played" if it has a non-zero win or loss record. A 0-0 record means the player
 * registered (often with a full sheet) but never actually played a match, so we drop such teams
 * from every results list and derived stat — we don't want to taint the data with players that
 * didn't play. NULL records (not captured) are kept: they are not the same as 0-0. Pass the
 * alias of the `teams` table (or '' when it has none).
 */
export const playedClause = (alias = ''): string => {
  const p = alias ? `${alias}.` : '';
  return `NOT ((${p}record_w IS NOT NULL AND ${p}record_w = 0) AND (${p}record_l IS NOT NULL AND ${p}record_l = 0))`;
};


/** Tournament/team counts: National Dex counts everything (it aggregates every format). */
export const SUMMARY_SQL = `
  SELECT f.id, f.name, f.slug, f.kind, f.source, f.is_deletable, f.gimmick, f.created_at, f.starts_on, f.ends_on,
         (SELECT COUNT(*) FROM tournaments t WHERE f.kind = 'national' OR t.format_id = f.id) AS tournaments,
         (SELECT COUNT(*) FROM teams te JOIN tournaments t ON t.id = te.tournament_id
           WHERE (f.kind = 'national' OR t.format_id = f.id) AND ${playedClause('te')}) AS teams
  FROM formats f`;

export function toSummary(r: Record<string, unknown>): FormatSummary {
  return {
    id: Number(r.id),
    name: String(r.name),
    slug: String(r.slug),
    kind: r.kind === 'national' ? 'national' : 'regulation',
    source: r.source === 'auto' ? 'auto' : 'user',
    isDeletable: r.is_deletable === 1,
    gimmick: r.gimmick === 'tera' ? 'tera' : 'mega',
    createdAt: String(r.created_at),
    startsOn: r.starts_on == null ? null : String(r.starts_on),
    endsOn: r.ends_on == null ? null : String(r.ends_on),
    seasons: REGULATIONS[String(r.slug)]?.seasons ?? [],
    tournamentCount: Number(r.tournaments),
    teamCount: Number(r.teams),
  };
}

/** National Dex pinned first, then newest first (by official start, else the first event seen). */
export function listFormats(db: Db): FormatSummary[] {
  return db
    .prepare(
      `${SUMMARY_SQL} ORDER BY (f.id = ${NATIONAL_DEX_FORMAT_ID}) DESC, coalesce(f.starts_on, f.created_at) DESC, f.id DESC`,
    )
    .all()
    .map(toSummary);
}

export function dexLists(db: Db): Pick<DexIndex, 'pokemon' | 'moves' | 'items' | 'abilities'> {
  const all = (sql: string) => db.prepare(sql).all();
  return {
    // (read as it is: a database from before migration 049 has no `unknown` column)
    pokemon: all(`SELECT ${monColumns('p', 'p', !!db.prepare("SELECT 1 FROM pragma_table_info('pokemon') WHERE name = 'unknown'").get())}, p.is_mega FROM pokemon p ORDER BY p.dex_no, p.id`).map(
      (r) => ({ ...pokemonRef(r), isMega: r.is_mega === 1 }),
    ),
    moves: all('SELECT id, slug, name, type, category FROM moves ORDER BY name').map((r) => ({
      id: Number(r.id),
      slug: String(r.slug),
      name: String(r.name),
      type: String(r.type),
      category: String(r.category),
    })),
    items: all('SELECT id, slug, name, image_path FROM items ORDER BY name').map((r) => ({
      id: Number(r.id),
      slug: String(r.slug),
      name: String(r.name),
      imagePath: str(r.image_path),
    })),
    abilities: all('SELECT id, slug, name FROM abilities ORDER BY name').map((r) => ({
      id: Number(r.id),
      slug: String(r.slug),
      name: String(r.name),
    })),
  };
}

/** The whole index (GET /api/dex): the lists, field effects, tournaments with results, and trainers (read as they are). */
export function dexIndex(db: Db, trainers: () => { slug: string; name: string }[] = () => readTrainers(db)): DexIndex {
  return {
    ...dexLists(db),
    fieldEffects: FIELD_EFFECTS,
    tournaments: db
      .prepare(`SELECT t.id, t.name, t.date FROM tournaments t WHERE ${TRACKABLE_TOURNAMENT} ORDER BY t.name, t.id`)
      .all()
      .map((r) => ({ id: Number(r.id), name: String(r.name), date: r.date == null ? null : String(r.date) })),
    trainers: trainers(),
    statRange: statRange(db),
  };
}

/** The lowest and highest base stats and totals over every Pokémon in the database (the National Dex): the stat bars' colour scale. */
export function statRange(db: Db): DexIndex['statRange'] {
  const r = db
    .prepare(
      `SELECT min(hp) hp0, max(hp) hp1, min(atk) atk0, max(atk) atk1, min(def) def0, max(def) def1, min(spa) spa0, max(spa) spa1,
              min(spd) spd0, max(spd) spd1, min(spe) spe0, max(spe) spe1,
              min(hp + atk + def + spa + spd + spe) total0, max(hp + atk + def + spa + spd + spe) total1 FROM pokemon`,
    )
    .get() as Record<string, number | null>;
  if (r.hp0 == null) return undefined;
  const pick = (end: '0' | '1') =>
    Object.fromEntries(['hp', 'atk', 'def', 'spa', 'spd', 'spe', 'total'].map((k) => [k, Number(r[k + end])])) as StatTable & { total: number };
  return { min: pick('0'), max: pick('1') };
}

/** Trainers as the database has them (Sablemetrics builds the table; none yet: empty). */
export function readTrainers(db: Db): { slug: string; name: string }[] {
  try {
    return db.prepare('SELECT slug, name FROM trainers ORDER BY name').all().map((r) => ({ slug: String(r.slug), name: String(r.name) }));
  } catch {
    return [];
  }
}

/**
 * The game's names in one of the app's languages (localized_names), for the pages to show instead of the English ones
 * (GET /api/names/:lang). Pokémon by slug and by the name pages show; moves, abilities, items, natures and types by
 * their English name. Cached per language until the data changes (a database update).
 */
export function gameNamesReader(db: Db): (lang: string) => GameNames {
  const cache = new Map<string, { key: string; body: GameNames }>();
  return (lang) => {
    const v = db.prepare('PRAGMA main.data_version').get() as { data_version: number };
    let count = { n: 0, m: null as number | null };
    try {
      count = db.prepare('SELECT count(*) n, max(rowid) m FROM localized_names').get() as { n: number; m: number | null };
    } catch {
      /* an older database without the table */
    }
    const key = `${v.data_version}:${count.n}:${count.m}`;
    const hit = cache.get(lang);
    if (hit?.key === key) return hit.body;
    const body: GameNames = { lang, pokemon: {}, pokemonByName: {}, move: {}, ability: {}, item: {}, nature: {}, type: {}, text: { move: {}, ability: {}, item: {} } };
    if (count.n) {
      const rows = db
        .prepare(
          `SELECT l.kind, l.slug, l.name, l.description,
                  CASE l.kind WHEN 'move' THEN (SELECT name FROM moves WHERE slug = l.slug)
                              WHEN 'ability' THEN (SELECT name FROM abilities WHERE slug = l.slug)
                              WHEN 'item' THEN (SELECT name FROM items WHERE slug = l.slug)
                              WHEN 'nature' THEN (SELECT name FROM natures WHERE lower(name) = l.slug)
                              WHEN 'type' THEN upper(substr(l.slug, 1, 1)) || substr(l.slug, 2) END english
           FROM localized_names l WHERE l.lang = ?`,
        )
        .all(lang) as { kind: keyof GameNames; slug: string; name: string; description: string | null; english: string | null }[];
      const mons = new Map((db.prepare('SELECT slug, name, form FROM pokemon').all() as { slug: string; name: string; form: string | null }[]).map((p) => [p.slug, p]));
      for (const r of rows) {
        if (r.kind === 'pokemon') {
          body.pokemon[r.slug] = r.name;
          const p = mons.get(r.slug);
          if (p) body.pokemonByName[displayName(p)] = r.name;
        } else if (r.english) {
          (body[r.kind] as Record<string, string>)[r.english] = r.name;
          if (r.description && (r.kind === 'move' || r.kind === 'ability' || r.kind === 'item')) body.text[r.kind][r.english] = r.description;
        }
      }
    }
    cache.set(lang, { key, body });
    return body;
  };
}
