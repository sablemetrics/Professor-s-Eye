import type { PokemonType } from '../types';
import { typeEffectiveness } from './typeChart';

/**
 * Resist Finder: does a Pokémon take less than neutral damage from every one of a set of attacks?
 *
 * An attack is resisted when its effectiveness is below 1× (a resist, a double resist or an
 * immunity), by type or, optionally, by an ability. A Pokémon has one ability at a time, so it only
 * counts as resisting all the attacks if a single one of its abilities (or its types alone) covers
 * every attack: Levitate for Ground and Flash Fire for Fire on two different abilities don't add up.
 */

/** An attack as Resist Finder needs it. */
export interface ResistMove {
  name: string;
  type: PokemonType;
  /** Move flags from the database ("bullet", "sound", …). */
  flags?: string[];
}

/** Abilities that make a Pokémon immune to a type. */
const IMMUNE: Record<string, PokemonType[]> = {
  Levitate: ['Ground'],
  'Earth Eater': ['Ground'],
  'Flash Fire': ['Fire'],
  'Well-Baked Body': ['Fire'],
  'Water Absorb': ['Water'],
  'Storm Drain': ['Water'],
  'Dry Skin': ['Water'],
  'Volt Absorb': ['Electric'],
  'Lightning Rod': ['Electric'],
  'Motor Drive': ['Electric'],
  'Sap Sipper': ['Grass'],
};
/** Abilities that halve damage from a type. */
const HALVE: Record<string, PokemonType[]> = {
  'Thick Fat': ['Fire', 'Ice'],
  Heatproof: ['Fire'],
  'Water Bubble': ['Fire'],
  'Purifying Salt': ['Ghost'],
};
/** Abilities that block moves by flag. */
const FLAG_IMMUNE: Record<string, string> = { Bulletproof: 'bullet', Soundproof: 'sound' };

/** The type multiplier of an attack against types, with the moves that bend the type chart. */
export function moveTypeMultiplier(move: ResistMove, types: readonly PokemonType[]): number {
  const key = move.name.toLowerCase();
  if (key === 'flying press') return typeEffectiveness('Fighting', types) * typeEffectiveness('Flying', types);
  let m = typeEffectiveness(move.type, types);
  if (key === 'freeze-dry' && types.includes('Water')) m *= 4; // Water takes 2× instead of 0.5×
  if (key === 'thousand arrows' && types.includes('Flying')) m = typeEffectiveness('Ground', types.filter((t) => t !== 'Flying'));
  return m;
}

/** An attack's multiplier against a Pokémon with an ability (null = types only), and what changed it. */
export function attackMultiplier(
  move: ResistMove,
  types: readonly PokemonType[],
  ability: string | null,
): { mult: number; byAbility: boolean } {
  const base = moveTypeMultiplier(move, types);
  if (!ability || base === 0) return { mult: base, byAbility: false };
  const flag = FLAG_IMMUNE[ability];
  const groundsLevitate = move.name.toLowerCase() === 'thousand arrows' && ability === 'Levitate'; // it hits them anyway
  const immune = (IMMUNE[ability]?.includes(move.type) && !groundsLevitate) || (flag !== undefined && !!move.flags?.includes(flag));
  if (immune) return { mult: 0, byAbility: true };
  if (HALVE[ability]?.includes(move.type)) return { mult: base * 0.5, byAbility: true };
  return { mult: base, byAbility: false };
}

/** Whether an ability can change any attack's effectiveness (only these are worth checking). */
export const isDefensiveAbility = (ability: string): boolean => ability in IMMUNE || ability in HALVE || ability in FLAG_IMMUNE;

export interface ResistResult {
  /** The multiplier for each attack, in order. */
  mults: number[];
  /** The ability that makes it work (null when its types alone resist everything). */
  ability: string | null;
}

/**
 * Whether a Pokémon resists every attack: by its types alone, or else with one of its abilities
 * (when `useAbilities`). Returns the multipliers, or null when it doesn't resist them all.
 */
export function resistsAll(
  moves: readonly ResistMove[],
  types: readonly PokemonType[],
  abilities: readonly string[],
  useAbilities = true,
): ResistResult | null {
  const plain = moves.map((m) => moveTypeMultiplier(m, types));
  if (plain.every((m) => m < 1)) return { mults: plain, ability: null };
  if (!useAbilities) return null;
  for (const ability of abilities.filter(isDefensiveAbility)) {
    const r = moves.map((m) => attackMultiplier(m, types, ability));
    if (r.every((x) => x.mult < 1) && r.some((x) => x.byAbility)) return { mults: r.map((x) => x.mult), ability };
  }
  return null;
}

/** GET /api/resist-finder: the attacks asked about and every Pokémon that resists them all. */
export interface ResistFinderResponse {
  moves: { slug: string; name: string; type: string; category: string }[];
  /** Status moves can't be resisted, so they're left out of the search (named here). */
  ignored: string[];
  pokemon: {
    pokemon: import('../types').PokemonRef;
    /** Multiplier for each attack in `moves` (0 = immune, 0.25, 0.5). */
    mults: number[];
    /** The ability it needs (null when its types alone do it). */
    ability: string | null;
    /** Weighted usage share in the requested format, or null when it isn't used there. */
    usage: number | null;
  }[];
  /** Groups of up to `size` Pokémon resisting the attacks between them (resistGroups), fewest Pokémon first. */
  groups: ResistGroup<ResistFinderOption>[];
  /** The group size asked for (1–6). */
  size: number;
}

/** A Pokémon in a Resist Finder group slot, with the ability it resists by (null: its types). */
export interface ResistFinderOption {
  pokemon: import('../types').PokemonRef;
  ability: string | null;
  usage: number | null;
}

/**
 * Each way a Pokémon can take hits from the attacks: its types alone, and each defensive ability that changes something
 * (a Pokémon has one ability at a time). Ways that resist no more than another of its ways are dropped.
 */
export function resistWays(
  moves: readonly ResistMove[],
  types: readonly PokemonType[],
  abilities: readonly string[],
  useAbilities = true,
): ResistResult[] {
  const ways: ResistResult[] = [{ mults: moves.map((m) => moveTypeMultiplier(m, types)), ability: null }];
  if (useAbilities)
    for (const ability of abilities.filter(isDefensiveAbility)) {
      const r = moves.map((m) => attackMultiplier(m, types, ability));
      if (r.some((x) => x.byAbility)) ways.push({ mults: r.map((x) => x.mult), ability });
    }
  const resisted = (w: ResistResult) => w.mults.map((m) => m < 1);
  return ways.filter((w, i) => {
    const a = resisted(w);
    if (!a.some(Boolean)) return false;
    // Dropped when another way resists everything this one does (types alone win a tie).
    return !ways.some((o, j) => j !== i && resisted(o).every((x, k) => x || !a[k]) && (resisted(o).some((x, k) => x && !a[k]) || j < i));
  });
}

/** One member of a group: the Pokémon that take the same hits the same way (most used first). */
export interface ResistSlot<T> {
  /** Which attacks it resists (bit i: attack i). */
  mask: number;
  /** Its multipliers (its most used option's). */
  mults: number[];
  options: T[];
}

export interface ResistGroup<T> {
  slots: ResistSlot<T>[];
  /** Attacks resisted by at least one member. */
  covered: number;
  /** Resists summed over the members (an attack two members resist counts twice). */
  resists: number;
  /** The members' most used options' usage, summed (ties). */
  usage: number;
}

const bits = (m: number) => {
  let n = 0;
  for (let x = m; x; x &= x - 1) n++;
  return n;
};

/**
 * Groups of up to `maxSize` Pokémon that resist the attacks between them: each member resists something the others
 * don't, and a group that resists every attack isn't grown further. Pokémon that resist the same attacks share a slot.
 * Found by a beam search (BEAM groups kept per size, ranked by attacks covered, then resists, then usage); the best
 * `limit` groups for each order the page offers (fewest Pokémon / most resisted) are returned.
 *
 * ponytail: a beam, not every combination (6 of a few hundred slots is too many to list); the beam keeps the best.
 */
export function resistGroups<T extends { usage: number | null }>(
  ways: readonly { option: T; mults: number[] }[],
  attacks: number,
  maxSize: number,
  limit = 100,
): ResistGroup<T>[] {
  const BEAM = 300;
  const full = (1 << attacks) - 1;
  const slotOf = new Map<number, ResistSlot<T>>();
  for (const w of ways) {
    const mask = w.mults.reduce((m, x, i) => (x < 1 ? m | (1 << i) : m), 0);
    if (!mask) continue;
    const s = slotOf.get(mask) ?? { mask, mults: w.mults, options: [] };
    s.options.push(w.option);
    slotOf.set(mask, s);
  }
  const slots = [...slotOf.values()];
  for (const s of slots) {
    s.options.sort((a, b) => (b.usage ?? -1) - (a.usage ?? -1));
    s.mults = ways.find((w) => w.option === s.options[0])!.mults;
  }
  const top = (s: ResistSlot<T>) => s.options[0]!.usage ?? 0;
  type State = { idx: number[]; union: number; resists: number; usage: number };
  const rank = (a: State, b: State) => bits(b.union) - bits(a.union) || b.resists - a.resists || b.usage - a.usage;
  const out: State[] = [];
  let level: State[] = slots.map((s, i) => ({ idx: [i], union: s.mask, resists: bits(s.mask), usage: top(s) }));
  for (let size = 1; size <= maxSize && level.length; size++) {
    level.sort(rank);
    level = level.slice(0, BEAM);
    out.push(...level);
    if (size === maxSize) break;
    const seen = new Set<string>();
    const next: State[] = [];
    for (const st of level) {
      if (st.union === full) continue;
      for (let j = 0; j < slots.length; j++) {
        if (st.idx.includes(j) || !(slots[j]!.mask & ~st.union)) continue; // a new member must add a resist
        const idx = [...st.idx, j].sort((a, b) => a - b);
        const key = idx.join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ idx, union: st.union | slots[j]!.mask, resists: st.resists + bits(slots[j]!.mask), usage: st.usage + top(slots[j]!) });
      }
    }
    level = next;
  }
  // Every member must resist something the others don't.
  const needed = (st: State) =>
    st.idx.every((i) => slots[i]!.mask & ~st.idx.filter((j) => j !== i).reduce((u, j) => u | slots[j]!.mask, 0));
  const kept = out.filter(needed);
  const fewest = (a: State, b: State) => Number(b.union === full) - Number(a.union === full) || a.idx.length - b.idx.length || rank(a, b);
  const pick = new Map<string, State>();
  for (const order of [fewest, rank]) for (const st of [...kept].sort(order).slice(0, limit)) pick.set(st.idx.join(','), st);
  return [...pick.values()].sort(fewest).map((st) => ({
    slots: st.idx.map((i) => slots[i]!).sort((a, b) => bits(b.mask) - bits(a.mask) || top(b) - top(a)),
    covered: bits(st.union),
    resists: st.resists,
    usage: st.usage,
  }));
}
