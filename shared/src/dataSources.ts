import { DATA_GROUPS, type DataGroup } from './dataGroups';

/**
 * Importable data sources, with the URL each one reads from. The registry is the single
 * source of truth for what Settings > Data shows: which sources exist, what they provide,
 * and where they come from. `name` must always match a scraper source (see
 * `scrapers/src/sources/index.ts`); `shared/test/dataSources.test.ts` enforces that.
 */
export interface DataSource {
  name: string;
  label: string;
  url: string;
  description: string;
}

export const DATA_SOURCES: DataSource[] = [
  // Game data
  {
    name: 'serebii-pokedex',
    label: 'Pokédex',
    url: 'https://www.serebii.net/pokedex-champions/',
    description: 'Pokémon, forms, Megas, abilities, learnsets and sprites',
  },
  {
    name: 'serebii-moves',
    label: 'Moves',
    url: 'https://www.serebii.net/attackdex-champions/',
    description: 'Move details: priority, target, flags, effects',
  },
  {
    name: 'serebii-abilities',
    label: 'Abilities',
    url: 'https://www.serebii.net/abilitydex/',
    description: 'Ability effects and flags',
  },
  {
    name: 'serebii-items',
    label: 'Items',
    url: 'https://www.serebii.net/pokemonchampions/items.shtml',
    description: 'Hold items, Mega Stones and Berries; links stones to Megas',
  },
  {
    name: 'serebii-regulations',
    label: 'Regulations',
    url: 'https://www.serebii.net/pokemonchampions/rankedbattle/regulationm-a.shtml',
    description: 'Each regulation\'s dates, newly usable Pokémon and newly added items; a regulation not built into the app gets its legal Pokémon and items from them',
  },
  {
    name: 'bulbapedia-megas',
    label: 'Mega cross-check',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Mega_Evolution',
    description: 'Cross-checks Megas and Mega Stones against Bulbapedia',
  },
  {
    name: 'pokemondb-natures',
    label: 'Natures',
    url: 'https://pokemondb.net/mechanics/natures',
    description: 'The 25 natures and the stats they raise/lower',
  },
  {
    name: 'pokemondb-check',
    label: 'Cross-check',
    url: 'https://pokemondb.net/pokedex/all',
    description: 'Compares Pokémon, moves, abilities and items with pokemondb.net and reports the differences (main-game data, so a second opinion only)',
  },
  {
    name: 'showdown-data',
    label: 'Showdown data',
    url: 'https://github.com/smogon/pokemon-showdown/tree/master/data/mods/champions',
    description: "Pokémon Showdown's Champions data (the Simulator's copy): move flags Serebii misses, balance changes between runs (effect chances too), learnset and legality cross-checks, missing translations",
  },
  {
    name: 'pokeapi',
    label: 'PokeAPI',
    url: 'https://pokeapi.co/',
    description: 'Pokémon height & weight, and move lifesteal/recovery/crit/multi-hit details',
  },
  {
    name: 'pokeapi-names',
    label: 'PokeAPI names',
    url: 'https://github.com/PokeAPI/pokeapi',
    description: 'Official names of Pokémon, moves, abilities, items, natures and types (and the game\'s short texts) in the app\'s other languages',
  },
  // Meta data
  {
    name: 'reportworm-standings',
    label: 'Reportworm standings',
    url: 'https://standings.reportworm.com',
    description: 'Champions tournaments, standings and team sheets',
  },
  {
    name: 'pokedata-standings',
    label: 'pokedata standings',
    url: 'https://pokedata.ovh/standings2',
    description: 'Official VGC Masters standings with OPP/OPPOP',
  },
  {
    name: 'pokedata-legacy',
    label: 'pokedata legacy archive',
    url: 'https://pokedata.ovh/standingsVGC',
    description: 'Legacy VGC events since 2018 (before Champions): training data for the mechanics models only',
  },
  {
    name: 'munchstats-teams',
    label: 'munchstats teams',
    url: 'https://www.munchstats.com',
    description: 'Tournament-proven Pokémon Champions teams',
  },
  {
    name: 'vgchistory-champions',
    label: 'VGC History Champions',
    url: 'https://vgchistory.com/',
    description: 'Pokémon Champions Masters Division tournaments & teams',
  },
  {
    name: 'cutexplorer-teams',
    label: 'Top Cut Explorer',
    url: 'https://cut-explorer.stalruth.dev/',
    description: 'Official VGC Day 2 team sheets (events not yet in the complete standings)',
  },
  {
    name: 'limitless-results',
    label: 'PlayLimitless results',
    url: 'https://play.limitlesstcg.com',
    description: 'Completed online community Champions tournaments with standings & team sheets',
  },
  {
    name: 'vgcpastes-spreads',
    label: 'VGCPastes spreads',
    url: 'https://docs.google.com/spreadsheets/d/1axlwmzPA49rYkqXh7zHvAtSP-TKbM0ijGYBPRflLSWw/htmlview',
    description: 'Accurate stat spreads for stored tournament teams, from hand-curated pokepast.es pastes',
  },
  {
    name: 'reportworm-meta',
    label: 'Reportworm meta',
    url: 'https://meta.reportworm.com',
    description: 'Meta insights snapshot for the current format',
  },
  {
    name: 'gamewith-ranked',
    label: 'GameWith ranked',
    url: 'https://gamewith.ai/pokemon-champions/en/usage-ranking',
    description: 'In-game ranked Doubles usage, spreads and teammates',
  },
  {
    name: 'karthik-usage',
    label: 'karthik usage',
    url: 'https://champions.karthikb.dev',
    description: 'Pokémon Champions usage stats snapshot',
  },
  {
    name: 'labmaus-vgc',
    label: 'labmaus vgc',
    url: 'https://labmaus.net',
    description: 'VGC tournament & usage snapshot',
  },
  {
    name: 'showdown-replays',
    label: 'Showdown replays',
    url: 'https://replay.pokemonshowdown.com/',
    description: 'Public replays of each regulation: what players bring, lead with, Mega Evolve and reveal (no player names kept); a new regulation\'s meta before its tournaments',
  },
  {
    name: 'smogon-stats',
    label: 'Smogon stats',
    url: 'https://www.smogon.com/stats/',
    description: 'Smogon\'s monthly usage statistics of Showdown\'s ladder per regulation: usage, moves, items, abilities, spreads, teammates, checks & counters',
  },
  {
    name: 'smogon-sets',
    label: 'Sample sets',
    url: 'https://data.pkmn.cc/sets/',
    description: 'Smogon\'s sample sets for Champions VGC',
  },
  // Tournaments (upcoming events to sign up for)
  {
    name: 'rk9-upcoming',
    label: 'RK9 upcoming',
    url: 'https://rk9.gg/tournaments',
    description: 'Upcoming official VGC events (Regionals, Internationals) with sign-up links',
  },
  {
    name: 'victoryroad-upcoming',
    label: 'Victory Road calendar',
    url: 'https://victoryroad.pro/2027-season-calendar/',
    description: 'VGC season calendar: official events and grassroots VR Circuit tournaments',
  },
  {
    name: 'victoryroad-circuit',
    label: 'VR Circuit',
    url: 'https://circuit.victoryroad.pro/',
    description: 'Grassroots VR Circuit tournaments with sign-up links',
  },
  {
    name: 'limitless-upcoming',
    label: 'PlayLimitless upcoming',
    url: 'https://play.limitlesstcg.com',
    description: 'Upcoming online community Champions tournaments (next 7 days)',
  },
];

export const dataSourcesByCategory: Record<DataGroup, DataSource[]> = {
  game: DATA_SOURCES.filter((s) => (DATA_GROUPS.game as readonly string[]).includes(s.name)),
  meta: DATA_SOURCES.filter((s) => (DATA_GROUPS.meta as readonly string[]).includes(s.name)),
  tournaments: DATA_SOURCES.filter((s) =>
    (DATA_GROUPS.tournaments as readonly string[]).includes(s.name),
  ),
};

export function dataSource(name: string): DataSource | undefined {
  return DATA_SOURCES.find((s) => s.name === name);
}

/**
 * Which sources are enabled for import, per category. Stored in settings (key `data`);
 * the defaults are exactly the current DATA_GROUPS, so behavior is unchanged out of the box.
 */
export type DataSettings = Record<DataGroup, string[]>;

export const DEFAULT_DATA_SETTINGS: DataSettings = {
  game: [...DATA_GROUPS.game],
  meta: [...DATA_GROUPS.meta],
  tournaments: [...DATA_GROUPS.tournaments],
};

/**
 * Validate a partial/whole DataSettings patch against the registry.
 * Rules: only known sources; each source stays in its own category; no duplicates.
 * Returns a list of human-readable problems (empty when valid).
 */
export function validateDataSources(
  patch: Partial<Record<DataGroup, readonly string[]>>,
): string[] {
  const errors: string[] = [];
  const known = new Set(DATA_SOURCES.map((s) => s.name));
  for (const group of Object.keys(patch) as DataGroup[]) {
    const list = patch[group] ?? [];
    if (!Array.isArray(list)) {
      errors.push(`${group}: expected a list of sources`);
      continue;
    }
    const seen = new Set<string>();
    for (const name of list) {
      if (typeof name !== 'string' || !known.has(name)) {
        errors.push(`${group}: unknown source "${String(name)}"`);
        continue;
      }
      const inGroup = (DATA_GROUPS[group] as readonly string[]).includes(name);
      if (!inGroup) errors.push(`${group}: "${name}" is not a ${group} source`);
      if (seen.has(name)) errors.push(`${group}: duplicate source "${name}"`);
      seen.add(name);
    }
  }
  return errors;
}
