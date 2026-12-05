/**
 * Settings › Data › CSV: the meta database as human-readable CSV files (server csvData.ts): game data and
 * tournament results, what the Pokedex app builds and shares. The player's own Team Builder teams are
 * never part of it.
 */
export const CSV_FILES = [
  'natures.csv',
  'abilities.csv',
  'items.csv',
  'moves.csv',
  'pokemon.csv',
  'pokemon_abilities.csv',
  'learnsets.csv',
  'formats.csv',
  'tournaments.csv',
  'teams.csv',
  'team_members.csv',
  // Round by round results, each regulation's legal Pokémon and its balance changes.
  'format_pokemon.csv',
  'format_items.csv',
  'matches.csv',
  'mechanics_changes.csv',
  'game_changes.csv',
  // Showdown's picture of each format: replay and ladder usage, sample sets (the Pokémon page; a new format's fallback).
  'source_usage.csv',
  'source_meta.csv',
  // Other games: the Database's Not Available entries and the legacy games the mechanics models train on.
  'legacy_dex.csv',
  'legacy_events.csv',
  'legacy_teams.csv',
  'legacy_matches.csv',
  // The in-game ranked ladder and the upcoming official events (the Forecast's next event).
  'ranked_snapshots.csv',
  'ranked_pokemon.csv',
  'ranked_detail.csv',
  'ranked_spreads.csv',
  'upcoming_events.csv',
  // The game's names (and short texts) in the app's other languages.
  'localized_names.csv',
] as const;

/** GET /api/data/csv: file name → CSV text. */
export interface CsvExport {
  files: Record<string, string>;
}

/** POST /api/data/csv: rows added / updated / skipped per file, and every rejected row. */
export interface CsvImportReport {
  added: Record<string, number>;
  updated: Record<string, number>;
  skipped: Record<string, number>;
  errors: { file: string; line: number; message: string }[];
}

/** Where Sablemetrics reads the shared database (the Pokedex app publishes it there). */
export interface DatabaseSource {
  /** "owner/name" on GitHub. */
  repo: string;
  branch: string;
  /** The folder holding manifest.json and the CSV files ('' = the top). */
  folder: string;
}

export const DEFAULT_DATABASE_SOURCE: DatabaseSource = { repo: 'sablemetrics/database', branch: 'main', folder: 'data' };

/** GET /api/database: the shared database this app mirrors, and the last check / update. */
export interface DatabaseStatus {
  source: DatabaseSource;
  /** The published version this database matches (the repository's commit), null before the first update. */
  version: string | null;
  /** When that version was published. */
  publishedAt: string | null;
  /** When it was applied here. */
  updatedAt: string | null;
  /** The last time GitHub was asked for a new version. */
  checkedAt: string | null;
  /** The last check or update's problem (offline, a broken publish), else null. */
  error: string | null;
  /** What the last update changed: rows added / removed per file. */
  changes: { added: Record<string, number>; removed: Record<string, number> } | null;
  /** Where the data here came from: downloaded from GitHub, or imported by hand from a downloaded copy. */
  origin: 'github' | 'folder' | null;
  /** The newest version on GitHub at the last check (nothing downloaded), null before one; `notes`: what the publisher
   * wrote it changes (the commit message's body, Pokedex's release notes), when any. */
  latest: { version: string; publishedAt: string | null; notes?: string | null } | null;
  /** GitHub has a newer database than the one here (the app offers to update; it never pulls on its own). */
  updateAvailable: boolean;
  /** An update in progress: what it's doing. */
  running: { startedAt: string; step: string } | null;
  /** False until a database has been downloaded or imported (the app shows its first-run setup). */
  hasData: boolean;
}

/** POST /api/database/import: a downloaded copy of the shared database (its folder's files by path, as text). */
export interface DatabaseImport {
  files: Record<string, string>;
}

/**
 * GET /api/names/:lang: the game's names in one of the app's languages (the shared database's localized_names).
 * Pokémon by slug; the rest by their English name; `text`: the game's short text for moves, abilities and items.
 */
export interface GameNames {
  lang: string;
  pokemon: Record<string, string>;
  /** The same, by the English name the pages show ("Mega Charizard Y"): for a page that has no slug. */
  pokemonByName: Record<string, string>;
  move: Record<string, string>;
  ability: Record<string, string>;
  item: Record<string, string>;
  nature: Record<string, string>;
  type: Record<string, string>;
  text: { move: Record<string, string>; ability: Record<string, string>; item: Record<string, string> };
}
