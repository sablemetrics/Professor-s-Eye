import { calculate, Field, Generations, Move, Pokemon, toID } from '@smogon/calc';
import type { RawDesc } from '@smogon/calc/dist/desc';
import { getFlingPower } from '@smogon/calc/dist/items';
import { calculateBasePowerChampions, calculateChampions } from '@smogon/calc/dist/mechanics/champions';
import type { PokemonType, StatTable } from '../types';
import type { BattleStat } from './natures';
import { validateSpread } from './stats';
import { effectiveBasePower } from './dynamicPower';
import { RESIST_BERRIES, singleUseKo } from './itemEffects';
import { immuneTypes, typeEffectiveness } from './typeChart';
import { targetKind, type TargetKind } from './targetKind';
import {
  chanceExactlyHits,
  effectiveHitRange,
  isLoadedDice,
  isSkillLink,
  perHitChance,
} from './hitChance';

// Re-exported so callers can import the dynamic-power helpers from '@sablemetrics/shared/damage'
// without needing the dedicated '@sablemetrics/shared/dynamic-power' entry.
export {
  dynamicMove,
  effectiveBasePower,
  lastRespectsPower,
  rageFistPower,
  type DynamicMove,
} from './dynamicPower';

export {
  CHANCE_ITEM_CONSISTENCY,
  CHANCE_ITEMS,
  RESIST_BERRIES,
  itemConsistency,
  singleUseKo,
} from './itemEffects';

// Re-export the hit-chance helpers so they are reachable from '@sablemetrics/shared/damage'.
export {
  chanceExactlyHits,
  effectiveHitRange,
  isLoadedDice,
  isSkillLink,
  perHitChance,
  stageMultiplier,
} from './hitChance';

// Re-export the no-OHKO and defense-split optimizers so it is reachable from '@sablemetrics/shared/damage'.
export {
  defenseThreshold,
  ohkoDamage,
  optimizeDefense,
  reductionPerDefense,
  surviveDamage,
  type OhkoResult,
  type OptimizeDefenseResult,
  type SurviveResult,
} from './survive';

// Re-export Optimize Speed so it is reachable from '@sablemetrics/shared/damage'.
export {
  SCENARIO_LABEL,
  SCENARIO_WEIGHT,
  optimizeSpeed,
  type SpeedBenchmark,
  type SpeedOptimizeResult,
  type SpeedOptions,
  type SpeedPlan,
  type SpeedScenario,
  type SpeedThreat,
} from './speedOptimizer';

// Re-export Optimize Defenses / Optimize Offenses so they are reachable from '@sablemetrics/shared/damage'.
export {
  BERRY_TYPE,
  SPREAD_PARTNER,
  TYPE_ITEM,
  candidateNatures,
  healing,
  MOVE_STAGES,
  hitsChange,
  hasEndOfTurn,
  endOfTurn,
  type EndOfTurn,
  koSequence,
  koText,
  optimizeDefenses,
  selfDropStages,
  optimizeOffenses,
  intimidateStages,
  withAccuracy,
  type OffenseOptions,
  type OptBreakpoint,
  type OptMove,
  type OptRow,
  type OptThreat,
  type SpreadOptimizeOptions,
  type SpreadOptimizeResult,
  type SpreadPlan,
} from './spreadOptimizer';

// Re-export the Match Up Rating (0–100 head-to-head + team advantage) so it is reachable from
// '@sablemetrics/shared/damage'.
export {
  pokemonMatchup,
  teamMatchup,
  threatScore,
  type BestMove,
  type PokemonMatchupRating,
  type TeamMatchupRating,
  type ThreatSide,
} from './matchupRating';

/**
 * Damage engine: a thin wrapper around @smogon/calc's Pokémon Champions mode (generation 0,
 * level 50, stat points). Inputs use Sablemetrics terms (our slugs, `sp`, HP %), outputs are
 * plain JSON. Import from '@sablemetrics/shared/damage' so the calc's data only loads where needed.
 */
const GEN = Generations.get(0 as never);
/**
 * The generation being calculated: Champions (0) unless the host sets an era (the server: a legacy game from Sword /
 * Shield or Scarlet / Violet, read with its own generation's Pokémon, moves and EVs at level 50 for the mechanics
 * models' training; gamePredictor legacy sides).
 */
let eraScope: (() => 8 | 9 | undefined) | null = null;
export function setEraScope(fn: typeof eraScope): void {
  eraScope = fn;
}
/**
 * Unrestricted mode (the Damage Calculator's and Team Builder's checkbox): Champions' rules and data, plus the Pokémon,
 * moves, items and abilities Champions doesn't have yet, read from Scarlet / Violet's data (a Pokémon, move or item
 * confirmed as coming, to try before it's out). Champions' own entry always wins.
 */
let unrestrictedScope: (() => boolean) | null = null;
export function setUnrestrictedScope(fn: typeof unrestrictedScope): void {
  unrestrictedScope = fn;
}
type Store = { get(id: string): unknown; [Symbol.iterator](): Iterator<{ id: string }> };
const withFallback = <S>(own: S, other: S): S => {
  const a = own as unknown as Store;
  const b = other as unknown as Store;
  return {
    get: (id: string) => a.get(id) ?? b.get(id),
    *[Symbol.iterator]() {
      yield* a;
      for (const x of b) if (!a.get(x.id)) yield x;
    },
  } as unknown as S;
};
/**
 * What Champions has (the database's Pokémon, moves, items and abilities), for the ones the calc library's Champions data
 * doesn't have yet: a regulation can add them before the library's next release (Reg M-D's Regieleki, Thunder Cage,
 * Choice Specs). Those are read from Scarlet / Violet's data, and a Pokémon that isn't there either (a new Mega:
 * Mega Tatsugiri) from the database's own types, base stats and abilities. The server supplies it (mechanicsScope.ts);
 * `key` changes when the database does.
 */
export interface ChampionsDex {
  key: string;
  pokemon: { name: string; types: string[]; baseStats: StatTable; weightkg: number | null; abilities: string[]; baseSpecies?: string }[];
  /** A move the library and Scarlet / Violet don't have (new in Champions) is built from these. */
  moves: ChampionsMove[];
  items: string[];
  abilities: string[];
}
export interface ChampionsMove {
  name: string;
  type?: string | null;
  /** 'physical' | 'special' | 'status' (the database's). */
  category?: string | null;
  power?: number | null;
  accuracy?: number | null;
  priority?: number | null;
  /** The database's target ("Selected Target", "All Adjacent Foes"). */
  target?: string | null;
  flags?: string[];
  minHits?: number | null;
  maxHits?: number | null;
}
/** The database's target, as the calc library names it (for a move built from the database). */
const CALC_TARGET: Record<TargetKind, string> = {
  'one-foe': 'normal', 'random-foe': 'randomNormal', 'both-foes': 'allAdjacentFoes', 'foes-and-ally': 'allAdjacent', everyone: 'all',
  field: 'all', 'foe-side': 'foeSide', 'your-side': 'allySide', ally: 'adjacentAlly', self: 'self', 'self-or-ally': 'adjacentAllyOrSelf',
};
const CATEGORY: Record<string, string> = { physical: 'Physical', special: 'Special', status: 'Status' };
/** A move new in Champions, as the calc library's move data, from the database's row. */
function movedata(m: ChampionsMove, id: string): { id: string } {
  const category = CATEGORY[(m.category ?? '').toLowerCase()] ?? 'Status';
  const hits = m.minHits && m.maxHits && m.maxHits > 1 ? (m.minHits === m.maxHits ? m.minHits : [m.minHits, m.maxHits]) : undefined;
  return {
    kind: 'Move',
    id,
    name: m.name,
    type: m.type ?? 'Normal',
    category,
    basePower: category === 'Status' ? 0 : (m.power ?? 0),
    priority: m.priority ?? 0,
    target: CALC_TARGET[targetKind(m.target, (m.category ?? '').toLowerCase()) ?? 'one-foe'],
    flags: Object.fromEntries((m.flags ?? []).map((f) => [f, 1])),
    ...(hits ? { multihit: hits } : {}),
  } as { id: string };
}
let championsDexScope: (() => ChampionsDex | undefined) | null = null;
export function setChampionsDexScope(fn: typeof championsDexScope): void {
  championsDexScope = fn;
}
/** A database handle (better-sqlite3 / node:sqlite): what championsDexReader needs. */
type SqlDb = { prepare(sql: string): { all(...args: unknown[]): unknown[]; get(...args: unknown[]): unknown } };
/**
 * The ChampionsDex reader for a database, for setChampionsDexScope (the server; BillBot's team tools). The engine asks on
 * every lookup, so the database is checked for changes (a pull, an import) at most every `recheckMs`.
 */
export function championsDexReader(db: SqlDb, recheckMs = 5000): () => ChampionsDex {
  let cached: { checked: number; dex: ChampionsDex } | null = null;
  const stampOf = () =>
    JSON.stringify(['pokemon', 'moves', 'items', 'abilities', 'pokemon_abilities'].map((t) => db.prepare(`SELECT COUNT(*) AS n, COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get()));
  return () => {
    const now = Date.now();
    if (cached && now - cached.checked < recheckMs) return cached.dex;
    const stamp = stampOf();
    if (cached && cached.dex.key === stamp) {
      cached.checked = now;
      return cached.dex;
    }
    type Row = { id: number; name: string; form: string | null; type1: string | null; type2: string | null; weight_kg: number | null; base: string | null } & StatTable;
    const abilities = new Map<number, string[]>();
    for (const r of db.prepare('SELECT pa.pokemon_id AS id, a.name FROM pokemon_abilities pa JOIN abilities a ON a.id = pa.ability_id ORDER BY pa.pokemon_id, pa.slot').all() as { id: number; name: string }[])
      abilities.set(r.id, [...(abilities.get(r.id) ?? []), r.name]);
    const names = (table: string) => (db.prepare(`SELECT name FROM ${table}`).all() as { name: string }[]).map((r) => r.name);
    const dex: ChampionsDex = {
      key: stamp,
      pokemon: (db.prepare(`SELECT p.id, p.name, p.form, p.type1, p.type2, p.hp, p.atk, p.def, p.spa, p.spd, p.spe, p.weight_kg, b.name AS base
          FROM pokemon p LEFT JOIN pokemon b ON b.id = p.mega_base_id WHERE p.type1 IS NOT NULL AND p.hp > 0`).all() as Row[]).map((p) => ({
        // A form is stored by its species' name ("Tatsugiri", form "Mega"): the calc names it "Tatsugiri-Mega".
        name: p.form ? `${p.name}-${p.form}` : p.name,
        types: [p.type1, p.type2].filter((t): t is string => !!t),
        baseStats: { hp: p.hp, atk: p.atk, def: p.def, spa: p.spa, spd: p.spd, spe: p.spe },
        weightkg: p.weight_kg,
        abilities: abilities.get(p.id) ?? [],
        ...(p.base ? { baseSpecies: p.base } : {}),
      })),
      moves: (db.prepare('SELECT name, type, category, power, accuracy, priority, target, flags, min_hits, max_hits FROM moves').all() as {
        name: string; type: string | null; category: string | null; power: number | null; accuracy: number | null; priority: number | null;
        target: string | null; flags: string | null; min_hits: number | null; max_hits: number | null;
      }[]).map((m) => ({
        name: m.name, type: m.type, category: m.category, power: m.power, accuracy: m.accuracy, priority: m.priority, target: m.target,
        flags: (() => { try { const f = JSON.parse(m.flags ?? '[]') as unknown; return Array.isArray(f) ? f.map(String) : []; } catch { return []; } })(),
        minHits: m.min_hits, maxHits: m.max_hits,
      })),
      items: names('items'),
      abilities: names('abilities'),
    };
    cached = { checked: now, dex };
    return dex;
  };
}
/** `own`, plus `extra`'s entries (by id) that `own` lacks. */
const withExtra = <S>(own: S, extra: Map<string, { id: string }>): S => {
  const a = own as unknown as Store;
  return {
    get: (id: string) => a.get(id) ?? extra.get(id),
    *[Symbol.iterator]() {
      yield* a;
      for (const x of extra.values()) if (!a.get(x.id)) yield x;
    },
  } as unknown as S;
};
const SV = (): typeof GEN => Generations.get(9 as never) as typeof GEN;
type DataParts = Partial<Pick<typeof GEN, 'abilities' | 'items' | 'moves' | 'species'>>;
const layered = (base: typeof GEN, parts: DataParts): typeof GEN =>
  Object.assign(Object.create(Object.getPrototypeOf(GEN)), base, parts) as typeof GEN;
let championsGen: { key: string; gen: typeof GEN } | null = null;
/** Champions' data with the database's additions (see ChampionsDex). */
const champions = (): typeof GEN => {
  const dex = championsDexScope?.();
  if (!dex) return GEN;
  if (championsGen?.key === dex.key) return championsGen.gen;
  const sv = SV();
  const KIND = { abilities: 'Ability', items: 'Item', moves: 'Move' } as const;
  const missing = (kind: keyof typeof KIND, names: string[], build?: (name: string, id: string) => { id: string }) => {
    const out = new Map<string, { id: string }>();
    for (const name of names) {
      const id = toID(name);
      if (!id || (GEN[kind] as unknown as Store).get(id)) continue;
      out.set(id, ((sv[kind] as unknown as Store).get(id) as { id: string } | undefined) ?? build?.(name, id) ?? ({ kind: KIND[kind], id, name } as { id: string }));
    }
    return out;
  };
  const moveRow = new Map(dex.moves.map((m) => [m.name, m]));
  const species = new Map<string, { id: string }>();
  for (const p of dex.pokemon) {
    const id = toID(p.name);
    const alias = SPECIES_ALIASES[norm(p.name)];
    if (!id || species.has(id) || GEN.species.get(id as never) || (alias && GEN.species.get(toID(alias) as never))) continue;
    const fromSv = sv.species.get(id as never) as { id: string } | undefined;
    species.set(id, fromSv ?? {
      kind: 'Species',
      id,
      name: p.name,
      types: p.types,
      baseStats: p.baseStats,
      weightkg: p.weightkg ?? 100,
      abilities: { 0: p.abilities[0] ?? '' },
      ...(p.baseSpecies ? { baseSpecies: p.baseSpecies } : {}),
    } as { id: string });
  }
  const parts: DataParts = {
    abilities: withExtra(GEN.abilities, missing('abilities', dex.abilities)),
    items: withExtra(GEN.items, missing('items', dex.items)),
    moves: withExtra(GEN.moves, missing('moves', dex.moves.map((m) => m.name), (name, id) => movedata(moveRow.get(name)!, id))),
    species: withExtra(GEN.species, species),
  };
  championsGen = { key: dex.key, gen: layered(GEN, parts) };
  return championsGen.gen;
};
let unrestrictedGen: { base: typeof GEN; gen: typeof GEN } | null = null;
const unrestricted = (): typeof GEN => {
  const base = champions();
  if (unrestrictedGen?.base !== base) {
    const sv = SV();
    unrestrictedGen = {
      base,
      gen: layered(base, {
        abilities: withFallback(base.abilities, sv.abilities),
        items: withFallback(base.items, sv.items),
        moves: withFallback(base.moves, sv.moves),
        species: withFallback(base.species, sv.species),
      }),
    };
  }
  return unrestrictedGen.gen;
};
/** Champions' generation (0), restricted or not: level 50, stat points, its own species aliases. */
const isChampions = (g: typeof GEN) => g.num === GEN.num;
const gens = new Map<number, typeof GEN>();
const gen = (): typeof GEN => {
  const n = eraScope?.();
  if (!n) return unrestrictedScope?.() ? unrestricted() : champions();
  if (!gens.has(n)) gens.set(n, Generations.get(n as never) as typeof GEN);
  return gens.get(n)!;
};
/** Stat points → EVs for a legacy generation: 32 points (the most) is 252 EVs, the rest × 3 (the standard spread's 2 → 6). */
const toEvs = (sp: Partial<StatTable> | undefined) =>
  Object.fromEntries(Object.entries(sp ?? {}).map(([k, v]) => [k, (v ?? 0) >= 32 ? 252 : (v ?? 0) * 3]));

export type Weather = 'Sun' | 'Rain' | 'Sand' | 'Snow';
export type Terrain = 'Electric' | 'Grassy' | 'Psychic' | 'Misty';
export type Status = 'brn' | 'par' | 'psn' | 'tox' | 'slp' | 'frz';

export interface CalcMon {
  /** Our slug ("charizard-mega-y") or a form name ("Charizard-Mega-Y"). */
  species: string;
  ability?: string | null;
  item?: string | null;
  nature?: string | null;
  /** Stat points (0–32 per stat, 66 total). */
  sp?: Partial<StatTable>;
  boosts?: Partial<Record<BattleStat, number>>;
  status?: Status | null;
  /** Accuracy stage (-6..+6). Used for the per-hit chance of multi-hit moves. */
  accStage?: number;
  /** Evasion stage (-6..+6). Used for the per-hit chance of multi-hit moves. */
  evaStage?: number;
  /** Current HP as a percentage of max (default 100). */
  hpPercent?: number;
  /** An ability that needs a trigger is active (Unburden after its item is used, Slow Start, …). */
  abilityOn?: boolean;
  /**
   * Flash Fire's boost is on: its Fire moves ×1.5 Attack / Sp. Atk, whatever its ability now is. The boost belongs to the
   * Pokémon, not the ability (Champions keeps it through Mega Evolution: Mega Heatran), so it needs no Flash Fire.
   */
  flashFire?: boolean;
  /** Allies of its that have fainted (Supreme Overlord: +10% Attack and Sp. Atk each, up to 5). Default 0. */
  alliesFainted?: number;
  /** A teammate's moves (`fieldSetters` only): the weather, terrain and support it brings (teamSupport). */
  moves?: readonly string[];
}

export interface CalcSide {
  reflect?: boolean;
  lightScreen?: boolean;
  auroraVeil?: boolean;
  helpingHand?: boolean;
  friendGuard?: boolean;
  tailwind?: boolean;
  /** An ally's Steely Spirit: its Steel moves ×1.5 (Perrserker). */
  steelySpirit?: boolean;
}

export interface CalcInput {
  attacker: CalcMon;
  defender: CalcMon;
  move: {
    name: string;
    crit?: boolean;
    hits?: number;
    /** Natural minimum hits of the move (from the moves table); used for hit-chance math. */
    minHits?: number;
    /** Natural maximum hits of the move (from the moves table); used for hit-chance math. */
    maxHits?: number;
    /** Move accuracy in percent (1-100), or null/undefined for "never misses". */
    accuracy?: number | null;
    /** Explicit base power; overrides the move's natural power (incl. Last Respects / Rage Fist). */
    basePower?: number | null;
    /** Last Respects: the user's allies that have fainted (0–5). */
    faintedAllies?: number;
    /** Rage Fist: times the user has taken a hit from a move (0–6). */
    hitsTaken?: number;
    /**
     * Fixed healing (e.g. Life Dew, Synthesis): percent of the heal target's max HP restored.
     * Null/undefined for non-healing moves. Sourced from the move's `healing` field in the DB.
     */
    healing?: number | null;
    /**
     * Ally-healing (e.g. Pollen Puff): percent of the target's max HP restored **when the target is
     * an ally** (see `CalcInput.defenderIsAlly`). Against an opponent the move deals its normal
     * damage instead. Null/undefined for moves without this behavior. Sourced from the move's
     * `ally_heal` field in the DB.
     */
    allyHeal?: number | null;
  };
  /**
   * The Pokémon a fixed-healing move restores (its max HP is the heal base). Usually an ally of
   * the attacker; the calc page passes the defender as a reference when the attacker has no ally.
   */
  healTarget?: CalcMon;
  /**
   * True when the defender is on the **same team** as the attacker (a double/triple ally). Drives
   * moves with target-conditional behavior — e.g. Pollen Puff heals an ally but damages an
   * opponent. The calc page computes this from which team each side of a matchup is on.
   */
  defenderIsAlly?: boolean;
  /**
   * Teammates on the field whose abilities may set the weather / terrain (withAbilityField; their setter
   * competes with the two Pokémon's own, the slowest winning). Ignored by calculateDamage itself.
   */
  fieldSetters?: readonly CalcMon[];
  /**
   * Whose teammates `fieldSetters` are (default the attacker's). End-of-turn chip (sand, Solar Power / Dry
   * Skin in sun) only counts toward a KO when the attacker's side sets that weather: an attacker doesn't get
   * credit for chip it didn't set up (Rillaboom isn't helped by the target's own sand).
   */
  settersSide?: 'attacker' | 'defender';
  /**
   * Count the setters' turn-by-turn support too (teamSupport): Helping Hand on the attacker's side, Reflect / Light
   * Screen / Aurora Veil on the defender's. Without it, only what stands once set: weather and terrain (abilities, then
   * moves) and allies' abilities (Steely Spirit, Friend Guard).
   */
  teamSupport?: boolean;
  field?: {
    format?: 'Doubles' | 'Singles';
    weather?: Weather | null;
    terrain?: Terrain | null;
    attackerSide?: CalcSide;
    defenderSide?: CalcSide;
  };
}

/**
 * A named damage multiplier that is active in the calculation (STAB, weather, screens, Helping
 * Hand, …). Values are the standard Pokémon multipliers; the UI renders these as chips.
 */
export interface Modifier {
  /** Human label, e.g. "STAB", "Sun", "Reflect", "Helping Hand". */
  label: string;
  /** The multiplier applied, e.g. 1.5, 0.5, 2/3. */
  value: number;
}

/** Format a multiplier for display: 1.5 → "×1.5", 2/3 → "×2/3", 0.5 → "×0.5". */
export function formatMult(v: number): string {
  if (v === 2 / 3) return '×2/3';
  const r = Math.round(v * 1000) / 1000;
  return `×${r}`;
}

export interface CalcOutput {
  attacker: { species: string; ability: string | null; item: string | null; stats: StatTable };
  defender: {
    species: string;
    ability: string | null;
    item: string | null;
    stats: StatTable;
    maxHp: number;
    currentHp: number;
  };
  move: {
    name: string;
    type: string;
    category: string;
    basePower: number;
    isSpread: boolean;
    /** Its priority here: Grassy Glide is +1 in Grassy Terrain for a grounded user. */
    priority: number;
  };
  /**
   * The named damage multipliers active in this calculation (STAB, type effectiveness, weather,
   * terrain, screens, Helping Hand, Friend Guard, …). Empty when only neutral factors apply.
   */
  modifiers: Modifier[];
  /** The 16 damage rolls (summed per roll for multi-hit moves). */
  rolls: number[];
  min: number;
  max: number;
  /** Damage as % of the defender's max HP, truncated to one decimal (as Showdown shows it). */
  minPercent: number;
  maxPercent: number;
  /** Showdown-style KO text, e.g. "guaranteed 2HKO" or "56.3% chance to OHKO". */
  ko: { text: string; chance: number | null; hits: number };
  description: string;
  /**
   * Present when a 0-damage result is a **type immunity** — the move's type is immune to one of the
   * defender's types (Fighting vs Ghost, Poison vs Steel, Dragon vs Fairy, …). `text` is the
   * human-readable reason (e.g. "Ghost is immune to Fighting"). Null when the zero isn't a type
   * immunity: 0-power moves and ability immunities (Levitate vs Ground) still read as "0 damage".
   */
  immunity: {
    moveType: string;
    defenderTypes: string[];
    text: string;
  } | null;
  /**
   * Fixed healing restored by this move (Life Dew, Synthesis, …), or null when the move doesn't
   * heal. `amount` is HP restored; `percent` is of the heal target's `maxHp`.
   */
  heal: { amount: number; maxHp: number; percent: number; targetSpecies: string } | null;
  /**
   * Multi-hit details, or null for single-hit / healing moves. `min`/`max` here are the damage
   * for the *selected* hit count (`hits`), broken out per single hit; `chance` is the probability
   * the move lands exactly `hits` times given its effective hit range, accuracy and evasion.
   */
  multiHit: {
    naturalMin: number;
    naturalMax: number;
    /** Effective hit range after Loaded Dice / Skill Link. */
    minHits: number;
    maxHits: number;
    /** The hit count the displayed damage is based on. */
    hits: number;
    perHit: { min: number; max: number; minPercent: number; maxPercent: number };
    /** Probability (0..1) the move lands exactly `hits` hits. */
    chance: number;
    /** Active hit-count modifiers, e.g. ['Loaded Dice'] or ['Skill Link']. */
    modifiers: string[];
  } | null;
}

export class CalcError extends Error {}

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

// Our slugs that differ from the calc's species names (beyond punctuation/case).
const SPECIES_ALIASES: Record<string, string> = {
  aegislash: 'Aegislash-Shield',
  meowsticmega: 'Meowstic-M-Mega',
};

const speciesMaps = new Map<typeof GEN, Map<string, string>>();
const speciesByKey = (): Map<string, string> => {
  const g = gen();
  let m = speciesMaps.get(g);
  if (!m) {
    m = new Map();
    for (const s of g.species) m.set(norm(s.name), s.name);
    speciesMaps.set(g, m);
  }
  return m;
};

/** The calc's species name for our slug or a form name, or undefined if unknown (in the generation being calculated). */
export function calcSpeciesName(slugOrName: string): string | undefined {
  const key = norm(slugOrName);
  return (isChampions(gen()) ? SPECIES_ALIASES[key] : undefined) ?? speciesByKey().get(key);
}

function lookup(kind: 'moves' | 'abilities' | 'items', name: string): string {
  const found = gen()[kind].get(norm(name) as never) as { name: string } | undefined;
  if (!found) throw new CalcError(`Unknown ${kind.slice(0, -1).replace(/ie$/, 'y')}: ${name}`);
  return found.name;
}

function toStats(s: Record<string, number>): StatTable {
  return { hp: s.hp!, atk: s.atk!, def: s.def!, spa: s.spa!, spd: s.spd!, spe: s.spe! };
}

/**
 * Built Pokémon by their CalcMon (and era): building one deep-copies the species data, and the team tools build the
 * same sets hundreds of thousands of times. Shared safely: nothing changes a built Pokémon (the calc library clones
 * its inputs, the rest only read).
 */
const MON_CACHE_MAX = 20_000;
const monCache = new Map<string, Pokemon>();

function buildPokemon(m: CalcMon, role: string): Pokemon {
  // Unrestricted has its own entries: a Pokémon Champions doesn't have must still be unknown outside it.
  const g = gen();
  const key = `${g === unrestrictedGen?.gen ? 'u' : g.num}|${isChampions(g) ? championsGen?.key ?? '' : ''}|${JSON.stringify(m)}`;
  const hit = monCache.get(key);
  if (hit) return hit;
  const mon = buildPokemonUncached(m, role);
  if (monCache.size >= MON_CACHE_MAX) {
    let n = MON_CACHE_MAX / 10;
    for (const k of monCache.keys()) {
      monCache.delete(k);
      if (--n <= 0) break;
    }
  }
  monCache.set(key, mon);
  return mon;
}

/** Fling's power with this item held (the engine's table); 0 when it can't be flung (a Mega Stone, nothing). */
export const flingPower = (item: string): number => getFlingPower(item);

/** Castform's weather forms and the weather each one is in (Forecast). */
export const CASTFORM_WEATHER: Readonly<Record<string, Weather>> = {
  'Castform-Sunny': 'Sun',
  'Castform-Rainy': 'Rain',
  'Castform-Snowy': 'Snow',
};

function buildPokemonUncached(m: CalcMon, role: string): Pokemon {
  const named = calcSpeciesName(m.species);
  if (!named) throw new CalcError(`Unknown ${role} species: ${m.species}`);
  // A Castform form is Castform in that weather: the engine's Forecast only reads the base name and types it by the
  // field's weather in each calc, so it's built as Castform with its form's typing for anything read outside a calc.
  const form = named in CASTFORM_WEATHER ? gen().species.get(norm(named) as never) : undefined;
  const species = form ? 'Castform' : named;
  const spreadErrors = validateSpread(m.sp ?? {});
  if (spreadErrors.length) throw new CalcError(`${role} stat points: ${spreadErrors.join('; ')}`);
  const legacy = !isChampions(gen());
  const mon = new Pokemon(gen(), species, {
    ...(legacy ? { level: 50 } : {}),
    ability: m.ability ? lookup('abilities', m.ability) : undefined,
    // Loaded Dice only affects multi-hit count (handled in the hit-chance math below); the calc
    // library doesn't model it, so we don't pass it through.
    item: m.item && !isLoadedDice(m.item) ? lookup('items', m.item) : undefined,
    nature: m.nature ?? undefined,
    evs: legacy ? toEvs(m.sp) : m.sp,
    boosts: m.boosts,
    status: m.status ?? '',
    abilityOn: !!m.abilityOn,
    ...(m.alliesFainted ? { alliesFainted: Math.max(0, Math.min(5, m.alliesFainted)) } : {}),
  } as never);
  if (m.hpPercent !== undefined && m.hpPercent < 100) {
    const pct = Math.max(0, Math.min(100, m.hpPercent));
    mon.originalCurHP = Math.max(1, Math.floor((mon.maxHP() * pct) / 100));
  }
  if (form) mon.types = [...(form as { types: Pokemon['types'] }).types] as Pokemon['types'];
  return mon;
}

function sideOptions(s: CalcSide = {}) {
  return {
    isReflect: !!s.reflect,
    isLightScreen: !!s.lightScreen,
    isAuroraVeil: !!s.auroraVeil,
    isHelpingHand: !!s.helpingHand,
    isFriendGuard: !!s.friendGuard,
    isTailwind: !!s.tailwind,
    isSteelySpirit: !!s.steelySpirit,
  };
}

/** Flatten the calc's damage (number | number[] | number[][]) into per-roll totals. */
function rollsOf(damage: number | number[] | number[][]): number[] {
  if (typeof damage === 'number') return [damage];
  if (damage.length && Array.isArray(damage[0])) {
    const hits = damage as number[][];
    return hits[0]!.map((_, i) => hits.reduce((sum, h) => sum + (h[i] ?? 0), 0));
  }
  return damage as number[];
}

/** Extract the per-hit damage (min/max) and hit count from multi-hit calc output, if any. */
function perHitOf(damage: number | number[] | number[][]): {
  hits: number;
  perMin: number;
  perMax: number;
} | null {
  if (Array.isArray(damage) && damage.length > 0 && Array.isArray(damage[0])) {
    const hits = damage as number[][];
    const first = hits[0]!;
    return { hits: hits.length, perMin: Math.min(...first), perMax: Math.max(...first) };
  }
  return null;
}

/**
 * Resolve a move's natural [min, max] hit range from the input (DB-sourced) with a fallback to
 * the calc library's move data. Returns null for single-hit moves.
 */
function naturalHitRange(moveName: string, input: CalcInput): { min: number; max: number } | null {
  const { minHits, maxHits } = input.move;
  if (minHits != null && maxHits != null && maxHits > 1) return { min: minHits, max: maxHits };
  const raw = gen().moves.get(toID(moveName)) as { multihit?: number | number[] } | undefined;
  const mh = raw?.multihit;
  if (typeof mh === 'number' && mh > 1) return { min: mh, max: mh };
  if (Array.isArray(mh) && mh.length >= 1 && typeof mh[0] === 'number') {
    const min = mh[0] as number;
    const max = mh.length >= 2 && typeof mh[1] === 'number' ? (mh[1] as number) : min;
    if (max > 1) return { min, max };
  }
  return null;
}

/** Terrain → the move types it boosts (×1.3) and weakens (×0.5). */
const TERRAIN_EFFECT: Record<string, { up: string[]; down: string[]; upMult: number }> = {
  Electric: { up: ['Electric'], down: [], upMult: 1.3 },
  Grassy: { up: ['Grass'], down: [], upMult: 1.3 },
  Psychic: { up: ['Psychic'], down: [], upMult: 1.3 },
  Misty: { up: [], down: ['Dragon'], upMult: 0.5 },
};

// The calc's exact ability move-power multipliers (mod ÷ 4096), so the chips show precisely what
// is applied. The fractions format to clean numbers (4915/4096 → ×1.2, 5325/4096 → ×1.3).
const ABILITY_1_2 = 4915 / 4096;
const ABILITY_1_3 = 5325 / 4096;
const ABILITY_1_5 = 6144 / 4096;
const ABILITY_1_25 = 5120 / 4096;

// The calc's exact item move-power multipliers (mod ÷ 4096), so the chips show precisely what is
// applied. The fractions format to clean numbers (5325/4096 → ×1.3, 4915/4096 → ×1.2,
// 4505/4096 → ×1.1, 5324/4096 → ×1.3).
const ITEM_GEM = 5325 / 4096; // a `<Type> Gem` (e.g. Normal Gem) on its type
const ITEM_TYPE = 4915 / 4096; // a type-boost item on its type, and Expert Belt (super effective)
const ITEM_BAND = 4505 / 4096; // Muscle Band (physical) / Wise Glasses (special)
const ITEM_LIFE_ORB = 5324 / 4096; // Life Orb, on every move

// The held item → the move type it boosts ×1.2 (the calc's `getItemBoostType`, for the items that
// exist here). A `<Type> Gem` boosts its type ×1.3 instead, so it is matched separately by name.
const ITEM_TYPE_BOOST: Record<string, PokemonType> = {
  'Miracle Seed': 'Grass',
  Charcoal: 'Fire',
  'Mystic Water': 'Water',
  Magnet: 'Electric',
  'Never-Melt Ice': 'Ice',
  'Black Belt': 'Fighting',
  'Soft Sand': 'Ground',
  'Sharp Beak': 'Flying',
  'Twisted Spoon': 'Psychic',
  'Silver Powder': 'Bug',
  'Hard Stone': 'Rock',
  'Spell Tag': 'Ghost',
  'Dragon Fang': 'Dragon',
  'Black Glasses': 'Dark',
  'Metal Coat': 'Steel',
  'Fairy Feather': 'Fairy',
  'Silk Scarf': 'Normal',
  'Poison Barb': 'Poison',
};

// Abilities that change a Normal move's type **and** add ×1.2 on top (the type change itself is
// already reflected in the move's type badge). Liquid Voice changes a sound move's type but adds
// no power, so it is not in this list.
const ATE_TYPE_CHANGE = new Set(['Aerilate', 'Pixilate', 'Refrigerate', 'Dragonize']);
// The calc's Ate type-change does not touch these moves.
const ATE_EXCLUDED_MOVES = new Set(['Weather Ball', 'Terrain Pulse', 'Struggle']);

/**
 * The **ability-driven move multipliers** active in a calculation, mirroring the calc's Champions
 * base-power logic exactly (the ability branches of `calculateBPModsChampions` plus the Ate
 * type-change boost). A Pokémon's ability boosts the power of certain moves — Aerilate ×1.2 on top
 * of its type change, Technician on weak moves, Strong Jaw on bite moves, Tough Claws on contact
 * moves, Sheer Force on moves with a side effect, … These surface as chips like STAB (e.g.
 * "Aerilate ×1.2").
 *
 * Covers the buffs fully determined by the inputs we collect. Niche ones needing data we don't
 * gather here (Rivalry's genders, Supreme Overlord's fainted allies, auras) are not surfaced.
 */
function abilityMoveModifiers(opts: {
  moveType: PokemonType;
  baseMoveType?: PokemonType;
  moveName?: string;
  attackerAbility?: string;
  defenderAbility?: string;
  move?: Move;
  weather?: Weather | null;
  attackerSpeed?: number;
  defenderSpeed?: number;
}): Modifier[] {
  const { moveType, baseMoveType, moveName, attackerAbility, defenderAbility, move, weather } = opts;
  const out: Modifier[] = [];
  const has = (a: string) => attackerAbility === a;

  // Ate type-change (Aerilate/Pixilate/Refrigerate/Dragonize): the type change is already shown on
  // the move's type badge; these add ×1.2 on top — only when they actually converted a Normal move.
  if (
    attackerAbility &&
    ATE_TYPE_CHANGE.has(attackerAbility) &&
    baseMoveType === 'Normal' &&
    !(moveName && ATE_EXCLUDED_MOVES.has(moveName))
  ) {
    out.push({ label: attackerAbility, value: ABILITY_1_2 });
  }
  // Move-flag / move-property buffs — the ability boosts this specific move.
  if (move && has('Technician') && move.bp <= 60) out.push({ label: 'Technician', value: ABILITY_1_5 });
  if (move && has('Strong Jaw') && move.flags.bite) out.push({ label: 'Strong Jaw', value: ABILITY_1_5 });
  if (move && has('Iron Fist') && move.flags.punch) out.push({ label: 'Iron Fist', value: ABILITY_1_2 });
  if (move && has('Tough Claws') && move.flags.contact)
    out.push({ label: 'Tough Claws', value: ABILITY_1_3 });
  if (move && has('Punk Rock') && move.flags.sound) out.push({ label: 'Punk Rock', value: ABILITY_1_3 });
  if (move && has('Mega Launcher') && move.flags.pulse)
    out.push({ label: 'Mega Launcher', value: ABILITY_1_5 });
  if (move && has('Sharpness') && move.flags.slicing) out.push({ label: 'Sharpness', value: ABILITY_1_5 });
  if (move && has('Sheer Force') && move.secondaries) out.push({ label: 'Sheer Force', value: ABILITY_1_3 });
  if (move && has('Reckless') && (move.recoil || move.hasCrashDamage))
    out.push({ label: 'Reckless', value: ABILITY_1_2 });
  // Type- or field-conditional buffs.
  if (has('Steely Spirit') && moveType === 'Steel') out.push({ label: 'Steely Spirit', value: ABILITY_1_5 });
  if (
    has('Sand Force') &&
    weather === 'Sand' &&
    (moveType === 'Rock' || moveType === 'Ground' || moveType === 'Steel')
  ) {
    out.push({ label: 'Sand Force', value: ABILITY_1_3 });
  }
  // Analytic: ×1.3 when the user acts last (a tie counts as last — matches the calc's turn order).
  if (has('Analytic') && (opts.attackerSpeed ?? 0) <= (opts.defenderSpeed ?? 0)) {
    out.push({ label: 'Analytic', value: ABILITY_1_3 });
  }
  // A defender ability that increases the damage it takes from this move: Dry Skin vs Fire (×1.25).
  if (defenderAbility === 'Dry Skin' && moveType === 'Fire') {
    out.push({ label: 'Dry Skin', value: ABILITY_1_25 });
  }

  return out;
}

/**
 * The **item-driven move multipliers** active in a calculation, mirroring the calc's Champions
 * item logic exactly (the item branches of `calculateBPModsChampions` and
 * `calculateFinalModsChampions`). A held item boosts the power of certain moves — a `<Type> Gem`
 * (e.g. Normal Gem) ×1.3 on its type, a type item (Miracle Seed ×1.2 on Grass, Charcoal on Fire, …)
 * on its type, Muscle Band ×1.1 on physical / Wise Glasses ×1.1 on special, Expert Belt ×1.2 on a
 * super-effective move, and Life Orb ×1.3 on every move. These surface as chips like STAB (e.g.
 * "Life Orb ×1.3", "Miracle Seed ×1.2").
 *
 * Metronome (boosts a move the user has already used this battle) depends on battle state we don't
 * collect here, so it is not surfaced.
 */
function itemMoveModifiers(opts: {
  item?: string | null;
  moveType: PokemonType;
  moveCategory: string;
  typeEff: number;
}): Modifier[] {
  const { item, moveType, moveCategory, typeEff } = opts;
  if (!item) return [];
  // `<Type> Gem` (e.g. Normal Gem) — ×1.3, matched by the exact name `${type} Gem` (the calc's rule).
  if (item === `${moveType} Gem`) return [{ label: item, value: ITEM_GEM }];
  // A type-boost item (Miracle Seed → Grass, Charcoal → Fire, …) — ×1.2, only on the boosted type.
  const boosted = ITEM_TYPE_BOOST[item];
  if (boosted === moveType) return [{ label: item, value: ITEM_TYPE }];
  // Muscle Band (physical) / Wise Glasses (special) — ×1.1.
  if (
    (item === 'Muscle Band' && moveCategory === 'Physical') ||
    (item === 'Wise Glasses' && moveCategory === 'Special')
  ) {
    return [{ label: item, value: ITEM_BAND }];
  }
  // Expert Belt — ×1.2, only on a super-effective move.
  if (item === 'Expert Belt' && typeEff > 1) return [{ label: item, value: ITEM_TYPE }];
  // Life Orb — ×1.3 on every move (its recoil is not a damage multiplier).
  if (item === 'Life Orb') return [{ label: item, value: ITEM_LIFE_ORB }];
  return [];
}

/**
 * The named damage multipliers active in a calculation, derived from the calc's authoritative
 * `rawDesc` flags plus STAB/type effectiveness (computed from the Pokémon and move types). Values
 * are the standard multipliers the calc actually applies; the UI renders these as chips
 * (e.g. "STAB ×1.5", "Reflect ×2/3").
 */
export function activeModifiers(opts: {
  rawDesc: RawDesc;
  moveType: PokemonType;
  /** The move's type before any ability type-change (for the Ate ×1.2 chip). */
  baseMoveType?: PokemonType;
  moveName?: string;
  moveCategory: string;
  attackerTypes: readonly string[];
  defenderTypes: readonly string[];
  attackerAbility?: string;
  defenderAbility?: string;
  /** The attacker's held item name (e.g. "Life Orb", "Miracle Seed") for the item chips. */
  attackerItem?: string | null;
  /** The calc's move object — flags / secondaries / recoil / base power for the ability chips. */
  move?: Move;
  /** The field weather (for Sand Force). */
  weather?: Weather | null;
  /** Effective Speed of each side, for Analytic's "acts last" condition. */
  attackerSpeed?: number;
  defenderSpeed?: number;
  singles: boolean;
}): Modifier[] {
  const { rawDesc, moveType, moveCategory, attackerTypes, defenderTypes, attackerAbility, attackerItem, singles } = opts;
  const out: Modifier[] = [];

  // Weather — only when the calc applied it (rawDesc.weather is set). Matches the calc exactly:
  //   • Sun boosts Fire ×1.5 and cuts Water ×0.5; Rain boosts Water ×1.5 and cuts Fire ×0.5
  //     (base power, any move category).
  //   • Sand boosts a Rock defender's Defense vs special moves; Snow boosts an Ice defender's
  //     Defense vs physical moves → damage ×⅔.
  const weather = rawDesc.weather;
  if (weather) {
    let wv: number | undefined;
    if (weather === 'Sun' || weather === 'Harsh Sunshine') {
      if (moveType === 'Fire') wv = 1.5;
      else if (moveType === 'Water') wv = 0.5;
    } else if (weather === 'Rain' || weather === 'Heavy Rain') {
      if (moveType === 'Water') wv = 1.5;
      else if (moveType === 'Fire') wv = 0.5;
    } else if (weather === 'Sand') {
      if (defenderTypes.includes('Rock') && moveCategory === 'Special') wv = 2 / 3;
    } else if (weather === 'Snow') {
      if (defenderTypes.includes('Ice') && moveCategory === 'Physical') wv = 2 / 3;
    }
    if (wv != null) out.push({ label: weather, value: wv });
  }

  // Terrain — only when it affects this move's type (the calc applies a ×1.3 boost).
  const terrain = rawDesc.terrain;
  if (terrain) {
    const eff = TERRAIN_EFFECT[terrain];
    if (eff) {
      if (eff.up.includes(moveType)) out.push({ label: `${terrain} Terrain`, value: eff.upMult });
      else if (eff.down.includes(moveType)) out.push({ label: `${terrain} Terrain`, value: 0.5 });
    }
  }

  // STAB — move type matches the attacker's type (Protean/Libero always grant it).
  // Adaptability doubles it to ×2.
  const hasStab =
    attackerTypes.includes(moveType) ||
    (!!attackerAbility && (attackerAbility === 'Protean' || attackerAbility === 'Libero'));
  if (hasStab) {
    const adapt = attackerAbility === 'Adaptability' && attackerTypes.includes(moveType);
    out.push({ label: 'STAB', value: adapt ? 2 : 1.5 });
  }

  // Ability move multipliers — the ability itself boosts this move's power (Aerilate ×1.2 on its
  // type change, Technician on weak moves, Strong Jaw on bite moves, …), surfaced like STAB.
  for (const m of abilityMoveModifiers(opts)) out.push(m);

  // Type effectiveness against the defender — computed once here (Expert Belt's chip needs it) and
  // shown as a chip below only when it is not neutral.
  const typeEff = typeEffectiveness(moveType, defenderTypes as readonly PokemonType[]);

  // Item move multipliers — the held item boosts this move's power (a `<Type> Gem` ×1.3, a type item
  // like Miracle Seed ×1.2 on its type, Muscle Band ×1.1 on physical, Expert Belt ×1.2 when super
  // effective, Life Orb ×1.3), surfaced like STAB.
  for (const m of itemMoveModifiers({ item: attackerItem, moveType, moveCategory, typeEff })) out.push(m);

  // Type effectiveness — only when not neutral, labelled by the outcome:
  // "Super Effective" (×2/×4) or "Resisted" (×½/×¼) instead of a bare "Type".
  if (typeEff !== 1) out.push({ label: typeEff > 1 ? 'Super Effective' : 'Resisted', value: typeEff });

  // Helping Hand — an ally doubles the next move.
  if (rawDesc.isHelpingHand) out.push({ label: 'Helping Hand', value: 1.5 });

  // Screens — ×½ in singles, ×⅔ in doubles.
  const screenMult = singles ? 0.5 : 2 / 3;
  if (rawDesc.isReflect) out.push({ label: 'Reflect', value: screenMult });
  if (rawDesc.isLightScreen) out.push({ label: 'Light Screen', value: screenMult });
  if (rawDesc.isAuroraVeil) out.push({ label: 'Aurora Veil', value: screenMult });

  // Friend Guard — doubles: damage dealt to a non-targeted ally is reduced.
  if (rawDesc.isFriendGuard) out.push({ label: 'Friend Guard', value: 0.75 });

  // Burn — physical damage halved.
  if (rawDesc.isBurned) out.push({ label: 'Burn', value: 0.5 });

  // Critical hit.
  if (rawDesc.isCritical) out.push({ label: 'Critical hit', value: 1.5 });

  return out;
}

/**
 * Abilities that set a **field weather** while the Pokémon is on the field, mapped to the weather
 * they produce. Only the setters present in this engine's ability pool actually occur (Drought,
 * Drizzle, Sand Stream, Snow Warning); the rest are kept for forward-compatibility.
 */
const WEATHER_BY_ABILITY: Record<string, Weather> = {
  Drought: 'Sun',
  'Desolate Land': 'Sun',
  Drizzle: 'Rain',
  'Primordial Sea': 'Rain',
  'Delta Stream': 'Rain',
  'Sand Stream': 'Sand',
  'Snow Warning': 'Snow',
  'Orichalcum Pulse': 'Sun',
};

/** Abilities that set a **field terrain** while the Pokémon is on the field (the game's names, and the older spellings). */
const TERRAIN_BY_ABILITY: Record<string, Terrain> = {
  'Electric Surge': 'Electric',
  'Hadron Engine': 'Electric',
  'Grassy Surge': 'Grassy',
  'Grass Surge': 'Grassy',
  'Misty Surge': 'Misty',
  'Psychic Surge': 'Psychic',
  'Psionic Surge': 'Psychic',
};

/** A Pokémon's types as it battles (a Mega's own), [] when the engine doesn't know it. */
export function monTypes(m: CalcMon): string[] {
  try {
    return [...buildPokemon({ species: m.species, ability: m.ability, item: null, nature: null }, 'mon').types];
  } catch {
    return [];
  }
}

/** Does this ability set the weather or terrain on entry (Drought, Grassy Surge…)? */
export const setsField = (ability: string | null | undefined): boolean => !!ability && (ability in WEATHER_BY_ABILITY || ability in TERRAIN_BY_ABILITY);

/**
 * The field weather/terrain resolved from a group of Pokémon's abilities, for the auto-set
 * feature. When several Pokémon set the *same* field (both weather, or both terrain), the
 * **slowest** Pokémon's effect wins (the lowest final Speed stat). Weather and terrain are
 * independent, so a weather-setter and a terrain-setter can both be active at once.
 */
export interface AutoFieldResult {
  weather: Weather | '';
  terrain: Terrain | '';
  /** Species slug whose ability set the weather (for UI display), or null. */
  weatherSource: string | null;
  /** Species slug whose ability set the terrain (for UI display), or null. */
  terrainSource: string | null;
}

/**
 * Resolve the field's weather and terrain from the Pokémon present. Each Pokémon's ability is
 * checked (via `CalcMon.ability`); the Pokémon's final Speed stat (level 50, from the given
 * nature/EVs) breaks ties — the slower one's field effect is applied. Unknown species are skipped
 * (their Speed defaults to 0, so they'd win a tie — but they have no valid ability in practice).
 * Manual overrides in the UI take precedence over this result.
 */
export function autoField(mons: CalcMon[]): AutoFieldResult {
  interface Setter {
    name: string;
    speed: number;
    weather: Weather | null;
    terrain: Terrain | null;
  }
  const setters: Setter[] = [];
  for (const m of mons) {
    if (!m.ability) continue;
    const weather = WEATHER_BY_ABILITY[m.ability] ?? null;
    const terrain = TERRAIN_BY_ABILITY[m.ability] ?? null;
    if (!weather && !terrain) continue;
    let speed: number;
    try {
      speed = buildPokemon(m, 'mon').stats.spe;
    } catch {
      speed = 0;
    }
    setters.push({ name: m.species, speed, weather, terrain });
  }
  // A teammate's weather / terrain move (Rain Dance, Electric Terrain): up once it's used, when no ability sets one.
  const byMove: Setter[] = [];
  for (const m of mons)
    for (const mv of m.moves ?? []) {
      const weather = WEATHER_BY_MOVE[mv] ?? null;
      const terrain = TERRAIN_BY_MOVE[mv] ?? null;
      if (weather || terrain) byMove.push({ name: m.species, speed: 0, weather, terrain });
    }

  const slowest = (kind: 'weather' | 'terrain'): Setter | undefined => {
    const arr = setters.filter((s) => s[kind]);
    if (!arr.length) return byMove.find((s) => s[kind]);
    return arr.reduce((best, s) => (s.speed < best.speed ? s : best));
  };

  // No setter: a Castform in a weather form means that weather is up (its form follows a setter's weather).
  const castform = mons.find((m) => CASTFORM_WEATHER[calcSpeciesName(m.species) ?? '']);
  const w = slowest('weather') ?? (castform && { name: castform.species, speed: 0, weather: CASTFORM_WEATHER[calcSpeciesName(castform.species)!]!, terrain: null });
  const t = slowest('terrain');
  return {
    weather: w?.weather ?? '',
    terrain: t?.terrain ?? '',
    weatherSource: w?.name ?? null,
    terrainSource: t?.name ?? null,
  };
}

/**
 * The analysis tools' field: the weather and terrain the two Pokémon's own abilities (and `fieldSetters`,
 * their teammates) set (Drought's sun,
 * Grassy Surge's terrain, Sand Stream's sand; the slower setter wins, as on entry), wherever the caller
 * left the field's weather / terrain unset (undefined; null or '' means "none" and is kept). So a Water
 * attack into Mega Charizard Y is halved by its own sun, Rillaboom's Grass attacks get its terrain, and
 * Tyranitar's Sp. Def its sand. The Calc page sets its own field (autoField with manual overrides).
 */
export function withAbilityField(input: CalcInput): CalcInput {
  const f = input.field ?? {};
  const support = teamSupport(input);
  const sides = support.attackerSide || support.defenderSide;
  if (f.weather !== undefined && f.terrain !== undefined && !sides) return input;
  const auto = autoField([input.attacker, input.defender, ...(input.fieldSetters ?? [])]);
  const weather = f.weather !== undefined ? f.weather : auto.weather || undefined;
  const terrain = f.terrain !== undefined ? f.terrain : auto.terrain || undefined;
  if (weather === f.weather && terrain === f.terrain && !sides) return input;
  // A side condition the caller set (true or false) stands; the teammates' fill in the rest.
  const side = (own: CalcSide | undefined, add: CalcSide | undefined) => (add ? { ...add, ...own } : own);
  const attackerSide = side(f.attackerSide, support.attackerSide);
  const defenderSide = side(f.defenderSide, support.defenderSide);
  return {
    ...input,
    field: {
      ...f,
      ...(weather !== undefined ? { weather } : {}),
      ...(terrain !== undefined ? { terrain } : {}),
      ...(attackerSide ? { attackerSide } : {}),
      ...(defenderSide ? { defenderSide } : {}),
    },
  };
}

const WEATHER_BY_MOVE: Record<string, Weather> = { 'Sunny Day': 'Sun', 'Rain Dance': 'Rain', Sandstorm: 'Sand', Snowscape: 'Snow', 'Chilly Reception': 'Snow' };
const TERRAIN_BY_MOVE: Record<string, Terrain> = { 'Electric Terrain': 'Electric', 'Grassy Terrain': 'Grassy', 'Psychic Terrain': 'Psychic', 'Misty Terrain': 'Misty' };
// Champions' ally-boosting abilities (Battery and Power Spot aren't in it).
const ALLY_ABILITY: Record<string, keyof CalcSide> = { 'Steely Spirit': 'steelySpirit' };
const SCREEN_MOVE: Record<string, keyof CalcSide> = { Reflect: 'reflect', 'Light Screen': 'lightScreen', 'Aurora Veil': 'auroraVeil' };

/**
 * What a Pokémon's teammates (`fieldSetters`, on `settersSide`) bring to one exchange beyond the weather and terrain
 * (autoField): an ally's Steely Spirit for its attacks and Friend Guard against hits on it,
 * which work as long as the ally is beside it; with `teamSupport`, also the moves used turn by turn: Helping Hand,
 * Reflect / Light Screen / Aurora Veil (in snow). A Pokémon is never its own ally. `labels` name each, and the
 * weather / terrain a teammate sets, for the tools' "with its team" figures ("Electric Terrain (Raichu)").
 */
export function teamSupport(input: Pick<CalcInput, 'attacker' | 'defender' | 'fieldSetters' | 'settersSide' | 'teamSupport' | 'field'>): {
  attackerSide?: CalcSide;
  defenderSide?: CalcSide;
  labels: string[];
} {
  const mates = input.fieldSetters ?? [];
  if (!mates.length) return { labels: [] };
  const onAttacker = (input.settersSide ?? 'attacker') === 'attacker';
  const self = norm((onAttacker ? input.attacker : input.defender).species);
  const allies = mates.filter((m) => norm(m.species) !== self);
  const name = (m: CalcMon) => calcSpeciesName(m.species) ?? m.species;
  const side: CalcSide = {};
  const labels: string[] = [];
  const auto = autoField([input.attacker, input.defender, ...mates]);
  const own = autoField([input.attacker, input.defender]);
  const weather = input.field?.weather !== undefined ? input.field.weather : auto.weather;
  if (auto.weather && auto.weather !== own.weather && input.field?.weather === undefined) labels.push(`${auto.weather} (${name(mates.find((m) => m.species === auto.weatherSource) ?? { species: auto.weatherSource! })})`);
  if (auto.terrain && auto.terrain !== own.terrain && input.field?.terrain === undefined) labels.push(`${auto.terrain} Terrain (${name(mates.find((m) => m.species === auto.terrainSource) ?? { species: auto.terrainSource! })})`);
  for (const m of allies) {
    if (onAttacker) {
      const k = m.ability ? ALLY_ABILITY[m.ability] : undefined;
      if (k && !side[k]) {
        side[k] = true;
        labels.push(`${m.ability} (${name(m)})`);
      }
      if (input.teamSupport && !side.helpingHand && m.moves?.includes('Helping Hand')) {
        side.helpingHand = true;
        labels.push(`Helping Hand (${name(m)})`);
      }
    } else {
      if (m.ability === 'Friend Guard' && !side.friendGuard) {
        side.friendGuard = true;
        labels.push(`Friend Guard (${name(m)})`);
      }
      if (input.teamSupport)
        for (const mv of m.moves ?? []) {
          const k = SCREEN_MOVE[mv];
          if (!k || side[k] || (k === 'auroraVeil' && weather !== 'Snow')) continue;
          side[k] = true;
          labels.push(`${mv} (${name(m)})`);
        }
    }
  }
  if (!Object.keys(side).length) return { labels };
  return onAttacker ? { attackerSide: side, labels } : { defenderSide: side, labels };
}

/** A move's values in the regulation being analysed (balance changes): power, accuracy, priority. */
export type MoveOverride = { basePower?: number | null; accuracy?: number | null; priority?: number };
let moveOverrides: (() => Readonly<Record<string, MoveOverride>> | undefined) | null = null;
/** The host's regulation scope for moves (the server: the request's format's balance changes, mechanicsScope.ts). */
export function setMoveOverridesScope(fn: typeof moveOverrides): void {
  moveOverrides = fn;
}

/**
 * Results of recent calculations, per mechanics scope (the request's move overrides, by object, and the legacy era):
 * the team tools ask the same calculations over and over (one Auto Finish made 1.31 million calls for 490,000
 * different inputs, 2026-11-28). The oldest are dropped past CALC_CACHE_MAX. Results are frozen: callers only read them.
 */
const CALC_CACHE_MAX = 60_000;
const calcCache = new WeakMap<object, Map<string, CalcOutput>>();
const NO_OVERRIDES = {};

export function calculateDamage(raw: CalcInput): CalcOutput {
  const scope = moveOverrides?.() ?? NO_OVERRIDES;
  let cache = calcCache.get(scope);
  if (!cache) calcCache.set(scope, (cache = new Map()));
  const g = gen();
  const key = `${eraScope?.() ?? ''}${g === unrestrictedGen?.gen ? 'u' : ''}|${isChampions(g) ? championsGen?.key ?? '' : ''}|${JSON.stringify(raw)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const out = calculateUncached(raw);
  Object.freeze(out.rolls);
  Object.freeze(out);
  if (cache.size >= CALC_CACHE_MAX) {
    let n = CALC_CACHE_MAX / 10; // drop the oldest tenth (a Map keeps insertion order)
    for (const k of cache.keys()) {
      cache.delete(k);
      if (--n <= 0) break;
    }
  }
  cache.set(key, out);
  return out;
}

/**
 * Damage effects of the ChampionsDex additions that the calc library's Champions formula has no code for (it was written
 * for Champions' first list; Scarlet / Violet's formula has them). Applied only while the library's Champions data lacks
 * the entry, so a library release that adds one takes over. Stat multipliers are applied to the calculation's own copy
 * of the raw stat (the game chains them with the other stat modifiers: at most a point of rounding apart). Power from HP
 * (Dragon Energy, Crush Grip) is given to the move as its base power.
 */
const notInCalc = (kind: 'abilities' | 'items' | 'moves', name: string | undefined) =>
  !!name && isChampions(gen()) && !(GEN[kind] as unknown as Store).get(toID(name));
const pokeRound = (n: number) => (n % 1 > 0.5 ? Math.ceil(n) : Math.floor(n));
function additionPower(moveName: string, attacker: Pokemon, defender: Pokemon): number | undefined {
  if (!notInCalc('moves', moveName)) return undefined;
  if (moveName === 'Dragon Energy') return Math.max(1, Math.floor((150 * attacker.curHP()) / attacker.maxHP()));
  if (moveName === 'Crush Grip') {
    const bp = 100 * Math.floor((defender.curHP() * 4096) / defender.maxHP());
    return Math.floor(Math.floor((120 * bp + 2048 - 1) / 4096) / 100) || 1;
  }
  return undefined;
}
/** The move counts as Fire for Flash Fire's boost: a Fire move, or Weather Ball in the sun (Mega Sol's own sun too). */
const firesFire = (move: Move, attacker: Pokemon, field?: Field) =>
  move.hasType('Fire') ||
  (move.named('Weather Ball') && (!!field?.hasWeather('Sun', 'Harsh Sunshine') || attacker.hasAbility('Mega Sol')));
/** Doubling the move's base power doubles the power the formula works out (false: power it computes itself, Low Kick). */
function powerFromBp(attacker: Pokemon, defender: Pokemon, move: Move, field: Field | undefined, twice: Move): boolean {
  const power = (m: Move) =>
    calculateBasePowerChampions(gen(), attacker.clone(), defender.clone(), m.clone(), (field ?? new Field()).clone(), false, {} as never, 1);
  return power(twice) > power(move);
}
function withAdditions(
  attacker: Pokemon,
  defender: Pokemon,
  move: Move,
  field?: Field,
  flashFire = false,
): { attacker: Pokemon; defender: Pokemon; move?: Move; labels: Modifier[] } | null {
  const labels: Modifier[] = [];
  const physical = move.category === 'Physical';
  const special = move.category === 'Special';
  const own = !move.named('Body Press', 'Foul Play');
  const hitsPhysical = move.overrideDefensiveStat === 'def' || physical;
  const atk: [number, string][] = [];
  const it = attacker.item;
  if (own && physical && it === 'Choice Band' && notInCalc('items', it)) atk.push([6144, it]);
  if (own && special && it === 'Choice Specs' && notInCalc('items', it)) atk.push([6144, it]);
  const ab = attacker.ability;
  if (own && ab === 'Transistor' && move.hasType('Electric') && notInCalc('abilities', ab)) atk.push([5325, ab]);
  if (own && ab === "Dragon's Maw" && move.hasType('Dragon') && notInCalc('abilities', ab)) atk.push([6144, ab]);
  // Toxic Boost: Champions doubles a poisoned Pokémon's physical moves' base power (Showdown's champions mod; Scarlet /
  // Violet's was ×1.5). The doubled power goes to the move, chained with its other power modifiers as the game does; a
  // move whose power the formula works out itself (Low Kick) takes the ×2 on its Attack instead.
  let twice: Move | undefined;
  if (ab === 'Toxic Boost' && physical && attacker.hasStatus('psn', 'tox') && notInCalc('abilities', ab)) {
    const m = move.clone();
    m.bp = move.bp * 2;
    m.overrides = { ...(move.overrides ?? {}), basePower: m.bp };
    if (powerFromBp(attacker, defender, move, field, m)) {
      twice = m;
      labels.push({ label: ab, value: 2 });
    } else atk.push([8192, ab]);
  }
  // Flash Fire's boost, on its own (the checkbox): the formula already gives it to a Flash Fire Pokémon whose ability is
  // switched on, so only the label is added then.
  const flashFireOn = flashFire && isChampions(gen()) && firesFire(move, attacker, field);
  if (flashFireOn && attacker.hasAbility('Flash Fire') && attacker.abilityOn) labels.push({ label: 'Flash Fire', value: 1.5 });
  else if (flashFireOn) atk.push([6144, 'Flash Fire']);
  // An ally's Steely Spirit: the Champions formula has no code for it (Scarlet / Violet's: an attack modifier).
  if (own && field?.attackerSide.isSteelySpirit && move.hasType('Steel') && isChampions(gen())) atk.push([6144, 'Steely Spirit']);
  const def: [number, string][] = [];
  if (!hitsPhysical && defender.item === 'Assault Vest' && notInCalc('items', defender.item)) def.push([6144, defender.item]);
  const moldBreaker = attacker.hasAbility('Mold Breaker', 'Teravolt', 'Turboblaze');
  const stormDrain = defender.ability === 'Storm Drain' && move.hasType('Water') && !moldBreaker && notInCalc('abilities', 'Storm Drain');
  if (!atk.length && !def.length && !stormDrain && !twice && !labels.length) return null;
  const scaled = (mon: Pokemon, stat: 'atk' | 'spa' | 'spd', mods: [number, string][]) => {
    const c = mon.clone();
    let v = c.rawStats[stat];
    for (const [m, label] of mods) {
      v = pokeRound((v * m) / 4096);
      labels.push({ label, value: m / 4096 });
    }
    (c.rawStats as Record<string, number>)[stat] = v;
    return c;
  };
  // Fresh copies (the formula changes its inputs: Intimidate's boosts), the stat set after copying (a copy recomputes it).
  const a = atk.length ? scaled(attacker, physical ? 'atk' : 'spa', atk) : attacker.clone();
  const d = def.length ? scaled(defender, 'spd', def) : defender.clone();
  // Storm Drain's Water immunity, as the formula already reads Water Absorb's.
  if (stormDrain) (d as { ability: string }).ability = 'Water Absorb';
  return { attacker: a, defender: d, move: twice, labels };
}

function calculateUncached(raw: CalcInput): CalcOutput {
  const ov = moveOverrides?.()?.[raw.move.name];
  const input: CalcInput = ov
    ? {
        ...raw,
        move: {
          ...raw.move,
          ...(ov.basePower != null && raw.move.basePower == null ? { basePower: ov.basePower } : {}),
          ...('accuracy' in ov ? { accuracy: ov.accuracy } : {}),
        },
      }
    : raw;
  const attacker = buildPokemon(input.attacker, 'attacker');
  const defender = buildPokemon(input.defender, 'defender');
  const moveName = lookup('moves', input.move.name);
  const bp = effectiveBasePower(input.move) ?? additionPower(moveName, attacker, defender);
  const move = new Move(gen(), moveName, {
    isCrit: !!input.move.crit,
    hits: input.move.hits,
    ability: attacker.ability,
    item: attacker.item,
    species: attacker.name,
    ...(bp != null || ov?.priority != null ? { overrides: { ...(bp != null ? { basePower: bp } : {}), ...(ov?.priority != null ? { priority: ov.priority } : {}) } } : {}),
  });
  const f = input.field ?? {};
  const field = new Field({
    gameType: f.format ?? 'Doubles',
    weather: f.weather ?? undefined,
    terrain: f.terrain ?? undefined,
    attackerSide: sideOptions(f.attackerSide),
    defenderSide: sideOptions(f.defenderSide),
  });

  // Champions' formula, with the effects of the database's additions it doesn't know (withAdditions).
  const run = (a: Pokemon, d: Pokemon) => {
    const add = withAdditions(a, d, move, field, !!input.attacker.flashFire);
    return add
      ? { r: calculateChampions(gen(), add.attacker, add.defender, add.move ?? move.clone(), field.clone()), labels: add.labels }
      : { r: calculate(gen(), a, d, move, field), labels: [] as Modifier[] };
  };
  const { r: result, labels: additionLabels } = run(attacker, defender);
  // The engine applies ability type changes (Liquid Voice, Aerilate, Pixilate, Refrigerate,
  // Dragonize) and Weather Ball / Terrain Pulse to a **cloned** move — the effective type is on
  // `result.move.type` (plus `rawDesc.moveType` for the weather/terrain moves). The `move` object
  // we built keeps the base type, so everything we surface here must read the clone.
  const effectiveMoveType = (result.rawDesc.moveType ?? result.move.type) as PokemonType;
  let rolls = rollsOf(result.damage as number | number[] | number[][]);
  let min = Math.min(...rolls);
  let max = Math.max(...rolls);
  const maxHp = defender.maxHP();
  // Truncate to one decimal, like Showdown's calc (desc.ts toDisplay); rounding showed 0.1% more.
  const pct = (n: number) => Math.floor((n * 1000) / maxHp) / 10;

  // Healing. Two kinds:
  //   • Ally-heal (Pollen Puff): heals the *defender* — the ally being targeted — by `allyHeal`%,
  //     and deals no damage. Only applies when the defender is an ally (`defenderIsAlly`); against
  //     an opponent the move deals its normal damage (handled in the else path below).
  //   • Fixed heal (Life Dew, Synthesis, …): always heals the heal target by `healing`%.
  let heal: CalcOutput['heal'] = null;
  let heals = false;
  const allyHeal = input.move.allyHeal;
  if (allyHeal != null && allyHeal > 0 && input.defenderIsAlly) {
    heals = true;
    heal = {
      amount: Math.max(1, Math.round((maxHp * allyHeal) / 100)),
      maxHp,
      percent: allyHeal,
      targetSpecies: defender.name,
    };
  } else {
    const fixedHeal = input.move.healing;
    if (fixedHeal != null && fixedHeal > 0 && input.healTarget) {
      heals = true;
      const target = buildPokemon(input.healTarget, 'heal target');
      const tMax = target.maxHP();
      heal = {
        amount: Math.max(1, Math.round((tMax * fixedHeal) / 100)),
        maxHp: tMax,
        percent: fixedHeal,
        targetSpecies: target.name,
      };
    }
  }
  // A move that heals its target restores HP instead of dealing damage.
  if (heals) {
    rolls = [0];
    min = 0;
    max = 0;
  }

  // A 0-damage result that is a **type immunity** (the move's type is immune to one of the defender's
  // types): name it — e.g. "Ghost is immune to Fighting" or "Steel is immune to Poison". Ability
  // immunities (Levitate vs Ground) and 0-power moves aren't type immunities, so they stay null.
  let immunity: CalcOutput['immunity'] = null;
  if (max === 0 && !heals) {
    // Use the **effective** type: an ability can change what the immunity is about —
    // e.g. Dragonize's Double-Edge (Normal → Dragon) is immune to Fairy, the Normal base isn't.
    const immune = immuneTypes(effectiveMoveType, defender.types as PokemonType[]);
    if (immune.length > 0) {
      immunity = {
        moveType: effectiveMoveType,
        defenderTypes: immune,
        text:
          immune.length === 1
            ? `${immune[0]} is immune to ${effectiveMoveType}`
            : `${immune.join(' and ')} are immune to ${effectiveMoveType}`,
      };
    }
  }

  let ko: CalcOutput['ko'] = { text: '', chance: null, hits: 0 };
  // The engine's description text is read lazily: building it reruns the KO-chance sums, and the analysis (millions of
  // calcs for a team rating) never reads it; the damage calculator page does.
  let description: () => string;
  if (max === 0) {
    const text = heal
      ? `${attacker.name} ${moveName} vs. ${defender.name}: restores ${heal.percent}% of ${heal.targetSpecies}'s max HP (${heal.amount}/${heal.maxHp} HP)`
      : `${attacker.name} ${moveName} vs. ${defender.name}: 0 damage`;
    description = () => text;
  } else {
    const k = result.kochance();
    ko = { text: k.text, chance: k.chance ?? null, hits: k.n };
    let text: string | undefined;
    description = () => (text ??= result.desc());
    // Single-use items protect against one hit only. The library halves *every* hit for a resist
    // berry when counting hits to KO, and ignores Focus Sash; recount with the item spent on the
    // first hit (single-hit moves; a multi-hit move breaks a Sash and the library handles berries).
    const multi = (perHitOf(result.damage as number | number[] | number[][])?.hits ?? 1) > 1;
    const item = defender.item ?? '';
    if (!multi && !heal) {
      if (RESIST_BERRIES.has(item)) {
        const plain = rollsOf(
          run(attacker, buildPokemon({ ...input.defender, item: null }, 'defender')).r.damage as number | number[] | number[][],
        );
        if (Math.max(...plain) > max) ko = singleUseKo(rolls, plain, defender.curHP(), `(${item} eaten on the first hit)`);
      } else if (item === 'Focus Sash' && defender.curHP() >= maxHp && max >= maxHp) {
        ko = singleUseKo(rolls.map((r) => Math.min(r, maxHp - 1)), rolls, maxHp, '(Focus Sash takes the first hit)');
      } else if (
        // Sturdy works like a Sash that never runs out at full HP; Mold Breaker and co. ignore it.
        (input.defender.ability ?? '').toLowerCase() === 'sturdy' &&
        !['mold breaker', 'teravolt', 'turboblaze'].includes((input.attacker.ability ?? '').toLowerCase()) &&
        defender.curHP() >= maxHp && max >= maxHp
      ) {
        ko = singleUseKo(rolls.map((r) => Math.min(r, maxHp - 1)), rolls, maxHp, '(Sturdy holds on at 1 HP)');
      }
    }
  }

  // Multi-hit moves: per-hit damage, the effective hit range (Loaded Dice / Skill Link), and the
  // chance the move lands the selected number of hits. Single-hit and healing moves get null.
  let multiHit: CalcOutput['multiHit'] = null;
  if (!heal) {
    const natural = naturalHitRange(moveName, input);
    if (natural) {
      const loadedDice = isLoadedDice(input.attacker.item);
      const skillLink = isSkillLink(input.attacker.ability);
      const eff = effectiveHitRange(natural.min, natural.max, { loadedDice, skillLink });
      const p = perHitChance(
        input.move.accuracy,
        input.attacker.accStage,
        input.defender.evaStage,
      );
      const per = perHitOf(result.damage as number | number[] | number[][]);
      const hits = per?.hits ?? eff.max;
      const perMin = per?.perMin ?? Math.round(min / hits);
      const perMax = per?.perMax ?? Math.round(max / hits);
      const modifiers: string[] = [];
      if (loadedDice) modifiers.push('Loaded Dice');
      if (skillLink) modifiers.push('Skill Link');
      multiHit = {
        naturalMin: natural.min,
        naturalMax: natural.max,
        minHits: eff.min,
        maxHits: eff.max,
        hits,
        perHit: {
          min: perMin,
          max: perMax,
          minPercent: pct(perMin),
          maxPercent: pct(perMax),
        },
        chance: chanceExactlyHits(hits, eff.min, eff.max, p),
        modifiers,
      };
    }
  }

  const modifiers = activeModifiers({
    rawDesc: result.rawDesc,
    // The **effective** move type: Weather Ball (Normal) becomes Fire under Sun, Liquid Voice's
    // Hyper Voice becomes Water, Aerilate's Double-Edge Flying, Pixilate's Double-Edge Fairy, …
    // STAB, type effectiveness, weather and terrain are judged by the type the calc actually used.
    moveType: effectiveMoveType,
    // The move's type **before** any ability type-change — the Ate ×1.2 chip applies only when the
    // ability actually converted a Normal move (move.type is the uncloned base; the calc mutates
    // only its own clone).
    baseMoveType: move.type as PokemonType,
    moveName,
    moveCategory: move.category,
    attackerTypes: attacker.types,
    defenderTypes: defender.types,
    attackerAbility: attacker.ability,
    defenderAbility: defender.ability,
    // The held item (e.g. "Life Orb", "Miracle Seed") for the item move-multiplier chips.
    attackerItem: attacker.item,
    // The calc's move (base power + flags / secondaries / recoil) and the field, for the ability
    // move-multiplier chips (Technician, Strong Jaw, Tough Claws, …) and Analytic's turn order.
    move,
    weather: f.weather,
    attackerSpeed: attacker.stats.spe,
    defenderSpeed: defender.stats.spe,
    singles: field.gameType === 'Singles',
  });

  const out: Omit<CalcOutput, 'description'> = {
    attacker: {
      species: attacker.name,
      ability: attacker.ability ?? null,
      item: attacker.item ?? null,
      stats: toStats(attacker.stats),
    },
    defender: {
      species: defender.name,
      ability: defender.ability ?? null,
      item: defender.item ?? null,
      stats: toStats(defender.stats),
      maxHp,
      currentHp: defender.curHP(),
    },
    move: {
      name: moveName,
      // The **effective** type (Liquid Voice's Hyper Voice is Water, Aerilate's Double-Edge
      // Flying, …), which is what the damage and STAB/type chips above are based on.
      type: effectiveMoveType,
      category: move.category,
      // The calc changes a **clone** of the move (result.move): Expanding Force in Psychic Terrain becomes
      // 120 power and hits both foes there, so power and spread are read from it, not from `move`.
      basePower: Number((result.rawDesc as { moveBP?: number }).moveBP ?? result.move.bp ?? move.bp),
      // Same rule the calc uses for the 0.75× spread modifier.
      isSpread:
        field.gameType !== 'Singles' && ['allAdjacent', 'allAdjacentFoes'].includes(result.move.target ?? move.target),
      priority:
        (move.priority ?? 0) +
        (moveName === 'Grassy Glide' && f.terrain === 'Grassy' && !attacker.hasType('Flying') && attacker.ability !== 'Levitate' && attacker.item !== 'Air Balloon' ? 1 : 0),
    },
    modifiers: additionLabels.length ? [...modifiers, ...additionLabels] : modifiers,
    rolls,
    min,
    max,
    minPercent: pct(min),
    maxPercent: pct(max),
    ko,
    immunity,
    heal,
    multiHit,
  };
  return Object.defineProperty(out, 'description', { get: description, enumerable: true }) as CalcOutput;
}

/**
 * A Pokémon's **effective stats** — the final values the engine actually uses, after stat
 * boosts (e.g. a +1 Speed stage), held-item stat effects (Choice Scarf, Iron Ball, …),
 * ability stat modifiers (Huge Power, Guts, …), and weather/terrain interactions
 * (Swift Swim in Rain, Chlorophyll in Sun, …).
 *
 * The engine only surfaces these as a side effect of `calculate` (see `Result.attacker.stats`),
 * so we run a throwaway neutral matchup: the target Pokémon as attacker, a stat-neutral dummy
 * defender, and a plain damaging move. Only the attacker's effective stats are read back, so the
 * dummy defender and move are irrelevant to the result.
 *
 * Kept on the server because `@smogon/calc` stays out of the web bundle (see `hitChance.ts`);
 * the calc page fetches this from `/api/calc/stats`.
 */
export function effectiveStats(mon: CalcMon, field?: CalcInput['field']): StatTable {
  const attacker = buildPokemon(mon, 'attacker');
  // Pikachu's abilities (Static / Lightning Rod) don't modify stats, so it can't distort the
  // attacker's effective stats (e.g. via Intimidate dropping its Atk).
  const defender = new Pokemon(gen(), 'Pikachu', {} as never);
  const move = new Move(gen(), 'Tackle', {
    ability: attacker.ability,
    item: attacker.item,
    species: attacker.name,
  } as never);
  const f = field ?? {};
  const fld = new Field({
    gameType: f.format ?? 'Doubles',
    weather: f.weather ?? undefined,
    terrain: f.terrain ?? undefined,
    attackerSide: sideOptions(f.attackerSide),
    defenderSide: sideOptions(f.defenderSide),
  });
  const result = calculate(gen(), attacker, defender, move, fld);
  return toStats(result.attacker.stats);
}
