/**
 * Field synergy between team members: who sets a field condition (weather, terrain, Trick Room), who
 * needs one, and who is hurt by one. Teammate usage alone misses this for pairings the data is thin on,
 * and treats a Pokémon the same with or without the partner its set depends on:
 *
 *   Armarouge's Expanding Force is a strong spread move only in Psychic Terrain → it wants Indeedee
 *   (Psychic Surge); Excadrill's Sand Rush does nothing without sand; a Water attacker on a Drought team
 *   hits for half.
 *
 * `fieldProfile` reads one member's set; `fieldPairScore` adjusts a pair's synergy score (0..1, 0.5 =
 * neutral; teamAnalysis.pairScore) with it:
 *
 *   a setter with a member that wants its condition   → FIELD_MET (1), whatever the usage data
 *   a setter with a member its condition hurts, or a   → at most FIELD_CLASH (0.15)
 *     weather / terrain setter with a member that wants
 *     another one (Drizzle beside Chlorophyll)
 *   a sandstorm setter with a member the sand chips,   → at most FIELD_CHIP (0.35)
 *     when nobody on the team uses the sand
 *   a member whose need no teammate provides           → every pair of its × FIELD_UNMET (0.4), and it counts
 *                                                        FIELD_UNMET_STRENGTH (0.7) of its strength: part of
 *                                                        its set doesn't work on this team
 *
 * A Speed ability with its setter on the team (Chlorophyll + Drought, Sand Rush + Sand Stream) is also a
 * speed-control tool for the tempo part (`fieldSpeedTool`): it is how those teams move first.
 *
 * Only pairs with the added member change when a Pokémon joins, and a need can only become met, so the
 * Team rating stays additive (adding a Pokémon never lowers it).
 *
 * ponytail: the common conditions only (four weathers, four terrains, Trick Room); no Tailwind needs,
 * no "too fast for our own Trick Room", no weather wars between two setters. Upgrade path: weigh a need
 * by how much of the set depends on it (one move vs its ability and its main attack).
 */
export type FieldCondition = 'sun' | 'rain' | 'sand' | 'snow' | 'psychic' | 'electric' | 'grassy' | 'misty' | 'trickroom';

export const FIELD_LABEL: Record<FieldCondition, string> = {
  sun: 'sun', rain: 'rain', sand: 'sand', snow: 'snow',
  psychic: 'Psychic Terrain', electric: 'Electric Terrain', grassy: 'Grassy Terrain', misty: 'Misty Terrain',
  trickroom: 'Trick Room',
};

export const FIELD_MET = 1;
export const FIELD_CLASH = 0.15;
export const FIELD_UNMET = 0.4;
/** Sand that no teammate uses, beside a member it damages each turn (not Rock / Ground / Steel, no sand ability). */
export const FIELD_CHIP = 0.35;
/** A member whose need nobody provides counts this much of its strength (part of its set doesn't work here). */
export const FIELD_UNMET_STRENGTH = 0.7;
/** Conditions that replace each other: one weather at a time, one terrain at a time. */
const EXCLUSIVE: readonly (readonly FieldCondition[])[] = [['sun', 'rain', 'sand', 'snow'], ['psychic', 'electric', 'grassy', 'misty']];
/** Abilities that double Speed in a condition: with its setter on the team they are speed control. */
const SPEED_ABILITY: Record<string, FieldCondition> = {
  chlorophyll: 'sun', swiftswim: 'rain', sandrush: 'sand', slushrush: 'snow', surgesurfer: 'electric',
};

const id = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const SETS_ABILITY: Record<string, FieldCondition> = {
  drought: 'sun', orichalcumpulse: 'sun', desolateland: 'sun',
  drizzle: 'rain', primordialsea: 'rain',
  sandstream: 'sand', sandspit: 'sand',
  snowwarning: 'snow',
  psychicsurge: 'psychic', electricsurge: 'electric', hadronengine: 'electric', grassysurge: 'grassy', mistysurge: 'misty',
};
const SETS_MOVE: Record<string, FieldCondition> = {
  sunnyday: 'sun', raindance: 'rain', sandstorm: 'sand', snowscape: 'snow', chillyreception: 'snow',
  psychicterrain: 'psychic', electricterrain: 'electric', grassyterrain: 'grassy', mistyterrain: 'misty',
  trickroom: 'trickroom',
};
const WANTS_ABILITY: Record<string, FieldCondition> = {
  chlorophyll: 'sun', solarpower: 'sun', flowergift: 'sun', harvest: 'sun', protosynthesis: 'sun', leafguard: 'sun',
  swiftswim: 'rain', raindish: 'rain', dryskin: 'rain', hydration: 'rain',
  sandrush: 'sand', sandforce: 'sand', sandveil: 'sand',
  slushrush: 'snow', icebody: 'snow', snowcloak: 'snow',
  surgesurfer: 'electric', quarkdrive: 'electric',
};
const WANTS_MOVE: Record<string, FieldCondition> = {
  expandingforce: 'psychic', risingvoltage: 'electric', grassyglide: 'grassy',
  solarbeam: 'sun', solarblade: 'sun', growth: 'sun',
  thunder: 'rain', hurricane: 'rain', electroshot: 'rain',
  blizzard: 'snow', auroraveil: 'snow',
};
/** Natures that lower Speed: with no Speed points, the set is built to move last (Trick Room). */
const SLOW_NATURES = new Set(['brave', 'quiet', 'relaxed', 'sassy']);

export interface FieldMember {
  ability?: string | null;
  nature?: string | null;
  /** Speed stat points (a Trick Room set has none). */
  spe?: number | null;
  types: readonly string[];
  moves: readonly { name: string; category: string; type: string }[];
}

export interface FieldProfile {
  sets: FieldCondition[];
  /** What it wants, with what on its set asks for it ("Expanding Force", "Sand Rush", "its Speed"). */
  wants: { condition: FieldCondition; why: string }[];
  /** Conditions that weaken it (its same-type attacks are halved): sun for a Water attacker, rain for a Fire one. */
  hurtBy: FieldCondition[];
  /** The condition that doubles its Speed (Chlorophyll: sun), if its ability is one of those. */
  speedBy: FieldCondition | null;
  /** A sandstorm damages it each turn (1/16 of its HP). */
  sandChips: boolean;
}

export function fieldProfile(m: FieldMember): FieldProfile {
  const sets = new Set<FieldCondition>();
  const wants = new Map<FieldCondition, string>();
  const ability = id(m.ability);
  if (SETS_ABILITY[ability]) sets.add(SETS_ABILITY[ability]);
  if (WANTS_ABILITY[ability]) wants.set(WANTS_ABILITY[ability], m.ability!);
  for (const mv of m.moves) {
    const k = id(mv.name);
    if (SETS_MOVE[k]) sets.add(SETS_MOVE[k]);
    if (WANTS_MOVE[k] && !wants.has(WANTS_MOVE[k])) wants.set(WANTS_MOVE[k], mv.name);
  }
  if (SLOW_NATURES.has(id(m.nature)) && (m.spe ?? 0) === 0) wants.set('trickroom', 'its minimum Speed');
  // What it sets itself, it doesn't need from a partner.
  for (const c of sets) wants.delete(c);
  const stab = (type: string) => m.types.includes(type) && m.moves.some((mv) => mv.category !== 'status' && mv.type === type);
  const hurtBy: FieldCondition[] = [];
  if (stab('Water') && !sets.has('rain') && !sets.has('sun')) hurtBy.push('sun');
  if (stab('Fire') && !sets.has('sun') && !sets.has('rain')) hurtBy.push('rain');
  const sandChips = !m.types.some((t) => t === 'Rock' || t === 'Ground' || t === 'Steel') && !['sandveil', 'sandrush', 'sandforce', 'overcoat', 'magicguard'].includes(ability);
  return { sets: [...sets], wants: [...wants].map(([condition, why]) => ({ condition, why })), hurtBy, speedBy: SPEED_ABILITY[ability] ?? null, sandChips };
}

/** The conditions any of these members sets. */
export function fieldsSet(profiles: readonly FieldProfile[]): Set<FieldCondition> {
  return new Set(profiles.flatMap((p) => p.sets));
}

/** The conditions any of these members wants (its ability or a move asks for it). */
export function fieldsWanted(profiles: readonly FieldProfile[]): Set<FieldCondition> {
  return new Set(profiles.flatMap((p) => p.wants.map((w) => w.condition)));
}

/** Whether a member's Speed ability is switched on by a condition the team sets (a speed-control tool). */
export function fieldSpeedTool(profiles: readonly FieldProfile[]): boolean {
  const sets = fieldsSet(profiles);
  return profiles.some((p) => p.speedBy !== null && sets.has(p.speedBy));
}

/** How much of a member's strength counts: all of it, or FIELD_UNMET_STRENGTH when a need of its is unmet. */
export function fieldStrengthFactor(p: FieldProfile, teamSets: ReadonlySet<FieldCondition>): number {
  return p.wants.some((w) => !teamSets.has(w.condition)) ? FIELD_UNMET_STRENGTH : 1;
}

/**
 * A pair's synergy score adjusted for field effects (see the file comment), and why, for the builder.
 * `teamSets`: the conditions the whole team sets (decides whether a need is unmet). `teamWants`: the
 * conditions anyone on it wants (sand nobody uses only costs its own side HP).
 */
export function fieldPairScore(
  base: number,
  a: FieldProfile,
  b: FieldProfile,
  teamSets: ReadonlySet<FieldCondition>,
  teamWants: ReadonlySet<FieldCondition> = new Set(['sand']),
): { score: number; note: string | null } {
  let score = base;
  let note: string | null = null;
  const unmet = (p: FieldProfile) => p.wants.find((w) => !teamSets.has(w.condition));
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const met = y.wants.find((w) => x.sets.includes(w.condition));
    if (met) {
      score = Math.max(score, FIELD_MET);
      note = `sets ${FIELD_LABEL[met.condition]} for ${met.why}`;
    }
  }
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const clash = y.hurtBy.find((c) => x.sets.includes(c));
    if (clash && !note) {
      score = Math.min(score, FIELD_CLASH);
      note = `${FIELD_LABEL[clash]} halves its ${clash === 'sun' ? 'Water' : 'Fire'} attacks`;
    }
  }
  // A rival weather or terrain: one wants one and the other sets a different one (which replaces it).
  for (const [x, y] of [[a, b], [b, a]] as const) {
    let want: FieldProfile['wants'][number] | undefined;
    let rival: FieldCondition | undefined;
    for (const group of EXCLUSIVE) {
      const w = y.wants.find((v) => group.includes(v.condition));
      const r = w && x.sets.find((c) => group.includes(c) && c !== w.condition);
      if (w && r && !x.sets.includes(w.condition)) [want, rival] = [w, r];
    }
    if (want && rival && !note) {
      score = Math.min(score, FIELD_CLASH);
      note = `${FIELD_LABEL[rival]} replaces the ${FIELD_LABEL[want.condition]} ${want.why} wants`;
    }
  }
  // Sand nobody here uses: it only chips the setter's own partners.
  if (!teamWants.has('sand') && !note)
    for (const [x, y] of [[a, b], [b, a]] as const)
      if (x.sets.includes('sand') && y.sandChips) {
        score = Math.min(score, FIELD_CHIP);
        note = 'its sandstorm chips this partner each turn, and nobody here uses the sand';
      }
  const missing = unmet(a) ?? unmet(b);
  if (missing) {
    score *= FIELD_UNMET;
    note ??= `${missing.why} wants ${FIELD_LABEL[missing.condition]}, which nobody here sets`;
  }
  return { score, note };
}
