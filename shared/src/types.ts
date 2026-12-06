import type { STAT_KEYS, TYPES } from './constants';
import type { FieldEffect } from './fieldEffects';
import type { RefreshTarget } from './dataGroups';

export type StatKey = (typeof STAT_KEYS)[number];
export type StatTable = Record<StatKey, number>;
export type PokemonType = (typeof TYPES)[number];

export type FormatKind = 'national' | 'regulation';
export type FormatSource = 'user' | 'auto';
/**
 * The gimmick a format is built around. Every current format uses Mega Evolution; the value is
 * per-format so a future format can switch to a different one (e.g. Terastallization).
 */
export type FormatGimmick = 'mega' | 'tera';

export interface Format {
  id: number;
  name: string;
  slug: string;
  kind: FormatKind;
  source: FormatSource;
  isDeletable: boolean;
  /** The gimmick this format is built around (Mega Evolution today). */
  gimmick: FormatGimmick;
  createdAt: string;
  /** Official dates (ISO; the end is the next regulation's start) and ranked seasons, from game data; null / empty when unknown. */
  startsOn: string | null;
  endsOn: string | null;
  seasons: { name: string; starts: string; ends: string }[];
}

/** A format with its tournament/team counts (National Dex counts every format). */
export interface FormatSummary extends Format {
  tournamentCount: number;
  teamCount: number;
}

export type ScrapeRunStatus = 'running' | 'ok' | 'error';

export interface HealthResponse {
  status: 'ok';
  time: string;
  db: { schemaVersion: number; formats: number };
  /** A fingerprint of the analysis the team tools build with (the live move facts and the analysis settings):
   * it changes when moves are re-classified or re-tuned, so a client caching teams built by Auto Finish
   * (BillBot's coverage pool) knows to rebuild them. */
  analysis?: string;
}

// ── Usage API (server/src/routes/usage.ts) ──────────────────────────────────

export interface UsageMeta {
  formatId: number;
  computedAt: string;
  asOf: string;
  tournaments: number;
  teams: number;
}

/** The four ways a Pokémon can be useful on a team (shared/src/mechanics/roles.ts). */
export type Role = 'attacker' | 'defender' | 'supporter' | 'setup';

/**
 * A speed-control tool: moves that change who acts first or in what order. `priority` is
 * detected from the move's priority, the rest from the move's name (roles.ts).
 */
/** `field`: a Speed ability switched on by a condition the team sets (Chlorophyll in its own sun, Swift Swim in its rain, …). */
export type SpeedTool = 'paralyze' | 'tailwind' | 'slow' | 'trickRoom' | 'priority' | 'field';

export interface PokemonRef {
  id: number;
  slug: string;
  name: string;
  form: string | null;
  types: string[];
  imagePath: string | null;
  /** National Pokédex number (a Mega shares its base form's number). */
  dexNo: number | null;
  /**
   * What isn't known yet ("stats", "types"; migration 049), only when something is: its stats are then 0 and its type
   * "Unknown" as placeholders. Pages show them as unknown; analysis leaves it out (`analysable`).
   */
  unknown?: string[];
}

export interface PokemonUsage {
  rank: number;
  pokemon: PokemonRef;
  /** Weighted share of teams (0..1). */
  usage: number;
  rawUsage: number;
  teams: number;
  /** Weighted share of appearances brought as a Mega (carrying its stone). */
  megaRate: number;
  megaTeams: number;
  /** Weighted win rate over the teams that used it. */
  winRate: number | null;
  /** ± half-width of a 95% range on the win rate (from games played); null without games. */
  winCi: number | null;
  /** Share of the field (teams weighted by event and recency, no placement): what people bring. Null before a rebuild. */
  fieldUsage: number | null;
  /** ± half-width of a 95% range on fieldUsage. */
  fieldCi: number | null;
  /** usage (placement-weighted) / fieldUsage: above 1, its players place better than its popularity predicts. */
  conversion: number | null;
  /** Effective number of its teams (big-event teams weigh more, so fewer "independent" samples). */
  effTeams: number | null;
  /** In-game ranked ladder rank (latest snapshot), null if unranked. */
  ladderRank: number | null;
  /** Recency-weighted ladder score 0..1 (1 = rank 1). */
  ladderScore: number | null;
  /** The latest snapshot's previous ladder rank (the source's own movement). */
  ladderPreviousRank: number | null;
  strength: StrengthBreakdown;
  /** Intrinsic speed / damage / role, by its own base stats (independent of usage); null while its stats aren't known. */
  intrinsic: IntrinsicBreakdown | null;
  /** Base stats from this Pokémon's own row (a Mega carries its own, separate from its base form). */
  stats: StatTable;
  /** True when this row is a Mega form, listed as its own entry separate from its base form. */
  isMega: boolean;
}

/** Strength score (server/src/analysis/ratings.ts). */
export interface StrengthBreakdown {
  /** 0..100. */
  score: number;
  /** Rank by score within the format. */
  rank: number;
  /** Win rate and top-cut rate shrunk toward the format average (Bayesian prior). */
  adjWinRate: number;
  adjCutRate: number;
  /** Raw count of teams that made top cut. */
  cutTeams: number;
  /** OPP / OPPOP shrunk toward the format average; null without OPP data. */
  adjOpp: number | null;
  adjOppOpp: number | null;
  /** Share of the Pokémon's weight with OPP data (0..1); scales the opp/oppOpp weights. */
  oppCoverage: number;
  /**
   * Each part 0..1; ladder is null when the format has no ranked data, opp/oppOpp when the
   * Pokémon has no OPP data (those parts then drop out instead of counting as 0).
   */
  components: {
    usage: number;
    winRate: number;
    topCut: number;
    ladder: number | null;
    opp: number | null;
    oppOpp: number | null;
  };
}

/**
 * Intrinsic score (server/src/analysis/usage.ts + shared/src/mechanics/roles.ts): how good this
 * Pokémon is by its own base stats and role, independent of how much the meta uses it.
 */
export interface IntrinsicBreakdown {
  /** 0..100 — weighted blend of the three parts (weights normalized to sum 1). */
  score: number;
  /** Rank by score within the format (when computed). */
  rank?: number;
  /** Each part 0..1, before weighting. */
  parts: {
    /** Effective Speed: base Speed over a ceiling. */
    speed: number;
    /** How hard it hits: the higher offensive stat over a ceiling. */
    damage: number;
    /** How clearly it fits an offensive or defensive role. */
    role: number;
  };
  /** Its strongest role (offensive vs defensive), for display. */
  dominantRole: Role;
}

/** Estimated strength 0..100 (server/src/analysis/ratings.ts) for an ability in a format. */
export interface AbilityStrength {
  /** 0..100 — the Pokémon strength formula over the teams that run it (no ladder/OPP parts). */
  score: number;
  /** Rank by score among the format's abilities. */
  rank: number;
  /** Win rate and top-cut rate shrunk toward the format average (Bayesian prior). */
  adjWinRate: number;
  adjCutRate: number;
  /** Raw count of appearances that made top cut. */
  cutMembers: number;
  /** Each part 0..1, before weighting. */
  components: {
    usage: number;
    winRate: number;
    topCut: number;
  };
}

export interface TeammateUsage {
  pokemon: PokemonRef;
  /** Weighted share of this Pokémon's teams that also have the teammate. */
  share: number;
  /** P(both) / (P(this) · P(teammate)); above 1 = paired more often than chance. */
  lift: number;
  teams: number;
}

export interface CoreUsage {
  rank: number;
  size: 2 | 3;
  members: PokemonRef[];
  teams: number;
  /** Weighted share of all teams. */
  usage: number;
  /** Against independence. */
  lift: number;
  /** Trios: against the best pair × the third member's usage (pairs: equals lift). */
  synergy: number;
  winRate: number | null;
  /** Archetype-tree group node id for this core (when it is a shared core there), else null. */
  archetypeNodeId: number | null;
}

export type TrendDirection = 'rising' | 'falling' | 'steady';

export interface PokemonTrend {
  pokemon: PokemonRef;
  direction: TrendDirection;
  /** Weighted usage in each window (0..1) and the difference. */
  recentUsage: number;
  previousUsage: number;
  delta: number;
  recentTeams: number;
  previousTeams: number;
  /** Ladder movement in the latest snapshot (previous − current; positive = climbed). */
  ladderChange: number | null;
}

export interface TrendsResponse {
  /** Window bounds (YYYY-MM-DD, inclusive) and team counts. Empty lists when either window is too small. */
  recent: { from: string; to: string; teams: number };
  previous: { from: string; to: string; teams: number };
  rising: PokemonTrend[];
  falling: PokemonTrend[];
}

/** Light move reference (enough to display and link a move). */
export interface MoveRef {
  id: number;
  slug: string;
  name: string;
  type: string;
}

/**
 * Daily trend (Meta > Trends): a consistent shift tracked by date. `kind` is 'pokemon' (the
 * Pokémon's usage in the field) or 'move' (the Pokémon running a move — `move` holds it), e.g.
 * "Sneasler running Rock Tomb more often". Each date is one data point: every report on a date
 * merges into that day's share, so tournaments or conflicting reports on the same date cannot
 * double-count.
 */
export interface DailyTrend {
  kind: 'pokemon' | 'move';
  pokemon: PokemonRef;
  /** For kind 'move': the move in question. */
  move?: MoveRef | null;
  direction: TrendDirection;
  /** Average of the daily shares over the dates with data in each window (0..1). */
  recentUsage: number;
  previousUsage: number;
  delta: number;
  /** Distinct dates with data in each window. */
  recentDates: number;
  previousDates: number;
  /** Teams that ran it (or that Pokémon ran the move) on the dates with data in each window. */
  recentTeams: number;
  previousTeams: number;
  /** 0..1: share of day-to-day moves in the recent window pointing the trend's way. */
  consistency: number;
}

export interface DailyTrendsResponse {
  /** Window bounds (YYYY-MM-DD, inclusive) and counts of distinct dates / teams with data. */
  recent: { from: string; to: string; dates: number; teams: number };
  previous: { from: string; to: string; dates: number; teams: number };
  /** Biggest changes first (|delta| descending), direction-filtered. */
  pokemon: DailyTrend[];
  moves: DailyTrend[];
}

export interface UsageShare {
  id: number;
  name: string;
  /** For links to the move/item/ability page (natures have none). */
  slug?: string | null;
  /** Weighted share (0..1). */
  share: number;
  /** Raw count of teams (per-Pokémon) or team members (format-wide). */
  count: number;
  /** Sprite path under /images (items only). */
  imagePath?: string | null;
  /** Per-Pokémon details only: each source's share (null when that source has no data). */
  tournamentShare?: number | null;
  rankedShare?: number | null;
}

export interface PokemonUsageDetail extends PokemonUsage {
  /** Megas brought (holding the stone): `share` of this Pokémon's appearances, `usage` of all teams. */
  megas: MegaUsage[];
  items: UsageShare[];
  abilities: UsageShare[];
  natures: UsageShare[];
  moves: UsageShare[];
  /** Most common stat point spreads (in-game ranked data). */
  spreads: SpreadUsage[];
  /** Tournament teammates by share (top 20). */
  teammates: TeammateUsage[];
  /** In-game ranked teammates, in the source's order (latest snapshot). */
  ladderTeammates: PokemonRef[];
  /** Trend row, null when the format has no trend data or the Pokémon is in neither window. */
  trend: PokemonTrend | null;
  /**
   * A Mega's page: the parts not tracked for the Mega on its own, read from its base form instead (`base`). 'all': the
   * Mega was never brought on a team sheet here, so everything is the base form's.
   */
  baseFallback?: { base: PokemonRef; parts: BaseFallbackPart[] };
}

/** What a Mega's page shows from its base form (PokemonUsageDetail.baseFallback). */
export type BaseFallbackPart = 'all' | 'ladder' | 'spreads' | 'trend' | 'ladderTeammates';

export interface SpreadUsage {
  sp: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };
  share: number;
}

export interface MegaUsage extends UsageShare {
  slug: string;
  /** Weighted share of all teams that brought this Mega (holding its stone). */
  usage: number;
  /** Rank among all Megas in the format. */
  rank: number;
  /** The base Pokémon whose usage it also counts toward. */
  baseSlug: string;
  /** The base Pokémon's name (groups a species' Mega forms, e.g. Raichu Mega X vs Y). */
  baseName: string;
}

/** One of a Mega's most popular partners (on the teams that brought that Mega). */
export interface MegaPartner {
  pokemon: PokemonRef;
  teams: number;
  /** Weighted share of all the format's teams with both (as a core's usage). */
  usage: number;
  /** Weighted share of the Mega's teams with this partner. */
  share: number;
  winRate: number | null;
}

/** GET /api/formats/:id/megas: every Mega in the format, used or not (Meta › Mechanics). */
export interface MegaOverview {
  pokemon: PokemonRef;
  base: PokemonRef;
  /** Its Mega Stone (the item that decides which Mega). */
  stone: string | null;
  /** Weighted share of all teams that brought it (0 when unused), and of its base's appearances. */
  usage: number;
  share: number;
  teams: number;
  /** Rank among the format's Megas by usage (null when unused). */
  rank: number | null;
  /** Strength score (0..100; null without enough results) and Potential (predicted from attributes). */
  strength: number | null;
  potential: number | null;
  /** Its most popular partners, most used first (empty until the data is rebuilt, or when unused). */
  partners: MegaPartner[];
}

// ── Tournaments, teams and archetypes (server/src/routes/tournaments.ts) ────

export interface NamedRef {
  id: number;
  name: string;
  /** For links to the move/item/ability page (natures have none). */
  slug?: string | null;
}

export interface TeamMember {
  slot: number;
  /** Base form (null when the sheet's name didn't match). */
  pokemon: PokemonRef | null;
  /** The Mega brought (holding its stone), if any. */
  mega: PokemonRef | null;
  rawName: string | null;
  item: NamedRef | null;
  ability: NamedRef | null;
  nature: NamedRef | null;
  moves: NamedRef[];
}

export interface TeamArchetypeRef {
  rank: number;
  name: string;
  /** 'core': has the whole core; 'near': shares most of it. */
  match: 'core' | 'near';
}

export interface TeamSummary {
  id: number;
  tournament: { id: number; name: string; date: string | null };
  player: string | null;
  country: string | null;
  placement: number | null;
  record: { wins: number; losses: number; ties: number };
  madeDay2: boolean;
  madeCut: boolean;
  /** Final Swiss opponents' win % and opponents' opponents' win % (official events), else null. */
  opp: number | null;
  oppOpp: number | null;
  /** In the format being viewed (the tournament's own format for tournament and team views). */
  archetype: TeamArchetypeRef | null;
  members: TeamMember[];
}

/**
 * A recurring Top Team (Meta > Top Teams, GET /api/formats/:id/top-teams): the same six
 * base-form Pokémon that appear together on at least two teams, ranked by how well that lineup
 * has done — bigger tournaments weigh more and official VGC events most. Moves, natures and
 * items may vary within a lineup; each member shows the most-successful consensus build.
 */
export interface TopTeam {
  /** 1-based rank, strongest first. */
  rank: number;
  /** Stable id: the six base-form ids, sorted ascending and joined by ":". */
  key: string;
  /** The six Pokémon's names (a Mega name when it's usually brought as that Mega). */
  name: string;
  /** 0..100 success, relative to the strongest recurring lineup in scope. */
  score: number;
  /** Team appearances of the lineup (across tournaments). */
  teams: number;
  /** Distinct tournaments the lineup has appeared in. */
  tournaments: number;
  /** How many appearances were in official VGC events. */
  vgcTeams: number;
  /** Tournaments won (placement 1). */
  wins: number;
  /** Appearances that made the top cut. */
  cuts: number;
  bestPlacement: number | null;
  /** Its games over every appearance (each team's recorded W–L–T), and its win rate (ties count half; null: none recorded). */
  record: { wins: number; losses: number; ties: number };
  winRate: number | null;
  /** The six Pokémon with their most-successful consensus build. */
  members: TopTeamMember[];
  /** Where the lineup did well, best first (linked tournaments). */
  results: TopTeamResult[];
}

/** One Pokémon in a recurring lineup, with the build it most often ran (success-weighted). */
export interface TopTeamMember {
  /** Base form (the recurring member). */
  pokemon: PokemonRef;
  /** The Mega it's usually brought as, when it's often a Mega (else null). */
  mega: PokemonRef | null;
  /** Success-weighted share of appearances brought as that Mega (0..1). */
  megaShare: number;
  item: NamedRef | null;
  itemShare: number;
  nature: NamedRef | null;
  natureShare: number;
  ability: NamedRef | null;
  abilityShare: number;
  /** The moves it most often ran, by success-weighted share, best first. */
  moves: { move: NamedRef; share: number }[];
}

/** A tournament where the lineup placed (a link for "where it did well"). */
export interface TopTeamResult {
  tournament: {
    id: number;
    name: string;
    date: string | null;
    kind: 'vgc' | 'grassroots' | null;
    players: number | null;
    sourceUrl: string | null;
  };
  player: string | null;
  country: string | null;
  placement: number | null;
  record: { wins: number; losses: number; ties: number };
  madeCut: boolean;
  madeDay2: boolean;
}

/** A team's result tier, strongest first (unique-teams ranking): top 16 or better. */
export type UniqueTeamResult = 'winner' | 'top4' | 'top8' | 'top16';

/**
 * Unique-winners filter: which top cut to count. Each cut only counts if the event was at least
 * 4× big enough (top 4 → ≥16 players, top 8 → ≥32, top 16 → ≥64; see CUT_MIN_PLAYERS), so a
 * last-place finish in a small event never shows up as a "successful" team.
 */
export type UniqueTeamFilter = 'top4' | 'top8' | 'top16';

/**
 * A unique winning team (Dashboard > Unique winners, GET /api/formats/:id/unique-teams): a team
 * with a strong tournament result (top 16 or better in an event at least 4× that cut's size) that
 * ran an unusually unique composition. Uniqueness is the inverse of usage — the lower a Pokémon's
 * weighted usage in the meta, the rarer (more surprising) it is to see it place well. Ranked
 * most-unique first among strong teams, so the surprising-but-successful lineups surface first.
 */
export interface UniqueTeam {
  teamId: number;
  player: string | null;
  /** Result tier, strongest first. */
  result: UniqueTeamResult;
  tournament: {
    id: number;
    name: string;
    date: string | null;
    players: number | null;
    kind: 'vgc' | 'grassroots' | null;
    /** A side event's own rules, read from its name ("Off Meta", "Mono Type", "UU"; shared/eventRules.ts), else null. */
    rules: string | null;
  };
  /** Members with their weighted usage, rarest first. */
  members: UniqueTeamMember[];
  /** Average member usage (0..1) — the lower, the more unique the composition. */
  avgUsage: number;
  /** How many members sit below the rarity threshold (a "rare pick"). */
  rareCount: number;
}

/** One Pokémon on a unique team, with how rarely it's run in the meta. */
export interface UniqueTeamMember {
  pokemon: PokemonRef;
  /** The Mega it was brought as (holding its stone), if any. */
  mega: PokemonRef | null;
  /** Weighted usage of this Pokémon in the format (0..1); lower = rarer. */
  usage: number;
  /** True when below the rarity threshold (a "rare pick"). */
  rare: boolean;
}

/**
 * Top Cut Meta Diversity (Meta > Diversity, GET /api/formats/:id/top-cut-diversity): the
 * different Pokémon (base forms) carried by teams that made the top cut. A top-N cut only
 * counts in tournaments at least 4× its size (Top 32 needs 128+ players, Top 16 → 64+,
 * Top 8 → 32+, Top 4 → 16+); Day 2 only counts in tournaments that have a Day 2.
 * `circuit` mixes both circuits or restricts to one.
 */
export type TopCutFilter = 'day2' | 'top32' | 'top16' | 'top8' | 'top4';
/** Circuit scope for top-cut stats: both circuits, or one of them. */
export type Circuit = 'combined' | 'vgc' | 'grassroots';
/** How to sort a top-cut list: usage (top-cut teams), win rate, tournaments, or name. */
export type TopCutSort = 'usage' | 'winRate' | 'tournaments' | 'name';

export interface TopCutDiversity {
  cut: TopCutFilter;
  circuit: Circuit;
  /** How `pokemon` is ordered. */
  sort: TopCutSort;
  /** Distinct base-form Pokémon on at least one top-cut team in scope. */
  distinctPokemon: number;
  /** Eligible tournaments that contributed at least one top-cut team with a sheet. */
  tournaments: number;
  /** Top-cut teams with a sheet that were counted. */
  teams: number;
  /** The Pokémon that made the top cut, best first per `sort` (capped by `limit`). */
  pokemon: TopCutPokemon[];
}

/** One Pokémon's top-cut presence (base forms are the unit of counting). */
export interface TopCutPokemon {
  pokemon: PokemonRef;
  /** Top-cut teams (across tournaments) that ran it. */
  appearances: number;
  /** Distinct tournaments it made the top cut of. */
  tournaments: number;
  /** Combined wins of the top-cut teams that ran it. */
  wins: number;
  /** Combined losses of the top-cut teams that ran it. */
  losses: number;
  /** Win rate of the top-cut teams that ran it (null when no games are recorded). */
  winRate: number | null;
  /** Share of all teams in the meta (this format + circuit) that ran it, 0–1. */
  usageShare: number;
}

export interface TournamentSummary {
  id: number;
  formatId: number;
  name: string;
  date: string | null;
  endDate: string | null;
  /** 'vgc' = official TPC event; 'grassroots' = community/VR Circuit (null when neither). */
  kind: 'vgc' | 'grassroots' | null;
  region: string | null;
  country: string | null;
  players: number | null;
  cutCount: number | null;
  /** Teams with a team sheet. */
  sheets: number;
  sourceUrl: string | null;
  winner: TeamSummary | null;
}

export interface TournamentDetail {
  tournament: TournamentSummary;
  /** Standings by placement (paged). */
  teams: TeamSummary[];
  total: number;
}

/** An upcoming tournament to sign up for (server/src/routes/tournaments.ts). */
export interface UpcomingTournament {
  id: number;
  name: string;
  date: string;
  endDate: string | null;
  /** 'vgc' = official TPC event; 'grassroots' = community/VR Circuit. */
  kind: 'vgc' | 'grassroots';
  city: string | null;
  country: string | null;
  region: string | null;
  /** Source status text, e.g. "Registration open". */
  status: string | null;
  /** Where to sign up (null when the source gives no separate sign-up page). */
  signUpUrl: string | null;
  /** The event's info page (the source's event/news page). */
  detailUrl: string | null;
  source: string;
  /** Set when the user moved it out (hidden); shown in the UI but can be re-shown. */
  archivedAt: string | null;
}

/** GET /api/tournaments/next: the nearest upcoming event of each kind (header banner). */
export interface NextUpcoming {
  vgc: UpcomingTournament | null;
  grassroots: UpcomingTournament | null;
}

export interface ArchetypeMemberUsage {
  pokemon: PokemonRef;
  share: number;
  /** Most common Mega on this archetype's teams and its share of the Pokémon's appearances. */
  mega: PokemonRef | null;
  megaShare: number;
  core: boolean;
}

export interface ArchetypeSummary {
  rank: number;
  name: string;
  core: PokemonRef[];
  teams: number;
  coreTeams: number;
  /** Weighted share of all teams. */
  usage: number;
  winRate: number | null;
  cutTeams: number;
  wins: number;
  bestPlacement: number | null;
  /** Team strength 0..100: the Pokémon strength formula over its teams (no ladder part). */
  strength: number;
  /** Average OPP / OPPOP of its teams with data, else null. */
  opp: number | null;
  oppOpp: number | null;
  members: ArchetypeMemberUsage[];
}

export interface ArchetypeDetail extends ArchetypeSummary {
  /** Best results first (placement, then newest). */
  results: TeamSummary[];
}

// ── Reference data (search and detail pages) ────────────────────────────────

/** Everything searchable, loaded once by the client (GET /api/dex). */
export interface DexIndex {
  pokemon: (PokemonRef & { isMega: boolean })[];
  moves: { id: number; slug: string; name: string; type: string; category: string }[];
  items: { id: number; slug: string; name: string; imagePath: string | null }[];
  abilities: { id: number; slug: string; name: string }[];
  /** Field effects: weather, entry hazards, terrains, other battlefield conditions. */
  fieldEffects: FieldEffect[];
  /** Tournaments with results; the id is the `/tournaments/:id` route param. */
  tournaments: { id: number; name: string; date: string | null }[];
  /** Trainers (fuzzy-grouped player names); the slug is the `/trainers/:slug` route param. */
  trainers: { slug: string; name: string }[];
  /**
   * The lowest and highest base stats (and base stat total) among every Pokémon in the database (the National Dex,
   * not one regulation): the scale the stat bars colour from (red low → yellow → green high). Absent from an older server.
   */
  statRange?: { min: StatTable & { total: number }; max: StatTable & { total: number } };
}

export interface AbilityInfo {
  /** What isn't known yet (migration 049: "effect"; a move's "type", "category", "power", "accuracy", "pp"), only when something is. */
  unknown?: string[];
  id: number;
  slug: string;
  name: string;
  effect: string | null;
  /** Longer description, when the source has one. */
  detail: string | null;
}

export interface MoveInfo {
  /** What isn't known yet (migration 049: "effect"; a move's "type", "category", "power", "accuracy", "pp"), only when something is. */
  unknown?: string[];
  id: number;
  slug: string;
  name: string;
  type: string;
  category: string;
  power: number | null;
  accuracy: number | null;
  pp: number | null;
  priority: number;
  target: string | null;
  effect: string | null;
  flags: string[];
  /** Percent of damage dealt healed (lifesteal), or null. */
  drain: number | null;
  /** Percent of max HP restored, or null. */
  healing: number | null;
  /**
   * Percent of the target ally's max HP restored when the move is used on an ally (double/triple),
   * instead of dealing damage — e.g. Pollen Puff 50. Against an opponent the move still damages.
   * Null for moves without this behavior.
   */
  allyHeal: number | null;
  /** 1 = high crit rate, 2 = always crits; null for the normal rate. */
  critRate: number | null;
  /** Multi-hit range; both null for a single-hit move. */
  minHits: number | null;
  maxHits: number | null;
  /**
   * The status ailment the move can inflict, as a short key — burn, paralyze, poison, tox,
   * confuse, flee or flinch; null when the move never inflicts one.
   */
  ailment: string | null;
  /** Percent chance the ailment lands; null when the move never inflicts one. */
  ailmentChance: number | null;
  /** Percent chance the move flinches the target; null when it never does. */
  flinchChance: number | null;
  /** The stat the move changes (atk, def, spatk, spd, spe, acc, eva); null when none. */
  statName: string | null;
  /** The stat stage changed (−5..+5; sign = lower/raise); null when the move changes no stat. */
  statStage: number | null;
  /** Percent chance the stat change lands; null when the move changes no stat. */
  statChance: number | null;
  /** Its roles in the Database (moveTags.MOVE_ROLES keys: 'speed-control', 'setup', …), from the server's
   * live move facts. */
  roles?: string[];
}

export interface ItemInfo {
  /** What isn't known yet (migration 049: "effect"; a move's "type", "category", "power", "accuracy", "pp"), only when something is. */
  unknown?: string[];
  id: number;
  slug: string;
  name: string;
  category: string | null;
  effect: string | null;
  imagePath: string | null;
}

/** GET /api/pokemon/:slug: format-independent data. */
export interface PokemonInfo {
  pokemon: PokemonRef;
  dexNo: number;
  isMega: boolean;
  stats: StatTable;
  /** Physical profile (PokeAPI); null until the pokeapi source has been run. */
  heightM: number | null;
  weightKg: number | null;
  /** This Pokémon's own abilities (a Mega has its single Mega ability). */
  abilities: (AbilityInfo & { hidden: boolean })[];
  /** For a Mega: its base form. */
  base: PokemonRef | null;
  /** For a Mega: the base form's abilities (informational — the Mega ability is the one that counts). */
  baseAbilities: (AbilityInfo & { hidden: boolean })[];
  /** For a Mega: the Mega Stone that triggers it. */
  stone: ItemInfo | null;
  /** For a base form: its Mega evolutions. */
  megas: {
    pokemon: PokemonRef;
    stats: StatTable;
    abilities: AbilityInfo[];
    stone: ItemInfo | null;
  }[];
  /** Other (non-Mega) forms with the same Pokédex number (empty for a Mega — its only link is `base`). */
  forms: PokemonRef[];
  moves: MoveInfo[];
}

/** A Pokémon using a move/item/ability in a format. */
export interface PokemonUser {
  pokemon: PokemonRef;
  /** Share of that Pokémon's appearances (blended with ranked data like its detail page). */
  share: number;
  /** The Pokémon's own usage (weighted share of all teams). */
  usage: number;
  teams: number;
}

export interface MoveDetail {
  move: MoveInfo;
  users: PokemonUser[];
  /** Every Pokémon that can learn it. */
  learners: PokemonRef[];
}

// ── Move analysis (server/src/analysis/moveEffects.ts) ───────────────────────

/** The four ways a move's job decomposes. */
export type MoveComponentKind = 'offense' | 'defense' | 'accuracy' | 'secondary';

/** One decomposed component of a move (a damage line, a heal, a status, a chance-based flinch…). */
export interface MoveComponent {
  kind: MoveComponentKind;
  /** Stable effect key (e.g. `burn`, `drain`, `stat-drop`); matches the effect registry. */
  key: string;
  /** Human description, e.g. "Burns the target (80%)". */
  label: string;
  /** Chance the effect lands, 0..1 (1 = guaranteed). */
  chance: number;
}

/** A move decomposed into its four components (shared/src/mechanics/moveEffects.ts). */
export interface MoveBreakdown {
  offense: MoveComponent[];
  defense: MoveComponent[];
  accuracy: MoveComponent[];
  secondary: MoveComponent[];
}

/** A single move that delivers an effect, with how the meta uses it. */
export interface MoveEffectSource {
  move: MoveInfo;
  /** This move's chance to deliver the effect, 0..1. */
  chance: number;
  /** Format-wide usage of this move (share of all team members), 0..1. */
  usage: number;
  /** Rank of this move among all moves in the format; null if it isn't used. */
  rank: number | null;
  /** usage × chance — this move's contribution to the effect's total coverage. */
  contribution: number;
}

/**
 * One effect a move can produce, cross-referenced with the meta: every move that delivers
 * the same effect and how much of the meta uses it — so "Will-o-Wisp vs Heat Wave burn
 * coverage" falls out of one query.
 */
export interface MoveEffectAnalysis {
  key: string;
  label: string;
  component: MoveComponentKind;
  /** This move's own chance to deliver the effect (1 = guaranteed). */
  thisMoveChance: number;
  /** Sum of `contribution` over all sources — the meta's total coverage of the effect. */
  totalContribution: number;
  sources: MoveEffectSource[];
}

/** GET /api/moves/:slug/analysis. */
export interface MoveAnalysis {
  formatId: number;
  move: MoveInfo;
  /** The move's four-component decomposition. */
  breakdown: MoveBreakdown;
  /** Each effect this move has, with the full set of meta moves that deliver it. */
  effects: MoveEffectAnalysis[];
}

export interface ItemDetail {
  item: ItemInfo;
  users: PokemonUser[];
  /** Megas this stone enables (empty for other items). */
  megas: PokemonRef[];
}

export interface AbilityDetail {
  ability: AbilityInfo;
  /** Estimated strength 0..100 in the format; null when it isn't used there. */
  strength: AbilityStrength | null;
  users: PokemonUser[];
  /** Every Pokémon that can have it. */
  holders: PokemonRef[];
}

/** A Pokémon that uses an ability in a format (an Abilities top-user highlight). */
export interface AbilityUser {
  pokemon: PokemonRef;
  /** Weighted share of that Pokémon's sets that use this ability (0..1). */
  share: number;
  /** The Pokémon's own usage in the format (0..1). */
  usage: number;
}

/** GET /api/formats/:id/abilities: one ability used in the format, with its top users. */
export interface AbilityUsage {
  /** Rank by usage within the format (1 = most used). */
  rank: number;
  ability: AbilityInfo;
  /** Weighted share of all team members that use this ability (0..1). */
  usage: number;
  /** Raw count of appearances (team slots) using it. */
  appearances: number;
  /** Number of distinct Pokémon that use it in the format. */
  holders: number;
  /** Most common users (a few), ordered by usage. */
  topUsers: AbilityUser[];
  /** Estimated strength 0..100 (usage + how well the teams that run it do in tournaments). */
  strength: AbilityStrength;
}

/**
 * GET /api/formats/:id/unique-roles: a Pokémon that alone provides a function in the meta —
 * an ability no one else has, or a signature move no one else learns — so it fills a role
 * only it can fill (e.g. Rillaboom / Grassy Surge).
 */
export interface UniqueRole {
  /** 'ability' → an ability only this Pokémon has in the meta; 'move' → a signature move only it learns. */
  kind: 'ability' | 'move';
  /** The exclusive ability or signature move that defines the role. */
  name: string;
  /** Slug for links to the ability/move page. */
  slug: string;
  /** What it does. */
  effect: string | null;
  /** The Pokémon that owns this unique role. */
  pokemon: PokemonRef;
  /** The Pokémon's weighted usage in this format (0..1). */
  usage: number;
  /** Win rate of the Pokémon's teams in this format (0..1, raw wins / games); null when no games are recorded. */
  winRate: number | null;
}

/** One Pokémon that can fill a role (GET /api/formats/:id/roles). */
export interface RoleProvider {
  /** Key into RoleCatalog.pokemon. */
  id: number;
  /** How it fills the role, when that isn't obvious (a combination: "Prankster + Tailwind"). */
  via?: string;
}

/**
 * A role in the format: an ability, a move, a typing, or a combination that matters in doubles (priority
 * Tailwind, Fake Out + Intimidate, …), with every legal Pokémon that can fill it, used or not.
 * `species` counts distinct species (a Mega and its base form are one), so 1 = unique.
 */
export interface MetaRole {
  id: string;
  kind: 'ability' | 'move' | 'typing' | 'combo';
  name: string;
  /** What it does / why it matters. */
  description: string | null;
  /** Ability or move page slug, for links. */
  slug: string | null;
  species: number;
  providers: RoleProvider[];
}

/** A Pokémon in the role catalog, with its usage in the format. */
export interface RolePokemon {
  pokemon: PokemonRef;
  /** Weighted usage in this format (0..1); 0 when unused. */
  usage: number;
  /** Win rate of its teams (0..1); null without games. */
  winRate: number | null;
}

/** GET /api/formats/:id/roles: every role in the format and who fills it. */
export interface RoleCatalog {
  pokemon: Record<number, RolePokemon>;
  roles: MetaRole[];
}

/** Sort key for GET /api/formats/:id/unique-roles. */
export type UniqueRoleSort = 'usage' | 'winRate';

/** A Pokémon that uses an item in a format (an Items top-user highlight). */
export interface ItemUser {
  pokemon: PokemonRef;
  /** Weighted share of that Pokémon's sets that use this item (0..1). */
  share: number;
  /** The Pokémon's own usage in the format (0..1). */
  usage: number;
}

/** GET /api/formats/:id/items: one hold item used in the format, with its top users. */
export interface ItemUsage {
  /** Rank by usage within the format (1 = most used). */
  rank: number;
  item: ItemInfo;
  /** Weighted share of all team members that use this item (0..1). */
  usage: number;
  /** Raw count of appearances (team slots) using it. */
  appearances: number;
  /** Number of distinct Pokémon that use it in the format. */
  holders: number;
  /** Most common users (a few), ordered by usage. */
  topUsers: ItemUser[];
}

/** A Pokémon that uses a move in a format (a Moves top-user highlight). */
export interface MoveUser {
  pokemon: PokemonRef;
  /** Weighted share of that Pokémon's sets that use this move (0..1). */
  share: number;
  /** The Pokémon's own usage in the format (0..1). */
  usage: number;
}

/** GET /api/formats/:id/moves: one move used in the format, with its top users. */
export interface MoveUsage {
  /** Rank by usage within the format (1 = most used). */
  rank: number;
  move: MoveInfo;
  /** Weighted share of all team members that use this move (0..1). */
  usage: number;
  /** Raw count of appearances (team slots) using it. */
  appearances: number;
  /** Number of distinct Pokémon that use it in the format. */
  holders: number;
  /** Most common users (a few), ordered by usage. */
  topUsers: MoveUser[];
}

/** Entity kinds the user can hide from the meta report. */
export type IgnoreKind = 'pokemon' | 'item' | 'ability' | 'move';

/** GET /api/meta/ignores: slugs hidden from the meta report (top lists, trends, cores), by kind. */
export interface IgnoreList {
  pokemon: string[];
  items: string[];
  abilities: string[];
  moves: string[];
}

/**
 * What the usage-over-time graph is tracking for a Pokémon.
 * - `usage`: overall presence (share of team sheets + ladder rank) — the default.
 * - `item` / `nature` / `move`: the Pokémon's own set choices, with every option
 *   (held item / nature / move) it ran shown as its own series.
 */
export type UsageCategory = 'usage' | 'item' | 'nature' | 'move';

/** One set-choice option (held item / nature / move) and how many of the Pokémon's sets used it in a tournament. */
export interface UsageOption {
  name: string;
  /** null for natures (no slug); links elsewhere otherwise. */
  slug: string | null;
  /** Sets of the Pokémon in this tournament that used the option. */
  count: number;
}

/** One tournament in a Pokémon's usage history (raw share of team sheets). */
export interface UsagePoint {
  tournament: { id: number; name: string; date: string | null; players: number | null };
  /** Team sheets in the tournament, and those with the Pokémon. */
  teams: number;
  count: number;
  share: number;
  /** Share of its appearances brought as a Mega. */
  megaShare: number;
  /**
   * For `item` / `nature` / `move` categories: every option the Pokémon used in this
   * tournament and how many of its sets used it. Absent for the `usage` category.
   * Each option is plotted as its own series; an option's share is `count` / the
   * point's `count`. The caller hides the trivially rare ones (e.g. under 1% of sets).
   */
  options?: UsageOption[];
}

/** One ranked-ladder snapshot in a Pokémon's usage history. */
export interface LadderPoint {
  /** YYYY-MM-DD the snapshot's data covers. */
  dataDate: string;
  season: string | null;
  /** Ladder rank (1 = best); previousRank is the source's own movement. */
  rank: number;
  previousRank: number | null;
  /** Ranked list length, for the score. */
  pokemonCount: number;
  /** 1 − (rank − 1)/N, so rank 1 = 1 and rank N = 0. Plotted on the same 0..1 axis as share. */
  score: number;
}

/** A Pokémon's usage history, split by source so each can be plotted (and toggled) separately. */
export interface UsageHistory {
  vgc: UsagePoint[];
  grassroots: UsagePoint[];
  ladder: LadderPoint[];
}

/** GET /api/formats/:id/archetypes/tree: archetypes grouped under the smaller cores they share. */
export interface ArchetypeNode {
  /** Node id within this format (changes on every rebuild). */
  id: number;
  /** Archetype rank for leaves; null for parent nodes (shared cores). */
  rank: number | null;
  name: string;
  core: PokemonRef[];
  /** Sums over the subtree: archetypes, teams, top-cut teams, weighted share of all teams. */
  archetypes: number;
  teams: number;
  cutTeams: number;
  usage: number;
  winRate: number | null;
  /** Archetype strength (leaves only). */
  strength: number | null;
  opp: number | null;
  oppOpp: number | null;
  children: ArchetypeNode[];
}

/** POST /api/settings/preview: the top of one format's rankings now and with the new settings. */
export interface SettingsSnapshot {
  byUsage: { pokemon: PokemonRef; rank: number; value: number }[];
  byStrength: { pokemon: PokemonRef; rank: number; value: number }[];
  archetypes: {
    count: number;
    coverage: number;
    groups: number;
    top: { name: string; usage: number }[];
  };
  trends: { rising: number; falling: number };
}

export interface SettingsPreview {
  formatId: number;
  current: SettingsSnapshot;
  preview: SettingsSnapshot;
  /** Milliseconds the preview rebuild took. */
  ms: number;
}

/** GET /api/formats/:id/sets/:slug: a Pokémon's most common set in a format (calc presets). */
export interface CommonSet {
  /** The form used: the Mega when its most common item is that Mega's stone. */
  pokemon: PokemonRef;
  base: PokemonRef;
  /** The ability used in battle (the Mega's own ability for a Mega). */
  ability: string | null;
  /** The base form's most common ability: what a team sheet lists (team builder). */
  baseAbility: string | null;
  item: string | null;
  nature: string | null;
  /** Most common moves, up to four. */
  moves: string[];
  /** Stat points (most common ranked spread, else a simple offensive default). */
  sp: StatTable;
  /** 'usage' = from the format's data; 'default' = the Pokémon has no data here. */
  source: 'usage' | 'default';
  /** Share of the Pokémon's sets with each pick (null for defaults). */
  shares: {
    item: number | null;
    ability: number | null;
    nature: number | null;
    spread: number | null;
  };
}

/** GET /api/formats/:id/sets/:slug/all: a Pokémon's candidate sets (the calc's "Sets" dropdown). */
export interface CalcSetOption extends CommonSet {
  /** Where the set came from: the format's ranked ladder build, or a recent winning team sheet. */
  origin: 'ladder' | 'winner';
  /** Dropdown label, e.g. "Ladder" or "Winner · <Tournament> · <date>". */
  label: string;
}

/** One sighting of a tournament set: the event it was on and who ran it. */
export interface TournamentSetAppearance {
  teamId: number;
  /** The event's id: the `/tournaments/:id` route param (the link opens it with this team). */
  tournamentId: number;
  tournament: string;
  date: string | null;
  player: string | null;
  /** The team's placing in that event (1 = the win). */
  placement: number | null;
}

/**
 * One unique set a Pokémon ran on tournament team sheets, in team-builder form: the exact build
 * (ability, item, nature, moves) plus its stat points, and where it has been seen.
 */
export interface TournamentSet {
  /** The form it ran as: the base, or its Mega (holding the stone). */
  pokemon: PokemonRef;
  base: PokemonRef;
  /** The sheet's ability (a Mega's sheet lists its base form's ability). */
  ability: NamedRef | null;
  item: NamedRef | null;
  nature: NamedRef | null;
  moves: MoveRef[];
  /** Stat points (0–32 each, 66 total). */
  sp: StatTable;
  /** True when no sheet carried a spread and the format's ladder spread was borrowed. */
  spEstimated: boolean;
  /** How many tournament teams in the format ran exactly this set. */
  count: number;
  /** The best placing any of them reached (null = no placings captured). */
  bestPlacement: number | null;
  /** The latest sighting's date (for sorting "most recent first"). */
  latest: string | null;
  /** Its sightings, newest first, capped. */
  appearances: TournamentSetAppearance[];
  /** How many more sightings exist beyond the listed ones. */
  moreAppearances: number;
}

/**
 * GET /api/formats/:id/sets/:slug/tournament: a Pokémon's unique tournament sets, most common
 * first — the raw team-sheet builds behind its usage, each ready for the Team Builder.
 */
export interface TournamentSetResponse {
  sets: TournamentSet[];
  /** How many tournament teams in the format ran this Pokémon, all sets together. */
  teams: number;
}

/** One matchup between common sets, from the damage engine. */
export interface MatchupRow {
  /** Terms › Counter, Check: a counter resists the other’s attacks, hits it super effectively and KOs it first; a check can KO it
   * within counters.maxHits or hit it super effectively (a counter is also a check). */
  kind: 'counter' | 'check';
  /** The other Pokémon (its common set's form) and its usage. */
  pokemon: PokemonRef;
  usage: number;
  item: string | null;
  /** The best move in this direction and its damage. */
  move: string;
  minPercent: number;
  maxPercent: number;
  ko: string;
  /** Hits to KO counting only chances ≥ counters.minChance (0 = no KO within 4). */
  hits: number;
  /** Attacker's speed vs the target's (Choice Scarf counted); 'faster' = the attacker moves first. */
  speed: 'faster' | 'slower' | 'tie';
  /**
   * "Checks it" only: the strongest damaging move THIS Pokémon has back at the check (the
   * highest-damage move in its common set that actually lands), with its damage range. Absent in
   * the "It threatens" tab (where the row's own move is already this Pokémon's) and when it has
   * no damaging answer (e.g. every move is resisted to 0).
   */
  response?: {
    move: string;
    minPercent: number;
    maxPercent: number;
    ko: string;
  };
}

/** GET /api/formats/:id/counters/:slug */
export interface CountersResponse {
  set: CommonSet;
  /** Common sets that check it (`kind` 'counter' when they also counter it; they attack it). */
  checks: MatchupRow[];
  /** Common sets it checks (`kind` 'counter' when it counters them; it attacks them). */
  threatens: MatchupRow[];
  /** Pokémon checked (top by usage). */
  checked: number;
}

// ── OHKO finder (POST /api/ohko-finder) ─────────────────────────────────────

/**
 * One attacker that can OHKO the target: the Pokémon, the move that does it, and the build
 * (ability/item/nature/spread/moves) that makes it happen — copy-paste ready for the damage
 * calculator and the team builder.
 */
export interface OhkoFinderHit {
  /** The battling form (a Mega when the build uses its stone). */
  pokemon: PokemonRef;
  /** The move that lands the OHKO (its strongest one-hit KO). */
  move: string;
  moveType: string;
  /** The build that achieves it (`ability` is the one in battle: a Mega's own). */
  ability: string | null;
  /** The base form's ability: what a team sheet / paste lists (Charizard-Mega-Y → Blaze). */
  baseAbility?: string | null;
  item: string | null;
  nature: string | null;
  sp: StatTable;
  moves: string[];
  /** Damage as % of the target's current HP (the move's lowest/highest roll). */
  minPercent: number;
  maxPercent: number;
  /** The engine's KO label, e.g. "OHKO" or "37.5% chance to OHKO". */
  ko: string;
  /** Sort keys (null when the Pokémon has no data in the format). */
  usage: number | null;
  strength: number | null;
  potential: number | null;
}

/** POST /api/ohko-finder: every Pokémon in the format that can OHKO the given target build. */
export interface OhkoFinderResponse {
  /** How many of the format's Pokémon were checked. */
  checked: number;
  /** The OHKO-capable attackers, most used first (the client re-sorts by STR/Potential/Usage). */
  results: OhkoFinderHit[];
}

// ── Optimize Defenses / Optimize Offenses ──────────────────────────────────

/** POST /api/calc/optimize-spread: your Pokémon and what the optimizer may change. */
export interface SpreadOptimizeRequest {
  /** Count only threats at least this share of the threats' weight (default: settings.spreads.minShare). */
  minShare?: number;
  mode: 'defense' | 'offense';
  format: number;
  /** Your Pokémon as built now (species slug, ability, item, nature, stat points). */
  mon: import('./mechanics/damage').CalcMon;
  /** Its moves (names; status moves too, they decide Assault Vest and the free move slots). */
  moves: string[];
  /** Points the optimizer may place (HP/Def/SpD for defense, Atk/SpA for offense). */
  budget: number;
  allowNature: boolean;
  allowItem: boolean;
  /** Offense: let it pick the attacking moves (your status moves stay). */
  suggestMoves?: boolean;
  /** Your teammates (their abilities' weather / terrain counts in every exchange: Drought, Grassy Surge…). */
  teammates?: import('./mechanics/damage').CalcMon[];
  /** Natures may not lower Speed below what yours gives (default true). */
  keepSpeed?: boolean;
  /** Defense: which of Defense / Sp. Def it may change (default both). */
  defStats?: { def: boolean; spd: boolean };
  /** Defense: lean toward HP (the most HP among equal breakpoints; spare points into HP). */
  favorHp?: boolean;
  /** How many threats to search (default 30, at most 60). */
  threats?: number;
  /** How threats are weighted: tournament usage, tournament success, ladder usage, type matchup. */
  weights?: { usage?: number; success?: number; ladder?: number; matchup?: number };
  /**
   * Moves whose power grows during a battle, counted at this state (yours and the threats'): Last Respects
   * with this many fainted allies (default 1 = 100 power; 0–5) and Rage Fist after this many hits taken
   * (default 1 = 100 power; 0–6).
   */
  scaling?: { faintedAllies?: number; hitsTaken?: number };
  /**
   * The chance in percent (0.01–100; damage rolls, accuracy aside) from which a hit count is worth aiming
   * for. Offense: a KO in n hits counts only from this chance up (90: an 8.8% chance to OHKO is ignored
   * and the points go to a 90% 2HKO, else a 90% 3HKO, …); unset = every chance counts in proportion.
   * Defense: surviving n hits counts from this chance to survive up (default 100: guaranteed).
   */
  chance?: number;
  field?: import('./mechanics/damage').CalcInput['field'];
}

/** POST /api/calc/optimize-speed: your Pokémon and what Optimize Speed may change. */
export interface SpeedOptimizeRequest {
  /** Count only threats at least this share of the threats' weight (default: settings.spreads.minShare). */
  minShare?: number;
  format: number;
  mon: import('./mechanics/damage').CalcMon;
  moves: string[];
  /** Speed points it may use (0–32). */
  budget: number;
  /** Keep these as they are. */
  lock?: { spe?: boolean; nature?: boolean; item?: boolean };
  /** Points faster (slower in Trick Room) that count as beating a benchmark (default 1). */
  margin?: number;
  trickRoom?: boolean;
  /** Your speed ability on (Unburden after its item, Swift Swim in rain, …). */
  abilityOn?: boolean;
  scenarios?: import('./mechanics/speedOptimizer').SpeedScenario[];
  threats?: number;
  weights?: { usage?: number; success?: number; ladder?: number; matchup?: number };
  field?: import('./mechanics/damage').CalcInput['field'];
  /** Speed targets the player pinned (speedTargetId: "garchomp-mega-z|neutral"): reached first when they can be. */
  pinned?: string[];
}

/** Pinned Speed targets per Pokémon (Team Builder species slug → speedTargetId list), kept in the browser. */
export type SpeedTargets = Record<string, string[]>;

export type SpeedOptimizeResponse = import('./mechanics/speedOptimizer').SpeedOptimizeResult & {
  threats: SpreadThreatInfo[];
  pokemon: PokemonRef | null;
};

/** A threat the optimizer searched: its set and how much it counted. */
export interface SpreadThreatInfo {
  key: string;
  pokemon: PokemonRef;
  /** Its share of the total weight (0–1). */
  share: number;
  usage: number;
  strength: number;
  ladder: number | null;
  /** Defense: its best move into you; offense: your best move into it. */
  matchup: 'weak' | 'resist' | 'immune' | 'neutral';
  item: string | null;
  nature: string | null;
  ability: string | null;
  sp: StatTable;
  moves: string[];
  /** How much this stat matters in the exchange with it (0..1; worth.ts), already in `share`. */
  worth?: number;
  /** Why it counts less ("your Speed-dependent attacks do ~34% to it"), when it does. */
  worthWhy?: string | null;
  /** This row is the threat after an Intimidate: its on you (offense) or yours on it (defense). */
  intimidate?: 'theirs' | 'yours';
}

export type SpreadOptimizeResponse = import('./mechanics/spreadOptimizer').SpreadOptimizeResult & {
  threats: SpreadThreatInfo[];
  pokemon: PokemonRef | null;
};

// ── Tournament Predictor ────────────────────────────────────────────────────

/** One lineup's prediction for the next event (server analysis/tournamentPredictor.ts). */
export interface TournamentPredictionTeam {
  /** Its six base-form ids, sorted. */
  key: string;
  /** 0–100: the blend of the four parts (weights fitted to past events' results). */
  score: number;
  /** Each 0..1: its members' mean strength, the Team rating's synergy and utility, the share of the forecast field it answers in depth. */
  parts: { strength: number; synergy: number; utility: number; field: number };
  /** As played (Megas shown as the Mega). */
  pokemon: PokemonRef[];
  /** Its best-placed recent sheet, ready for the Team Builder. */
  slots: TeamSlot[];
  teamRating: number | null;
  /** Sheets with this lineup in the window, and how they did. */
  sheets: number;
  wins: number;
  top8: number;
  bestPlacement: number | null;
  example: { player: string | null; tournament: string; date: string | null; placement: number | null; text: string };
  reasons: string[];
}

/** GET /api/formats/:id/tournament-predictor */
export interface TournamentPrediction {
  /** The event predicted (the next official event, else a week ahead). */
  target: { date: string; name: string | null };
  /** Whether the field is the Forecast's (else today's usage). */
  forecast: boolean;
  weights: { strength: number; synergy: number; utility: number; field: number };
  /** Distinct lineups and sheets looked at, over this many days. */
  considered: number;
  sheets: number;
  days: number;
  teams: TournamentPredictionTeam[];
}

// ── Team builder ────────────────────────────────────────────────────────────

/** One team slot. Names (not ids) for item/ability/nature/moves, so pastes round-trip. */
export interface TeamSlot {
  /** Pokémon slug (base form; a Mega comes from its stone), or null for an empty slot. */
  species: string | null;
  nickname: string | null;
  item: string | null;
  /**
   * The ability that goes on the team sheet: the **base form's** ability. For a Mega slot this
   * is the base ability (e.g. Golisopod → Emergency Exit), not the Mega's ability (Tough Claws),
   * which is derived from the Mega Stone + species and printed nowhere.
   */
  ability: string | null;
  nature: string | null;
  /** Stat points (0–32 each, 66 total). */
  sp: StatTable;
  /** Up to four move names. */
  moves: string[];
}

export interface SavedTeamSummary {
  id: number;
  name: string;
  formatId: number | null;
  /** Species slugs of filled slots, in order. */
  species: string[];
  updatedAt: string;
}

export interface SavedTeam extends SavedTeamSummary {
  slots: TeamSlot[];
  notes: string;
  createdAt: string;
  /** Earlier versions, oldest first (each save that changes the team keeps the one before; up to TEAM_VERSIONS). */
  versions?: SavedTeamVersion[];
}

/** A saved team as it was until `at`. */
export interface SavedTeamVersion {
  at: string;
  name: string;
  slots: TeamSlot[];
}

// ── Users (player profiles) ─────────────────────────────────────────────────
// Profiles for team-list generation at official VGC events; the app fills
// event paperwork from these. Only the player name is required.

export interface Player {
  id: number;
  /** Display name on team lists (required). */
  playerName: string;
  /** VGC age division, e.g. "12 and under", "13–14", "15–16", "17–18", "19 and over". */
  ageDivision: string;
  /** The trainer name in Pokémon Champions. */
  inGameTrainerName: string;
  /** In-game player ID (the number under the trainer name). */
  playerId: string;
  /** 'YYYY-MM-DD', or null when unknown. */
  dateOfBirth: string | null;
  /** The profile name shown on the Nintendo Switch. */
  switchProfileName: string;
  /** Nintendo Support ID. */
  supportId: string;
  createdAt: string;
  updatedAt: string;
}

/** One damage result between a threat and a team member (the threat's set vs the slot). */
export interface TeamMatchup {
  /** Team slot (0-based). */
  slot: number;
  move: string;
  minPercent: number;
  maxPercent: number;
  ko: string;
  /** Hits to KO as in counters (0 = no KO within 4). */
  hits: number;
  /** Whether the attacker in this matchup moves first. */
  faster: boolean;
}

export interface TeamThreat {
  pokemon: PokemonRef;
  usage: number;
  item: string | null;
  /** Members this threat KOs within counters.maxHits. */
  kos: TeamMatchup[];
  /** Members that KO it within counters.maxHits and move first or survive its hit. */
  answers: TeamMatchup[];
  /** Members that counter it (Terms › Counter: resist its attacks, hit it super effectively, KO it first), by slot. */
  counters: number[];
  /** Members that check it but don't counter it (Terms › Check: can KO it quickly or hit it super effectively). */
  checks: number[];
  handled: boolean;
}

export interface TeamSuggestion {
  pokemon: PokemonRef;
  usage: number;
  /** Mean share of the members' teams that also have it (co-occurrence). */
  share: number;
  /** Mean lift with the members (above 1 = paired more than chance). */
  lift: number | null;
  /** The team's shared weaknesses it resists or is immune to. */
  fixes: string[];
  /** Unanswered threats its common set answers. */
  answers: string[];
}

/** POST /api/formats/:id/team-analysis */
/**
 * Team builder > Against the meta: coverage, weaknesses and Speed weighted by how often each top
 * Pokémon is used (its common set), not by the type chart's 18 types.
 */
export interface TeamMetaView {
  /** Usage-weighted share of the top threats at least one of the team's attacks hits super effectively. */
  coverage: number;
  /** The most used threats nothing on the team hits super effectively. */
  unhit: PokemonRef[];
  /** Attacking types the threats' common moves use, most common first: usage-weighted share of threats
   * carrying one, how many members are weak / resist / immune, and the most used Pokémon running it. */
  attackTypes: { type: string; share: number; weak: number; resist: number; immune: number; users: PokemonRef[] }[];
  /** Each member's Speed and the usage-weighted share of threats it outspeeds: as is, with Tailwind,
   * and under Trick Room (where it must be slower). */
  speed: { slot: number; speed: number; outspeeds: number; tailwind: number; trickRoom: number }[];
}

/** One job several members do, its doers best first (`weight`: Speed for Tailwind (×2 with Prankster) and Fake Out; bulk for redirection). */
export interface RoleOverlap {
  role: 'tailwind' | 'fakeOut' | 'redirect';
  members: { slot: number; name: string; move: string; weight: number; why: string }[];
}

export interface TeamAnalysis {
  /** 0..100, or null for an empty team. Parts are 0..1; null = no data (dropped). */
  rating: {
    score: number | null;
    /** Points taken off the blend for carrying several Megas (one Mega Evolves per battle). */
    megaPenalty?: number;
    parts: {
      strength: number | null;
      synergy: number | null;
      coverage: number | null;
      threats: number | null;
      /** Distinct speed-control tools the team has (paralyze / Tailwind / Icy Wind / Trick Room / priority) over a ceiling. */
      speedControl: number | null;
      /** How well the team's six cover the four roles (attacker / defender / supporter / setup). */
      roles: number | null;
      /** Utility (the key keeps its first name): what the members' abilities, items and moves add that isn't damage, Speed control or a field effect, over `utilityFull` units. */
      redirection: number | null;
    };
  };
  /** Members as used in battle: the Mega form and its ability when holding its stone. */
  members: {
    slot: number;
    pokemon: PokemonRef;
    ability: string | null;
    strength: number | null;
    /** Potential (0..100) standing in for strength when it has no usage or results; else null. */
    potential: number | null;
    usage: number | null;
    /** This member's role scores 0..1 (shared/src/mechanics/roles.ts). */
    role: Record<Role, number>;
    /** Role compression (shared mechanics/roleCompression.ts): the jobs its set does and what its strength is multiplied by. */
    compression?: import('./mechanics/roleCompression').RoleCompression;
  }[];
  /**
   * Roles & tempo (team builder): the team's role coverage and speed-control tools.
   * `score` is the `roles` rating part; `tools` the distinct speed-control moves present.
   */
  roles: {
    attacker: number;
    defender: number;
    supporter: number;
    setup: number;
    /** The `roles` rating part: the mean of the four coverages (0..1). */
    score: number;
    /** Distinct speed-control tools the team has (0..5). */
    tools: SpeedTool[];
  };
  /**
   * Per attacking type: how many members are weak / resist / are immune, which ones (positions in
   * `members`), and whether it's a weak spot (`isGap`: teamRating.gapWeak+ weak, or gapWeakUnresisted+
   * weak with no member resisting or immune). Two members sharing a weakness that a teammate resists
   * isn't a weak spot.
   */
  defense: { type: string; weak: number; resist: number; immune: number; isGap: boolean; weakIdx: number[]; coverIdx: number[] }[];
  /** Types none of the team's damaging moves hit super effectively. */
  offenseGaps: string[];
  /**
   * `score`: the pair's synergy score (0..1, 0.5 neutral) after field effects; `field`: why field effects changed it;
   * `boost`: a spread attack of one that helps the other on purpose ("Pelipper's Surf triggers Gyarados's Weakness
   * Policy (+2 Attack and Sp. Atk)", shared allyFire.ts allyBoost), counted in `score`.
   */
  pairs: { a: number; b: number; lift: number | null; share: number | null; teams?: number | null; score?: number; field?: string | null; boost?: string | null }[];
  /**
   * Jobs two or more members do (Tailwind, Fake Out, redirection): who does each best and why, best first. Only one
   * usually comes to a game (you bring four), so the others' slots are mostly a choice at team preview.
   */
  overlaps?: RoleOverlap[];
  /** What makes up the Utility part (shared mechanics/utility.ts): each scored ability, item or move, by slot, with the units it adds. */
  utility?: { slot: number; source: 'ability' | 'item' | 'move'; name: string; note: string; value: number }[];
  threats: TeamThreat[];
  suggestions: TeamSuggestion[];
  /** The team against the meta (the same top threats, weighted by usage); null for an empty team. */
  meta: TeamMetaView | null;
}

// ── Team checks (background damage-calc cross-checks, Session 18) ──────────

/** Where an opposing Pokémon being checked came from. */
export interface TeamCheckSource {
  kind: 'ladder' | 'tournament';
  /** ladder: its usage share (0..1) in the format; tournament: null. */
  usage: number | null;
  /** tournament: the successful team it came from; ladder: null. */
  team: {
    tournament: string;
    date: string | null;
    placement: number | null;
    player: string | null;
    kind: 'vgc' | 'grassroots' | null;
  } | null;
}

/** One important calculation surfaced by the background cross-checks. */
export interface TeamCheckFinding {
  /** The opposing Pokémon (a popular ladder Pokémon, or a member of a successful team). */
  pokemon: PokemonRef;
  source: TeamCheckSource;
  item: string | null;
  /**
   * - "ohko": it OHKOs one of your members and none of them has an answer.
   * - "no-ko": a threat none of your members can KO (best damaging line included).
   * - "speed": it moves before the member it threatens most.
   */
  kind: 'ohko' | 'no-ko' | 'speed';
  /** The member of your team the finding is about (slot); null when team-wide. */
  slot: number | null;
  /** The move involved (its move for ohko; your best move for no-ko); null for speed. */
  move: string | null;
  /** Damage as % of max HP (min/max); null for speed findings. */
  minPercent: number | null;
  maxPercent: number | null;
  /** ohko: whether the opponent moves first; null otherwise. */
  faster: boolean | null;
  /** speed: the opponent's final speed; null otherwise. */
  theirSpeed: number | null;
  /** speed: your member's final speed; null otherwise. */
  yourSpeed: number | null;
}

/** POST /api/formats/:id/team-analysis/checks */
export interface TeamChecks {
  /** The important calculations, most severe first, capped by settings. */
  findings: TeamCheckFinding[];
  /** How many opposing Pokémon were checked, by source. */
  checked: {
    ladder: number;
    teams: number;
    opponents: number;
  };
}

/** GET /api/refresh: background data refreshes (header buttons). */
export interface DataGroupStatus {
  /** When every source in the group last succeeded (the oldest of their latest good runs). */
  updatedAt: string | null;
  /** The last refresh started from the app since the server started. */
  lastRun: { startedAt: string; finishedAt: string; ok: boolean; error: string | null } | null;
}

export interface RefreshStatus {
  running: {
    group: RefreshTarget;
    startedAt: string;
    source: string | null;
  } | null;
  game: DataGroupStatus;
  meta: DataGroupStatus;
  tournaments: DataGroupStatus;
  /** When the analysis (usage, strength, …) was last rebuilt. */
  analysisAt: string | null;
}

/** A trainer, fuzzy-grouped from every tournament player name (see /api/trainers). */
export interface TrainerSummary {
  slug: string;
  /** Canonical display name (the most common spelling of this trainer). */
  name: string;
  /** Total teams matched to this trainer. */
  teamCount: number;
  /** Distinct tournaments this trainer appeared in. */
  eventCount: number;
  /** Best placement (lowest number) across their teams, or null. */
  bestPlacement: number | null;
  /**
   * Weighted average of their team placements (lower = better), weighting each placement by
   * its event — official VGC events count more than grassroots, and larger tournaments count
   * more (log-scaled player count). Null when none of their teams has a recorded placement.
   */
  avgPlacement: number | null;
}

/** A trainer and every team they entered (matched by name). */
export interface TrainerDetail {
  slug: string;
  name: string;
  /** Other spellings of the name that were fuzzy-matched into this trainer (may be empty). */
  aliases: string[];
  teamCount: number;
  eventCount: number;
  bestPlacement: number | null;
  /** VGC-favouring, size-weighted average placement (lower = better), or null. */
  avgPlacement: number | null;
  /** All teams entered under any of this trainer's name variants, newest tournament first. */
  teams: TeamSummary[];
}

// ── Matchups (Meta › Matchups): what beats what in real tournament games ─────────────────────────────

/** A game's region: the event's (official events) or the players' country's; 'all' for every game. */
export type MatchRegion = 'all' | 'North America' | 'Latin America' | 'Europe' | 'Oceania' | 'Asia';

/** One side of a matchup between two things (Pokémon, playstyles, archetypes) in real games. */
export interface MatchupEdge {
  games: number;
  /** The first side's observed score (wins, ties half) in those games. */
  winRate: number;
  /** What the two sides' overall win rates predict for this pairing. */
  expected: number;
  /** Observed minus expected, shrunk toward 0 when there are few games (positive: better than its record says). */
  edge: number;
}

export interface PokemonMatchup extends MatchupEdge {
  opponent: PokemonRef;
}

/** One Pokémon in real games: its record, and the opponents it does better / worse into than its record says. */
export interface PokemonMatchups {
  pokemon: PokemonRef;
  games: number;
  winRate: number;
  strong: PokemonMatchup[];
  weak: PokemonMatchup[];
}

/** A grid of matchups: cells[i][j] is row i's score against column j (null without enough games). */
export interface MatchupGrid {
  labels: string[];
  cells: ({ games: number; winRate: number } | null)[][];
}

/** A team's playstyle: weather (from abilities and Megas) × speed control (Tailwind / Trick Room). */
export interface PlaystyleRow {
  label: string;
  teams: number;
  /** Share of the classified teams. */
  usage: number;
  games: number;
  winRate: number | null;
  /** Win rate against other playstyles only (mirrors left out). */
  nonMirrorWinRate: number | null;
}

export interface ArchetypeMatchRow {
  rank: number;
  name: string;
  /** Share of the teams in the games (the simulated field). */
  usage: number;
  games: number;
  winRate: number | null;
  nonMirrorWinRate: number | null;
  /** Mechanics-only predicted win rate against this field (the game predictor; the real one is the answer key). */
  predicted: number;
  /** Simulated event (mechanics-only odds): chance of making the top cut / winning, per team of this archetype. */
  topCut: number;
  win: number;
}

export interface Matchups {
  region: MatchRegion;
  /** Games per region (all formats' events in this format). */
  regions: { region: Exclude<MatchRegion, 'all'>; games: number }[];
  games: number;
  events: number;
  /** Pokémon pairs that most out- or under-perform their records against each other. */
  topEdges: (MatchupEdge & { pokemon: PokemonRef; opponent: PokemonRef })[];
  playstyles: PlaystyleRow[];
  playstyleGrid: MatchupGrid;
  archetypes: ArchetypeMatchRow[];
  archetypeGrid: MatchupGrid;
  /** The simulated event the archetypes' topCut / win come from. */
  simulation: { players: number; rounds: number; cut: number; runs: number };
  /** Pokémon usage in this region against every region (empty for 'all'). */
  regionalUsage: { pokemon: PokemonRef; share: number; overall: number }[];
}

// ── Meta › Mechanics: the format from the game's mechanics only (no usage or results in the numbers) ──

export interface MechanicsMon {
  pokemon: PokemonRef;
  /** The set it was built with from its own data. */
  moves: string[];
  ability: string | null;
  /** Average head-to-head value against every legal Pokémon, all counted equally (−1 … +1). */
  power: number;
  /** Share of the legal pool it clearly beats one on one. */
  beats: number;
  /** Potential's attribute model (0–100), when there is one. */
  potential: number | null;
  /** The answer key, never an input: its real usage share and strength (0–100) in the format. */
  usage: number | null;
  strength: number | null;
}

export interface MechanicsMeta {
  pokemon: MechanicsMon[];
  /** Legal Pokémon (and Megas) with a set. */
  pool: number;
  /** Rank correlation with real strength, where there is any: how well mechanics alone tracks the meta. */
  powerVsStrength: number | null;
  potentialVsStrength: number | null;
}

// ── The mechanics-only game predictor's fit and scores (server gamePredictorFit.ts) ──

export interface GamePredictorReport {
  formatId: number;
  madeAt: string;
  games: { train: number; test: number };
  weights: Record<string, number>;
  kept: boolean;
  mechanics: PredictorScore;
  previous: PredictorScore;
  results: PredictorScore;
  coinFlip: number;
  archetypes: { name: string; games: number; predicted: number; observed: number }[];
  archetypeCorrelation: number | null;
  /** The same fit with weights allowed below 0 (shown for comparison; the model keeps them at 0 or above). */
  unconstrained?: PredictorScore & { weights: Record<string, number> };
  /** Legacy games used as extra training (each in its own era's data), the K chosen and the score with each K tried. */
  legacy?: { games: { sv: number; swsh: number }; k: number; byK: { k: number; accuracy: number; logLoss: number }[] };
  newContent: { pokemon: string; games: number; mechanics: PredictorScore; mechanicsWithIt: PredictorScore; results: PredictorScore; resultsWithIt: PredictorScore }[];
}
export interface PredictorScore {
  accuracy: number;
  logLoss: number;
  brier: number;
}


// ── Balance changes per regulation (server mechanicsScope.ts, Meta › Changes) ──

export type ChangeField = 'power' | 'accuracy' | 'pp' | 'priority' | 'flinch_chance' | 'ailment_chance' | 'stat_chance';
export interface MechanicsChange {
  id: number;
  regulation: string | null;
  kind: 'move';
  name: string;
  field: ChangeField;
  oldValue: number | null;
  newValue: number | null;
  status: 'confirmed' | 'detected';
  source: string | null;
  note: string | null;
}


export interface ChangeImpact {
  pokemon: PokemonRef;
  exposure: number;
  /** Share of its sets (previous regulation) with each changed move. */
  moves: { name: string; share: number }[];
  before: number | null;
  after: number | null;
}
export interface WhatChanged {
  regulation: string;
  previous: { formatId: number; name: string } | null;
  changes: MechanicsChange[];
  detected: MechanicsChange[];
  pokemon: ChangeImpact[];
  /** What the regulation adds and changes beyond the moves' numbers (null: the regulation isn't a format here). */
  additions: RegulationAdditions | null;
}

/**
 * Meta › Changes: what a regulation brings beyond the moves' numbers, from the database with no list kept by hand. New
 * Pokémon, Megas, items and abilities come from each regulation's legal lists against the previous regulation's; moves
 * becoming usable, ability texts and Pokémon changes from what the data import logged (game_changes).
 */
export interface RegulationAdditions {
  /** Pokémon (not Megas) legal now and not in the previous regulation. */
  pokemon: (PokemonRef & { abilities: string[] })[];
  /** New Megas, with their stone (null: not listed by the source yet) and ability. */
  megas: { pokemon: PokemonRef; stone: string | null; ability: string | null }[];
  /** Held items legal now and not before (Mega Stones are with their Megas). */
  items: { name: string; slug: string; effect: string | null; imagePath: string | null }[];
  /** Abilities no Pokémon had in the previous regulation, with who has them. */
  abilities: { name: string; slug: string; effect: string | null; on: PokemonRef[] }[];
  /** Moves Pokémon from the previous regulation learn now (a Mega's: its base form's). */
  learnsets: { move: string; slug: string; type: string | null; category: string | null; pokemon: PokemonRef[] }[];
  /** Abilities whose text changed. */
  abilityChanges: { name: string; slug: string; before: string | null; after: string | null }[];
  /** Pokémon whose stats, types or abilities changed. */
  pokemonChanges: { pokemon: PokemonRef; what: 'stats' | 'types' | 'abilities'; before: string | null; after: string | null }[];
}


/** GET /api/formats/:id/pokemon/:slug/showdown: one Showdown source's picture of a Pokémon in a format. */
export interface ShowdownSource {
  /** 'replays' (Showdown replays), 'smogon' (Smogon's monthly ladder statistics), 'sets' (Smogon's sample sets). */
  source: string;
  label: string;
  /** Replays or battles counted (sets: how many). */
  sample: number;
  asOf: string | null;
  /** Share of teams with it. */
  usage: number | null;
  /** Replays: of its games, how often it was brought; of those, led, won, Mega Evolved. */
  brought: number | null;
  lead: number | null;
  win: number | null;
  mega: number | null;
  moves: { name: string; share: number }[];
  items: { name: string; share: number }[];
  abilities: { name: string; share: number }[];
  teammates: { name: string; share: number }[];
  /** Smogon: "Nature:hp/atk/def/spa/spd/spe" (Champions stat points). */
  spreads: { name: string; share: number }[];
  /** Smogon: how often each beat it when they met. */
  counters: { name: string; share: number }[];
  sets: { name: string; moves: string[]; options: string[][]; ability: string | null; item: string | null; nature: string | null; sp: Record<string, number> }[];
}

// ── The Database's "Not Available" entries: other games' content Champions doesn't have (view only) ──

export type LegacyDexIndex = { kind: 'pokemon' | 'move' | 'ability' | 'item'; slug: string; name: string; types?: string[]; num?: number; type?: string; imagePath?: string }[];
export interface LegacyDexEntry {
  kind: 'pokemon' | 'move' | 'ability' | 'item';
  slug: string;
  name: string;
  /** Its sprite / item icon, when imported. */
  imagePath: string | null;
  data: {
    num?: number;
    types?: string[];
    baseStats?: Record<'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe', number>;
    abilities?: string[];
    weightkg?: number;
    type?: string;
    category?: string;
    power?: number | null;
    accuracy?: number | null;
    pp?: number;
    priority?: number;
    description?: string | null;
    /** The last main game it was available in ("Scarlet & Violet"). */
    lastGame?: string | null;
    /** The last official VGC event it was used at, from the legacy archive's team sheets (Sword / Shield onward). */
    lastVgc?: { event: string; date: string | null };
  };
}

/** One side's sheet in a matchup plan: each slot's Pokémon (null when empty) and whether its set was inferred. */
export interface MatchupSide {
  pokemon: (PokemonRef | null)[];
  /** The set shown for each slot (moves, item, ability) and whether it was filled in from the format's data. */
  sets: ({ item: string | null; ability: string | null; moves: string[]; inferred: boolean } | null)[];
}
/** Four brought from six (sheet slot indices) and which of them Mega Evolves. */
export interface MatchupBring {
  members: number[];
  /** The slot that Mega Evolves (only one per battle), or null. */
  mega: number | null;
  /** How often to bring it (the mixed strategy of the bring game, 0..1). */
  share: number;
  /** Win chance against the other side's likely brings. */
  win: number;
  /** Win chance against the other side's best answer to it. */
  worst: number;
}
export interface MatchupLead {
  members: [number, number];
  share: number;
}
/** A calc that decides the matchup: one member's best attack into an opposing member. */
export interface MatchupCalc {
  side: 'yours' | 'theirs';
  attacker: number;
  defender: number;
  move: string;
  min: number;
  max: number;
  hits: number;
  /** Whether the attacker moves first (priority, then Speed); null on a Speed tie. */
  first: boolean | null;
}
/**
 * Team preview plan (Tools › Matchup Planner, and the engine the matchup spread, fixes and late-game checks call):
 * which four to bring and which Mega, the likely leads both ways, the calcs that decide it and the win chance.
 * From the mechanics-only game predictor, so it reads any two sheets.
 */
export interface MatchupPlan {
  yours: MatchupSide;
  theirs: MatchupSide;
  /** Win chance with both sides bringing well (the value of the bring game). */
  win: number;
  /** With several Mega choices: the win chance with each Mega (that Mega's fours only), best first. */
  megaWins?: MegaWin[];
  /** Six against six, before anyone picks four. */
  sixes: number;
  brings: MatchupBring[];
  theirBrings: MatchupBring[];
  leads: MatchupLead[];
  theirLeads: MatchupLead[];
  calcs: MatchupCalc[];
}

/** One opponent in a matchup spread: a recent lineup, its share of the field and how your team does into it. */
export interface MatchupSpreadRow {
  key: string;
  pokemon: (PokemonRef | null)[];
  /** Its newest sheet (Team Builder slots): open it in the Matchup Planner. */
  slots: TeamSlot[];
  sheets: number;
  share: number;
  example: { player: string | null; tournament: string; date: string | null };
  win: number;
  /** Your recommended four and the four they likeliest bring (sheet slot indices). */
  bring: MatchupBring | null;
  theirBring: MatchupBring | null;
  /** With several Mega choices: your win chance with each (its slot; null: a four without a Mega), best first. */
  megaWins?: MegaWin[];
}
/** Your win chance when the Mega Evolving is this one (sheet slot index; null: none of the four is a Mega). */
export interface MegaWin {
  mega: number | null;
  win: number;
}
/**
 * A team against the field (Tools › Matchup Spread, the Team Builder card, and what the worst-matchup fixer, the
 * saved-team alerts and the version diff build on): the recent lineups most played, each through the matchup engine.
 */
export interface MatchupSpread {
  /** Your six as read (sheet slot order): what the rows' bring indices point at. */
  yours: (PokemonRef | null)[];
  /** Worst matchup first. */
  rows: MatchupSpreadRow[];
  /** Win chance weighted by each lineup's share of the field. */
  expected: number;
  /** Six-Pokémon sheets in the window, and the window in days. */
  sheets: number;
  days: number;
}

/** A guess and how likely it is (0..1). */
export interface SetGuess {
  name: string;
  share: number;
}
/** One opposing slot's likely set (Tools › Opponent Sets, and what every prep tool fills an unknown set with). */
export interface InferredSet {
  pokemon: PokemonRef;
  /** What the sheet itself said (kept as given). */
  given: { item: boolean; ability: boolean; moves: number; sp: boolean };
  item: string | null;
  ability: string | null;
  nature: string | null;
  sp: StatTable;
  moves: string[];
  /** Its likely items with these teammates, before the item clause picked one. */
  items: SetGuess[];
  /** Moves seen with the chosen item, most run first. */
  moveShares: SetGuess[];
  /** Sheets with this Pokémon in the format, and those sharing two or more of these teammates. */
  sheets: number;
  similar: number;
}
export interface SetInference {
  slots: (InferredSet | null)[];
}

/** One line of a speed tier list: a Pokémon's Speed as built (a Choice Scarf counted). */
export interface SpeedTier {
  pokemon: PokemonRef;
  speed: number;
  yours: boolean;
  scarf: boolean;
}
/**
 * A team's one-page prep sheet (Tools › Prep Sheet, POST /api/formats/:id/prep-sheet): its sets with Speed, the speed
 * tiers against the field's most played Pokémon, and the Matchup Planner's plan for the most played lineups.
 * For preparing before an event (notes aren't allowed during official games).
 */
export interface PrepSheet {
  team: { pokemon: PokemonRef; item: string | null; ability: string | null; nature: string | null; sp: StatTable; moves: string[]; speed: number }[];
  speedTiers: SpeedTier[];
  /** Expected win chance against the field (the matchup spread). */
  expected: number;
  matchups: { share: number; plan: MatchupPlan }[];
}

/** One damage line (% of the target's HP, hits to KO, the KO text). */
export interface CalcLine {
  move: string;
  min: number;
  max: number;
  /** Hits to KO; 0: not within the calc's hit limit. */
  hits: number;
  ko: string;
}
/** One meta threat in a Calc vs the Meta table. */
export interface MetaCalcRow {
  pokemon: PokemonRef;
  item: string | null;
  /** Its share of the format's teams, and of the threat list's weight (usage × strength). */
  usage: number;
  weight: number;
  /** Each of your attacks into it (null: no damage), and its best attack into you. */
  yours: (CalcLine | null)[];
  theirs: CalcLine | null;
  speed: { yours: number; theirs: number };
  /** Your best attack moves before its best attack (priority, then Speed). */
  first: boolean;
}
/**
 * Tools › Calc vs the Meta (POST /api/formats/:id/meta-calcs): one set against the format's top threats (their common
 * sets), both ways, with weighted shares: what it OHKOs / 2HKOs, what it survives, what it outspeeds.
 */
/**
 * Tools › Meta Finder (POST /api/formats/:id/meta-finder): the strongest offensive or defensive Pokémon in a format,
 * by how many of its top threats (weighted by usage × strength) each can OHKO / 2HKO, or survive the best attack of.
 */
/** Offense, defense, or both: the bulkiest attacker (one set scored on both, where the two finders meet). */
export type MetaFinderMode = 'offense' | 'defense' | 'both';
export interface MetaFinderRequest {
  mode: MetaFinderMode;
  /** Offense and both: move slots kept for utility moves (Protect, Fake Out, Tailwind…), 0–3; the rest are attacks. */
  reserve?: number;
  /** Every candidate holds this item (else its own: its most used, or its Mega Stone). */
  item?: string | null;
  /** Only Pokémon of this type. */
  type?: string | null;
  /** Only Pokémon with this ability (and it's the ability used). */
  ability?: string | null;
  /** How many of the top threats count (default 30). */
  threats?: number;
}
export interface MetaFinderRow {
  pokemon: PokemonRef;
  /** The set it was tested with (offense: its best attacks for the threats; the reserved slots are left free). */
  set: { item: string | null; ability: string | null; nature: string | null; sp: StatTable; moves: string[] };
  /**
   * 0–1: offense, OHKO 1, 2HKO ½, 3HKO 0.15 per threat; defense, survives one hit 0.6, two or more 1. Weighted.
   * Both: the geometric mean of the set's offense and defense scores (high only when it's strong at both).
   */
  score: number;
  /** Weighted shares of the threats: offense (and both), OHKOs and 2HKOs (or better); defense, survives one hit, two hits. */
  first: number;
  second: number;
  /** Per threat (in `threats` order): offense, hits it needs to KO it; defense, hits it needs to KO this one (0: not within 4). */
  hits: number[];
  /** Its usage in the format (0 when unused). */
  usage: number;
  /** Both: the same set's defense (score, survives one / two hits, hits each threat needs on it); `first`, `second`
   * and `hits` above are its offense. */
  defense?: { score: number; first: number; second: number; hits: number[] };
  /** Both: its offense score alone (`score` is the combined one). */
  offenseScore?: number;
  /** Its stats at level 50 with the set's nature and stat points (a Mega: the Mega's). */
  stats: StatTable;
  /** The base form (a Mega's: the form holding its stone), as the Team Builder and a paste name it ("Arcanine-Hisui"). */
  base: { slug: string; species: string };
}
/** A set as the Damage Calc takes it: the base form's slug (a Mega: the base form holding its stone). */
export interface MetaFinderSet {
  species: string;
  ability: string | null;
  item: string | null;
  nature: string | null;
  sp: StatTable;
  moves: string[];
}
/** Meta › What Wins: what the format's strongest Pokémon and best teams have in common, from the app's own analysis. */
export interface WhatWinsTrait {
  key: string;
  label: string;
  /** Share of the strongest Pokémon (top teams) with it, and of every Pokémon (other teams). */
  top: number;
  all: number;
  /** top / all (Pokémon); the difference in means over their spread (teams). */
  lift: number;
  /** Mean Strength with it and without (Pokémon only). */
  withStrength?: number | null;
  withoutStrength?: number | null;
  examples?: PokemonRef[];
}
export interface WhatWinsTeamStat {
  key: string;
  label: string;
  /** Means over top-cut teams and over losing teams; `effect`: the difference over their pooled spread. */
  top: number;
  rest: number;
  effect: number;
  /** "part": a Team rating part (0..1); "count": a number per team; "share": 0..1. */
  kind: 'part' | 'count' | 'share';
}
export interface WhatWinsThreat {
  pokemon: PokemonRef;
  usage: number;
  /** Share of top-cut teams / losing teams that handle it (Team rating: a member KOs it first or survives). */
  topHandled: number;
  restHandled: number;
  /** The Pokémon top-cut teams most often answer it with (share of those teams). */
  answers: { pokemon: PokemonRef; share: number }[];
  /** Handled by most top-cut teams: a team needs an answer to be considered good. */
  mustCover: boolean;
}
export interface WhatWins {
  formatId: number;
  pokemon: {
    /** Pokémon with enough usage to judge, and how many count as the strongest. */
    considered: number;
    strongest: number;
    traits: WhatWinsTrait[];
    /** The strongest Pokémon and what their Strength is made of (0..1 each). */
    leaders: { pokemon: PokemonRef; strength: number; usage: number; win: number | null; cut: number | null; ladder: number | null; traits: string[] }[];
  };
  teams: { top: number; rest: number; topScore: number; restScore: number; stats: WhatWinsTeamStat[] };
  threats: WhatWinsThreat[];
}

export interface MetaFinderResult {
  mode: MetaFinderMode;
  /** `set`: the common set it was tested with (to open a calc against it). */
  threats: { pokemon: PokemonRef; item: string | null; usage: number; weight: number; set: MetaFinderSet }[];
  rows: MetaFinderRow[];
  /** Pokémon checked (after the type / ability / item filters). */
  checked: number;
}

export interface MetaCalcs {
  pokemon: PokemonRef;
  moves: string[];
  rows: MetaCalcRow[];
  /** Weighted shares (0..1) of the threats. */
  share: { ohko: number; twoHko: number; survives: number; outspeeds: number };
}

/** A Pokémon left in a late game, with its HP left (0..100). */
export interface EndgameMember {
  pokemon: PokemonRef;
  hp: number;
  speed: number;
}
/** One of yours against one of theirs at their HP: the edge (+1 yours … −1 theirs), each side's best hit and who moves first. */
export interface EndgameCell {
  value: number;
  /** Damage as % of max HP; `kos`: the hit knocks out from the HP left (always / sometimes / no). */
  mine: { move: string; min: number; max: number; kos: 'always' | 'sometimes' | 'no' } | null;
  theirs: { move: string; min: number; max: number; kos: 'always' | 'sometimes' | 'no' } | null;
  first: boolean | null;
}
/**
 * Late-game checks (Tools › Late Game, POST /api/formats/:id/endgame): 1–4 Pokémon a side with HP left, through the
 * matchup engine: every head-to-head, which of yours beat which of theirs, and the best two to have on the field
 * (both sides choosing well). For practice and reviewing games.
 */
export interface Endgame {
  yours: EndgameMember[];
  theirs: EndgameMember[];
  /** cells[i][j]: your i against their j. */
  cells: EndgameCell[][];
  /** Your best actives (indices into yours) with how often to pick them, and theirs. */
  fields: { members: number[]; share: number }[];
  theirFields: { members: number[]; share: number }[];
  /** The field game's value, −1 … +1 (above 0: you're ahead). */
  edge: number;
}

/** One thing a recording showed about an opposing Pokémon's stats, and whether its calculated spread explains it. */
export interface ReverseClue {
  kind: 'speed' | 'attack' | 'bulk';
  text: string;
  fits: boolean;
}
/** The stat points a stat can have and still explain every clue, under a nature that raises it, leaves it, lowers it
 * (null: none fits that way). HP has no nature effect: only `neutral`. */
export interface StatPoints {
  plus: [number, number] | null;
  neutral: [number, number] | null;
  minus: [number, number] | null;
}
/**
 * An opposing Pokémon as a recording showed it (Professor's Eye's View Opponent's Team): only what it used and what the
 * calcs prove from the match, nothing guessed.
 */
export interface ReversedMon {
  /** Its name in team preview (the species, read from the icon), and the species' slug (null: unknown). */
  name: string;
  species: string | null;
  /** Moves it used, the item and ability that came up. */
  seen: { moves: string[]; item: string | null; ability: string | null };
  /** Its Speed stat as built (no Tailwind / Scarf), bounded by who moved first: null where nothing says. */
  speed: { min: number | null; max: number | null };
  /** Natures with stat points that explain every clue (null: no clue against your team). */
  natures: string[] | null;
  /** For each stat a clue bounds: the points that fit, by nature effect. */
  stats: Partial<Record<keyof StatTable, StatPoints>>;
  /** For export: what it showed, with the lowest stat points (and a nature) that explain every clue. */
  slot: TeamSlot;
  /** When its item never came up: the items (null: no item) that explain every clue, of `tried` it could hold. */
  items: { fits: (string | null)[]; tried: number } | null;
  clues: ReverseClue[];
}
/** POST /api/opponent-team (Professor's Eye) { log } → their team from a recording, stats worked back from your team. */
export interface ReversedTeam {
  mons: ReversedMon[];
  /** The team as a paste (Team Builder / Damage Calc import). */
  paste: string;
  /** Your team was imported (stats need it); your Pokémon in the recording the imported team lacks. */
  yours: boolean;
  missing: string[];
}
