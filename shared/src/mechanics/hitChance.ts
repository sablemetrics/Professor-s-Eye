/**
 * Pure hit-chance math for multi-hit moves.
 *
 * Kept dependency-free (no `@smogon/calc` import, like `dynamicPower.ts`) so the web bundle
 * can use it without loading the damage engine.
 *
 * Model
 * -----
 * A multi-hit move first rolls a total number of hits `k`, uniformly distributed over its
 * natural range [min, max] (so D(k) = 1/(max - min + 1) for k in [min, max]). Each of those
 * `k` hits then lands independently with per-hit chance `p`:
 *
 *   p = (accuracy / 100) * accMultiplier / evaMultiplier
 *
 * where the accuracy/evasion stage multipliers are the standard `(2 + s) / 2` (s >= 0) and
 * `2 / (2 - s)` (s < 0). The chance the move lands exactly `n` hits is therefore:
 *
 *   P(exactly n) = Σ_{k = max(min, n)}^{max} D(k) * C(k, n) * p^n * (1 - p)^(k - n)
 *
 * Modifiers change the effective [min, max] range before the sum is taken:
 *  - **Loaded Dice** (item): guarantees at least 4 hits → floor the minimum at 4 (capped at max).
 *  - **Skill Link** (ability): guarantees the maximum → collapse the range to [max, max].
 *
 * These functions are pure and deterministic, so they are easy to unit-test.
 */

/** Accuracy/evasion stage multipliers for a stage from -6 to +6. */
export function stageMultiplier(stage: number): number {
  const s = Math.max(-6, Math.min(6, stage));
  return s >= 0 ? (2 + s) / 2 : 2 / (2 - s);
}

/**
 * Per-hit landing chance (0..1) from a move's accuracy and the attacker's accuracy stage /
 * defender's evasion stage. A `null`/`undefined` accuracy means the move never misses.
 */
export function perHitChance(
  accuracy: number | null | undefined,
  accStage = 0,
  evaStage = 0,
): number {
  const base = accuracy == null ? 1 : Math.min(1, Math.max(0, accuracy / 100));
  const p = base * (stageMultiplier(accStage) / stageMultiplier(evaStage));
  return Math.min(1, Math.max(0, p));
}

export interface HitChanceModifiers {
  /** Loaded Dice: guarantees at least 4 hits. */
  loadedDice?: boolean;
  /** Skill Link: guarantees the maximum number of hits. */
  skillLink?: boolean;
}

export interface HitRange {
  min: number;
  max: number;
}

/**
 * Apply hit-count modifiers to a move's natural [min, max] hit range.
 * Skill Link wins (it forces the maximum); Loaded Dice otherwise floors the minimum at 4.
 */
export function effectiveHitRange(min: number, max: number, mods: HitChanceModifiers = {}): HitRange {
  if (mods.skillLink) return { min: max, max };
  const minHit = mods.loadedDice ? Math.min(max, Math.max(min, 4)) : min;
  return { min: minHit, max };
}

/** Binomial coefficient C(n, k). */
export function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

/**
 * Chance a multi-hit move lands exactly `n` hits, given its effective [min, max] hit range and
 * per-hit landing chance `p`. Returns 0 when `n` is above the range.
 */
export function chanceExactlyHits(n: number, min: number, max: number, p: number): number {
  if (min > max) return 0;
  if (n > max) return 0;
  let s = 0;
  for (let k = Math.max(min, n); k <= max; k++) {
    s += (1 / (max - min + 1)) * comb(k, n) * Math.pow(p, n) * Math.pow(1 - p, k - n);
  }
  return Math.min(1, Math.max(0, s));
}

const norm = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');

/** True when an item name is the Loaded Dice. */
export function isLoadedDice(itemName?: string | null): boolean {
  return !!itemName && norm(itemName) === 'loadeddice';
}

/** True when an ability name is Skill Link. */
export function isSkillLink(abilityName?: string | null): boolean {
  return !!abilityName && norm(abilityName) === 'skilllink';
}
