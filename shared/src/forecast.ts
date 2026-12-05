import type { PokemonRef } from './types';

/** One backtested (or verified) event: the forecast's error and the naive forecast's, in share points (0..1). */
export interface ForecastEventScore {
  tournamentId: number;
  name: string;
  date: string;
  teams: number;
  mae: number;
  naiveMae: number;
  /** Of the event's 20 most brought Pokémon, how many the forecast's top 20 had (null: under 100 teams). */
  top20?: number | null;
  /** Of the Pokémon the forecast moved by ≥ 1 point from the last 30 days, the share that moved that way (null: none). */
  direction?: number | null;
}

export interface ForecastPrediction {
  pokemon: PokemonRef;
  /** Field share over the last 30 days (0..1). */
  current: number;
  /** Forecast field share at the target event (0..1). */
  predicted: number;
  /** The correction learned from past errors (already applied; > 0: it used to be over-forecast). */
  bias: number;
  /** A 90% range for its share at an event of the usual size: past forecasts' typical miss plus the luck of who shows up. */
  low?: number;
  high?: number;
}

/** GET /api/formats/:id/forecast: the next official event's forecast field, and how good forecasts have been. */
export interface MetaForecast {
  madeAt: string;
  target: { date: string; name: string | null };
  /** The settings in use (forecast.ts FcParams), with `noise` (typical miss beyond luck, per √(p(1 − p))) and `size` (the usual event's teams) for the ranges. */
  params: { halfLife: number; damping: number; pull: number; copy?: number; local?: number; noise?: number; size?: number };
  /** Walk-forward backtest over past official events (null when there were none to test). */
  backtest: { mae: number | null; naiveMae: number | null; events: ForecastEventScore[] };
  /** Stored forecasts checked against the events that then arrived, newest first. */
  checks: ForecastEventScore[];
  predictions: ForecastPrediction[];
  /** Its self-calibration so far (null before the first). */
  calibration?: CalibrationInfo | null;
}

/** One Pokémon at a past event: what was forecast, what showed up, and how it did there. */
export interface ForecastEventRow {
  pokemon: PokemonRef;
  /** Forecast share of the event's teams (0..1). */
  predicted: number;
  /** The naive forecast: its plain share over the 30 days before the event. */
  naive: number;
  /** The share of the event's teams that brought it. */
  actual: number;
  /** Teams that brought it, their games won (0..1; null without records), how many made the top cut, and its best placement. */
  teams: number;
  winRate: number | null;
  topCut: number;
  bestPlacement: number | null;
}

/** GET /api/formats/:id/forecast/events/:tournamentId: a past event's forecast against what happened. */
export interface ForecastEventDetail extends ForecastEventScore {
  /**
   * `check`: the forecast stored before the event (made on `madeAt`). `replay`: no forecast was stored
   * then, so this is today's model run on the data from before the event (the backtest).
   */
  source: 'check' | 'replay';
  madeAt: string | null;
  /** How far luck alone moves a Pokémon's share at an event this size (mean over its Pokémon at 2% or more, 0..1). */
  luck: number;
  /** Pokémon at 2% or more of the event, forecast or actual; most brought first. */
  rows: ForecastEventRow[];
}

/** A Pokémon whose matchups into the field change as the meta moves to the forecast. */
export interface AntiMetaTrend {
  pokemon: PokemonRef;
  /** Single-Pokémon threat score (the anti-meta generator's, 0..100) into today's field and the forecast field. */
  now: number;
  expected: number;
  /** Field share today and in the forecast (0..1; null when it isn't in the forecast). */
  share: number | null;
  predicted: number | null;
  /** The forecast field's risers it answers (biggest rise first) — or, for a faller, the fallers it answered. */
  answers: string[];
}

/** GET /api/formats/:id/forecast/anti-meta: who the forecast shift favours (and hurts), as anti-meta picks. */
export interface AntiMetaTrends {
  event: string | null;
  rising: AntiMetaTrend[];
  falling: AntiMetaTrend[];
}

/** The prediction model's knobs (Meta › Regulation Comparison, server analysis/regulationShift.ts). */
export interface ShiftKnobs {
  /** How far a Pokémon that out-places its popularity (conversion > 1) grows. */
  pull: number;
  /** How far its Strength score (the rating BillBot's results fit) moves its share. */
  strength: number;
  /** How much of a Potential-matched share a newly legal Pokémon starts with. */
  newcomer: number;
  /** How much a newcomer's start leans on its matchup score against the new field (1) rather than its Potential (0). */
  newcomerFit: number;
  /** How far a change in its matchups (the anti-meta threat score into the new field) moves its share. */
  anti: number;
  /** How much of its old win rate (above / below 50%) carries over. */
  winCarry: number;
  /** How far the matchup change moves its win rate. */
  winAnti: number;
  /** Share of a Pokémon's players that switch to a newly legal item, per point of threat score it gains with it (capped at all of them). */
  itemAdopt: number;
}

export interface RegulationSide {
  id: number;
  name: string;
  teams: number;
  start: string | null;
  end: string | null;
}

export interface RegulationShiftPokemon {
  pokemon: PokemonRef;
  /** Share of teams at the end of Regulation 1 (recency-weighted field share; 0 when it wasn't used or legal). */
  start: number;
  predicted: number;
  /** Share of Regulation 2's teams (null before it has results). */
  actual: number | null;
  /** Change in its anti-meta threat score when the field becomes Regulation 2's (points of 0..100). */
  matchup: number;
  status: 'new' | 'removed' | 'kept';
  winStart: number | null;
  winPredicted: number | null;
  winActual: number | null;
}

export interface RegulationShiftDetail {
  name: string;
  /** Its Database entry (/items/:slug, /moves/:slug, /abilities/:slug). */
  slug: string;
  /** Share of teams with it (Σ Pokémon share × its share on that Pokémon). */
  start: number;
  /** null: not predicted (see `basis` and `note`). */
  predicted: number | null;
  actual: number | null;
  /** Newly available in Regulation 2. */
  isNew: boolean;
  /**
   * Where the prediction comes from: 'carried' Regulation 1's sets on the predicted Pokémon; 'newcomers' the
   * sets of newly legal Pokémon; 'tested' a new item the optimizer's matchup score says helps some Pokémon;
   * 'unmeasured' a new item whose effect the damage and matchup tools can't see (not predicted);
   * 'unseen' nothing in Regulation 1's or the newcomers' sets uses it (not predicted).
   */
  basis: 'carried' | 'newcomers' | 'tested' | 'unmeasured' | 'unseen';
}

export interface RegulationShiftAccuracy {
  /** Mean absolute error in share (0..1) over the Pokémon at ≥ 2% before or after: the prediction, carrying shares over, and the knobs fitted to this pair. */
  mae: number;
  naiveMae: number;
  tunedMae: number;
  /** Rises and falls of 2+ points called the right way. */
  calls: { right: number; total: number };
  winMae: number | null;
  naiveWinMae: number | null;
}

/** One field-wide stat (share-weighted average over the field's common sets) at the end of Regulation 1, predicted and actual. */
export interface RegulationStatShift {
  key: string;
  label: string;
  unit: string;
  start: number;
  predicted: number;
  actual: number | null;
  /** Why it changed (with results): the three parts add up to actual − start; each with its biggest Pokémon. */
  why: Record<
    'sets' | 'popularity' | 'newcomers',
    { change: number; top: { name: string; change: number }[] }
  > | null;
}

/** How damage, bulk and speed changed across the field, and speed control (users per team). */
export interface RegulationFieldShift {
  stats: RegulationStatShift[];
  speedControl: { name: string; start: number; predicted: number; actual: number | null }[];
  summary: string[];
  /** Share of the placement-weighted sets with a real, scraped spread (the rest are ladder-filled estimates). */
  realSpreads: { from: number; to: number | null };
  /** Why there's no ladder comparison (null once both regulations have ladder data). */
  ladder: string | null;
}

/** How the meta shifted (only when Regulation 2 has results): a headline and sections of plain-language points. */
export interface RegulationStory {
  headline: string;
  sections: { title: string; points: string[] }[];
}

/** GET /api/regulation-comparison?from=&to= (Meta › Regulation Comparison). */
export interface RegulationComparison {
  from: RegulationSide;
  to: RegulationSide;
  /** Where Regulation 2's legal Pokémon come from: its stored roster, the Pokémon its teams bring, or (no results yet) Regulation 1's. */
  roster: 'roster' | 'teams' | 'same';
  differences: Record<
    'pokemon' | 'items' | 'moves' | 'abilities',
    { added: string[]; removed: string[] }
  >;
  knobs: {
    used: ShiftKnobs;
    /** What `used` was fitted on ("defaults" when there was nothing else to fit on). */
    usedFrom: string;
    /** Fitted to this pair's actual results (null before Regulation 2 has results). */
    fittedHere: ShiftKnobs | null;
    defaults: ShiftKnobs;
    /** Each regulation change with results on both sides: the error with the knobs fitted to all of them, and carrying shares over. */
    transitions: { from: string; to: string; mae: number; naiveMae: number }[];
    /** The knobs' self-calibration so far (null before the first). */
    calibration?: CalibrationInfo | null;
  };
  accuracy: RegulationShiftAccuracy | null;
  pokemon: RegulationShiftPokemon[];
  details: Record<'items' | 'moves' | 'abilities', RegulationShiftDetail[]>;
  /** How the meta shifted, its knock-on effects and where the prediction missed (null before Regulation 2 has results). */
  story: RegulationStory | null;
  /** How damage, bulk and speed changed (predicted; actual with results). */
  field: RegulationFieldShift;
}

/** Self-calibration (server analysis/calibration.ts): the tool re-tunes its own weights in the background
 * against real results; how many times it has, and the last change (errors on the same results). */
export interface CalibrationInfo {
  runs: number;
  lastAt: string;
  error: number | null;
  prevError: number | null;
  tests: number;
}
