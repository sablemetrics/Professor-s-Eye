import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { DexIndex, FormatSummary, GameNames } from '@sablemetrics/shared';
import { SHARED_FOLDER, dataRoot } from './dataFolder';
import { dexIndex, gameNamesReader, listFormats } from './readOnly';
import type { Dex, DexMon } from './reverse';

/**
 * The shared database, read directly (read-only), so Professor's Eye works without Sablemetrics running: the formats, the
 * Pokémon index and the game's names in other languages for the pages (readOnly.ts, Sablemetrics' own code), and the
 * game data View Opponent's Team works from (base stats, Megas, learnsets: `dexFromDb`). The file is the shared save
 * folder's Database/sablemetrics.db (dataFolder.ts; PROFEYE_DB overrides it); it's reopened when Sablemetrics replaces it.
 *
 * GET /api/formats       FormatSummary[]  (none yet: [])
 * GET /api/dex           DexIndex         (none yet: empty lists)
 * GET /api/names/:lang   GameNames        (none yet, or English: empty, the pages keep the English)
 */
export const sharedDbPath = () => process.env.PROFEYE_DB ?? path.join(dataRoot('professorseye'), SHARED_FOLDER.database, 'sablemetrics.db');

let open: { file: string; ino: number; db: DatabaseSync; names: (lang: string) => GameNames } | null = null;

/** The shared database (read-only), or null when there isn't one yet. */
export function sharedDb(file = sharedDbPath()): DatabaseSync | null {
  let ino: number;
  try {
    ino = fs.statSync(file).ino;
  } catch {
    return null;
  }
  if (open && open.file === file && open.ino === ino) return open.db;
  try {
    open?.db.close();
  } catch {
    /* already closed */
  }
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    open = { file, ino, db, names: gameNamesReader(db) };
    return db;
  } catch {
    open = null;
    return null;
  }
}

/** The database's version as SQLite counts it (changes when another app writes it): what `dexFromDb`'s cache keys on. */
export const dataVersion = (db: DatabaseSync) => Number((db.prepare('PRAGMA main.data_version').get() as { data_version: number }).data_version);

/** View Opponent's Team's game data from the database (the same as scripts/export_names.py writes to sim/dex.json). */
export function dexFromDb(db: DatabaseSync): Dex {
  const pokemon: DexMon[] = (
    db
      .prepare(
        `SELECT p.slug, p.name, p.form, p.type1, p.type2, p.hp, p.atk, p.def, p.spa, p.spd, p.spe, p.is_mega,
                b.slug AS base, i.name AS stone,
                (SELECT a.name FROM pokemon_abilities pa JOIN abilities a ON a.id = pa.ability_id WHERE pa.pokemon_id = p.id
                  ORDER BY pa.slot = 'hidden', a.name LIMIT 1) AS ability
         FROM pokemon p LEFT JOIN pokemon b ON b.id = p.mega_base_id LEFT JOIN items i ON i.id = p.mega_stone_item_id
         ORDER BY p.id`,
      )
      .all() as Record<string, string | number | null>[]
  ).map((r) => ({
    slug: String(r.slug),
    name: String(r.name),
    form: r.form == null ? null : String(r.form),
    types: [r.type1, r.type2].filter((t): t is string => !!t),
    base: { hp: Number(r.hp), atk: Number(r.atk), def: Number(r.def), spa: Number(r.spa), spd: Number(r.spd), spe: Number(r.spe) },
    ...(r.is_mega ? { megaOf: String(r.base), stone: String(r.stone), ability: r.ability == null ? undefined : String(r.ability) } : {}),
  }));
  const learnsets: Record<string, string[]> = {};
  for (const r of db
    .prepare('SELECT p.slug, m.name FROM learnsets l JOIN pokemon p ON p.id = l.pokemon_id JOIN moves m ON m.id = l.move_id ORDER BY p.slug, m.name')
    .all() as { slug: string; name: string }[])
    (learnsets[r.slug] ??= []).push(r.name);
  return { pokemon, learnsets };
}

const emptyNames = (lang: string): GameNames => ({ lang, pokemon: {}, pokemonByName: {}, move: {}, ability: {}, item: {}, nature: {}, type: {}, text: { move: {}, ability: {}, item: {} } });
const emptyDex: DexIndex = { pokemon: [], moves: [], items: [], abilities: [], fieldEffects: [], tournaments: [], trainers: [] };

export function sharedDbRoutes(app: FastifyInstance) {
  app.get('/api/formats', async (): Promise<FormatSummary[]> => {
    const db = sharedDb();
    return db ? listFormats(db) : [];
  });
  app.get('/api/dex', async (): Promise<DexIndex> => {
    const db = sharedDb();
    return db ? dexIndex(db) : emptyDex;
  });
  app.get<{ Params: { lang: string } }>('/api/names/:lang', async (req) => {
    const db = sharedDb();
    return db && open ? open.names(req.params.lang) : emptyNames(req.params.lang);
  });
}
