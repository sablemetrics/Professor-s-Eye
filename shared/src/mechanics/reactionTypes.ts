/** One reaction of an ability or item, as server/src/reactionTableGen.ts reads it from Showdown's code (reactionTable.ts). */
export interface GenReaction {
  name: string;
  kind: 'ability' | 'item';
  on: 'absorb' | 'hit' | 'intimidate' | 'drop' | 'block' | 'reflect' | 'invert' | 'double' | 'entry' | 'receive' | 'confusion' | 'resetDrops';
  types?: string[];
  flag?: string;
  category?: 'Physical' | 'Special';
  crit?: boolean;
  superEffective?: boolean;
  /** It ignores drops its own side causes (Defiant, Competitive). */
  foeOnly?: boolean;
  /** Stat stages it gives its holder (`entry`: what it gives each adjacent foe). */
  boosts?: Record<string, number>;
  heal?: boolean;
  /** It replaces the drop it reacts to (Guard Dog: +1 Attack instead of −1). */
  replaces?: boolean;
  perHit?: boolean;
  /** Only below half HP and the like: a condition the engine can't plan around. */
  conditional?: boolean;
}
