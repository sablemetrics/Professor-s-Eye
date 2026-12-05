import { isRedirectionMove, speedControlTools } from './roles';
import { isSetupFor } from './moveTags';

/**
 * Role compression: how many useful jobs one Pokémon's set does at once. A team has six slots and four
 * moves each, so a Pokémon that attacks, pressures with Fake Out, pivots, has priority and sets its own
 * terrain (Rillaboom) frees its teammates' slots for other things. The Team rating counts a member's
 * strength × its compression multiplier (the strength number is per species, whatever the set: this is
 * what tells a set that does five jobs from one that does two).
 *
 *   multiplier = 1 + PER_JOB × (jobs beyond FREE_JOBS) + PER_SYNERGY × synergies, at most MAX
 *
 * Jobs are read from the set as it battles (a Mega's ability and stats): see JOBS. A **synergy** is two
 * things on the set that make each other better, for no extra move slot or turn:
 *   - its own ability sets the weather or terrain that boosts its own attacks (Grassy Surge + Wood
 *     Hammer, Drought + Heat Wave): the field costs no turn and no move slot;
 *   - a slow, bulky pivot: its U-turn / Parting Shot goes last, so the partner comes in after the
 *     opponents have moved and takes nothing;
 *   - Intimidate on a pivot: it switches out to lower Attack again later;
 *   - Prankster with Speed control or disruption: it goes first.
 *
 * ponytail: every job counts the same and the steps are judgement, not fitted to results (the usage-based
 * strength already holds some of this for the common set). Upgrade: weigh jobs by the Utility model's
 * units, or fit the steps to BillBot's games.
 */
export const FREE_JOBS = 2;
export const PER_JOB = 0.04;
export const PER_SYNERGY = 0.04;
export const MAX_COMPRESSION = 1.25;
/** Base stat from which a Pokémon counts as an attacker (with a same-type attack) / as bulky / as slow. */
const ATTACKER_STAT = 100;
const BULKY_STAT = 90;
const SLOW_SPEED = 60;

export interface CompressionMember {
  ability?: string | null;
  types: readonly string[];
  /** Base stats as it battles. */
  base: { atk: number; spa: number; def: number; spd: number; spe: number };
  moves: readonly { name: string; category: string; type: string; priority: number }[];
}

export interface RoleCompression {
  /** The jobs its set does ("attacker", "Fake Out", "pivot", …). */
  jobs: string[];
  /** What on the set makes something else on it better. */
  synergies: string[];
  /** What its strength is multiplied by in the Team rating (1..MAX_COMPRESSION). */
  multiplier: number;
}

const PIVOT = ['U-turn', 'Volt Switch', 'Flip Turn', 'Parting Shot', 'Baton Pass', 'Teleport', 'Chilly Reception', 'Shed Tail'];
const WEAKEN = ['Snarl', 'Charm', 'Will-O-Wisp', 'Parting Shot', 'Fake Tears', 'Screech', 'Eerie Impulse', 'Feather Dance', 'Struggle Bug', 'Breaking Swipe', 'Lunge', 'Spirit Break'];
const SCREENS = ['Reflect', 'Light Screen', 'Aurora Veil'];
const GUARD = ['Wide Guard', 'Quick Guard'];
const GUARD_ABILITIES = ['Armor Tail', 'Queenly Majesty', 'Dazzling', 'Friend Guard'];
const ALLY = ['Helping Hand', 'Coaching', 'Decorate', 'Heal Pulse', 'Life Dew', 'Pollen Puff', 'After You', 'Ally Switch'];
const DISRUPT = ['Taunt', 'Encore', 'Disable', 'Imprison', 'Spore', 'Sleep Powder', 'Hypnosis', 'Yawn', 'Haze', 'Roar', 'Whirlwind', 'Knock Off', 'Trick', 'Switcheroo'];
/** Ability → the condition it sets and the attack type that condition boosts (null: none). */
const FIELD_ABILITY: Record<string, { field: string; boosts: string | null }> = {
  'Grassy Surge': { field: 'Grassy Terrain', boosts: 'Grass' },
  'Electric Surge': { field: 'Electric Terrain', boosts: 'Electric' },
  'Psychic Surge': { field: 'Psychic Terrain', boosts: 'Psychic' },
  'Misty Surge': { field: 'Misty Terrain', boosts: null },
  Drought: { field: 'sun', boosts: 'Fire' },
  Drizzle: { field: 'rain', boosts: 'Water' },
  'Sand Stream': { field: 'sand', boosts: null },
  'Snow Warning': { field: 'snow', boosts: null },
};
const FIELD_MOVES = ['Sunny Day', 'Rain Dance', 'Sandstorm', 'Snowscape', 'Grassy Terrain', 'Electric Terrain', 'Psychic Terrain', 'Misty Terrain'];

/** The jobs a set does and how they compress (see the file comment). */
export function roleCompression(m: CompressionMember): RoleCompression {
  const has = (names: readonly string[]) => m.moves.some((mv) => names.includes(mv.name));
  const attacks = m.moves.filter((mv) => mv.category !== 'status');
  const stab = attacks.filter((mv) => m.types.includes(mv.type));
  const field = m.ability ? FIELD_ABILITY[m.ability] : undefined;
  const bulky = Math.max(m.base.def, m.base.spd) >= BULKY_STAT;
  const pivot = has(PIVOT);
  const speedControl = m.moves.some((mv) => speedControlTools(mv.name).length > 0);
  const disrupt = has(DISRUPT);

  const jobs: string[] = [];
  const job = (on: boolean, name: string) => on && jobs.push(name);
  job(stab.some((mv) => (mv.category === 'physical' ? m.base.atk : m.base.spa) >= ATTACKER_STAT), 'attacker');
  job(has(['Fake Out']), 'Fake Out');
  job(attacks.some((mv) => mv.priority > 0 && mv.name !== 'Fake Out'), 'priority');
  job(pivot, 'pivot');
  job(speedControl, 'speed control');
  job(!!field || has(FIELD_MOVES), 'field control');
  job(m.moves.some((mv) => isRedirectionMove(mv.name)), 'redirection');
  job(m.ability === 'Intimidate' || has(WEAKEN), 'weakening');
  job(has(SCREENS), 'screens');
  job(has(GUARD) || (!!m.ability && GUARD_ABILITIES.includes(m.ability)), 'protecting its partner');
  job(has(ALLY) || m.ability === 'Hospitality', 'partner support');
  job(disrupt, 'disruption');
  job(m.moves.some((mv) => isSetupFor(mv.name, m.types)), 'setup');
  job(bulky && attacks.length <= 2 && !jobs.includes('attacker'), 'wall');

  const synergies: string[] = [];
  if (field?.boosts && attacks.some((mv) => mv.type === field.boosts)) synergies.push(`its own ${field.field} boosts its ${field.boosts} attacks`);
  if (pivot && bulky && m.base.spe <= SLOW_SPEED) synergies.push('slow and bulky: it pivots last, so its partner comes in unharmed');
  if (pivot && m.ability === 'Intimidate') synergies.push('pivots out to Intimidate again');
  if (m.ability === 'Prankster' && (speedControl || disrupt)) synergies.push('Prankster: its support moves go first');

  const multiplier = Math.min(MAX_COMPRESSION, 1 + PER_JOB * Math.max(0, jobs.length - FREE_JOBS) + PER_SYNERGY * synergies.length);
  return { jobs, synergies, multiplier: Math.round(multiplier * 100) / 100 };
}

/** A strength (0..100) with its set's compression counted in, still at most 100. */
export const compressedStrength = (strength: number, c: RoleCompression) => Math.min(100, strength * c.multiplier);
