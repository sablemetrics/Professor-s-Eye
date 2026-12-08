import type { StatTable } from '../types';
import { effectiveStats, type CalcInput, type CalcMon } from './damage';
import { MAX_SP_PER_STAT, MAX_SP_TOTAL } from './stats';

/**
 * Optimize Speed (Tools): the Speed points, nature and item that let a Pokémon move before (or, under
 * Trick Room, after) the meta's weighted threats in the situations that decide it.
 *
 * Benchmarks are a threat's real speed (the engine's effective Speed: nature, points, Choice Scarf,
 * Megas, abilities, weather, Tailwind, stat stages, paralysis) in a **scenario**:
 *
 *   neutral       both as built
 *   their-tailwind  they have Tailwind, you don't
 *   our-tailwind  you have Tailwind, they don't
 *   icy-wind      after your Speed drop on them (Icy Wind, Electroweb, Bulldoze…: −1)
 *   scarf         the threat holding Choice Scarf (weighted by how often its players run it)
 *   ability       their speed ability on (Swift Swim in rain, Unburden after its item, …)
 *
 * You beat a benchmark by being at least `margin` Speed points faster (1 by default: a speed tie is a
 * coin flip, one point is enough) or, in Trick Room mode, at least `margin` slower. An exact tie counts
 * half (so trimming Speed never quietly gives up a mirror's coin flip). The search tries
 * every Speed point value (0–32 within the budget) × nature × item and keeps the one that beats the most
 * benchmark weight with the fewest points (Trick Room: the slowest). Exact: every speed is the engine's.
 */

export type SpeedScenario = 'neutral' | 'their-tailwind' | 'our-tailwind' | 'icy-wind' | 'scarf' | 'ability';

export const SCENARIO_LABEL: Record<SpeedScenario, string> = {
  neutral: 'as built',
  'their-tailwind': 'their Tailwind',
  'our-tailwind': 'your Tailwind',
  'icy-wind': 'after Icy Wind on them',
  scarf: 'with Choice Scarf',
  ability: 'speed ability on',
};

/** How much each scenario counts next to `neutral` (1). */
export const SCENARIO_WEIGHT: Record<SpeedScenario, number> = {
  neutral: 1,
  'their-tailwind': 0.25,
  'our-tailwind': 0.25,
  'icy-wind': 0.25,
  scarf: 1, // × the share of its players running Scarf
  ability: 0.5,
};

/** Abilities that double Speed when their condition holds (weather / terrain / item used). */
const SPEED_ABILITY_FIELD: Record<string, CalcInput['field']> = {
  swiftswim: { weather: 'Rain' },
  chlorophyll: { weather: 'Sun' },
  sandrush: { weather: 'Sand' },
  slushrush: { weather: 'Snow' },
  surgesurfer: { terrain: 'Electric' },
};
const id = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export interface SpeedThreat {
  key: string;
  name: string;
  set: CalcMon;
  weight: number;
  /** Share (0–1) of its players holding Choice Scarf (adds a "with Choice Scarf" benchmark). */
  scarfShare?: number;
  /**
   * How much outspeeding it matters to your set (0–1, default 1; server worth.ts): its benchmarks count this
   * much of their weight, while the scores stay shares of the whole field (so outspeeding only what you
   * can't hurt scores low).
   */
  worth?: number;
}

export interface SpeedOptions {
  mon: CalcMon;
  threats: SpeedThreat[];
  /** Speed points it may use (0–32; also capped by what the rest of the spread leaves of 66). */
  budget: number;
  natures: (string | null)[];
  items: (string | null)[];
  /** Points faster (slower in Trick Room) that count as beating a benchmark. Default 1. */
  margin?: number;
  trickRoom?: boolean;
  /** Your speed ability on (Unburden after its item, Swift Swim in rain, …). */
  abilityOn?: boolean;
  /** A benchmark (a threat in a situation: their Tailwind, Choice Scarf…) counts only at this share of the threats'
   * weight or more: no Speed spent on rare targets (the Team Builder's "Ignore rare threats in spreads"). */
  minShare?: number;
  /** Keep the Speed points as they are (only the nature / item may change). */
  lockSpe?: boolean;
  /** Scenarios to include (default all). */
  scenarios?: SpeedScenario[];
  field?: CalcInput['field'];
  /**
   * Speed targets the player pinned (`speedTargetId`: a threat in a scenario): beating each counts above any share of
   * the field, whatever its weight or worth, so the plan reaches them first when it can.
   */
  pinned?: readonly string[];
}

/** A benchmark's id for pinning: its threat and scenario ("garchomp-mega-z|neutral"). */
export const speedTargetId = (b: { key: string; scenario: SpeedScenario }) => `${b.key}|${b.scenario}`;

export interface SpeedBenchmark {
  key: string;
  name: string;
  scenario: SpeedScenario;
  /** Their Speed in this scenario. */
  speed: number;
  weight: number;
  /** Your Speed now and with the best build, in this scenario. */
  before: number;
  after: number;
  beatBefore: boolean;
  beatAfter: boolean;
  /** The fewest Speed points that beat it with the best build's nature and item (null: can't). */
  needed: number | null;
  /** A target the player pinned. */
  pinned?: boolean;
  /**
   * The Speeds it could have in this situation with any build of its (its item and ability kept): no Speed points and a
   * Speed-lowering nature up to 32 points and a Speed-raising one. `speed` is its usual set's place in it.
   */
  range?: { min: number; max: number };
}

export interface SpeedPlan {
  nature: string | null;
  item: string | null;
  spe: number;
  /** Your plain Speed with it. */
  speed: number;
  /** 0–100: share of the benchmark weight it beats. */
  score: number;
  /** Pinned targets it beats (they rank before the score). */
  pins?: number;
}

export interface SpeedOptimizeResult {
  current: SpeedPlan;
  best: SpeedPlan;
  alternatives: SpeedPlan[];
  benchmarks: SpeedBenchmark[];
  budget: number;
  margin: number;
  notes: string[];
}

export function optimizeSpeed(o: SpeedOptions): SpeedOptimizeResult {
  const margin = Math.max(0, o.margin ?? 1);
  const sp0 = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0, ...(o.mon.sp ?? {}) } as StatTable;
  const others = sp0.hp + sp0.atk + sp0.def + sp0.spa + sp0.spd;
  const budget = Math.max(0, Math.min(o.budget, MAX_SP_PER_STAT, MAX_SP_TOTAL - others));
  const use = new Set<SpeedScenario>(o.scenarios ?? (Object.keys(SCENARIO_WEIGHT) as SpeedScenario[]));
  const notes: string[] = [];
  const base = o.field ?? {};
  const spe = (m: CalcMon, field: CalcInput['field'] = base) => {
    try {
      return effectiveStats(m, field).spe;
    } catch {
      return null;
    }
  };

  // Their speeds per scenario.
  type Range = { min: number; max: number };
  type Bench = { key: string; name: string; scenario: SpeedScenario; speed: number; weight: number; full: number; ours: (n: string | null, it: string | null, s: number) => number; pin: boolean; range?: Range };
  const benches: Bench[] = [];
  const ourField = (tailwind: boolean): CalcInput['field'] => {
    const ab = SPEED_ABILITY_FIELD[id(o.mon.ability)];
    return { ...base, ...(o.abilityOn && ab ? ab : {}), attackerSide: { ...base.attackerSide, tailwind } };
  };
  const ourCache = new Map<string, number>();
  const ours = (tailwind: boolean) => (nature: string | null, item: string | null, s: number) => {
    const k = `${tailwind}|${nature}|${item}|${s}`;
    let v = ourCache.get(k);
    if (v == null) {
      v = spe({ ...o.mon, nature, item, sp: { spe: s }, abilityOn: !!o.abilityOn }, ourField(tailwind)) ?? 0;
      ourCache.set(k, v);
    }
    return v;
  };
  // Our own speed ability's weather / terrain when it is on (Chlorophyll in our sun).
  const ourCondition = o.abilityOn ? SPEED_ABILITY_FIELD[id(o.mon.ability)] : undefined;
  const threatTotal = o.threats.reduce((a, t) => a + t.weight, 0) || 1;
  const pinned = new Set(o.pinned ?? []);
  for (const t of o.threats) {
    // A situation's Speed for a build of its: its own set, and the slowest and fastest builds (its range).
    const add = (scenario: SpeedScenario, at: (m: CalcMon) => number | null, w: number, mine = ours(false)) => {
      const speed = at(t.set);
      const pin = pinned.has(speedTargetId({ key: t.key, scenario }));
      if (speed == null || !(pin || (use.has(scenario) && w > 0 && (t.weight * w) / threatTotal >= (o.minShare ?? 0)))) return;
      const lo = at({ ...t.set, nature: 'Brave', sp: { spe: 0 } });
      const hi = at({ ...t.set, nature: 'Jolly', sp: { spe: MAX_SP_PER_STAT } });
      const range = lo != null && hi != null ? { min: Math.min(lo, speed), max: Math.max(hi, speed) } : undefined;
      benches.push({ key: t.key, name: t.name, scenario, speed, weight: t.weight * w * Math.max(0, Math.min(1, t.worth ?? 1)), full: t.weight * w, ours: mine, pin, range });
    };
    add('neutral', (m) => spe(m), SCENARIO_WEIGHT.neutral);
    if (!o.trickRoom) {
      add('their-tailwind', (m) => spe(m, { ...base, attackerSide: { tailwind: true } }), SCENARIO_WEIGHT['their-tailwind']);
      add('our-tailwind', (m) => spe(m), SCENARIO_WEIGHT['our-tailwind'], ours(true));
      add('icy-wind', (m) => spe({ ...m, boosts: { ...m.boosts, spe: (m.boosts?.spe ?? 0) - 1 } }), SCENARIO_WEIGHT['icy-wind']);
      if ((t.scarfShare ?? 0) > 0.05 && t.set.item !== 'Choice Scarf')
        add('scarf', (m) => spe({ ...m, item: 'Choice Scarf' }), SCENARIO_WEIGHT.scarf * t.scarfShare!);
      const ab = id(t.set.ability);
      if (ab === 'unburden') add('ability', (m) => spe({ ...m, abilityOn: true }), SCENARIO_WEIGHT.ability);
      // Its weather / terrain speed ability, unless our own is on in a different one (one weather at a time: their
      // Swift Swim can't be on in our sun; their Chlorophyll in our sun can).
      else if (SPEED_ABILITY_FIELD[ab] && !(ourCondition && JSON.stringify(ourCondition) !== JSON.stringify(SPEED_ABILITY_FIELD[ab])))
        add('ability', (m) => spe(m, { ...base, ...SPEED_ABILITY_FIELD[ab] }), SCENARIO_WEIGHT.ability);
    }
  }
  const total = benches.reduce((a, b) => a + b.full, 0) || 1;
  const beats = (b: Bench, mine: number) => (o.trickRoom ? mine <= b.speed - margin : mine >= b.speed + margin);
  /** 1 beaten, ½ an exact speed tie (a coin flip), else 0. */
  const credit = (b: Bench, mine: number) => (beats(b, mine) ? 1 : mine === b.speed ? 0.5 : 0);
  const evaluate = (nature: string | null, item: string | null, s: number) =>
    benches.reduce((a, b) => a + credit(b, b.ours(nature, item, s)) * b.weight, 0);
  const pinsBeaten = (nature: string | null, item: string | null, s: number) => benches.filter((b) => b.pin && beats(b, b.ours(nature, item, s))).length;
  const pct = (raw: number) => Math.round((1000 * raw) / total) / 10;

  const natures = [...new Set([o.mon.nature ?? null, ...o.natures])];
  const items = [...new Set([o.mon.item ?? null, ...o.items])];
  const plans: (SpeedPlan & { raw: number; pins: number })[] = [];
  for (const nature of natures)
    for (const item of items) {
      let best = { raw: -1, pins: -1, s: 0 };
      const curS = Math.min(sp0.spe, MAX_SP_PER_STAT);
      for (let s = o.lockSpe ? curS : 0; s <= (o.lockSpe ? curS : budget); s++) {
        const raw = evaluate(nature, item, s);
        const pins = pinsBeaten(nature, item, s);
        // Pinned targets first; then fewest points for the same benchmarks (Trick Room: also the slowest, so 0 wins ties anyway).
        if (pins > best.pins || (pins === best.pins && raw > best.raw + 1e-12)) best = { raw, pins, s };
      }
      plans.push({ nature, item, spe: best.s, raw: best.raw, pins: best.pins, score: pct(best.raw), speed: ours(false)(nature, item, best.s) });
    }
  plans.sort((a, b) => b.pins - a.pins || b.raw - a.raw || a.spe - b.spe || (o.trickRoom ? a.speed - b.speed : 0));
  const best = plans[0]!;
  const curSpe = Math.min(sp0.spe, MAX_SP_PER_STAT);
  const curRaw = evaluate(o.mon.nature ?? null, o.mon.item ?? null, curSpe);

  const benchmarks: SpeedBenchmark[] = benches.map((b) => {
    const before = b.ours(o.mon.nature ?? null, o.mon.item ?? null, curSpe);
    const after = b.ours(best.nature, best.item, best.spe);
    let needed: number | null = null;
    for (let s = 0; s <= MAX_SP_PER_STAT; s++)
      if (beats(b, b.ours(best.nature, best.item, o.trickRoom ? MAX_SP_PER_STAT - s : s))) {
        needed = o.trickRoom ? MAX_SP_PER_STAT - s : s;
        break;
      }
    return {
      key: b.key, name: b.name, scenario: b.scenario, speed: b.speed, weight: b.weight / total,
      before, after, beatBefore: beats(b, before), beatAfter: beats(b, after), needed, ...(b.pin ? { pinned: true } : {}),
      ...(b.range ? { range: b.range } : {}),
    };
  });
  benchmarks.sort((a, b) => b.weight - a.weight);
  if (budget < o.budget) notes.push(`Only ${budget} Speed points were free (32 per stat, 66 in all).`);
  const strip = ({ raw: _raw, ...p }: SpeedPlan & { raw: number }): SpeedPlan => p;
  const curPins = pinsBeaten(o.mon.nature ?? null, o.mon.item ?? null, curSpe);
  return {
    current: { nature: o.mon.nature ?? null, item: o.mon.item ?? null, spe: curSpe, speed: ours(false)(o.mon.nature ?? null, o.mon.item ?? null, curSpe), score: pct(curRaw), pins: curPins },
    best: strip(best),
    alternatives: plans.slice(1, 6).map(strip),
    benchmarks,
    budget,
    margin,
    notes,
  };
}
