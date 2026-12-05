import { TYPES } from '../constants';
import type { PokemonType } from '../types';

/**
 * Type effectiveness (Generation VI onward, as used by Pokémon Champions).
 * Only non-neutral matchups are listed; everything else is 1×.
 * Verified against pokemondb.net/type in scrapers/test/type-chart.test.ts.
 */
const CHART: Record<PokemonType, Partial<Record<PokemonType, number>>> = {
  Normal: { Rock: 0.5, Ghost: 0, Steel: 0.5 },
  Fire: { Fire: 0.5, Water: 0.5, Grass: 2, Ice: 2, Bug: 2, Rock: 0.5, Dragon: 0.5, Steel: 2 },
  Water: { Fire: 2, Water: 0.5, Grass: 0.5, Ground: 2, Rock: 2, Dragon: 0.5 },
  Electric: { Water: 2, Electric: 0.5, Grass: 0.5, Ground: 0, Flying: 2, Dragon: 0.5 },
  Grass: {
    Fire: 0.5,
    Water: 2,
    Grass: 0.5,
    Poison: 0.5,
    Ground: 2,
    Flying: 0.5,
    Bug: 0.5,
    Rock: 2,
    Dragon: 0.5,
    Steel: 0.5,
  },
  Ice: { Fire: 0.5, Water: 0.5, Grass: 2, Ice: 0.5, Ground: 2, Flying: 2, Dragon: 2, Steel: 0.5 },
  Fighting: {
    Normal: 2,
    Ice: 2,
    Poison: 0.5,
    Flying: 0.5,
    Psychic: 0.5,
    Bug: 0.5,
    Rock: 2,
    Ghost: 0,
    Dark: 2,
    Steel: 2,
    Fairy: 0.5,
  },
  Poison: { Grass: 2, Poison: 0.5, Ground: 0.5, Rock: 0.5, Ghost: 0.5, Steel: 0, Fairy: 2 },
  Ground: { Fire: 2, Electric: 2, Grass: 0.5, Poison: 2, Flying: 0, Bug: 0.5, Rock: 2, Steel: 2 },
  Flying: { Electric: 0.5, Grass: 2, Fighting: 2, Bug: 2, Rock: 0.5, Steel: 0.5 },
  Psychic: { Fighting: 2, Poison: 2, Psychic: 0.5, Dark: 0, Steel: 0.5 },
  Bug: {
    Fire: 0.5,
    Grass: 2,
    Fighting: 0.5,
    Poison: 0.5,
    Flying: 0.5,
    Psychic: 2,
    Ghost: 0.5,
    Dark: 2,
    Steel: 0.5,
    Fairy: 0.5,
  },
  Rock: { Fire: 2, Ice: 2, Fighting: 0.5, Ground: 0.5, Flying: 2, Bug: 2, Steel: 0.5 },
  Ghost: { Normal: 0, Psychic: 2, Ghost: 2, Dark: 0.5 },
  Dragon: { Dragon: 2, Steel: 0.5, Fairy: 0 },
  Dark: { Fighting: 0.5, Psychic: 2, Ghost: 2, Dark: 0.5, Fairy: 0.5 },
  Steel: { Fire: 0.5, Water: 0.5, Electric: 0.5, Ice: 2, Rock: 2, Steel: 0.5, Fairy: 2 },
  Fairy: { Fire: 0.5, Fighting: 2, Poison: 0.5, Dragon: 2, Dark: 2, Steel: 0.5 },
};

/** Multiplier for one attacking type against one defending type; a type not known yet ("Unknown", migration 049) is neutral. */
export function typeMultiplier(attacking: PokemonType, defending: PokemonType): number {
  return CHART[attacking]?.[defending] ?? 1;
}

/** Combined multiplier against a Pokémon's types, e.g. Ground vs Fire/Flying → 0. */
export function typeEffectiveness(
  attacking: PokemonType,
  defending: readonly PokemonType[],
): number {
  return defending.reduce((m, t) => m * typeMultiplier(attacking, t), 1);
}

/**
 * The defender's type(s) that are **immune** to the attacking type (a 0× matchup), in the defender's
 * type order. Empty when the attacking type isn't immune to any of them — e.g. Fighting vs
 * Ghost/Steel → ['Ghost'], Poison vs Ghost/Steel → ['Steel'], Dragon vs Fairy → ['Fairy'].
 */
export function immuneTypes(
  attacking: PokemonType,
  defending: readonly PokemonType[],
): PokemonType[] {
  return defending.filter((t) => typeMultiplier(attacking, t) === 0);
}

/** All 324 matchups as rows, for seeding the type_chart table. */
export function typeChartRows(): {
  attacking: PokemonType;
  defending: PokemonType;
  multiplier: number;
}[] {
  return TYPES.flatMap((attacking) =>
    TYPES.map((defending) => ({
      attacking,
      defending,
      multiplier: typeMultiplier(attacking, defending),
    })),
  );
}
