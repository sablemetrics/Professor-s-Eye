import type { PokemonRef } from './types';

/**
 * GET /api/formats/:id/potential: a Pokémon's strength predicted from its attributes ("Potential",
 * 0–100), its observed strength and teams, and the two blended by sample size.
 */
export interface PotentialRow {
  pokemon: PokemonRef;
  potential: number;
  observed: number | null;
  teams: number;
  blended: number;
}
