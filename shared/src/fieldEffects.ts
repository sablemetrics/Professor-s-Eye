import { slugify } from './slug';

export type FieldEffectCategory = 'weather' | 'hazard' | 'terrain' | 'other';

export interface FieldEffect {
  slug: string;
  name: string;
  category: FieldEffectCategory;
  description: string;
  /** Slugs of the moves that set up this effect (move names come from the move data). */
  setupMoves: string[];
  /**
   * Slugs of the abilities that set up this effect — either on entry (Drizzle, the Surge
   * abilities) or triggered as a side effect (Sand Spit, Seed Sower, Toxic Debris).
   */
  setupAbilities: string[];
}

/**
 * Field effects: weather, entry hazards, terrains and other conditions (Trick Room, Tailwind…)
 * that change the battlefield. Static reference data — the same for every format.
 */
const effect = (
  name: string,
  category: FieldEffectCategory,
  description: string,
  setupMoves: string[] = [],
  setupAbilities: string[] = [],
): FieldEffect => ({
  slug: slugify(name),
  name,
  category,
  description,
  setupMoves,
  setupAbilities,
});

export const FIELD_EFFECTS: FieldEffect[] = [
  // ── Weather ────────────────────────────────────────────────────────────────
  effect(
    'Rain',
    'weather',
    'Weather set by Rain Dance. Water moves hit harder and Fire moves deal less damage.',
    ['rain-dance'],
    ['drizzle'],
  ),
  effect(
    'Sun',
    'weather',
    'Weather set by Sunny Day. Fire moves hit harder and Water moves deal less damage.',
    ['sunny-day'],
    ['drought'],
  ),
  effect(
    'Sandstorm',
    'weather',
    'Weather set by Sandstorm. Every Pokémon that is not immune to sand takes damage at the end of each turn.',
    ['sandstorm'],
    ['sand-stream', 'sand-spit'],
  ),
  effect(
    'Snow',
    'weather',
    'Weather set by Snow. It raises the Defense of Ice-type Pokémon by 50% and activates Ice Body, Snow Cloak and Slush Rush. Weather Ball becomes an Ice-type move with double power, and Blizzard always hits.',
    ['snowscape', 'chilly-reception'],
    ['snow-warning'],
  ),
  // ── Entry hazards ──────────────────────────────────────────────────────────
  effect(
    'Stealth Rock',
    'hazard',
    'Ground hazard: opposing Pokémon that switch in take damage based on how weak they are to Rock.',
    ['stealth-rock', 'stone-axe'],
  ),
  effect(
    'Spikes',
    'hazard',
    'Ground hazard: opposing Pokémon that switch in take damage. Can be layered up to three times for more damage.',
    ['spikes', 'ceaseless-edge'],
  ),
  effect(
    'Toxic Spikes',
    'hazard',
    'Ground hazard: opposing Pokémon that switch in are poisoned. A second layer badly poisons them instead.',
    ['toxic-spikes'],
    ['toxic-debris'],
  ),
  effect(
    'Sticky Web',
    'hazard',
    'Ground hazard: opposing Pokémon that switch in have their Speed lowered by one stage.',
    ['sticky-web'],
  ),
  // ── Terrain ────────────────────────────────────────────────────────────────
  effect(
    'Electric Terrain',
    'terrain',
    'Terrain set by Electric Terrain. Grounded Pokémon cannot fall asleep, and Electric moves hit harder.',
    ['electric-terrain'],
    ['electric-surge'],
  ),
  effect(
    'Grass Terrain',
    'terrain',
    'Terrain set by Grassy Terrain. Grass moves hit harder, and grounded Pokémon use Solar Beam without the charge turn.',
    ['grassy-terrain'],
    ['grassy-surge', 'seed-sower'],
  ),
  effect(
    'Misty Terrain',
    'terrain',
    'Terrain set by Misty Terrain. Dragon- and Ghost-type moves do not affect grounded Pokémon, and they cannot be afflicted with status conditions.',
    ['misty-terrain'],
  ),
  effect(
    'Psychic Terrain',
    'terrain',
    'Terrain set by Psychic Terrain. Moves with higher priority do not affect grounded Pokémon, and Psychic moves hit harder.',
    ['psychic-terrain'],
    ['psychic-surge'],
  ),
  // ── Other field conditions ─────────────────────────────────────────────────
  effect(
    'Trick Room',
    'other',
    'For five turns, slower Pokémon move before faster ones. Moves with priority are unaffected.',
    ['trick-room'],
  ),
  effect('Tailwind', 'other', 'For four turns, the user and its ally Pokémon move at double Speed.', ['tailwind']),
  effect(
    'Wonder Room',
    'other',
    'For five turns, every Pokémon’s Attack and Defense, and its Special Attack and Special Defense, swap values.',
    ['wonder-room'],
  ),
  effect(
    'Aurora Veil',
    'other',
    'For five turns, damage dealt to the user and its allies by attacks is halved. Critical hits are unaffected.',
    ['aurora-veil'],
  ),
  // Luster Purge sets up its own condition but the move itself is not in the game data, so it has no links.
  effect('Luster Purge', 'other', 'A move that removes the current terrain.'),
];