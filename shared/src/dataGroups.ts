/**
 * Scraper sources by kind, for the header's refresh buttons and `npm run scrape -- game|meta|tournaments`.
 * Game data: what exists in Pokémon Champions. Meta data: what players use (tournaments, ladder).
 * Tournaments: upcoming events to sign up for (VGC + grassroots), from rk9.gg, victoryroad.pro
 * (calendar + VR Circuit) and play.limitlesstcg.com.
 * scrapers/test checks that every source is in exactly one group.
 */
export const DATA_GROUPS = {
  game: [
    'serebii-pokedex',
    'serebii-moves',
    'serebii-abilities',
    'serebii-items',
    'serebii-regulations',
    'bulbapedia-megas',
    'pokemondb-natures',
    'pokemondb-check',
    'showdown-data',
    'pokeapi',
    'pokeapi-names',
  ],
  meta: [
    'reportworm-standings',
    'pokedata-standings',
    'pokedata-legacy',
    'munchstats-teams',
    'vgchistory-champions',
    'cutexplorer-teams',
    'limitless-results',
    'vgcpastes-spreads',
    'reportworm-meta',
    'gamewith-ranked',
    'karthik-usage',
    'labmaus-vgc',
    'showdown-replays',
    'smogon-stats',
    'smogon-sets',
  ],
  tournaments: ['rk9-upcoming', 'victoryroad-upcoming', 'victoryroad-circuit', 'limitless-upcoming'],
} as const;

export type DataGroup = keyof typeof DATA_GROUPS;
/** A refresh target: one category, or every category at once. */
export type RefreshTarget = DataGroup | 'all';
