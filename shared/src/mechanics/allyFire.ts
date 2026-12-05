import type { PokemonType } from '../types';
import { moveFactsOf } from './moveTags';
import { attackMultiplier } from './resist';
import { hitsOwnAlly } from './targetKind';

/**
 * How much a spread attack that hits the user's own ally (Earthquake, Surf, Discharge, Boomburst) hurts this partner,
 * 0..1.5: 0 when it's immune (its type, an absorbing or blocking ability: Levitate, Water Absorb, Soundproof,
 * Telepathy; an Air Balloon against Ground), else 1 (1.5 super effective, 0.5 resisted), halved when the partner
 * runs Protect (the usual play: it protects while the spread move goes off). The Team rating's pair synergy reads it,
 * so Auto Finish and Suggest Optimizations favour partners the move can't hurt.
 */
export function allyFire(
  move: { name: string; type: string; category: string; target: string | null | undefined; flags?: string[] },
  ally: { types: readonly PokemonType[]; ability?: string | null; item?: string | null; moves: readonly { name: string }[] },
): number {
  if (!hitsOwnAlly(move.target, move.category)) return 0;
  if (ally.ability === 'Telepathy') return 0;
  if (move.type === 'Ground' && ally.item === 'Air Balloon') return 0;
  const m = attackMultiplier({ name: move.name, type: move.type as PokemonType, flags: move.flags }, ally.types, ally.ability ?? null).mult;
  if (m === 0) return 0;
  const hurt = m >= 2 ? 1.5 : m < 1 ? 0.5 : 1;
  const guards = ally.moves.some((x) => moveFactsOf(x.name)?.tags.includes('protect'));
  return guards ? hurt / 2 : hurt;
}
