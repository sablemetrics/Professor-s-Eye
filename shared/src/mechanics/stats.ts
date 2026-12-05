import { STAT_KEYS } from '../constants';
import type { StatKey, StatTable } from '../types';
import { natureMultiplier } from './natures';

/**
 * Pokémon Champions stats. Every Pokémon is level 50 with fixed IVs; training uses
 * stat points (SP): up to 32 per stat and 66 in total, each adding +1 to the stat.
 *   HP    = base + SP + 75
 *   Other = floor(nature × (base + SP + 20))
 * Same formula as @smogon/calc's Champions mode (cross-checked in stats.test.ts).
 */
export const CHAMPIONS_LEVEL = 50;
export const MAX_SP_PER_STAT = 32;
export const MAX_SP_TOTAL = 66;

export function calcStat(stat: StatKey, base: number, sp = 0, nature?: string | null): number {
  if (stat === 'hp') return base === 1 ? 1 : base + sp + 75; // base 1 = Shedinja-style fixed HP
  return Math.floor(natureMultiplier(nature, stat) * (base + sp + 20));
}

export function calcStats(
  base: StatTable,
  sp: Partial<StatTable> = {},
  nature?: string | null,
): StatTable {
  return Object.fromEntries(
    STAT_KEYS.map((k) => [k, calcStat(k, base[k], sp[k] ?? 0, nature)]),
  ) as StatTable;
}

/** Problems with a stat point spread; empty when it's legal. */
export function validateSpread(sp: Partial<StatTable>): string[] {
  const errors: string[] = [];
  let total = 0;
  for (const k of STAT_KEYS) {
    const v = sp[k] ?? 0;
    if (!Number.isInteger(v) || v < 0) errors.push(`${k}: stat points must be a whole number ≥ 0`);
    else if (v > MAX_SP_PER_STAT) errors.push(`${k}: at most ${MAX_SP_PER_STAT} stat points`);
    total += Math.max(0, v);
  }
  if (total > MAX_SP_TOTAL) errors.push(`total: ${total} stat points (max ${MAX_SP_TOTAL})`);
  return errors;
}

/**
 * A spread worth storing for a team: legal (validateSpread) and actually spent. With every stat at 4
 * or less it is a misreading (Champions stat points read as old EVs: 32 → 4) or no spread at all
 * (all zero); no real Champions spread looks like that.
 */
export function isUsableSpread(sp: Partial<StatTable> | null | undefined): boolean {
  return !!sp && validateSpread(sp).length === 0 && STAT_KEYS.some((k) => (sp[k] ?? 0) > 4);
}

/** Stat point range a stat can reach, e.g. for "Max Stats" displays: [0 SP, 32 SP]. */
export function statRange(stat: StatKey, base: number, nature?: string | null): [number, number] {
  return [calcStat(stat, base, 0, nature), calcStat(stat, base, MAX_SP_PER_STAT, nature)];
}

/**
 * In-battle stat stage multiplier (−6…+6) for Atk/Def/SpA/SpD/Spe: (2 + s) / 2 or 2 / (2 − s).
 * Accuracy/evasion use thirds instead and aren't covered here.
 */
export function applyStage(value: number, stage: number): number {
  const s = Math.max(-6, Math.min(6, Math.trunc(stage)));
  return Math.floor(s >= 0 ? (value * (2 + s)) / 2 : (value * 2) / (2 - s));
}

/**
 * Life Orb recoil (Champions follows the Gen 3+ rule): 10% of max HP, rounded down, minimum 1 HP.
 */
export function lifeOrbRecoil(hp: number): number {
  return Math.max(1, Math.floor(hp / 10));
}

/**
 * Whether max HP ending in 0 wastes Life Orb recoil. Because recoil is rounded down, 150–159 HP
 * all take 15 — but at exactly 150 that is HP/10, so the 10th Life Orb attack drops it to 0 and
 * it faints. At 151 HP it survives the 10th with 1 HP left and can attack again; 152–159 survive
 * the 10th with 2–9 HP. So an HP ending in 0 is the "wasteful" value: 1–9 more HP would have
 * allowed one more attack.
 */
export function lifeOrbWastedHp(hp: number): boolean {
  return hp > 0 && hp % 10 === 0;
}

/**
 * Whether max HP is odd — the one case where Belly Drum leaves the Sitrus Berry out of reach.
 * Belly Drum drops HP by floor(maxHP/2) (rounded down), leaving ceil(maxHP/2). A Sitrus Berry
 * triggers at HP ≤ 1/2 max HP: even maxHP (176 → 88 left) is still in range, but odd (175 →
 * 88 left) sits half a point over the 87.5 line.
 */
export function bellyDrumOddHp(hp: number): boolean {
  return hp > 0 && hp % 2 === 1;
}
