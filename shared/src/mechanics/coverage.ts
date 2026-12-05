import { TYPES } from '../constants';
import type { PokemonType } from '../types';
import { typeEffectiveness } from './typeChart';

/**
 * Type-based coverage helpers for the team builder and analysis. These use the type
 * chart plus abilities that change type matchups; full damage (items, stats, field)
 * belongs to the damage engine.
 */

/** Abilities that make the holder immune to a type. Eelevate is Champions-only (floats). */
export const ABILITY_TYPE_IMMUNITIES: Record<string, PokemonType> = {
  Levitate: 'Ground',
  Eelevate: 'Ground',
  'Earth Eater': 'Ground',
  'Flash Fire': 'Fire',
  'Well-Baked Body': 'Fire',
  'Water Absorb': 'Water',
  'Storm Drain': 'Water',
  'Dry Skin': 'Water',
  'Volt Absorb': 'Electric',
  'Lightning Rod': 'Electric',
  'Motor Drive': 'Electric',
  'Sap Sipper': 'Grass',
};

/** Abilities that scale damage taken from a type (applied on top of the type chart). */
export const ABILITY_TYPE_MODIFIERS: Record<string, Partial<Record<PokemonType, number>>> = {
  'Thick Fat': { Fire: 0.5, Ice: 0.5 },
  Heatproof: { Fire: 0.5 },
  'Water Bubble': { Fire: 0.5 },
  'Purifying Salt': { Ghost: 0.5 },
  Fluffy: { Fire: 2 },
  'Dry Skin': { Fire: 1.25 },
};

export interface Defender {
  types: readonly PokemonType[];
  ability?: string | null;
}

/** Damage multiplier a Pokémon takes from an attacking type, including its ability. */
export function damageTakenMultiplier(attacking: PokemonType, d: Defender): number {
  if (d.ability && ABILITY_TYPE_IMMUNITIES[d.ability] === attacking) return 0;
  const mod = d.ability ? (ABILITY_TYPE_MODIFIERS[d.ability]?.[attacking] ?? 1) : 1;
  return typeEffectiveness(attacking, d.types) * mod;
}

export interface DefensiveProfile {
  multipliers: Record<PokemonType, number>;
  /** Sorted by multiplier, highest first (4× before 2×). */
  weak: PokemonType[];
  resist: PokemonType[];
  immune: PokemonType[];
}

export function defensiveProfile(
  types: readonly PokemonType[],
  ability?: string | null,
): DefensiveProfile {
  const multipliers = Object.fromEntries(
    TYPES.map((t) => [t, damageTakenMultiplier(t, { types, ability })]),
  ) as Record<PokemonType, number>;
  const by = (pred: (m: number) => boolean) => TYPES.filter((t) => pred(multipliers[t]));
  return {
    multipliers,
    weak: by((m) => m > 1).sort((a, b) => multipliers[b] - multipliers[a]),
    resist: by((m) => m > 0 && m < 1),
    immune: by((m) => m === 0),
  };
}

export interface CoverageTarget extends Defender {
  name: string;
}

export interface TargetCoverage {
  name: string;
  /** Best multiplier any of the attacking types achieves (0 if all are blocked). */
  best: number;
  bestTypes: PokemonType[];
}

export interface OffensiveCoverage {
  targets: TargetCoverage[];
  superEffective: string[];
  neutral: string[];
  resisted: string[];
  immune: string[];
}

/** How well a set of attacking (move) types hits each target. */
export function offensiveCoverage(
  attackTypes: readonly PokemonType[],
  targets: readonly CoverageTarget[],
): OffensiveCoverage {
  const unique = [...new Set(attackTypes)];
  const result: OffensiveCoverage = {
    targets: [],
    superEffective: [],
    neutral: [],
    resisted: [],
    immune: [],
  };
  for (const target of targets) {
    let best = 0;
    let bestTypes: PokemonType[] = [];
    for (const t of unique) {
      const m = damageTakenMultiplier(t, target);
      if (m > best) [best, bestTypes] = [m, [t]];
      else if (m === best && m > 0) bestTypes.push(t);
    }
    result.targets.push({ name: target.name, best, bestTypes });
    const bucket =
      best > 1
        ? result.superEffective
        : best === 1
          ? result.neutral
          : best > 0
            ? result.resisted
            : result.immune;
    bucket.push(target.name);
  }
  return result;
}

/** Single defending types that none of the attacking types hit super effectively. */
export function typesNotHitSuperEffectively(attackTypes: readonly PokemonType[]): PokemonType[] {
  return TYPES.filter((def) => !attackTypes.some((atk) => typeEffectiveness(atk, [def]) > 1));
}

export interface TeamTypeSummary {
  type: PokemonType;
  weak: number;
  resist: number;
  immune: number;
  neutral: number;
  /** Shared weakness: `gapWeak`+ members weak, or `gapWeakUnresisted`+ weak with nothing resisting or immune. */
  isGap: boolean;
}

/** Per attacking type, how many team members are weak, resist or are immune. */
export function teamDefense(
  members: readonly Defender[],
  { gapWeak = 3, gapWeakUnresisted = 2 }: { gapWeak?: number; gapWeakUnresisted?: number } = {},
): TeamTypeSummary[] {
  return TYPES.map((type) => {
    const ms = members.map((m) => damageTakenMultiplier(type, m));
    const weak = ms.filter((m) => m > 1).length;
    const resist = ms.filter((m) => m > 0 && m < 1).length;
    const immune = ms.filter((m) => m === 0).length;
    return {
      type,
      weak,
      resist,
      immune,
      neutral: ms.length - weak - resist - immune,
      isGap: weak >= gapWeak || (weak >= gapWeakUnresisted && resist + immune === 0),
    };
  });
}

/** A team has this many slots; the additive Team rating counts an empty one as nothing. */
export const TEAM_SLOTS = 6;

/** One member's type profile as bit masks over TYPES: types it is weak to, types it resists or is immune to, types its attacks hit super effectively. */
export interface CoverageProfile {
  weak: number;
  safe: number;
  hits: number;
}

export function coverageProfile(member: Defender, attackTypes: readonly PokemonType[]): CoverageProfile {
  let weak = 0;
  let safe = 0;
  let hits = 0;
  TYPES.forEach((t, i) => {
    const m = damageTakenMultiplier(t, member);
    if (m > 1) weak |= 1 << i;
    else if (m < 1) safe |= 1 << i;
    if (attackTypes.some((a) => typeEffectiveness(a, [t]) > 1)) hits |= 1 << i;
  });
  return { weak, safe, hits };
}

/**
 * The Team rating's coverage part, additive over the six slots: the best, over every group of the
 * members, of that group's coverage (1 − (shared weaknesses + offenseGapWeight × types nothing hits
 * super effectively) / coverageZeroAt, as teamDefense / typesNotHitSuperEffectively count them) × its
 * share of the six slots. Adding a Pokémon only adds groups to choose from, so it never lowers the part
 * (a Pokémon that shares a weakness is still better than an empty slot: you can leave it on the bench),
 * and a full team that covers everything still scores 1.
 */
export function additiveCoverage(
  profiles: readonly CoverageProfile[],
  o: { gapWeak?: number; gapWeakUnresisted?: number; offenseGapWeight: number; coverageZeroAt: number },
): number {
  const n = profiles.length;
  const gapWeak = o.gapWeak ?? 3;
  const gapUnresisted = o.gapWeakUnresisted ?? 2;
  let best = 0;
  for (let mask = 1; mask < 1 << n; mask++) {
    let size = 0;
    let hits = 0;
    for (let k = 0; k < n; k++)
      if (mask & (1 << k)) {
        size++;
        hits |= profiles[k]!.hits;
      }
    if (size / TEAM_SLOTS <= best) continue; // even perfect coverage can't beat the best so far
    let gaps = 0;
    let unhit = 0;
    for (let t = 0; t < TYPES.length; t++) {
      const bit = 1 << t;
      if (!(hits & bit)) unhit++;
      let weak = 0;
      let safe = 0;
      for (let k = 0; k < n; k++)
        if (mask & (1 << k)) {
          if (profiles[k]!.weak & bit) weak++;
          else if (profiles[k]!.safe & bit) safe++;
        }
      if (weak >= gapWeak || (weak >= gapUnresisted && safe === 0)) gaps++;
    }
    const raw = Math.min(1, Math.max(0, 1 - (gaps + o.offenseGapWeight * unhit) / o.coverageZeroAt));
    const v = (raw * Math.min(size, TEAM_SLOTS)) / TEAM_SLOTS;
    if (v > best) best = v;
  }
  return best;
}
