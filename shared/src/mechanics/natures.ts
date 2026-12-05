import type { StatKey } from '../types';

export type BattleStat = Exclude<StatKey, 'hp'>;

/**
 * The 25 natures: [raised, lowered], or null for the five neutral ones.
 * Static so stat math works offline; verified against pokemondb.net in
 * scrapers/test/natures-static.test.ts.
 */
export const NATURES: Record<string, [BattleStat, BattleStat] | null> = {
  Hardy: null,
  Lonely: ['atk', 'def'],
  Adamant: ['atk', 'spa'],
  Naughty: ['atk', 'spd'],
  Brave: ['atk', 'spe'],
  Bold: ['def', 'atk'],
  Docile: null,
  Impish: ['def', 'spa'],
  Lax: ['def', 'spd'],
  Relaxed: ['def', 'spe'],
  Modest: ['spa', 'atk'],
  Mild: ['spa', 'def'],
  Bashful: null,
  Rash: ['spa', 'spd'],
  Quiet: ['spa', 'spe'],
  Calm: ['spd', 'atk'],
  Gentle: ['spd', 'def'],
  Careful: ['spd', 'spa'],
  Quirky: null,
  Sassy: ['spd', 'spe'],
  Timid: ['spe', 'atk'],
  Hasty: ['spe', 'def'],
  Jolly: ['spe', 'spa'],
  Naive: ['spe', 'spd'],
  Serious: null,
};

/** 1.1, 0.9 or 1 for this stat under this nature (unknown/neutral natures and HP → 1). */
export function natureMultiplier(nature: string | null | undefined, stat: StatKey): number {
  const effect = nature ? NATURES[nature] : null;
  if (!effect || stat === 'hp') return 1;
  if (effect[0] === stat) return 1.1;
  if (effect[1] === stat) return 0.9;
  return 1;
}

const NATURE_STAT: Record<BattleStat, string> = { atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };
/**
 * A nature with the stats it changes, as the Damage Calculator shows it: "Modest (+SpA −Atk)"; a neutral one is just its
 * name. Everywhere a nature is shown (pages and the server's own text), never in pastes.
 */
export function natureLabel(nature: string): string {
  const eff = NATURES[nature];
  return eff ? `${nature} (+${NATURE_STAT[eff[0]]} −${NATURE_STAT[eff[1]]})` : nature;
}
