import type { PokemonType } from '../types';
import { moveFactsOf } from './moveTags';
import { attackMultiplier } from './resist';
import { hitsOwnAlly } from './targetKind';

type AllyMove = { name: string; type: string; category: string; target: string | null | undefined; flags?: string[] };
type AllyMon = { types: readonly PokemonType[]; ability?: string | null; item?: string | null; moves: readonly { name: string }[] };

/**
 * What an ally gets from being hit (allyBoost), 0..1 by how much it helps: `absorbs` when it takes no damage.
 * `types`: the attack types that trigger it; `flag`: a move flag that does instead (Wind Rider: wind moves).
 */
type Boost = { types?: string[]; flag?: string; what: string; gain: number; absorbs?: boolean };
/** Abilities a partner's spread attack triggers on purpose (the absorbing ones take no damage). */
const ABILITY_BOOSTS: Record<string, Boost> = {
  'Storm Drain': { types: ['Water'], what: '+1 Sp. Atk', gain: 0.7, absorbs: true },
  'Lightning Rod': { types: ['Electric'], what: '+1 Sp. Atk', gain: 0.7, absorbs: true },
  'Motor Drive': { types: ['Electric'], what: '+1 Speed', gain: 0.6, absorbs: true },
  'Sap Sipper': { types: ['Grass'], what: '+1 Attack', gain: 0.7, absorbs: true },
  'Flash Fire': { types: ['Fire'], what: 'its Fire moves powered up', gain: 0.6, absorbs: true },
  'Well-Baked Body': { types: ['Fire'], what: '+2 Defense', gain: 0.5, absorbs: true },
  'Wind Rider': { flag: 'wind', what: '+1 Attack', gain: 0.7, absorbs: true },
  'Water Absorb': { types: ['Water'], what: 'heals 25%', gain: 0.3, absorbs: true },
  'Dry Skin': { types: ['Water'], what: 'heals 25%', gain: 0.3, absorbs: true },
  'Volt Absorb': { types: ['Electric'], what: 'heals 25%', gain: 0.3, absorbs: true },
  'Earth Eater': { types: ['Ground'], what: 'heals 25%', gain: 0.3, absorbs: true },
  'Water Compaction': { types: ['Water'], what: '+2 Defense', gain: 0.5 },
  'Steam Engine': { types: ['Water', 'Fire'], what: '+6 Speed', gain: 1 },
  'Thermal Exchange': { types: ['Fire'], what: '+1 Attack', gain: 0.7 },
  Justified: { types: ['Dark'], what: '+1 Attack', gain: 0.7 },
};
/** Items a partner's spread attack triggers on purpose (Weakness Policy: a super-effective hit). */
const ITEM_BOOSTS: Record<string, Boost> = {
  'Absorb Bulb': { types: ['Water'], what: '+1 Sp. Atk', gain: 0.7 },
  'Cell Battery': { types: ['Electric'], what: '+1 Attack', gain: 0.7 },
  'Luminous Moss': { types: ['Water'], what: '+1 Sp. Def', gain: 0.4 },
  Snowball: { types: ['Ice'], what: '+1 Attack', gain: 0.7 },
};
const triggers = (b: Boost, move: AllyMove) => (b.types ? b.types.includes(move.type) : !!b.flag && !!move.flags?.includes(b.flag));

/**
 * A spread attack that hits the user's own ally on purpose: it triggers the partner's ability or item (Surf into Storm
 * Drain or Water Compaction, Discharge into Lightning Rod, a super-effective hit into Weakness Policy). `source`: the
 * ability or item; `what`: its effect ("+2 Attack and Sp. Atk"); `gain` 0..1: how much it helps. Null when the hit only
 * hurts. Counted as synergy, and allyFire then counts no damage for it. An item only triggers when the hit lands
 * (not into an immunity); a damaging trigger assumes the partner survives the hit.
 */
export function allyBoost(move: AllyMove, ally: AllyMon): { source: string; what: string; gain: number } | null {
  if (!hitsOwnAlly(move.target, move.category)) return null;
  const ab = ally.ability ? ABILITY_BOOSTS[ally.ability] : undefined;
  if (ab && triggers(ab, move)) return { source: ally.ability!, what: ab.what, gain: ab.gain };
  if (ally.ability === 'Telepathy') return null; // it isn't hit at all
  const m = attackMultiplier({ name: move.name, type: move.type as PokemonType, flags: move.flags }, ally.types, ally.ability ?? null).mult;
  if (m === 0 || (move.type === 'Ground' && ally.item === 'Air Balloon')) return null;
  if (ally.item === 'Weakness Policy' && m >= 2) return { source: 'Weakness Policy', what: '+2 Attack and Sp. Atk', gain: 1 };
  const it = ally.item ? ITEM_BOOSTS[ally.item] : undefined;
  if (it && triggers(it, move)) return { source: ally.item!, what: it.what, gain: it.gain };
  return null;
}

/**
 * How much a spread attack that hits the user's own ally (Earthquake, Surf, Discharge, Boomburst) hurts this partner,
 * 0..1.5: 0 when it's immune (its type, an absorbing or blocking ability: Levitate, Water Absorb, Soundproof,
 * Telepathy; an Air Balloon against Ground), else 1 (1.5 super effective, 0.5 resisted), halved when the partner
 * runs Protect (the usual play: it protects while the spread move goes off). The Team rating's pair synergy reads it,
 * so Auto Finish and Suggest Optimizations favour partners the move can't hurt.
 */
export function allyFire(move: AllyMove, ally: AllyMon): number {
  if (!hitsOwnAlly(move.target, move.category)) return 0;
  if (allyBoost(move, ally)) return 0; // the hit helps it (allyBoost): a plan, not a cost
  if (ally.ability === 'Telepathy') return 0;
  if (move.type === 'Ground' && ally.item === 'Air Balloon') return 0;
  const m = attackMultiplier({ name: move.name, type: move.type as PokemonType, flags: move.flags }, ally.types, ally.ability ?? null).mult;
  if (m === 0) return 0;
  const hurt = m >= 2 ? 1.5 : m < 1 ? 0.5 : 1;
  const guards = ally.moves.some((x) => moveFactsOf(x.name)?.tags.includes('protect'));
  return guards ? hurt / 2 : hurt;
}
