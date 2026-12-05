/**
 * Pure helpers for the dynamic-power moves (Last Respects, Rage Fist) and base-power resolution.
 * Deliberately free of the @smogon/calc import so the web bundle can use them without loading the
 * damage engine (the engine only runs server-side).
 */
export type DynamicMove = 'last-respects' | 'rage-fist';

/** The move input's power-relevant fields (mirrors CalcInput['move']). */
export interface DynamicMoveInput {
  name: string;
  basePower?: number | null;
  faintedAllies?: number;
  hitsTaken?: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Last Respects: base 50, +50 per fainted ally (a 6-Pokémon party allows up to 5). */
export function lastRespectsPower(faintedAllies: number): number {
  return 50 + 50 * clamp(Math.round(faintedAllies), 0, 5);
}

/** Rage Fist: base 50, +50 per hit taken, capped at 350 (6 hits). */
export function rageFistPower(hitsTaken: number): number {
  return Math.min(350, 50 + 50 * clamp(Math.round(hitsTaken), 0, 6));
}

/** Which dynamic-power move this is (matched on the normalized name), or null. */
export function dynamicMove(name: string): DynamicMove | null {
  const key = norm(name);
  if (key === 'lastrespects') return 'last-respects';
  if (key === 'ragefist') return 'rage-fist';
  return null;
}

/**
 * The effective base power for a move input, or `undefined` to use the move's natural power.
 * An explicit `basePower` always wins; otherwise Last Respects / Rage Fist scale with the given
 * context (fainted allies / hits taken).
 */
export function effectiveBasePower(move: DynamicMoveInput): number | undefined {
  if (move.basePower != null) return move.basePower;
  const kind = dynamicMove(move.name);
  if (kind === 'last-respects') return lastRespectsPower(move.faintedAllies ?? 0);
  if (kind === 'rage-fist') return rageFistPower(move.hitsTaken ?? 0);
  return undefined;
}
