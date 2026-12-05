/**
 * Analysis settings: the type, the defaults and a description of every tunable value
 * (DEVELOPMENT_PLAN.md section 5: every weight, threshold and limit is adjustable from the
 * GUI). The server validates against SETTINGS_META's ranges, and the settings page builds its
 * sliders from it, so the two can't disagree.
 */
export interface AnalysisSettings {
  /** Recency: a team's weight halves every `halfLifeDays` days. */
  halfLifeDays: number;
  /** Placement factors, by best bracket reached. `day2` = made Day 2 but not top 16. */
  placementFactors: {
    winner: number;
    top4: number;
    top8: number;
    top16: number;
    day2: number;
    other: number;
  };
  /** Reference date (YYYY-MM-DD) for recency; null = today. */
  asOf: string | null;
  /**
   * Event weighting for every team-based analysis (usage, trends, Top Teams): a team's event
   * counts ln(players) ^ `sizeWeight` (0 = every event equal, 1 = ln(players)), × `vgcMultiplier`
   * for official VGC events. Events with fewer than `minPlayersForPlacement` players get no top 4 /
   * top 8 / top 16 / Day 2 bonus (their teams count as "others"; the winner keeps its factor).
   */
  events: { vgcMultiplier: number; sizeWeight: number; minPlayersForPlacement: number };
  /** Share of blended per-Pokémon details (moves, items, …) taken from ranked data. */
  rankedWeight: number;
  strength: {
    usage: number;
    winRate: number;
    topCut: number;
    ladder: number;
    opp: number;
    oppOpp: number;
    priorGames: number;
    priorTeams: number;
    /** Usage part = (usage / top usage) ^ usageExponent (0.5 = square root). */
    usageExponent: number;
    /** Win rate this far above the format average scores 1 (below: 0). */
    winRateSpan: number;
    /** A cut rate this many times the format average scores 1 (1/x scores 0). */
    cutFullRatio: number;
    oppSpan: number;
    oppOppSpan: number;
  };
  cores: { minTeams: number; maxStored: number };
  archetypes: {
    coreSize: number;
    minTeams: number;
    nearOverlap: number;
    /** Show a member as its Mega in names when brought as that Mega on at least this share. */
    megaNameShare: number;
    /** Archetype pages list members on at least this share of its teams (core always shown). */
    memberMinShare: number;
  };
  archetypeTree: { minChildren: number; minTeams: number; maxDepth: number };
  trends: {
    recentDays: number;
    previousDays: number;
    minDelta: number;
    minRelative: number;
    /**
     * Daily trends (Meta > Trends): a Pokémon or move must have at least this usage in the
     * previous window before a change is called. Filters out 0% → X% spikes (a threat
     * appearing for the first time) that would otherwise sort to the top and skew the
     * percentage increase — we track shifts in established, high-usage threats, not single
     * occurrences.
     */
    minPreviousUsage: number;
    minTeams: number;
    /**
     * Daily trends (Meta > Trends): minimum distinct dates with data in each window.
     * Dates are the data points, so tournaments on the same date merge into one point.
     */
    minDates: number;
    /**
     * Daily trends: minimum share of day-to-day moves in the recent window pointing the
     * trend's way before a direction is called (0.5 = a majority).
     */
    minConsistency: number;
  };
  /** List lengths. */
  limits: { teammates: number; spreads: number };
  /**
   * Counters on Pokémon pages: the top `candidates` Pokémon by usage, each with its most common
   * set, are run through the damage engine against it (Doubles). A matchup counts when the best
   * of the attacker's top `moves` moves KOs within `maxHits` hits with at least `minChance`.
   */
  counters: { candidates: number; moves: number; maxHits: number; minChance: number };
  /**
   * Spread optimizing (Optimize Speed / Offenses / Defenses, the stats step every builder uses): a threat counts
   * only when it is at least `minShare` of the threats' weight (its meta use), so points aren't spent on targets
   * rare in the meta. 0: every threat counts. The Team Builder's "Ignore rare threats in spreads" slider.
   */
  spreads?: { minShare: number };
  /**
   * How much what players run counts in the Team Builder's rating and tools, 0..1 (the Team Builder's "Player
   * usage" slider; 1 = as before). It scales the parts read from players' teams: a member's Strength moves from
   * its usage and results toward its Potential (what its stats, typing, abilities and moves predict), a pair's
   * teammate lift toward neutral (its field effects still count), and the tools' candidates, suggestions and
   * "most sets run it" fallbacks from popularity toward the analysis. 0: the tools judge by the analysis alone.
   * The threats the team is judged against are still the meta's (what you will face), and the sets the tools
   * start from are still players' sets: there is no other source of whole sets.
   */
  playerUsage?: { weight: number };
  /**
   * Top Teams (Meta > Top Teams): recurring full six-Pokémon lineups. A lineup qualifies when
   * it appears on at least `minTeams` teams; each appearance weighs recency × log(players), and
   * official VGC events get an extra ×`vgcMultiplier`. `moveMinShare` keeps a member's move list
   * to the builds it most often ran (success-weighted share).
   */
  topTeams: {
    minTeams: number;
    vgcMultiplier: number;
    moveMinShare: number;
  };
  /**
   * Team rating (team builder): weights of its parts (relative; parts without data drop out),
   * how lift maps to synergy, how many coverage problems score 0, the shared-weakness rule,
   * and how many threats and suggestions to check.
   */
  teamRating: {
    strength: number;
    synergy: number;
    coverage: number;
    threats: number;
    /** Weight of the speed-control part (tempo tools present on the team). */
    speedControl: number;
    /** Weight of the role-coverage part (attacker / defender / supporter / setup). */
    roles: number;
    /** Weight of the Utility part (shared mechanics/utility.ts; the key keeps its first name). */
    redirection: number;
    synergyFullLift: number;
    coverageZeroAt: number;
    offenseGapWeight: number;
    gapWeak: number;
    gapWeakUnresisted: number;
    /** Distinct speed-control tools that make a full speed-control part (1 = full). */
    speedControlToolsFull: number;
    /** Utility units that make a full Utility part (1 unit = a redirection user). */
    utilityFull: number;
    threatCount: number;
    suggestionCount: number;
    suggestionCandidates: number;
    /** Rating points off for a second Mega (only one Mega Evolves per battle; the other plays as its base form). */
    megaSecond: number;
    /** Rating points off for each Mega beyond the second (so the tools prefer base forms past two). */
    megaExtra: number;
  };
  /** Ceilings that map stats and move counts to 0..1 (shared/src/mechanics/roles.ts). */
  roles: {
    /** Offensive stat (max Atk/SpA) that scores a full attacker. */
    attackerFull: number;
    /** Defensive stat (max Def/SpD) that scores a full defender. */
    defenderFull: number;
    /** Distinct support moves that make a full supporter. */
    supportFull: number;
    /** Distinct setup moves that make a full setup Pokémon. */
    setupFull: number;
    /** Base Speed that scores a full intrinsic speed part. */
    speedFull: number;
    /** Offensive stat that scores a full intrinsic damage part. */
    damageFull: number;
  };
  /** Relative weights of a Pokémon's intrinsic speed / damage / role (team-independent). */
  intrinsic: { speed: number; damage: number; role: number };
  /**
   * "Potential" (server analysis/potential.ts): strength predicted from a Pokémon's attributes by a
   * model fitted to the Pokémon with data, so Pokémon without usage or results get a score too.
   * Attribute groups are weighted (0 drops one); `priorTeams` sets how fast observed strength takes
   * over: blended = (teams × observed + priorTeams × potential) / (teams + priorTeams).
   */
  potential: {
    priorTeams: number;
    minTeams: number;
    ridge: number;
    stats: number;
    types: number;
    abilities: number;
    moves: number;
    mega: number;
  };
  /**
   * Team checks (team builder): the background damage-calc cross-checks — the top this many
   * ladder Pokémon and the members of the this-many most successful tournament teams are
   * checked against the team, and the most important calculations are surfaced.
   */
  teamChecks: {
    ladderCount: number;
    teamCount: number;
    findingCount: number;
  };
}

/** One side of the team-rating auto-tune report: 0–100 averages across the scored teams. */
export interface AutoTuneSide {
  winnerAvg: number;
  otherAvg: number;
  /** winnerAvg − otherAvg — the tuning objective. */
  margin: number;
}

/** Result of auto-tuning the team rating (Settings > Analysis > Team rating). */
export interface AutoTuneReport {
  formatId: number;
  /** Winning teams (full lineups) used for tuning. */
  winnerTeams: number;
  /** Other teams (full lineups) used for tuning. */
  otherTeams: number;
  /** How the currently saved settings rate the two groups. */
  baseline: AutoTuneSide;
  /** How the tuned settings rate the two groups. */
  tuned: AutoTuneSide;
  /** Teams from held-out events (a quarter of events, kept out of tuning); 0 when too few to judge. */
  heldOutTeams?: number;
  /** How the current / tuned settings rate the held-out events' teams. */
  heldOutBaseline?: AutoTuneSide | null;
  heldOutTuned?: AutoTuneSide | null;
  /** 'tuned': the tuned settings did at least as well on held-out events and were kept; 'current': they
   * didn't generalize, so the current settings stay. */
  kept?: 'tuned' | 'current';
  ms: number;
}

/** Fit to results: how well a section agrees with a record's win rates (correlation), before → after. */
export interface ResultsTunePart {
  /** Teams (team rating) or Pokémon (strength) tuned on, and held out to check. */
  tunedOn: number;
  heldOut: number;
  baseline: number;
  tuned: number;
  heldOutBaseline: number | null;
  heldOutTuned: number | null;
  kept: 'tuned' | 'current';
}

/** One piece of the model tested by played games (server analysis/modelChecks.ts). */
export interface ModelCheckPiece {
  id: string;
  /** What was changed ("Armor Tail → Sap Sipper (Farigiraf)"). */
  label: string;
  cases: number;
  games: number;
  /** Win-rate points the feature is worth in play (with − without), its standard error, and measured / error. */
  measured: number;
  error: number;
  z: number;
  /** Team rating points the model gives it on the same teams (with − without); null when none could be rated. */
  predicted: number | null;
  /** agrees / disagrees: play shows a clear effect, in / against the rating's direction. missed: a clear effect the rating gives nothing for. unclear: play can't tell. */
  verdict: 'agrees' | 'disagrees' | 'missed' | 'unclear';
}

/** GET /api/settings/model-checks: the latest piece-by-piece test of the model by played games. */
export interface ModelChecks {
  at: string;
  source: string;
  formatId: number;
  formatName: string;
  pieces: ModelCheckPiece[];
}

/** GET /api/settings/results-check: the latest fit to results, kept as a check of the model against played games. */
export interface ResultsCheck {
  at: string;
  /** Whether the tuned values were saved as the settings. */
  applied: boolean;
  report: ResultsTuneReport;
}

export interface ResultsTuneReport {
  formatId: number;
  formatName: string;
  /** Where the results came from (as the sender named them). */
  source: string;
  /** Teams used, their games, and how many were found again by name after a rescrape. */
  teams: number;
  games: number;
  recovered: number;
  strength: ResultsTunePart | null;
  teamRating: ResultsTunePart | null;
  ms: number;
}

export const DEFAULT_SETTINGS: AnalysisSettings = {
  halfLifeDays: 30,
  placementFactors: { winner: 1, top4: 0.8, top8: 0.65, top16: 0.5, day2: 0.4, other: 0.3 },
  asOf: null,
  events: { vgcMultiplier: 2, sizeWeight: 1, minPlayersForPlacement: 16 },
  rankedWeight: 0.4,
  strength: {
    usage: 0.35,
    winRate: 0.25,
    topCut: 0.25,
    ladder: 0.15,
    opp: 0.1,
    oppOpp: 0.05,
    priorGames: 200,
    priorTeams: 100,
    usageExponent: 0.5,
    winRateSpan: 0.2,
    cutFullRatio: 2,
    oppSpan: 0.1,
    oppOppSpan: 0.05,
  },
  cores: { minTeams: 10, maxStored: 500 },
  archetypes: {
    coreSize: 4,
    minTeams: 10,
    nearOverlap: 3,
    megaNameShare: 0.5,
    memberMinShare: 0.05,
  },
  archetypeTree: { minChildren: 2, minTeams: 20, maxDepth: 2 },
  trends: {
    recentDays: 30,
    previousDays: 60,
    minDelta: 0.02,
    minRelative: 0.25,
    minPreviousUsage: 0.01,
    minTeams: 50,
    minDates: 2,
    minConsistency: 0.5,
  },
  limits: { teammates: 20, spreads: 30 },
  counters: { candidates: 40, moves: 6, maxHits: 2, minChance: 0.5 },
  topTeams: { minTeams: 2, vgcMultiplier: 2, moveMinShare: 0.5 },
  spreads: { minShare: 0 },
  playerUsage: { weight: 1 },
  // Fitted to results (2026-11-30): 1,950 teams at 13 official events (M-A, M-B, M-C), each rated as of the day before,
  // weights that best rank teams by their win rate there, moved halfway from the earlier hand-set ones (0.3 / 0.15 /
  // 0.25 / 0.3 / 0.15 / 0.15 / 0.15). Rank correlation on events left out of the fit +0.099 vs +0.084, better at 8 of 13.
  teamRating: {
    strength: 0.51,
    synergy: 0.22,
    coverage: 0.12,
    threats: 0.37,
    speedControl: 0.07,
    roles: 0.07,
    redirection: 0.07,
    synergyFullLift: 2,
    coverageZeroAt: 6,
    offenseGapWeight: 0.5,
    gapWeak: 3,
    gapWeakUnresisted: 2,
    speedControlToolsFull: 3,
    utilityFull: 4,
    threatCount: 20,
    suggestionCount: 8,
    suggestionCandidates: 30,
    megaSecond: 0,
    megaExtra: 15,
  },
  roles: {
    attackerFull: 160,
    defenderFull: 160,
    supportFull: 3,
    setupFull: 1,
    speedFull: 220,
    damageFull: 160,
  },
  intrinsic: { speed: 1, damage: 1, role: 1 },
  potential: { priorTeams: 30, minTeams: 10, ridge: 1, stats: 1, types: 1, abilities: 1, moves: 1, mega: 1 },
  teamChecks: { ladderCount: 12, teamCount: 3, findingCount: 10 },
};

/** Groups that are objects (merged key by key). */
export const SETTINGS_GROUPS = [
  'placementFactors',
  'events',
  'strength',
  'cores',
  'archetypes',
  'archetypeTree',
  'trends',
  'limits',
  'counters',
  'spreads',
  'playerUsage',
  'topTeams',
  'teamRating',
  'roles',
  'intrinsic',
  'potential',
  'teamChecks',
] as const;
export type SettingsGroupKey = (typeof SETTINGS_GROUPS)[number];

export interface SettingField {
  /** "halfLifeDays" or "strength.usage". */
  path: string;
  label: string;
  help: string;
  min: number;
  max: number;
  step: number;
  integer?: boolean;
  /** How the UI shows the value: a plain number, a percentage of 1, or a date (asOf). */
  display?: 'number' | 'percent' | 'date';
  unit?: string;
}

export interface SettingSection {
  id: string;
  title: string;
  help: string;
  fields: SettingField[];
}

const pct = (path: string, label: string, help: string, max = 1, step = 0.01): SettingField => ({
  path,
  label,
  help,
  min: 0,
  max,
  step,
  display: 'percent',
});

export const SETTINGS_META: SettingSection[] = [
  {
    id: 'weighting',
    title: 'Team weighting',
    help: 'How much each team counts toward usage, trends and Top Teams. Weight = recency × placement factor × log(players)^size weight × VGC weight.',
    fields: [
      {
        path: 'halfLifeDays',
        label: 'Recency half-life',
        help: "A team's weight halves every this many days (3650 ≈ no recency weighting).",
        min: 1,
        max: 3650,
        step: 1,
        unit: 'days',
      },
      {
        path: 'asOf',
        label: 'As of',
        help: 'Reference date for recency and trends. Empty = today.',
        min: 0,
        max: 0,
        step: 0,
        display: 'date',
      },
      pct('placementFactors.winner', 'Winner', 'Placement factor for the winning team.', 2),
      pct('placementFactors.top4', 'Top 4', 'Placement factor for 2nd–4th.', 2),
      pct('placementFactors.top8', 'Top 8', 'Placement factor for 5th–8th.', 2),
      pct('placementFactors.top16', 'Top 16', 'Placement factor for 9th–16th.', 2),
      pct('placementFactors.day2', 'Day 2', 'Made Day 2 but not top 16.', 2),
      pct('placementFactors.other', 'Others', 'Everyone else.', 2),
      {
        path: 'events.vgcMultiplier',
        label: 'Official VGC weight',
        help: 'Teams from official VGC events (Regionals, Internationals, Worlds) count this many times as much as other tournaments.',
        min: 1,
        max: 10,
        step: 0.25,
      },
      {
        path: 'events.sizeWeight',
        label: 'Participant count weight',
        help: 'How much bigger tournaments count: each event weighs log(players) to this power. 0 = every event the same, 1 = log(players), 2 = more strongly toward big events.',
        min: 0,
        max: 3,
        step: 0.1,
      },
      {
        path: 'events.minPlayersForPlacement',
        label: 'Minimum players for placement bonuses',
        help: 'In tournaments with fewer players than this, top 4 / top 8 / top 16 / Day 2 finishes get no placement bonus (they count as Others; the winner keeps its factor).',
        min: 0,
        max: 256,
        step: 1,
        integer: true,
        unit: 'players',
      },
      pct(
        'rankedWeight',
        'Ranked ladder share of sets',
        "Share of each Pokémon's moves, items, abilities and natures taken from ranked ladder data (the rest from tournaments).",
      ),
    ],
  },
  {
    id: 'strength',
    title: 'Strength score',
    help: 'Strength (0–100) is a weighted blend of these parts. Only the weights’ sizes relative to each other matter; parts without data are left out.',
    fields: [
      pct('strength.usage', 'Usage weight', 'Weight of the usage part.', 2),
      pct('strength.winRate', 'Win rate weight', 'Weight of the win-rate part.', 2),
      pct('strength.topCut', 'Top cut weight', 'Weight of the top-cut-rate part.', 2),
      pct(
        'strength.ladder',
        'Ladder weight',
        'Weight of the ranked ladder part (formats with ranked data).',
        2,
      ),
      pct('strength.opp', 'OPP weight', "Weight of opponents' win % (official events only).", 2),
      pct('strength.oppOpp', 'OPPOP weight', "Weight of opponents' opponents' win %.", 2),
      {
        path: 'strength.priorGames',
        label: 'Win-rate prior',
        help: 'This many games at the format’s average win rate are added to each team, so small samples stay near average.',
        min: 0,
        max: 2000,
        step: 10,
        unit: 'games',
      },
      {
        path: 'strength.priorTeams',
        label: 'Top-cut and OPP prior',
        help: 'This many teams at the format average are added when working out the top-cut rate and OPP/OPPOP, so small samples stay near average.',
        min: 0,
        max: 2000,
        step: 10,
        unit: 'teams',
      },
      {
        path: 'strength.usageExponent',
        label: 'Usage curve',
        help: 'Usage part = (usage ÷ top usage) ^ this. 0.5 = square root (lifts mid-usage Pokémon); 1 = linear.',
        min: 0.1,
        max: 1,
        step: 0.05,
      },
      pct(
        'strength.winRateSpan',
        'Win-rate span',
        'A win rate this far above average scores 1 (this far below scores 0).',
        0.5,
      ),
      {
        path: 'strength.cutFullRatio',
        label: 'Top-cut ratio for full score',
        help: 'A top-cut rate this many times the average scores 1; a rate this many times below the average scores 0.',
        min: 1.1,
        max: 10,
        step: 0.1,
        unit: '×',
      },
      pct('strength.oppSpan', 'OPP span', 'OPP this far above the format average scores 1.', 0.5),
      pct(
        'strength.oppOppSpan',
        'OPPOP span',
        'OPPOP this far above the format average scores 1.',
        0.5,
      ),
    ],
  },
  {
    id: 'cores',
    title: 'Cores',
    help: 'Pairs and trios that appear together more often than chance.',
    fields: [
      {
        path: 'cores.minTeams',
        label: 'Minimum teams',
        help: 'A core needs at least this many teams.',
        min: 1,
        max: 500,
        step: 1,
        integer: true,
      },
      {
        path: 'cores.maxStored',
        label: 'Cores kept',
        help: 'How many pairs and trios to keep per format.',
        min: 10,
        max: 5000,
        step: 10,
        integer: true,
      },
    ],
  },
  {
    id: 'archetypes',
    title: 'Archetypes',
    help: 'Teams grouped by a shared core of Pokémon.',
    fields: [
      {
        path: 'archetypes.coreSize',
        label: 'Core size',
        help: 'Pokémon in an archetype core.',
        min: 2,
        max: 6,
        step: 1,
        integer: true,
      },
      {
        path: 'archetypes.minTeams',
        label: 'Minimum teams',
        help: 'A core becomes an archetype while it still has this many unclaimed teams.',
        min: 1,
        max: 500,
        step: 1,
        integer: true,
      },
      {
        path: 'archetypes.nearOverlap',
        label: 'Near-match overlap',
        help: 'Teams left over that share this many core members join the archetype (0 = off; must be below the core size).',
        min: 0,
        max: 5,
        step: 1,
        integer: true,
      },
      pct(
        'archetypes.megaNameShare',
        'Mega name threshold',
        'Name a member by its Mega when brought as that Mega at least this often.',
      ),
      pct(
        'archetypes.memberMinShare',
        'Member list threshold',
        'Archetype pages list members on at least this share of its teams.',
        0.5,
      ),
    ],
  },
  {
    id: 'topTeams',
    title: 'Top Teams',
    help: 'Recurring full six-Pokémon lineups, ranked by success (bigger and VGC events weigh more).',
    fields: [
      {
        path: 'topTeams.minTeams',
        label: 'Minimum appearances',
        help: 'A lineup is listed once its six Pokémon appear together on at least this many teams.',
        min: 2,
        max: 500,
        step: 1,
        integer: true,
      },
      {
        path: 'topTeams.vgcMultiplier',
        label: 'VGC weight',
        help: 'Extra weight for appearances in official VGC events (2 = twice as much as grassroots).',
        min: 1,
        max: 10,
        step: 0.5,
      },
      pct(
        'topTeams.moveMinShare',
        'Move list threshold',
        'A member lists the moves it ran on at least this success-weighted share of its appearances.',
      ),
    ],
  },
  {
    id: 'archetypeTree',
    title: 'Archetype tree',
    help: 'Groups archetypes under the smaller cores they share.',
    fields: [
      {
        path: 'archetypeTree.minChildren',
        label: 'Minimum children',
        help: 'A shared core becomes a group when at least this many archetypes contain it.',
        min: 2,
        max: 10,
        step: 1,
        integer: true,
      },
      {
        path: 'archetypeTree.minTeams',
        label: 'Minimum teams',
        help: 'A group needs at least this many teams.',
        min: 0,
        max: 1000,
        step: 5,
        integer: true,
      },
      {
        path: 'archetypeTree.maxDepth',
        label: 'Group levels',
        help: 'How many levels of groups above archetypes (trios, then pairs).',
        min: 0,
        max: 4,
        step: 1,
        integer: true,
      },
    ],
  },
  {
    id: 'trends',
    title: 'Trends',
    help: 'Rising and falling Pokémon: the recent window against the one before.',
    fields: [
      {
        path: 'trends.recentDays',
        label: 'Recent window',
        help: 'The last this many days.',
        min: 1,
        max: 180,
        step: 1,
        unit: 'days',
      },
      {
        path: 'trends.previousDays',
        label: 'Comparison window ends',
        help: 'Compared with the period from the end of the recent window back to this many days ago (must be longer than the recent window).',
        min: 2,
        max: 365,
        step: 1,
        unit: 'days',
      },
      pct(
        'trends.minDelta',
        'Minimum change',
        'Usage must move by at least this much (absolute).',
        0.2,
        0.005,
      ),
      pct(
        'trends.minRelative',
        'Minimum relative change',
        'And by at least this share of its previous usage.',
        3,
        0.05,
      ),
      pct(
        'trends.minPreviousUsage',
        'Minimum previous usage',
        'Daily trends need at least this usage in the previous window, so a threat appearing for the first time (0% → X%) doesn’t sort to the top.',
      ),
      {
        path: 'trends.minTeams',
        label: 'Minimum teams per window',
        help: 'No trends when either window has fewer teams.',
        min: 0,
        max: 2000,
        step: 10,
        integer: true,
      },
      {
        path: 'trends.minDates',
        label: 'Minimum dates per window',
        help: 'Daily trends (Meta > Trends) need at least this many distinct dates with data in each window. Each date is one data point, so events on the same date merge.',
        min: 1,
        max: 100,
        step: 1,
        integer: true,
        unit: 'dates',
      },
      pct(
        'trends.minConsistency',
        'Minimum consistency',
        'A trend is called rising or falling only when at least this share of its day-to-day changes in the recent window go that way (0.5 = a majority).',
      ),
    ],
  },
  {
    id: 'limits',
    title: 'List lengths',
    help: 'How many entries to keep or show.',
    fields: [
      {
        path: 'limits.teammates',
        label: 'Teammates shown',
        help: 'Teammates listed on a Pokémon page.',
        min: 5,
        max: 100,
        step: 1,
        integer: true,
      },
      {
        path: 'limits.spreads',
        label: 'Spreads kept',
        help: 'Stat point spreads kept per Pokémon (ranked data).',
        min: 5,
        max: 100,
        step: 1,
        integer: true,
      },
    ],
  },
];

SETTINGS_META.push({
  id: 'counters',
  title: 'Counters',
  help: "Damage calcs between each Pokémon's most common set and the top Pokémon in the format (Doubles, level 50).",
  fields: [
    {
      path: 'counters.candidates',
      label: 'Pokémon tested',
      help: 'The top this many Pokémon by usage are tested against each Pokémon.',
      min: 5,
      max: 150,
      step: 1,
      integer: true,
    },
    {
      path: 'counters.moves',
      label: 'Moves considered',
      help: "Each attacker's most common this many moves (status moves skipped).",
      min: 1,
      max: 10,
      step: 1,
      integer: true,
    },
    {
      path: 'counters.maxHits',
      label: 'KO within',
      help: 'Count a matchup when the best move KOs in at most this many hits.',
      min: 1,
      max: 4,
      step: 1,
      integer: true,
      unit: 'hits',
    },
    pct(
      'counters.minChance',
      'Minimum KO chance',
      'A KO in N hits counts only when its chance is at least this (otherwise it counts as N + 1 hits).',
      1,
      0.05,
    ),
  ],
});

SETTINGS_META.push({
  id: 'teamRating',
  title: 'Team rating',
  help: 'Team builder rating 0–100: member strength, pair synergy, type coverage, top threats answered, speed control and role coverage.',
  fields: [
    pct('teamRating.strength', 'Strength weight', "Weight of the members' average strength.", 2),
    pct(
      'teamRating.synergy',
      'Synergy weight',
      'Weight of how often member pairs appear together (lift).',
      2,
    ),
    pct(
      'teamRating.coverage',
      'Coverage weight',
      'Weight of shared weaknesses and offensive gaps.',
      2,
    ),
    pct(
      'teamRating.threats',
      'Threats weight',
      'Weight of the share of top threats the team answers.',
      2,
    ),
    pct(
      'teamRating.speedControl',
      'Speed-control weight',
      'Weight of the team’s speed-control tools (paralysis, Tailwind, Icy Wind, Trick Room, priority).',
      2,
    ),
    pct(
      'teamRating.roles',
      'Role-coverage weight',
      'Weight of how well the team covers the four roles (attacker, defender, supporter, setup).',
      2,
    ),
    pct(
      'teamRating.redirection',
      'Utility weight',
      'Weight of the team\u2019s utility: what its abilities, items and moves add that isn\u2019t damage, Speed control or a field effect (redirection, Intimidate, Fake Out, Helping Hand, Wide Guard, screens, priority-blocking abilities, healing, \u2026). Each effect counts as much as the format runs what it answers.',
      2,
    ),
    {
      path: 'teamRating.synergyFullLift',
      label: 'Lift for full synergy',
      help: 'Pairs this many times more common than chance score 1; pairs this many times less common than chance score 0.',
      min: 1.1,
      max: 10,
      step: 0.1,
      unit: '×',
    },
    {
      path: 'teamRating.coverageZeroAt',
      label: 'Coverage problems for 0',
      help: 'Coverage scores 0 at this many problems (shared weaknesses + weighted offensive gaps).',
      min: 1,
      max: 18,
      step: 0.5,
    },
    pct(
      'teamRating.offenseGapWeight',
      'Offensive gap weight',
      'A type no move hits super effectively counts as this much of a shared weakness.',
      2,
    ),
    {
      path: 'teamRating.gapWeak',
      label: 'Shared weakness: members weak',
      help: 'A type is a shared weakness when at least this many members are weak to it…',
      min: 2,
      max: 6,
      step: 1,
      integer: true,
    },
    {
      path: 'teamRating.gapWeakUnresisted',
      label: '…or this many with no resist',
      help: '…or at least this many are weak and none resists or is immune.',
      min: 1,
      max: 6,
      step: 1,
      integer: true,
    },
    {
      path: 'teamRating.speedControlToolsFull',
      label: 'Speed-control tools for full score',
      help: 'How many different speed-control tools (paralysis, Tailwind, Icy Wind, Trick Room, priority) give full marks for speed control.',
      min: 1,
      max: 6,
      step: 1,
      integer: true,
    },
    {
      path: 'teamRating.utilityFull',
      label: 'Utility for a full score',
      help: 'How many units of utility give full marks for Utility. One unit is a redirection user (Follow Me, Rage Powder); Intimidate, Fake Out, Helping Hand and the like are fractions of one, and each extra copy of an effect that already works for the whole team counts half as much as the one before. Default 4.',
      min: 1,
      max: 6,
      step: 1,
      integer: true,
    },
    {
      path: 'teamRating.megaSecond',
      label: 'Second Mega penalty',
      help: 'Rating points off for a second Mega on the team: only one Mega Evolves per battle, so you pick which at team preview and the other plays as its base form. None by default: having two to choose from per matchup makes up for it (Regulation M-C teams with two Mega Stones win as often as teams with one: 51.1% against 50.6% of games, 2026-11-16).',
      min: 0,
      max: 20,
      step: 0.5,
    },
    {
      path: 'teamRating.megaExtra',
      label: 'Each further Mega penalty',
      help: 'Rating points off for each Mega beyond the second, so a team (and the team tools) settle on base forms after two Megas.',
      min: 0,
      max: 50,
      step: 1,
    },
    {
      path: 'teamRating.threatCount',
      label: 'Threats tested',
      help: 'The top this many Pokémon by usage (common sets) are tested against the team.',
      min: 5,
      max: 60,
      step: 1,
      integer: true,
    },
    {
      path: 'teamRating.suggestionCount',
      label: 'Suggestions shown',
      help: 'Teammate suggestions listed.',
      min: 1,
      max: 20,
      step: 1,
      integer: true,
    },
    {
      path: 'teamRating.suggestionCandidates',
      label: 'Suggestion candidates',
      help: 'How many Pokémon (by co-occurrence with the team) are considered before ranking.',
      min: 5,
      max: 100,
      step: 1,
      integer: true,
    },
  ],
});

SETTINGS_META.push({
  id: 'roles',
  title: 'Roles & tempo',
  help: 'How stats and moves turn into the four roles and the intrinsic score (Speed, damage and role). Each ceiling is the base stat (or number of moves) that gets full marks.',
  fields: [
    {
      path: 'roles.attackerFull',
      label: 'Offense stat for full attacker',
      help: 'The higher of Attack and Sp. Atk at or above this counts as a full attacker (and gets full marks for role on an offensive Pokémon).',
      min: 50,
      max: 400,
      step: 5,
    },
    {
      path: 'roles.defenderFull',
      label: 'Defense stat for full defender',
      help: 'The higher of Defense and Sp. Def at or above this counts as a full defender (and gets full marks for role on a defensive Pokémon).',
      min: 50,
      max: 400,
      step: 5,
    },
    {
      path: 'roles.supportFull',
      label: 'Support moves for full supporter',
      help: 'How many different support moves (hazards, screens, healing, forcing switches) count as a full support Pokémon.',
      min: 1,
      max: 8,
      step: 1,
      integer: true,
    },
    {
      path: 'roles.setupFull',
      label: 'Setup moves for full setup',
      help: 'How many different stat-boosting moves (Swords Dance, Nasty Plot, …) count as a full setup Pokémon.',
      min: 1,
      max: 4,
      step: 1,
      integer: true,
    },
    {
      path: 'roles.speedFull',
      label: 'Speed for full intrinsic speed',
      help: 'A base Speed at or above this gets full marks for Speed.',
      min: 100,
      max: 320,
      step: 5,
    },
    {
      path: 'roles.damageFull',
      label: 'Offense stat for full damage',
      help: 'The higher of Attack and Sp. Atk at or above this gets full marks for damage.',
      min: 50,
      max: 400,
      step: 5,
    },
  ],
});

SETTINGS_META.push({
  id: 'intrinsic',
  title: 'Intrinsic score',
  help: "How strong a Pokémon is on its own (Speed, damage and role), from 0 to 100, however much the meta uses it. Shown on the Pokémon list. The weights only matter relative to each other.",
  fields: [
    pct('intrinsic.speed', 'Speed weight', "Weight of the Pokémon's base Speed.", 2),
    pct('intrinsic.damage', 'Damage weight', 'Weight of how hard it hits (its higher offensive stat).', 2),
    pct('intrinsic.role', 'Role weight', 'Weight of how clearly it fits an offensive or defensive role.', 2),
  ],
});

SETTINGS_META.push({
  id: 'potential',
  title: 'Potential',
  help: 'Adaptive strength: what the Pokémon that win or are used a lot have in common (stats, typing, abilities, key moves, Mega), learned per format and applied to every Pokémon, so those without usage or results still get a score. It blends with observed strength as data grows.',
  fields: [
    {
      path: 'potential.priorTeams',
      label: 'Potential prior',
      help: 'How many teams of results count as much as Potential: with fewer, Potential matters more; with many more, the results do.',
      min: 0,
      max: 1000,
      step: 5,
      integer: true,
      unit: 'teams',
    },
    {
      path: 'potential.minTeams',
      label: 'Minimum teams to learn from',
      help: 'Pokémon need this many teams to be part of the training data.',
      min: 1,
      max: 500,
      step: 1,
      integer: true,
      unit: 'teams',
    },
    {
      path: 'potential.ridge',
      label: 'Regularization',
      help: 'Higher keeps the model simpler (closer to the average); lower fits the data more closely.',
      min: 0.01,
      max: 100,
      step: 0.01,
    },
    pct('potential.stats', 'Stats weight', 'Base stats, best attacking stat and stat total.', 3),
    pct('potential.types', 'Typing weight', 'Its types.', 3),
    pct('potential.abilities', 'Abilities weight', 'Intimidate, weather / terrain setters, Speed doublers, damage boosts, Prankster, bulk.', 3),
    pct('potential.moves', 'Moves weight', 'Can learn Fake Out, redirection, Tailwind, Trick Room, speed drops, Helping Hand, Wide Guard, Protect, setup, priority and spread attacks.', 3),
    pct('potential.mega', 'Mega weight', 'Whether it is a Mega Evolution.', 3),
  ],
});

SETTINGS_META.push({
  id: 'spreads',
  title: 'Spread optimizing',
  help: 'What the stat-spread optimizers spend points on: Optimize Speed / Offenses / Defenses and the stats step every Team Builder tool uses.',
  fields: [
    pct(
      'spreads.minShare',
      'Ignore threats below',
      'A threat counts for spreads only when it is at least this share of the threats’ weight (its meta use): no points spent on rare targets. 0 counts every threat.',
      0.05,
      0.0025,
    ),
  ],
});

SETTINGS_META.push({
  id: 'playerUsage',
  title: 'Player usage',
  help: 'How much what players run counts in the Team Builder’s rating and tools. The Team Builder’s slider changes it for this browser.',
  fields: [
    pct(
      'playerUsage.weight',
      'Player usage weight',
      'How much the Team Builder’s rating and tools go by what players run: Strength from usage and results, teammate pairings, and the most used Pokémon and sets. 0 judges by the analysis alone (Potential, damage calcs, coverage, roles, field effects); the threats stay the meta’s.',
    ),
  ],
});

SETTINGS_META.push({
  id: 'teamChecks',
  title: 'Team calcs',
  help: 'Damage calcs run in the background against popular ladder Pokémon and successful tournament teams, showing the ones that matter.',
  fields: [
    {
      path: 'teamChecks.ladderCount',
      label: 'Ladder Pokémon tested',
      help: 'The top this many Pokémon by usage (common sets) are tested against the team.',
      min: 5,
      max: 60,
      step: 1,
      integer: true,
    },
    {
      path: 'teamChecks.teamCount',
      label: 'Tournament teams tested',
      help: 'The members of this many of the most successful teams (official VGC events first) are tested.',
      min: 1,
      max: 10,
      step: 1,
      integer: true,
    },
    {
      path: 'teamChecks.findingCount',
      label: 'Findings shown',
      help: 'The most important this many calculations are listed.',
      min: 3,
      max: 30,
      step: 1,
      integer: true,
    },
  ],
});

/** Read a value by path ("strength.usage"). */
export function getSettingValue(s: AnalysisSettings, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], s);
}

/** A copy of `s` with the value at `path` replaced. */
export function setSettingValue(
  s: AnalysisSettings,
  path: string,
  value: unknown,
): AnalysisSettings {
  const [a, b] = path.split('.') as [string, string | undefined];
  if (b === undefined) return { ...s, [a]: value };
  return { ...s, [a]: { ...(s as unknown as Record<string, object>)[a], [b]: value } };
}

/** Deep merge of a partial update (groups merged key by key). */
export function mergeSettings(
  base: AnalysisSettings,
  patch: Partial<AnalysisSettings>,
): AnalysisSettings {
  const out = { ...base, ...patch } as AnalysisSettings;
  for (const k of SETTINGS_GROUPS)
    (out as unknown as Record<string, object>)[k] = { ...base[k], ...(patch[k] ?? {}) };
  return out;
}

/** Problems with a full settings object (empty = valid). Ranges come from SETTINGS_META. */
export function settingsErrors(s: AnalysisSettings): string[] {
  const errors: string[] = [];
  for (const section of SETTINGS_META)
    for (const f of section.fields) {
      const v = getSettingValue(s, f.path);
      if (f.display === 'date') {
        if (v !== null && !(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)))
          errors.push(`${f.path} must be YYYY-MM-DD or null`);
        continue;
      }
      if (typeof v !== 'number' || !Number.isFinite(v) || v < f.min || v > f.max)
        errors.push(`${f.path} must be between ${f.min} and ${f.max}`);
      else if (f.integer && !Number.isInteger(v)) errors.push(`${f.path} must be a whole number`);
    }
  const st = s.strength;
  if (!(st.usage + st.winRate + st.topCut + st.ladder > 0))
    // opp/oppOpp alone can't carry a score: they drop out where there is no OPP data.
    errors.push('strength weights (usage, win rate, top cut, ladder) must not all be 0');
  const tr = s.teamRating;
  if (
    !(tr.strength + tr.synergy + tr.coverage + tr.threats + tr.speedControl + tr.roles + tr.redirection > 0)
  )
    errors.push('teamRating weights must not all be 0');
  const it = s.intrinsic;
  if (!(it.speed + it.damage + it.role > 0)) errors.push('intrinsic weights must not all be 0');
  const rl = s.roles;
  if (!(rl.attackerFull > 0 && rl.defenderFull > 0 && rl.speedFull > 0 && rl.damageFull > 0))
    errors.push('roles ceilings (attacker, defender, speed, damage) must be > 0');
  if (!(rl.supportFull >= 1 && rl.setupFull >= 1))
    errors.push('roles supportFull/setupFull must be >= 1');
  if (!(s.trends.previousDays > s.trends.recentDays))
    errors.push('trends.previousDays must be longer than trends.recentDays');
  if (!(s.archetypes.nearOverlap < s.archetypes.coreSize))
    errors.push('archetypes.nearOverlap must be below archetypes.coreSize');
  return errors;
}

// ── Settings files (Settings › Analysis / App: Export and Import) ─────────────────────────────────

export const SETTINGS_FILE_FORMAT = 'sablemetrics-settings';
export const SETTINGS_FILE_VERSION = 1;

/** A settings file: every setting by its path ("strength.usage": 0.4), so it reads across app versions. */
export interface SettingsFile {
  format: typeof SETTINGS_FILE_FORMAT;
  version: number;
  exportedAt: string;
  settings: Record<string, unknown>;
}

/** The settings at `paths` (default: every one) as a file to save and share. */
export function exportSettingsFile(s: AnalysisSettings, paths: string[] = SETTINGS_META.flatMap((x) => x.fields.map((f) => f.path))): SettingsFile {
  return {
    format: SETTINGS_FILE_FORMAT,
    version: SETTINGS_FILE_VERSION,
    exportedAt: new Date().toISOString(),
    settings: Object.fromEntries(paths.map((p) => [p, getSettingValue(s, p)])),
  };
}

export interface SettingsImport {
  settings: AnalysisSettings;
  /** Paths whose value changed. */
  applied: string[];
  /** Paths in the file this app doesn't have (another version's), or outside the ones being imported: left alone. */
  unknown: string[];
  /** Known paths with an unusable value (wrong kind, outside its range): left as they were. */
  invalid: string[];
}

export class SettingsFileError extends Error {}

/**
 * A settings file's values onto `base`, for the paths given (default: every one). Reads this app's files and a plain
 * settings object ({ strength: { usage: 0.4 } }); a value is taken only when it's the right kind and in its range
 * (SETTINGS_META), so a hand-edited or older file can't break the analysis. Throws SettingsFileError when the text
 * isn't a settings file at all, or one from a newer app.
 */
export function importSettingsFile(base: AnalysisSettings, text: string, paths?: string[]): SettingsImport {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SettingsFileError("That file isn't a settings file (it isn't JSON).");
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SettingsFileError("That file isn't a settings file.");
  const file = raw as Partial<SettingsFile> & Record<string, unknown>;
  if (file.format !== undefined && file.format !== SETTINGS_FILE_FORMAT) throw new SettingsFileError("That file isn't a Sablemetrics settings file.");
  if (typeof file.version === 'number' && file.version > SETTINGS_FILE_VERSION)
    throw new SettingsFileError('That settings file is from a newer version of the app: update the app to import it.');
  // This app's file: { settings: { path: value } }; a plain settings object: flatten its groups to paths.
  const flat: Record<string, unknown> = {};
  if (file.format === SETTINGS_FILE_FORMAT && file.settings && typeof file.settings === 'object') Object.assign(flat, file.settings);
  else
    for (const [k, v] of Object.entries(file))
      if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) flat[`${k}.${k2}`] = v2;
      else flat[k] = v;
  const fields = new Map(SETTINGS_META.flatMap((x) => x.fields).map((f) => [f.path, f]));
  const allowed = new Set(paths ?? fields.keys());
  let settings = base;
  const applied: string[] = [];
  const unknown: string[] = [];
  const invalid: string[] = [];
  for (const [path, value] of Object.entries(flat)) {
    const f = fields.get(path);
    if (!f || !allowed.has(path)) {
      unknown.push(path);
      continue;
    }
    const current = getSettingValue(base, path);
    const ok =
      f.display === 'date'
        ? value === null || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value))
        : typeof value === 'number' && Number.isFinite(value) && value >= f.min && value <= f.max && (!f.integer || Number.isInteger(value));
    if (!ok) {
      invalid.push(path);
      continue;
    }
    if (value === current) continue;
    settings = setSettingValue(settings, path, value);
    applied.push(path);
  }
  return { settings, applied, unknown, invalid };
}
