import type { PokemonRef, TeamAnalysis, TeamSlot } from './types';

/**
 * Suggest Optimizations (team builder): POST /api/formats/:id/team-optimize { slots }.
 * Changes to items, abilities, moves, stat points or Pokémon that help the team into the
 * format's strongest threats, each with what it replaces and which threats it helps into.
 */
/** Which field the threats come from: today's meta (usage), or the forecast field at the next
 * official event (Meta › Forecast). Both requests take `{ target }` (default 'meta'). */
export type ThreatTarget = 'meta' | 'forecast';
/** The field actually used ('meta' when a forecast was asked for but none exists yet). */
export interface ThreatField {
  target: ThreatTarget;
  /** The forecast's event ("Worlds 2026"; null: a week ahead), when the forecast is used. */
  event: string | null;
}

export type OptimizationCategory = 'item' | 'ability' | 'moves' | 'stats' | 'pokemon' | 'tech';

/** More Pokémon than this replaced = a new team, not an optimized one. */
export const MAX_REPLACED_FOR_OPTIMIZE = 3;

export interface OptimizationChange {
  slot: number;
  /** The member being changed (as it is before this change). */
  member: PokemonRef;
  category: OptimizationCategory;
  /** What it replaces and what goes in ("Leftovers" → "Sitrus Berry", "Protect" → "Fake Out", …). */
  from: string;
  to: string;
  /** Threats it newly answers or now survives / outspeeds ("now answers Kingambit"). */
  helps: string[];
  /** Threats it stops answering or now loses to. */
  hurts: string[];
  /** Change in the team's threat score (0..100 points). */
  gain: number;
  /**
   * The damage behind it: every threat whose result changes, most points first.
   */
  matchups?: OptimizationMatchup[];
  /** Set when the change moves the member's Speed or what the team moves before. */
  speed?: OptimizationSpeed;
  /** The slot with this change applied (on top of the earlier changes to the same slot). */
  after: TeamSlot;
  /** A tech changes two Pokémon together: the other one, as it ends up. */
  also?: { slot: number; after: TeamSlot };
}

/** How a suggested change moves Speed: the member's stat and what it (and the team) moves before. */
export interface OptimizationSpeed {
  /** The member's Speed stat as built. */
  before: number;
  after: number;
  /** Share (0..1) of the field's weighted speed benchmarks the member moves before (after, in Trick Room). */
  shareBefore: number;
  shareAfter: number;
  /** The same for the whole team (mean of its members): moves when the change is Tailwind or Trick Room. */
  teamBefore: number;
  teamAfter: number;
  /** Benchmarks it newly moves before / no longer does ("Garchomp (Mega-Z) 169", "Sneasler 189 (their Tailwind)"). */
  gained: string[];
  lost: string[];
}

/** One damage line: a move's damage range (% of the target's HP) and its KO text ("guaranteed 2HKO"). */
export interface OptimizationHit {
  move: string;
  min: number;
  max: number;
  ko: string;
}

/** How a suggested change moves the member's matchup with one threat. */
export interface OptimizationMatchup {
  threat: PokemonRef;
  /** The threat's share of the threat list's weight (usage × strength), 0..1: how much checking it counts. */
  weight: number;
  /** Threat-score points this change gains (+) or costs (−) against it. */
  points: number;
  /** What changes ("Survives Kingambit's Kowtow Cleave", "now knocked out by", "now answers", …). */
  effects: string[];
  /** The threat's best move into the member, before and after (null: nothing that damages it). */
  incoming: { before: OptimizationHit | null; after: OptimizationHit | null };
  /** The member's best move into the threat, before and after. */
  outgoing: { before: OptimizationHit | null; after: OptimizationHit | null };
}

export interface OptimizationThreat {
  pokemon: PokemonRef;
  usage: number;
  /** Members that answer it / that it knocks out, before and after the suggestions. */
  before: { answers: number; kos: number };
  after: { answers: number; kos: number };
}

export interface TeamOptimization {
  /** 'optimize': ≤ 3 Pokémon replaced; 'new-team': more; 'none': nothing helps enough. */
  kind: 'optimize' | 'new-team' | 'none';
  replaced: number;
  current: { score: number | null; threatScore: number };
  suggested: { score: number | null; threatScore: number; slots: TeamSlot[] };
  threats: OptimizationThreat[];
  changes: OptimizationChange[];
  field?: ThreatField;
}

/** One threat in a Pokémon summary: its weight, both sides' best hits, who moves first, the verdict. */
export interface MemberSummaryRow {
  pokemon: PokemonRef;
  /** Its share of the field's weight (usage moved toward the forecast), 0..1. */
  weight: number;
  /** The member's best hit on it, and its best hit on the member (% of HP; hits to KO, 0 = not within 4). */
  mine: { move: string; min: number; max: number; ko: string; hits: number } | null;
  theirs: { move: string; min: number; max: number; ko: string; hits: number } | null;
  /** Speed stats as built (no Tailwind / Trick Room). */
  speed: { mine: number; theirs: number } | null;
  verdict: 'strong' | 'weak' | 'even';
  /** Terms › Counter, Check: the member counters / checks the threat (`it`), the threat counters / checks the member (`them`). */
  it?: 'counter' | 'check';
  them?: 'counter' | 'check';
}

/** POST /api/formats/:id/member-summary { slot } → one team member against the format's field. */
export interface MemberSummary {
  pokemon: PokemonRef;
  maxHits: number;
  /** Weighted shares of the field (0..1): it KOs within maxHits; it isn't KO'd within maxHits; it outspeeds; strong / weak against. */
  offense: number;
  defense: number;
  speed: number;
  strong: number;
  weak: number;
  rows: MemberSummaryRow[];
  /** Matchups no stat spread fixes, and the teammates that cover each (memberSummary). */
  limits?: SpreadLimit[];
  /** Its Speed as built, and its slowest possible (0 Speed points, a −Speed nature): too fast for Trick Room? */
  speedRange?: { asBuilt: number; slowest: number };
  /** The speed control the team actually has (this Pokémon and its teammates): Tailwind, Trick Room, and its own
   * speed ability with a teammate setting its weather / terrain (Chlorophyll beside Drought: "In sun"). */
  speedTools?: { tailwind: boolean; trickRoom: boolean; ability: { label: string } | null };
  /** Each of its moves: what it does, what it covers against the top threats, and how it fits the team. */
  moves?: MoveReport[];
  /** Each stat it invests in: what those points buy against the top threats (memberSummary spreadReasons). */
  spread?: SpreadReason[];
  /** Where its spare points (the ones `spread` says change nothing) would buy the most, in the user's order: Speed
   * benchmarks first (its own Choice Scarf counted), the rest into bulk. Null when it has (almost) none. */
  spareUse?: SpareUse | null;
}

export interface SpareUse {
  /** Spare points in HP / Def / SpD / Atk / SpA. */
  spare: number;
  /** The Speed points worth adding, its Speed then (as the calcs read it: Scarf included), and who it then passes. */
  speed: { points: number; to: number; passes: string[] } | null;
}

/** One move of a team member (Team Builder › Analyze › Move set). */
export interface MoveReport {
  name: string;
  type: string;
  category: string;
  /** Its roles (moveTags.MOVE_ROLES labels: "Speed control", "Setup", …) and what it does (the move's text). */
  roles: string[];
  effect: string | null;
  /** Attacks: its average damage into the top threats (% of HP, usage-weighted), the threats it KOs within
   * maxHits, and those it is this Pokémon's best hit on. Null for status moves. */
  damage: {
    /** Average % into the top threats, in the conditions its team stands in (weather / terrain its teammates set, their
     * Battery / Power Spot / Steely Spirit). */
    average: number;
    kos: string[];
    bestInto: string[];
    /** On its own (no teammates' conditions), and with all its team's support (Helping Hand too): what they add. */
    alone?: number;
    withTeam?: number;
    /** What its teammates bring to it ("Electric Terrain (Raichu)", "Helping Hand (Pikachu)"). */
    support?: string[];
  } | null;
  /** How it fits this team: what it adds, or why it doesn't ("works against your Trick Room"). */
  notes: { text: string; tone: 'good' | 'bad' | 'info' }[];
}

/**
 * A matchup a Pokémon loses whatever its stat points and nature (Team Builder › Analyze): a threat attack
 * that knocks it out in one hit even at full bulk (HP and that defence maxed, a + nature for it; its item and
 * ability kept), or a threat it can't KO within maxHits even at full offense (Attack and Sp. Atk maxed, the
 * better + nature). Its teammates that answer the threat (KO it first or survive and KO it) cover it.
 */
export interface SpreadLimit {
  pokemon: PokemonRef;
  /** Share of the field (0..1). */
  weight: number;
  cannotSurvive: { move: string; ko: string }[];
  /** Its best hit at full offense (null: nothing KOs within four hits). */
  bestOffense: { move: string; ko: string; hits: number } | null;
  cannotKo: boolean;
  /** `species`: the teammate's team-slot species (its base form's slug), to find its set. */
  covers: { pokemon: PokemonRef; species: string; mine: { move: string; ko: string }; theirs: { move: string; ko: string } | null }[];
}

/**
 * Generate anti-meta team: POST /api/formats/:id/anti-meta. A legal team built for the best
 * matchups into the format's top threats, with team synergy; each pick says why it's there.
 */
export interface AntiMetaTeam {
  slots: TeamSlot[];
  picks: { slot: number; pokemon: PokemonRef; reasons: string[] }[];
  /** Threat score 0..100 (the optimizer's) and the full team rating. */
  threatScore: number;
  rating: number | null;
  threats: { pokemon: PokemonRef; answers: number; kos: number }[];
  field?: ThreatField;
  /** Generate Counter Team: the score into the loaded team (0..100) and each of its members (answers / KOs by it). */
  counter?: { score: number; threats: { pokemon: PokemonRef; answers: number; kos: number }[] };
}

/**
 * Generate Top Rated Team (team builder): POST /api/formats/:id/top-rated. The legal six from the
 * meta's Pokémon (each in its most common set) with the highest Team rating.
 */
export interface TopRatedTeam {
  slots: TeamSlot[];
  /** Its Team rating (0–100) and the parts, as the builder shows them. */
  rating: number | null;
  parts: TeamAnalysis['rating']['parts'] | null;
  /** Each member: how much rating the team loses without it, and why it's there. */
  picks: { slot: number; pokemon: PokemonRef; worth: number; reasons: string[] }[];
  /** The next-best different teams the search finished with. */
  runnersUp: { rating: number; pokemon: PokemonRef[]; slots: TeamSlot[] }[];
  /** How many Pokémon (sets) the search chose from. */
  considered: number;
  /** Slots whose stat points the optimizers polished (speed and damage kept, the rest into bulk). */
  polished?: number[];
  /** Changes the finishing Suggest Optimizations pass made (so the team has no suggestion left). */
  refined?: number;
}

/**
 * Auto Finish Team (team builder): POST /api/formats/:id/auto-finish { slots }. Your entries kept; empty
 * fields of chosen Pokémon filled from their common sets; empty slots filled for the highest Team rating.
 */
export interface AutoFinishResult {
  slots: TeamSlot[];
  rating: number | null;
  parts: TeamAnalysis['rating']['parts'] | null;
  /** Fields filled in on Pokémon you chose ("item", "ability", "nature", "stat points", "2 moves"). */
  filled: { slot: number; fields: string[] }[];
  /** Pokémon added in empty slots, and how each fits your strategies ("slow (base Speed 30): moves first under Trick Room"). */
  added: { slot: number; pokemon: PokemonRef; why?: string[] }[];
  /** The strategies your Pokémon imply, which the added ones were chosen to fit ("Trick Room", by "Chimecho (Mega): Trick Room"). */
  strategies?: { label: string; by: string[] }[];
  /** Sets it re-spread for the team's speed plan ("Quiet, 0 Speed for Trick Room: moves first there against 88% of the field (was 61%)"). */
  respread?: { slot: number; note: string }[];
  /** Slots whose stat points the optimizers polished (only sets it filled in itself). */
  polished?: number[];
}

/**
 * What one stat's points buy (Team Builder › Analyze › Stat spread): the top-threat calcs that change when those
 * points are removed (the rest of the set as it is). HP / Defense / Sp. Def: hits it now survives; Attack /
 * Sp. Atk: KOs that need them; Speed: threats it outspeeds only with them.
 */
export interface SpreadReason {
  stat: 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe';
  points: number;
  /** "Garchomp's Earthquake: survives it (2HKO), OHKO without these points". */
  buys: string[];
  /** The fewest of its points that keep every one of those calcs (Speed: every benchmark, in every situation:
   * their Tailwind, Choice Scarf, speed abilities); the rest are spare, free for bulk. */
  needed?: number;
  /** What the last needed point is for: the calcs or Speed targets one point fewer would lose. */
  lastFor?: string[];
}

/**
 * Fix my worst matchup (POST /api/formats/:id/matchup-fix { yours, theirs }): Suggest Optimizations aimed at one
 * opponent's six (no change may lower the Team rating), each change measured by the matchup engine.
 */
export interface MatchupFixChange extends OptimizationChange {
  /** Win chance against them with this change alone. */
  win: number;
  /** What it adds to the current team's. Changes are listed by this, biggest first. */
  delta: number;
}
export interface MatchupFix {
  win: { before: number; after: number };
  /** Team rating before and after (never lower). */
  rating: { before: number | null; after: number | null };
  /** Expected win chance against the field (the matchup spread) before and after: the cost elsewhere. */
  field: { before: number; after: number } | null;
  changes: MatchupFixChange[];
  /** The team with every change the optimizer found (`win.after`, `field.after`), including ones listed only with the others. */
  slots: TeamSlot[];
}
