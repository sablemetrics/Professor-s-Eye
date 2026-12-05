import type { PokemonType, StatKey, StatTable } from '../types';
import { autoField, calculateDamage, effectiveStats, monTypes, withAbilityField, type CalcInput, type CalcMon } from './damage';
import { RESIST_BERRIES } from './itemEffects';
import { moveStages } from './moveTags';
import { NATURES, natureMultiplier, type BattleStat } from './natures';
import { MAX_SP_PER_STAT, MAX_SP_TOTAL } from './stats';
import { typeEffectiveness } from './typeChart';

/**
 * Optimize Defenses / Optimize Offenses (Tools): the stat points, nature and held item (and, for
 * offense, the attacking moves) that do best into a weighted list of meta threats.
 *
 * **Hits to KO, not raw damage.** Every threat interaction is scored by how many hits it takes, with
 * the exact roll distribution (16 rolls per hit, convolved over up to 4 hits):
 *
 *   defense  Σₙ ⅛ⁿ⁻¹ · P(you survive n hits of the threat's strongest move)   (n = 1…4)
 *   offense  Σₙ ½ⁿ · P(your best move KOs the threat within n hits)
 *
 * So on defense, surviving the first hit comes first (an OHKO turned into a 2HKO is worth eight 2HKOs
 * turned into 3HKOs: general survivability before more bulk in one area); on offense an OHKO is worth
 * twice a 2HKO, a 2HKO twice a 3HKO; and shaving damage that doesn't change the hit count is worth nothing; a 56% chance to
 * OHKO counts as 56% of the way. That is what finds the breakpoints ("4 more Def and Garchomp's
 * Earthquake is a 3HKO").
 *
 * **Exact search.** Damage rolls depend on the defensive (or attacking) stat, the nature's multiplier
 * on it and the item, not on HP, so they're computed once per stat value with the real engine
 * (abilities, items, field, spread moves, multi-hit moves), and every HP / stat split within the
 * budget is then scored from those tables: no sampling, no greedy steps. Single-use effects count
 * once: a resist berry, Multiscale and Shadow Shield halve only the first hit (the later hits are
 * computed without them), a Focus Sash / Sturdy at full HP survives the first hit, each Overheat /
 * Draco Meteor hits at the Sp. Atk the earlier ones left, and accuracy counts (a miss is a hit that
 * didn't happen).
 *
 * **Intimidate.** A threat that lowers your Attack (offense: `intimidated` on its copy; the server splits
 * each Intimidate threat into without / with it, weighted by how often it lands) is scored at the stages
 * Intimidate leaves you at: −1, or nothing with Clear Body / Hyper Cutter / Inner Focus / Own Tempo /
 * Oblivious / Scrappy / Mirror Armor / a White Herb (it undoes the drop), +1 with Defiant / Guard Dog /
 * Contrary, −2 with Simple, and +2 Sp. Atk with Competitive (`intimidateStages`). So a spread, nature or
 * item that still reaches a KO after Intimidate counts for it. Defense: the server gives the copy of a
 * threat your own Intimidate hits its stages.
 *
 * **Abilities.** Each exchange is computed with both sets' abilities (Multiscale, Thick Fat, Fluffy, Filter,
 * Ice Scales, Mega Sol, the Ruin abilities, … in the engine) and the weather / terrain their own abilities
 * set (withAbilityField: a Water attack into Mega Charizard Y is halved by its Drought; Rillaboom's Grassy
 * Surge boosts its Grass attacks and halves Earthquake into it), unless the field is given.
 *
 * ponytail: one attacker at a time, no crits, boosts, recovery or residual damage; their
 * build is their most common set. Upgrade path: a second set per threat (bulky vs offensive) and
 * pairwise (doubled-up) damage.
 */

/** A damaging move the optimizer knows how to use: its type, side and hit range. */
export interface OptMove {
  name: string;
  type: string;
  category: 'physical' | 'special';
  hits?: { minHits: number; maxHits: number };
  /** Chance to hit (0–1); omitted = never misses. */
  accuracy?: number;
  /** A move whose power grows in battle, at the state to count it in: Last Respects (fainted allies), Rage Fist (hits taken). */
  scaling?: { faintedAllies?: number; hitsTaken?: number };
}

/** One meta threat: its build, its damaging moves, and how much it matters (any positive scale). */
export interface OptThreat {
  key: string;
  name: string;
  set: CalcMon;
  types: string[];
  moves: OptMove[];
  weight: number;
  /** Offense: this copy of the threat has used Intimidate on you (your Attack at `intimidateStages`). */
  intimidated?: boolean;
}

const sid = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const INTIMIDATE_IMMUNE = new Set(['clearbody', 'whitesmoke', 'fullmetalbody', 'hypercutter', 'innerfocus', 'owntempo', 'oblivious', 'scrappy', 'mirrorarmor']);

/** The stage changes Intimidate leaves on a Pokémon with this ability and item (see the file comment). */
export function intimidateStages(ability: string | null | undefined, item: string | null | undefined): CalcMon['boosts'] {
  const a = sid(ability);
  if (INTIMIDATE_IMMUNE.has(a) || sid(item) === 'clearamulet') return {};
  if (a === 'guarddog' || a === 'contrary') return { atk: 1 };
  if (a === 'defiant') return { atk: 1 }; // −1, then +2
  if (sid(item) === 'whiteherb') return a === 'competitive' ? { spa: 2 } : {}; // the herb undoes the drop
  if (a === 'competitive') return { atk: -1, spa: 2 };
  if (a === 'simple') return { atk: -2 };
  return { atk: -1 };
}

export interface SpreadPlan {
  nature: string | null;
  item: string | null;
  sp: StatTable;
  /** Offense: the attacking moves chosen (fixed ones first). */
  moves?: string[];
  /** 0–100: the weighted share of the best possible result against these threats (defense: the
   * breakpoints it guarantees, every roll; offense: hits to KO with their chances). */
  score: number;
  /** Defense: the same with roll chances counted (a 6% chance to be OHKO'd counts as 94% safe). */
  rollScore?: number;
  /** Stat points this plan places in the optimized stats, and how many of the budget it leaves. */
  spent: number;
  leftover: number;
}

export interface OptRow {
  key: string;
  name: string;
  /** This threat's share of the total weight (0–1). */
  share: number;
  /** Defense: their strongest move into you; offense: your best move into them. */
  moveBefore: string;
  moveAfter: string;
  before: string;
  after: string;
  /** Tier value (higher is better for you), to colour improvements. */
  valueBefore: number;
  valueAfter: number;
}

export interface OptBreakpoint {
  key: string;
  name: string;
  move: string;
  stat: StatKey;
  /** Extra points in `stat` (on top of the best plan) that change the hit count. */
  points: number;
  from: string;
  to: string;
}

export interface SpreadOptimizeResult {
  mode: 'defense' | 'offense';
  current: SpreadPlan;
  best: SpreadPlan;
  /** The best plan with each other item / nature tried (best first). */
  alternatives: SpreadPlan[];
  rows: OptRow[];
  breakpoints: OptBreakpoint[];
  budget: number;
  notes: string[];
}

export interface SpreadOptimizeOptions {
  /** Your Pokémon as built now (its `sp` are the current points). */
  mon: CalcMon;
  /** Points the optimizer may place in its stats (HP/Def/SpD for defense, Atk/SpA for offense). */
  budget: number;
  /** Candidate natures and items; the current ones are always tried. */
  natures: (string | null)[];
  items: (string | null)[];
  threats: OptThreat[];
  field?: CalcInput['field'];
  /** Your teammates whose abilities set the weather / terrain (Drought, Grassy Surge…): every exchange is in it (the slowest setter wins). */
  fieldSetters?: readonly CalcMon[];
  /** Defense: which defensive stats it may change (default both); an unchecked one stays as it is. */
  stats?: { def?: boolean; spd?: boolean };
  /** Defense: among spreads that hit the same breakpoints with the same points, the most HP; spare points go to HP. */
  favorHp?: boolean;
  /**
   * The chance (0–1, rolls only, accuracy aside) from which a hit count is worth aiming for. Offense: a
   * KO in n hits counts only when its chance is at least this (0.9: an 8.8% chance to OHKO is ignored
   * and the points go to a 90% 2HKO, else a 90% 3HKO, …); unset = every chance counts in proportion.
   * Defense: surviving n hits counts when the chance to survive is at least this (default 1: guaranteed).
   */
  chance?: number;
}

export interface OffenseOptions extends SpreadOptimizeOptions {
  /** Damaging moves to choose from (your moves plus suggestions). */
  moves: OptMove[];
  /** Moves that must stay (your current ones, unless suggestions are allowed to replace them). */
  fixed: string[];
  /** How many attacking moves to end up with. */
  slots: number;
  /** Your attacking moves now, for the before / after comparison (default: `fixed`). */
  current?: string[];
}

const MAX_HITS = 4;
const W = [0.5, 0.25, 0.125, 0.0625];
const BEST = W.reduce((a, b) => a + b, 0);
/**
 * Defense counts survival first: living through one hit of a threat is worth 8× living through a second,
 * that 8× a third, and so on (offense keeps ½ⁿ). So points go to turning OHKOs into 2HKOs across the
 * weighted threats before any are spent on taking a 2HKO to a 3HKO (unless that threat weighs 8× more).
 */
const WD = [1, 1 / 8, 1 / 64, 1 / 512];
const BEST_D = WD.reduce((a, b) => a + b, 0);
/** Special moves that hit the target's Defense. */
const HITS_DEF = new Set(['Psyshock', 'Psystrike', 'Secret Sword']);
/** A resist berry → the type it halves. */
export const BERRY_TYPE: Record<string, string> = {
  'Occa Berry': 'Fire', 'Passho Berry': 'Water', 'Wacan Berry': 'Electric', 'Rindo Berry': 'Grass',
  'Yache Berry': 'Ice', 'Chople Berry': 'Fighting', 'Kebia Berry': 'Poison', 'Shuca Berry': 'Ground',
  'Coba Berry': 'Flying', 'Payapa Berry': 'Psychic', 'Tanga Berry': 'Bug', 'Charti Berry': 'Rock',
  'Kasib Berry': 'Ghost', 'Haban Berry': 'Dragon', 'Colbur Berry': 'Dark', 'Babiri Berry': 'Steel',
  'Roseli Berry': 'Fairy', 'Chilan Berry': 'Normal',
};
/** type → its damage-boosting held item. */
export const TYPE_ITEM: Record<string, string> = {
  Normal: 'Silk Scarf', Fire: 'Charcoal', Water: 'Mystic Water', Grass: 'Miracle Seed', Electric: 'Magnet',
  Ice: 'Never-Melt Ice', Fighting: 'Black Belt', Poison: 'Poison Barb', Ground: 'Soft Sand', Flying: 'Sharp Beak',
  Psychic: 'Twisted Spoon', Bug: 'Silver Powder', Rock: 'Hard Stone', Ghost: 'Spell Tag', Dragon: 'Dragon Fang',
  Dark: 'Black Glasses', Steel: 'Metal Coat', Fairy: 'Fairy Feather',
};
const NO_FIRST_HIT = new Set(['multiscale', 'shadowshield']);
/**
 * Offense: a spread move (Earthquake, Heat Wave, Rock Slide) hits both foes (for 0.75× each, which the
 * engine applies in doubles). Into each threat it's worth its own hits-to-KO value plus this share of
 * what it does to the second foe, taken as the usage-weighted average over the meta's threats at the
 * same Atk / SpA, nature and item. Half, because your partner was going to hit that foe too.
 */
export const SPREAD_PARTNER = 0.5;

// ── Roll distributions ───────────────────────────────────────────────────────

/** Sums of n hits (n = 1…4): sorted distinct values with P(sum ≥ value). */
interface Dist {
  values: Float64Array[];
  tail: Float64Array[];
  /** A Focus Sash / Sturdy at full HP: the first hit can't KO. */
  holds: boolean;
  /** The defender's end-of-turn HP change (endOfTurn), as shares of its max HP. */
  eot?: EndOfTurn;
}

/** What the field does to a Pokémon at the end of each turn, as shares of its max HP. */
export interface EndOfTurn {
  /** Lost each turn (sand chip; Dry Skin / Solar Power in sun). It lands at the end of the KO turn too. */
  chip: number;
  /** Regained each turn it survives (Grassy Terrain; Rain Dish, Dry Skin in rain; Ice Body in snow). */
  heal: number;
  /** What causes them ("sand chip", "Grassy Terrain healing"). */
  why: string[];
  /** The healing ones among `why`: they land after a turn's hits, so they never change a one-hit KO. */
  healWhy?: string[];
}

const SAND_PROOF = new Set(['sandveil', 'sandrush', 'sandforce', 'overcoat', 'magicguard']);

/**
 * End-of-turn effects on `mon` in this field (already resolved: the weather / terrain the abilities set):
 *   sand      1/16 lost unless Rock / Ground / Steel, Sand Veil / Sand Rush / Sand Force / Overcoat / Magic
 *             Guard or Safety Goggles (Tyranitar's Sand Stream turns a near-miss into an OHKO);
 *   Grassy    1/16 regained if grounded (not Flying, Levitate or an Air Balloon): a near-miss 2HKO fails;
 *   abilities Rain Dish 1/16 and Dry Skin 1/8 in rain, Ice Body 1/16 in snow; Dry Skin and Solar Power lose
 *             1/8 in sun.
 * Cloud Nine / Air Lock (`suppress`: a Pokémon on the field has it) turn the weather's effects off.
 */
export function endOfTurn(mon: CalcMon, field: CalcInput['field'] | undefined, suppress = false): EndOfTurn {
  const a = id(mon.ability);
  const item = id(mon.item);
  const weather = suppress ? null : field?.weather ?? null;
  const types = monTypes(mon);
  const out: EndOfTurn = { chip: 0, heal: 0, why: [], healWhy: [] };
  const healed = (w: string) => {
    out.why.push(w);
    out.healWhy!.push(w);
  };
  if (a !== 'magicguard') {
    if (weather === 'Sand' && item !== 'safetygoggles' && !SAND_PROOF.has(a) && !types.some((t) => t === 'Rock' || t === 'Ground' || t === 'Steel')) {
      out.chip += 1 / 16;
      out.why.push('sand chip');
    } else if (weather === 'Sun' && (a === 'dryskin' || a === 'solarpower')) {
      out.chip += 1 / 8;
      out.why.push(`${mon.ability} in sun`);
    }
  }
  if (weather === 'Rain' && (a === 'raindish' || a === 'dryskin')) {
    out.heal += a === 'dryskin' ? 1 / 8 : 1 / 16;
    healed(`${mon.ability} in rain`);
  }
  if (weather === 'Snow' && a === 'icebody') {
    out.heal += 1 / 16;
    healed('Ice Body in snow');
  }
  if (field?.terrain === 'Grassy' && !types.includes('Flying') && a !== 'levitate' && item !== 'airballoon') {
    out.heal += 1 / 16;
    healed('Grassy Terrain healing');
  }
  return out;
}

/** The end-of-turn effects for the defender of this calc (its field as the engine resolves it, plus `after`). */
function eotFor(input: CalcInput, after?: { weather?: 'Sand'; terrain?: 'Grassy' }): EndOfTurn {
  const f = { ...withAbilityField(input).field, ...(after ?? {}) };
  const suppress = [input.attacker.ability, input.defender.ability, ...(input.fieldSetters ?? []).map((m) => m.ability)].some((x) => ['cloudnine', 'airlock'].includes(id(x)));
  const e = endOfTurn(input.defender, f, suppress);
  // Chip counts only from a weather the attacker's side sets (or one the user picked for the calc): an
  // attacker gets no credit for the target's own sand (CalcInput.settersSide). Healing always counts.
  const own = autoField([input.attacker, ...(input.settersSide === 'defender' ? [] : (input.fieldSetters ?? []))]).weather;
  if (e.chip && input.field?.weather === undefined && (!own || own !== f.weather)) {
    return { chip: 0, heal: e.heal, why: e.why.filter((w) => w !== 'sand chip' && !w.endsWith(' in sun')), healWhy: e.healWhy };
  }
  return e;
}

/**
 * The damage distributions by their rolls: the spread search asks for the same few thousand over and over (a tenth
 * of an Auto Finish's time, 2026-11-28). Values and tails are shared read-only; `holds` and `eot` are added per call.
 */
const DIST_CACHE_MAX = 50_000;
const distCache = new Map<string, Pick<Dist, 'values' | 'tail'>>();

/** `perHit[k]`: the rolls of hit k + 1 (the last entry repeats for later hits). */
function dist(perHit: number[][], holds: boolean, eot?: EndOfTurn): Dist {
  const key = perHit.map((r) => r.join(',')).join(';');
  let d = distCache.get(key);
  if (!d) {
    d = distOf(perHit);
    if (distCache.size >= DIST_CACHE_MAX) distCache.clear();
    distCache.set(key, d);
  }
  return { values: d.values, tail: d.tail, holds, ...(eot && (eot.chip || eot.heal) ? { eot } : {}) };
}

function distOf(perHit: number[][]): Pick<Dist, 'values' | 'tail'> {
  let cur = new Map<number, number>([[0, 1]]);
  const values: Float64Array[] = [];
  const tail: Float64Array[] = [];
  for (let n = 1; n <= MAX_HITS; n++) {
    const rolls = perHit[Math.min(n - 1, perHit.length - 1)]!;
    const p = 1 / rolls.length;
    const next = new Map<number, number>();
    for (const [s, q] of cur) for (const r of rolls) next.set(s + r, (next.get(s + r) ?? 0) + q * p);
    cur = next;
    const keys = [...cur.keys()].sort((a, b) => a - b);
    const t = new Float64Array(keys.length);
    let acc = 0;
    for (let i = keys.length - 1; i >= 0; i--) t[i] = acc += cur.get(keys[i]!)!;
    values.push(Float64Array.from(keys));
    tail.push(t);
  }
  return { values, tail };
}

/**
 * HP the defender's item gives back before hit n + 1 (n hits taken): Sitrus Berry a quarter once (it
 * eats it after a hit leaves it at half or less, so any KO that takes 2+ hits has to get through it;
 * ponytail: a single hit from over half straight to 0 skips it, rare at these hit counts), Leftovers a
 * sixteenth each turn.
 */
export function healing(item: string | null | undefined, maxHp: number): (n: number) => number {
  if (item === 'Sitrus Berry') return (n) => (n >= 1 ? Math.floor(maxHp / 4) : 0);
  if (item === 'Leftovers') return (n) => n * Math.floor(maxHp / 16);
  return () => 0;
}

/**
 * P(KO within n turns, one hit a turn) at this HP, n = 1…4: the hits, less what the item gives back
 * (`heal`), with the field's end of turn (d.eot, shares of `maxHp`): chip after every turn including the
 * KO turn (a hit that leaves it within the sand chip is a KO that turn), healing after each turn it lives.
 */
function koChances(d: Dist, hp: number, heal: (n: number) => number = () => 0, maxHp = hp): number[] {
  const out: number[] = [];
  const chip = d.eot?.chip ? Math.max(1, Math.floor(maxHp * d.eot.chip)) : 0;
  const regen = d.eot?.heal ? Math.max(1, Math.floor(maxHp * d.eot.heal)) : 0;
  for (let n = 0; n < MAX_HITS; n++) {
    if (n === 0 && d.holds) {
      out.push(0);
      continue;
    }
    const need = hp + heal(n) + n * regen - (n + 1) * chip;
    const v = d.values[n]!;
    let lo = 0;
    let hi = v.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (v[mid]! >= need) hi = mid;
      else lo = mid + 1;
    }
    out.push(lo < v.length ? Math.min(1, d.tail[n]![lo]!) : 0);
  }
  return out;
}

/**
 * KO chances counting misses: within n attempts, P = Σₖ C(n,k)·accᵏ·(1−acc)ⁿ⁻ᵏ · P(KO within k hits).
 * ponytail: one accuracy roll per use (a multi-hit move's per-hit checks aren't modelled here).
 */
export function withAccuracy(ko: number[], acc = 1): number[] {
  if (acc >= 1) return ko;
  const choose = (n: number, k: number) => {
    let c = 1;
    for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
    return c;
  };
  return ko.map((_, i) => {
    const n = i + 1;
    let p = 0;
    for (let k = 1; k <= n; k++) p += choose(n, k) * acc ** k * (1 - acc) ** (n - k) * ko[k - 1]!;
    return p;
  });
}

/**
 * A move's accuracy with the attacker's own weather: Hurricane and Thunder hit 50% in sun and always in
 * rain (Drought / Drizzle set it on entry). ponytail: weather from the partner or the field isn't known.
 */
function accuracyOf(m: OptMove, attacker: CalcMon, field?: CalcInput['field']): number | undefined {
  if (m.name !== 'Hurricane' && m.name !== 'Thunder') return m.accuracy;
  const ab = id(attacker.ability);
  const weather = field?.weather ?? (['drought', 'desolateland', 'orichalcumpulse'].includes(ab) ? 'Sun' : ['drizzle', 'primordialsea'].includes(ab) ? 'Rain' : null);
  return weather === 'Sun' ? 0.5 : weather === 'Rain' ? 1 : m.accuracy;
}

/** Guaranteed breakpoints: WD[n] for each n it survives with every roll (accuracy aside). */
const breakpointValue = (ko: number[], q = 1) => ko.reduce((a, p, i) => a + (1 - p >= q - 1e-9 ? WD[i]! : 0), 0);
const surviveValue = (ko: number[]) => ko.reduce((a, p, i) => a + WD[i]! * (1 - p), 0);
const koValue = (ko: number[]) => ko.reduce((a, p, i) => a + W[i]! * p, 0);

/** "guaranteed 2HKO", "37.5% chance to OHKO", "5+ hits". */
export function koText(ko: number[], target?: number): string {
  const label = (n: number) => (n === 0 ? 'OHKO' : `${n + 1}HKO`);
  const pctOf = (p: number) => `${Math.round(p * 1000) / 10}%`;
  for (let n = 0; n < ko.length; n++) {
    const p = ko[n]!;
    if (p > 1e-9) {
      const first = p >= 1 - 1e-9 ? `guaranteed ${label(n)}` : `${pctOf(p)} chance to ${label(n)}`;
      if (target == null || p >= target - 1e-9) return first;
      // Below the target chance: also the first hit count that reaches it (what the search aims for).
      for (let k = n + 1; k < ko.length; k++)
        if (ko[k]! >= target - 1e-9) return `${first}, ${ko[k]! >= 1 - 1e-9 ? 'guaranteed' : pctOf(ko[k]!)} ${label(k)}`;
      return first;
    }
  }
  return `${MAX_HITS + 1}+ hits`;
}

const ZERO: StatTable = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const spOf = (m: CalcMon): StatTable => ({ ...ZERO, ...(m.sp ?? {}) }) as StatTable;
const id = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const uniq = <T,>(xs: T[]) => [...new Set(xs)];

function rolls(input: CalcInput): { rolls: number[]; type: string; category: string; maxHp: number; spread: boolean } | null {
  try {
    // The weather / terrain the two Pokémon's own abilities set (Drought, Grassy Surge…), unless the field says.
    const r = calculateDamage(withAbilityField(input));
    return { rolls: r.rolls, type: r.move.type, category: r.move.category.toLowerCase(), maxHp: r.defender.maxHp, spread: r.move.isSpread };
  } catch {
    return null; // a move or species the engine doesn't know
  }
}

type Stages = Partial<Record<BattleStat, number>>;

/**
 * Stat stages a damaging move changes every time it is used, after the hit: on its user (`self`) and on
 * what it hits (`target`, the guaranteed ones). A second use is a different hit: Superpower at −1 Attack,
 * Draco Meteor at −2 Sp. Atk. Only a switch out (or a White Herb, once) resets the user's drops. From the move
 * data (the live move facts, moveTags.moveStages: the sure changes of every attack). A function: the facts
 * reload when moves are imported.
 */
export const MOVE_STAGES = moveStages;

/** What a defender's ability does to its own stages each time it is hit (Stamina: +1 Defense). */
function onHitStages(ability: string | null | undefined, category: string, type: string): Stages | null {
  const a = id(ability);
  if (a === 'stamina') return { def: 1 };
  if (a === 'weakarmor' && category === 'physical') return { def: -1, spe: 2 };
  if (a === 'watercompaction' && type === 'Water') return { def: 2 };
  return null;
}

/** Does this attack hit differently the second time (its own stage changes, or the defender's ability)? */
export const hitsChange = (move: string, defenderAbility: string | null | undefined): boolean =>
  !!moveStages(move) || ['stamina', 'weakarmor', 'watercompaction', ...Object.keys(ON_HIT_FIELD)].includes(id(defenderAbility));

/** Abilities that change the field when their Pokémon is hit: the hits after the first land in it. */
const ON_HIT_FIELD: Record<string, { weather?: 'Sand'; terrain?: 'Grassy' }> = { sandspit: { weather: 'Sand' }, seedsower: { terrain: 'Grassy' } };

/** The stages lowered on the user per use of a move (0 for most): what it costs to keep attacking with it. */
export function selfDropStages(move: string, ability?: string | null): number {
  const sign = id(ability) === 'contrary' ? -1 : 1; // Contrary: the drops are raises
  return Object.values(moveStages(move)?.self ?? {}).reduce((a, v) => a + (sign * v < 0 ? -sign * v : 0), 0);
}

const addStages = (base: Stages | undefined, change: Stages | null | undefined, times: number): Stages | undefined => {
  if (!change || !times) return base;
  const out: Stages = { ...base };
  for (const [k, v] of Object.entries(change) as [BattleStat, number][]) out[k] = Math.max(-6, Math.min(6, (out[k] ?? 0) + v * times));
  return out;
};

/**
 * The rolls of each hit of one attack (up to 4): later hits without a resist berry (eaten), below full
 * HP (Multiscale / Shadow Shield gone), after the user's own stage changes (Superpower −1 Attack per use;
 * a White Herb undoes the first use's drops) and the defender's (Stamina +1 Defense per hit, a move that
 * lowers its target's stat), and in the field the first hit made (Sand Spit's sand, Seed Sower's terrain).
 */
function hitRolls(input: CalcInput): { perHit: number[][]; first: number[]; type: string; maxHp: number; eot: EndOfTurn } | null {
  const a = rolls(input);
  if (!a) return null;
  const item = input.defender.item ?? '';
  const ability = id(input.defender.ability);
  // Its end of turn in the field (Sand Spit's sand / Seed Sower's terrain from the first hit on).
  const eot = eotFor(input, ON_HIT_FIELD[ability]);
  const stages = moveStages(input.move.name);
  const onHit = onHitStages(input.defender.ability, a.category, a.type);
  // Sand Spit / Seed Sower: once hit, the field is sand / Grassy Terrain for the hits after.
  const fieldHit = ON_HIT_FIELD[ability];
  const sequence = !!(stages?.self || stages?.target || onHit || fieldHit);
  const later = RESIST_BERRIES.has(item) || NO_FIRST_HIT.has(ability);
  if (!later && !sequence) return { perHit: [a.rolls], first: a.rolls, type: a.type, maxHp: a.maxHp, eot };
  const defender = later
    ? { ...input.defender, item: RESIST_BERRIES.has(item) ? null : input.defender.item, hpPercent: NO_FIRST_HIT.has(ability) ? 99 : input.defender.hpPercent }
    : input.defender;
  // Contrary turns its own stage changes around (Mega Staraptor's Close Combat raises Defense and Sp. Def).
  const contrary = id(input.attacker.ability) === 'contrary';
  const own = stages?.self && contrary ? (Object.fromEntries(Object.entries(stages.self).map(([k, v]) => [k, -v])) as Stages) : stages?.self;
  const herb = input.attacker.item === 'White Herb' && !contrary;
  const perHit = [a.rolls];
  for (let k = 1; k < (sequence ? MAX_HITS : 2); k++) {
    // Before hit k + 1 the move has been used k times (a White Herb undid the first use's drops).
    const attacker = { ...input.attacker, boosts: addStages(input.attacker.boosts, own, herb ? k - 1 : k) };
    const hit = { ...defender, boosts: addStages(addStages(defender.boosts, stages?.target, k), onHit, k) };
    const field = fieldHit ? { ...input.field, ...fieldHit } : input.field;
    perHit.push(rolls({ ...input, attacker, defender: hit, field })?.rolls ?? a.rolls);
  }
  return { perHit, first: a.rolls, type: a.type, maxHp: a.maxHp, eot };
}

/**
 * One attack as a sequence of hits (for the team tools, server counters.ts): the chance it has knocked
 * its target out within n uses (n = 1…4), with every hit after the first as it would really land, and
 * each hit's damage range in % of the target's HP.
 */
export function koSequence(input: CalcInput): { ko: number[]; text: string; hits: [number, number][]; endOfTurn: string[] } | null {
  const h = hitRolls(input);
  if (!h || Math.max(...h.first) <= 0) return null;
  const hp = Math.max(1, Math.floor((h.maxHp * (input.defender.hpPercent ?? 100)) / 100));
  const holds = holdsFirst(input.defender, input.attacker);
  const ko = koChances(dist(h.perHit, holds, h.eot), hp, healing(input.defender.item, h.maxHp), h.maxHp);
  const pct = (x: number) => Math.round((x / h.maxHp) * 1000) / 10;
  // Only the end-of-turn effects that touch the KO it reports: healing lands after the turn's hits, so it
  // never matters for a one-hit KO; chip (sand) only when it is what finishes the target that turn.
  let reasons = h.eot.why;
  if (ko[0]! > 1e-9) {
    const heals = new Set(h.eot.healWhy ?? []);
    const plain = koChances(dist(h.perHit, holds), hp, healing(input.defender.item, h.maxHp), h.maxHp);
    reasons = plain[0]! < ko[0]! - 1e-9 ? reasons.filter((w) => !heals.has(w)) : [];
  }
  const why = reasons.length ? ` (with ${reasons.join(', ')})` : '';
  return { ko, text: `${koText(ko)}${why}`, hits: h.perHit.map((r) => [pct(Math.min(...r)), pct(Math.max(...r))]), endOfTurn: reasons };
}

/** Does the field's end of turn (sand chip, Grassy Terrain healing…) touch this matchup's defender? */
export const hasEndOfTurn = (input: CalcInput): boolean => {
  const e = eotFor(input, ON_HIT_FIELD[id(input.defender.ability)]);
  return e.chip > 0 || e.heal > 0;
};

const holdsFirst = (defender: CalcMon, attacker: CalcMon) =>
  (defender.hpPercent ?? 100) >= 100 &&
  (defender.item === 'Focus Sash' ||
    (id(defender.ability) === 'sturdy' && !['moldbreaker', 'teravolt', 'turboblaze'].includes(id(attacker.ability))));

// ── Natures ──────────────────────────────────────────────────────────────────

/**
 * Candidate natures: the current one, plus every nature that raises one of `raise`, leaves each stat in
 * `keep` at least where the current nature has it (a Jolly Pokémon keeps its Speed boost, so its speed
 * tier doesn't change) and doesn't lower any stat in `noMinus` (the attacking stats it uses).
 */
export function candidateNatures(
  current: string | null,
  raise: StatKey[],
  keep: StatKey[],
  noMinus: StatKey[] = [],
): (string | null)[] {
  const ok = (name: string) =>
    keep.every((k) => natureMultiplier(name, k) >= natureMultiplier(current, k)) &&
    noMinus.every((k) => natureMultiplier(name, k) >= 1);
  const out: (string | null)[] = [current];
  for (const [name, eff] of Object.entries(NATURES)) if (eff && raise.includes(eff[0]) && ok(name)) out.push(name);
  if (!out.some((n) => n && NATURES[n] === null) && ok('Serious')) out.push('Serious');
  return uniq(out);
}

// ── Defense ──────────────────────────────────────────────────────────────────

interface DefMove {
  t: number;
  move: OptMove;
  stat: 'def' | 'spd';
  /** Effective type (after the attacker's ability), for resist berries. */
  type: string;
  special: boolean;
  acc: number | undefined;
}

/**
 * The HP / Def / SpD points, nature and item that make the meta's threats need the most hits to KO
 * you, within `budget` points (the rest of your spread stays as it is).
 */
export function optimizeDefenses(o: SpreadOptimizeOptions): SpreadOptimizeResult {
  const sp0 = spOf(o.mon);
  const useDef = o.stats?.def !== false;
  const useSpd = o.stats?.spd !== false;
  const others = sp0.atk + sp0.spa + sp0.spe + (useDef ? 0 : sp0.def) + (useSpd ? 0 : sp0.spd);
  const budget = Math.max(0, Math.min(o.budget, MAX_SP_TOTAL - others));
  const hp0 = effectiveStats({ ...o.mon, sp: { ...sp0, hp: 0 } }, o.field).hp;
  const total = o.threats.reduce((a, t) => a + t.weight, 0) || 1;
  const notes: string[] = [];
  const chance = Math.min(1, Math.max(1e-4, o.chance ?? 1));
  if (chance < 1) notes.push(`Surviving a hit count counts from a ${Math.round(chance * 10000) / 100}% chance to survive it.`);

  // Their damaging moves into you (immune ones dropped).
  const moves: DefMove[] = [];
  o.threats.forEach((t, ti) => {
    for (const mv of t.moves) {
      const base = rolls({ attacker: t.set, defender: o.mon, move: { name: mv.name, ...mv.hits, ...mv.scaling }, field: o.field, fieldSetters: o.fieldSetters, settersSide: 'defender' });
      if (!base || Math.max(...base.rolls) === 0) continue;
      const special = mv.category === 'special';
      moves.push({ t: ti, move: mv, special, type: base.type, stat: special && !HITS_DEF.has(mv.name) ? 'spd' : 'def', acc: accuracyOf(mv, t.set, o.field) });
    }
  });

  const itemKey = (item: string | null, m: DefMove) => {
    if (!item) return '';
    if (BERRY_TYPE[item]) return BERRY_TYPE[item] === m.type ? item : '';
    if (item === 'Assault Vest') return m.special ? item : '';
    return item;
  };
  const cache = new Map<string, Dist | null>();
  const distFor = (m: DefMove, statSp: number, nature: string | null, item: string | null): Dist | null => {
    const ik = itemKey(item, m);
    const key = `${moves.indexOf(m)}|${statSp}|${natureMultiplier(nature, m.stat)}|${ik}`;
    if (cache.has(key)) return cache.get(key)!;
    const t = o.threats[m.t]!;
    // Only the stat this move reads (damage doesn't depend on HP or the rest; the engine checks the 66 total).
    const defender: CalcMon = { ...o.mon, nature, item: ik || null, sp: { [m.stat]: statSp } };
    const h = hitRolls({ attacker: t.set, defender, move: { name: m.move.name, ...m.move.hits, ...m.move.scaling }, field: o.field, fieldSetters: o.fieldSetters, settersSide: 'defender' });
    const d = h ? dist(h.perHit, holdsFirst(defender, t.set), h.eot) : null;
    cache.set(key, d);
    return d;
  };

  /** Per threat: min over its physical moves [defSp][hpSp] and its special moves [spdSp][hpSp]. */
  const tables = (nature: string | null, item: string | null) => {
    const N = MAX_SP_PER_STAT + 1;
    type T = Float64Array | null;
    const out = o.threats.map(() => ({ phys: null as T, spec: null as T, physT: null as T, specT: null as T }));
    for (const m of moves) {
      const tab = new Float64Array(N * N);
      const tier = new Float64Array(N * N);
      for (let s = 0; s < N; s++) {
        const d = distFor(m, s, nature, item);
        for (let h = 0; h < N; h++) {
          const ko = d ? koChances(d, hp0 + h, healing(item, hp0 + h)) : null;
          tab[s * N + h] = ko ? surviveValue(withAccuracy(ko, m.acc)) : BEST_D;
          tier[s * N + h] = ko ? breakpointValue(ko, chance) : BEST_D;
        }
      }
      const slot = out[m.t]!;
      const [k, kt] = m.stat === 'def' ? (['phys', 'physT'] as const) : (['spec', 'specT'] as const);
      for (const [key, t] of [[k, tab], [kt, tier]] as const) {
        const cur = slot[key];
        if (!cur) slot[key] = t;
        else for (let i = 0; i < t.length; i++) cur[i] = Math.min(cur[i]!, t[i]!);
      }
    }
    return out;
  };

  const N = MAX_SP_PER_STAT + 1;
  /** [breakpoint score, roll-chance score] of a split. */
  const evaluate = (tabs: ReturnType<typeof tables>, hp: number, d: number, s: number): [number, number] => {
    let tier = 0;
    let score = 0;
    o.threats.forEach((t, i) => {
      const x = tabs[i]!;
      score += t.weight * Math.min(x.phys ? x.phys[d * N + hp]! : BEST_D, x.spec ? x.spec[s * N + hp]! : BEST_D);
      tier += t.weight * Math.min(x.physT ? x.physT[d * N + hp]! : BEST_D, x.specT ? x.specT[s * N + hp]! : BEST_D);
    });
    return [tier, score];
  };

  const natures = uniq([o.mon.nature ?? null, ...o.natures]);
  const items = uniq([o.mon.item ?? null, ...o.items]);
  const plans: (SpreadPlan & { raw: number; tier: number })[] = [];
  const cap = (n: number) => Math.min(MAX_SP_PER_STAT, n);
  const curTabs = tables(o.mon.nature ?? null, o.mon.item ?? null);
  const [curTier, curRaw] = evaluate(curTabs, sp0.hp, sp0.def, sp0.spd);
  const pctScore = (raw: number) => Math.round((1000 * raw) / (total * BEST_D)) / 10;
  const eps = 1e-12;
  /**
   * Breakpoints first (guaranteed hit counts, every roll), then the fewest points that reach them, then
   * (Favor HP) the most HP, then the lower roll chances. So points only go where they cross a breakpoint:
   * up to a move's defense threshold a Def / SpD point cuts more than 1 HP of damage, past it HP is
   * cheaper (survive.ts), and the exhaustive split finds exactly that minimum.
   */
  type Cand = { tier: number; raw: number; hp: number; d: number; s: number; spent: number };
  const better = (a: Cand, b: Cand) =>
    a.tier > b.tier + eps ||
    (Math.abs(a.tier - b.tier) <= eps &&
      (a.spent < b.spent ||
        (a.spent === b.spent &&
          ((o.favorHp && a.hp !== b.hp) ? a.hp > b.hp : a.raw > b.raw + eps))));
  const dRange = useDef ? null : sp0.def;
  const sRange = useSpd ? null : sp0.spd;
  for (const nature of natures) {
    for (const item of items) {
      const tabs = nature === (o.mon.nature ?? null) && item === (o.mon.item ?? null) ? curTabs : tables(nature, item);
      let best: Cand = { tier: -1, raw: -1, hp: 0, d: dRange ?? 0, s: sRange ?? 0, spent: 99 };
      for (let hp = 0; hp <= cap(budget); hp++) {
        const dMax = dRange ?? cap(budget - hp);
        for (let d = dRange ?? 0; d <= dMax; d++) {
          const sMax = sRange ?? cap(budget - hp - (dRange == null ? d : 0));
          for (let s = sRange ?? 0; s <= sMax; s++) {
            const [tier, raw] = evaluate(tabs, hp, d, s);
            const c = { tier, raw, hp, d, s, spent: hp + (dRange == null ? d : 0) + (sRange == null ? s : 0) };
            if (better(c, best)) best = c;
          }
        }
      }
      // Favor HP: whatever the breakpoints didn't need goes into HP.
      if (o.favorHp && best.spent < budget && best.hp < MAX_SP_PER_STAT) {
        const hp = Math.min(MAX_SP_PER_STAT, best.hp + budget - best.spent);
        const [tier, raw] = evaluate(tabs, hp, best.d, best.s);
        best = { tier, raw, hp, d: best.d, s: best.s, spent: best.spent + hp - best.hp };
      }
      plans.push({
        nature, item, raw: best.raw, tier: best.tier, score: pctScore(best.tier), rollScore: pctScore(best.raw),
        spent: best.spent, leftover: budget - best.spent, sp: { ...sp0, hp: best.hp, def: best.d, spd: best.s },
      });
    }
  }
  plans.sort((a, b) => b.tier - a.tier || a.spent - b.spent || b.raw - a.raw);
  const best = plans[0]!;

  // Per threat, before and after: its strongest move into you and how many hits it needs.
  const worst = (nature: string | null, item: string | null, sp: StatTable, ti: number) => {
    let out = { move: '—', ko: [0, 0, 0, 0], v: Infinity };
    for (const m of moves) {
      if (m.t !== ti) continue;
      const d = distFor(m, sp[m.stat], nature, item);
      if (!d) continue;
      const ko = withAccuracy(koChances(d, hp0 + sp.hp, healing(item, hp0 + sp.hp)), m.acc);
      const v = surviveValue(ko);
      if (v < out.v) out = { move: m.move.name, ko, v };
    }
    return out.move === '—' ? { ...out, v: BEST_D } : out;
  };
  const rows: OptRow[] = o.threats.map((t, i) => {
    const b = worst(o.mon.nature ?? null, o.mon.item ?? null, sp0, i);
    const a = worst(best.nature, best.item, best.sp, i);
    return {
      key: t.key, name: t.name, share: t.weight / total,
      moveBefore: b.move, moveAfter: a.move,
      before: b.move === '—' ? 'no damaging moves' : koText(b.ko),
      after: a.move === '—' ? 'no damaging moves' : koText(a.ko),
      valueBefore: b.v, valueAfter: a.v,
    };
  });

  // Breakpoints near the best plan: the fewest extra HP or Def / SpD points that buy a threat one
  // more hit (or a lower KO chance at the same hit count).
  const breakpoints: OptBreakpoint[] = [];
  o.threats.forEach((t, i) => {
    const a = worst(best.nature, best.item, best.sp, i);
    if (a.move === '—' || a.v >= BEST_D - 1e-9) return;
    const m = moves.find((x) => x.t === i && x.move.name === a.move)!;
    let found: OptBreakpoint | null = null;
    const room = MAX_SP_TOTAL - Object.values(best.sp).reduce((x, y) => x + y, 0);
    for (const stat of ['hp', m.stat] as const) {
      for (let k = 1; k <= Math.min(12, room) && best.sp[stat] + k <= MAX_SP_PER_STAT; k++) {
        if (found && k >= found.points) break;
        const sp = { ...best.sp, [stat]: best.sp[stat] + k };
        const x = worst(best.nature, best.item, sp, i);
        if (koText(x.ko) !== koText(a.ko) && x.v > a.v + 1e-9) {
          found = { key: t.key, name: t.name, move: x.move, stat, points: k, from: koText(a.ko), to: koText(x.ko) };
          break;
        }
      }
    }
    if (found) breakpoints.push(found);
  });
  breakpoints.sort((x, y) => {
    const wx = o.threats.find((t) => t.key === x.key)!.weight;
    const wy = o.threats.find((t) => t.key === y.key)!.weight;
    return x.points - y.points || wy - wx;
  });

  if (budget < o.budget) notes.push(`Only ${budget} points were free: ${others} are already in the other stats (66 in all).`);
  if (!moves.length) notes.push('None of these threats has a damaging move that can hit this Pokémon.');
  const strip = ({ raw: _raw, tier: _tier, ...p }: SpreadPlan & { raw: number; tier: number }): SpreadPlan => p;
  const curSpent = sp0.hp + (useDef ? sp0.def : 0) + (useSpd ? sp0.spd : 0);
  const current: SpreadPlan = {
    nature: o.mon.nature ?? null, item: o.mon.item ?? null, sp: sp0, score: pctScore(curTier), rollScore: pctScore(curRaw),
    spent: curSpent, leftover: Math.max(0, budget - curSpent),
  };
  if (!useDef || !useSpd) notes.push(`${!useDef ? 'Defense' : 'Sp. Def'} stays at ${!useDef ? sp0.def : sp0.spd} points (unchecked).`);
  return {
    mode: 'defense',
    current,
    best: strip(best),
    alternatives: plans.slice(1, 6).map(strip),
    rows: rows.sort((a, b) => b.share - a.share),
    breakpoints: breakpoints.slice(0, 12),
    budget,
    notes,
  };
}

// ── Offense ──────────────────────────────────────────────────────────────────

/**
 * The Atk / SpA points, nature, item and attacking moves that KO the meta's threats in the fewest
 * hits, within `budget` points (the rest of your spread stays as it is).
 */
export function optimizeOffenses(o: OffenseOptions): SpreadOptimizeResult {
  const sp0 = spOf(o.mon);
  const others = sp0.hp + sp0.def + sp0.spd + sp0.spe;
  const budget = Math.max(0, Math.min(o.budget, MAX_SP_TOTAL - others));
  const total = o.threats.reduce((a, t) => a + t.weight, 0) || 1;
  const notes: string[] = [];
  const chance = o.chance == null ? null : Math.min(1, Math.max(1e-4, o.chance));
  if (chance != null) notes.push(`A KO in n hits counts from a ${Math.round(chance * 10000) / 100}% chance (damage rolls; accuracy is shown beside it).`);
  const N = MAX_SP_PER_STAT + 1;
  const statOf = (m: OptMove): 'atk' | 'spa' => (m.category === 'physical' ? 'atk' : 'spa');

  // Effective move type per threat (abilities like Pixilate change it), for the item keys.
  const typeCache = new Map<string, { type: string; spread: boolean }>();
  const itemKey = (item: string | null, t: OptThreat, type: string) => {
    if (!item) return '';
    if (item === 'Life Orb') return item;
    if (item === 'Expert Belt') return typeEffectiveness(type as PokemonType, t.types as PokemonType[]) > 1 ? item : '';
    const typed = Object.entries(TYPE_ITEM).find(([, it]) => it === item)?.[0];
    if (typed) return typed === type ? item : '';
    return item;
  };
  const cache = new Map<string, Dist | null>();
  const distFor = (ti: number, m: OptMove, statSp: number, nature: string | null, item: string | null): Dist | null => {
    const t = o.threats[ti]!;
    const tk = `${ti}|${m.name}`;
    let info = typeCache.get(tk);
    if (info == null) {
      const r = rolls({ attacker: o.mon, defender: t.set, move: { name: m.name, ...m.hits, ...m.scaling }, field: o.field, fieldSetters: o.fieldSetters });
      info = { type: r?.type ?? m.type, spread: !!r?.spread };
      typeCache.set(tk, info);
    }
    const type = info.type;
    const stat = statOf(m);
    const ik = itemKey(item, t, type);
    const key = `${tk}|${statSp}|${natureMultiplier(nature, stat)}|${ik}|${t.intimidated ? item : ''}`;
    if (cache.has(key)) return cache.get(key)!;
    // The attacking stat, plus Speed (Electro Ball) and Defense (Body Press) while the 66 total allows.
    const sp: Partial<StatTable> = { [stat]: statSp };
    if (statSp + sp0.spe <= MAX_SP_TOTAL) sp.spe = sp0.spe;
    if (statSp + (sp.spe ?? 0) + sp0.def <= MAX_SP_TOTAL) sp.def = sp0.def;
    const attacker: CalcMon = { ...o.mon, nature, item: ik || null, sp, ...(t.intimidated ? { boosts: { ...o.mon.boosts, ...intimidateStages(o.mon.ability, item) } } : {}) };
    const h = hitRolls({ attacker, defender: t.set, move: { name: m.name, ...m.hits, ...m.scaling }, field: o.field, fieldSetters: o.fieldSetters });
    const d = h && Math.max(...h.first) > 0 ? dist(h.perHit, holdsFirst(t.set, attacker), h.eot) : null;
    cache.set(key, d);
    return d;
  };
  const hpOf = new Map<number, number>();
  const threatHp = (ti: number) => {
    if (!hpOf.has(ti)) hpOf.set(ti, effectiveStats(o.threats[ti]!.set, o.field).hp);
    return hpOf.get(ti)!;
  };
  /** Value of move m into threat ti at this attacking-stat value (0 when it does nothing). */
  const value = (ti: number, m: OptMove, statSp: number, nature: string | null, item: string | null) => {
    const d = distFor(ti, m, statSp, nature, item);
    if (!d) return { v: 0, ko: [0, 0, 0, 0], hits: false, text: 'no damage' };
    const t = o.threats[ti]!;
    const roll = koChances(d, Math.ceil(threatHp(ti) * ((t.set.hpPercent ?? 100) / 100)), healing(t.set.item, threatHp(ti)), threatHp(ti));
    const acc = accuracyOf(m, o.mon, o.field);
    const ko = withAccuracy(roll, acc);
    if (chance == null) return { v: koValue(ko), ko, hits: true, text: koText(ko) };
    // With a target chance: a hit count counts once its roll chance reaches the target (each of its hits
    // has to land), and the chances below it only break ties.
    const a = acc ?? 1;
    const tier = roll.reduce((sum, p, i) => sum + (p >= chance - 1e-9 ? W[i]! * a ** (i + 1) : 0), 0);
    const text = koText(roll, chance) + (a < 1 ? ` (${Math.round(a * 100)}% accurate)` : '');
    return { v: tier + 1e-3 * koValue(ko), ko, hits: true, text };
  };
  const isSpread = (m: OptMove) => o.threats.some((_, ti) => typeCache.get(`${ti}|${m.name}`)?.spread);
  /** What a spread move does to the second foe: its weighted mean value over the threats. */
  const fieldCache = new Map<string, number>();
  const fieldValue = (m: OptMove, statSp: number, nature: string | null, item: string | null) => {
    const k = `${m.name}|${statSp}|${nature}|${item}`;
    let f = fieldCache.get(k);
    if (f == null) {
      f = o.threats.reduce((acc, t, ti) => acc + t.weight * value(ti, m, statSp, nature, item).v, 0) / total;
      fieldCache.set(k, f);
    }
    return f;
  };
  /** Move m's worth into threat ti: its value there, plus (spread moves) the second foe's share. */
  const worth = (ti: number, m: OptMove, statSp: number, nature: string | null, item: string | null) => {
    const x = value(ti, m, statSp, nature, item);
    return { ...x, w: x.v + (x.hits && isSpread(m) ? SPREAD_PARTNER * fieldValue(m, statSp, nature, item) : 0) };
  };

  // 1. Moves: the fixed ones, then greedily the move that adds the most (at full investment in its
  //    stat, with the current nature and item), until `slots` moves.
  const byName = new Map(o.moves.map((m) => [m.name, m]));
  const pool = [...byName.values()];
  const strong = (m: OptMove) => o.threats.map((_, ti) => worth(ti, m, MAX_SP_PER_STAT, o.mon.nature ?? null, o.mon.item ?? null).w);
  const vals = new Map(pool.map((m) => [m.name, strong(m)]));
  const chosen = o.fixed.filter((n) => byName.has(n));
  const coverage = (names: string[]) =>
    o.threats.reduce((a, t, ti) => a + t.weight * Math.max(0, ...names.map((n) => vals.get(n)![ti]!)), 0);
  while (chosen.length < o.slots) {
    let pick: string | null = null;
    let gain = 1e-9;
    for (const m of pool) {
      if (chosen.includes(m.name)) continue;
      const g = coverage([...chosen, m.name]) - coverage(chosen);
      if (g > gain) [pick, gain] = [m.name, g];
    }
    if (!pick) break;
    chosen.push(pick);
  }
  const used = chosen.map((n) => byName.get(n)!);
  if (!used.length) notes.push('No damaging moves to optimize: add an attacking move.');

  // 2. Atk / SpA points, nature and item for those moves.
  const natures = uniq([o.mon.nature ?? null, ...o.natures]);
  const items = uniq([o.mon.item ?? null, ...o.items]);
  const tableFor = (nature: string | null, item: string | null) =>
    used.map((m) => o.threats.map((_, ti) => Float64Array.from({ length: N }, (_, s) => worth(ti, m, s, nature, item).w)));
  const evaluate = (tab: Float64Array[][], a: number, s: number) =>
    o.threats.reduce((acc, t, ti) => {
      let v = 0;
      used.forEach((m, mi) => {
        const x = tab[mi]![ti]![statOf(m) === 'atk' ? a : s]!;
        if (x > v) v = x;
      });
      return acc + t.weight * v;
    }, 0);
  const needs = new Set(used.map(statOf));
  const plans: (SpreadPlan & { raw: number })[] = [];
  const pctScore = (raw: number) => Math.min(100, Math.round((1000 * raw) / (total * BEST)) / 10);
  for (const nature of natures) {
    for (const item of items) {
      const tab = tableFor(nature, item);
      let best = { raw: -1, a: 0, s: 0 };
      for (let a = 0; a <= (needs.has('atk') ? Math.min(MAX_SP_PER_STAT, budget) : 0); a++) {
        for (let s = 0; s <= (needs.has('spa') ? Math.min(MAX_SP_PER_STAT, budget - a) : 0); s++) {
          const raw = evaluate(tab, a, s);
          if (raw > best.raw + 1e-12 || (Math.abs(raw - best.raw) <= 1e-12 && a + s < best.a + best.s)) best = { raw, a, s };
        }
      }
      const spent = best.a + best.s;
      plans.push({ nature, item, raw: best.raw, score: pctScore(best.raw), spent, leftover: budget - spent,
        sp: { ...sp0, atk: best.a, spa: best.s }, moves: chosen });
    }
  }
  plans.sort((a, b) => b.raw - a.raw || a.spent - b.spent);
  const best = plans[0]!;

  const bestMove = (names: OptMove[], nature: string | null, item: string | null, sp: StatTable, ti: number) => {
    let out = { move: '—', ko: [0, 0, 0, 0], v: 0, w: 0, hits: false, text: 'no damage' };
    for (const m of names) {
      const x = worth(ti, m, sp[statOf(m)], nature, item);
      if (x.hits && (!out.hits || x.w > out.w)) out = { move: m.name, ...x };
    }
    return out;
  };
  const currentMoves = (o.current ?? o.fixed).map((n) => byName.get(n)).filter((m): m is OptMove => !!m);
  const curRaw = o.threats.reduce((acc, t, ti) => acc + t.weight * bestMove(currentMoves, o.mon.nature ?? null, o.mon.item ?? null, sp0, ti).w, 0);
  const rows: OptRow[] = o.threats.map((t, ti) => {
    const b = bestMove(currentMoves, o.mon.nature ?? null, o.mon.item ?? null, sp0, ti);
    const a = bestMove(used, best.nature, best.item, best.sp, ti);
    return {
      key: t.key, name: t.name, share: t.weight / total,
      moveBefore: b.move, moveAfter: a.move,
      before: b.move === '—' ? 'no damage' : b.text,
      after: a.move === '—' ? 'no damage' : a.text,
      valueBefore: b.v, valueAfter: a.v,
    };
  });

  const breakpoints: OptBreakpoint[] = [];
  o.threats.forEach((t, ti) => {
    const a = bestMove(used, best.nature, best.item, best.sp, ti);
    if (a.move === '—' || a.ko[0]! >= 1 - 1e-9) return;
    const stat = statOf(byName.get(a.move)!);
    const room = MAX_SP_TOTAL - Object.values(best.sp).reduce((x, y) => x + y, 0);
    for (let k = 1; k <= Math.min(12, room) && best.sp[stat] + k <= MAX_SP_PER_STAT; k++) {
      const sp = { ...best.sp, [stat]: best.sp[stat] + k };
      const x = bestMove(used, best.nature, best.item, sp, ti);
      if (x.text !== a.text && x.v > a.v + (chance == null ? 1e-9 : 1e-2)) {
        breakpoints.push({ key: t.key, name: t.name, move: x.move, stat, points: k, from: a.text, to: x.text });
        break;
      }
    }
  });
  const weightOf = (key: string) => o.threats.find((t) => t.key === key)!.weight;
  breakpoints.sort((x, y) => x.points - y.points || weightOf(y.key) - weightOf(x.key));

  if (budget < o.budget) notes.push(`Only ${budget} points were free: ${others} are already in HP / Def / SpD / Spe (66 in all).`);
  const strip = ({ raw: _raw, ...p }: SpreadPlan & { raw: number }): SpreadPlan => p;
  return {
    mode: 'offense',
    current: {
      nature: o.mon.nature ?? null, item: o.mon.item ?? null, sp: sp0, moves: currentMoves.map((m) => m.name),
      score: pctScore(curRaw), spent: sp0.atk + sp0.spa, leftover: Math.max(0, budget - sp0.atk - sp0.spa),
    },
    best: strip(best),
    alternatives: plans.slice(1, 6).map(strip),
    rows: rows.sort((a, b) => b.share - a.share),
    breakpoints: breakpoints.slice(0, 12),
    budget,
    notes,
  };
}
