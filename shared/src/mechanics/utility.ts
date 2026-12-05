/**
 * Utility: what an ability, item or move is worth to a team when its value is not damage, a type matchup,
 * Speed control or a field effect (those have their own models: the damage engine, coverage, the Tempo
 * part, fieldSynergy). The Team rating's Utility part and Suggest Optimizations read it.
 *
 * Each entry says how the effect works and scores it in **units**, where 1 is a redirection user (Follow
 * Me, Rage Powder: the old "redirection" part). Most effects answer something the opponent does, so their
 * value is a base × how much the format does that (`FieldExposure`, measured from the format's top
 * Pokémon: their common sets and top moves): Armor Tail is worth the share of the field with priority
 * moves, Intimidate the share of physical attacks, Wide Guard the share of spread moves. An effect that
 * needs something of its own (Light Clay a screen, a Seed its terrain, a weather rock its weather) scores
 * only when the team has it. Copies of the same kind of team-wide effect count half as much each time (the
 * second Intimidate adds half of the first); an effect on its holder alone (Protect, a Sitrus Berry, an
 * immunity) counts in full on each member (`own`).
 *
 * ponytail: the base values are judgement, in units of a redirection user; tournament results only nudge
 * them (UTILITY_FIT below), and Auto Tune fits the part's weight and `utilityFull`. Upgrade: fit the bases
 * to BillBot's games. An effect that isn't listed scores nothing here: Suggest Optimizations
 * falls back to usage for those (teamOptimize.utilityCost).
 */

import { BY_USER_TYPE, isSetupFor, landChance, moveFactsOf } from './moveTags';
import { hitsBothFoes } from './targetKind';

export interface UtilityMove {
  name: string;
  category?: string;
  priority?: number;
  target?: string | null;
  flags?: readonly string[];
  type?: string;
}

/** What the format's top Pokémon do, each 0..1 (usage-weighted share), for the values below. */
export interface FieldExposure {
  /** Carry a priority move aimed at opponents (Fake Out, Sucker Punch, Grassy Glide). */
  priority: number;
  /** Carry Fake Out. */
  fakeOut: number;
  /** Share of their attacks that are physical / special / make contact / are sound moves. */
  physical: number;
  /** Share of their attacks that are physical from a Pokémon a burn halves (not Fire-type; no Guts, Flare Boost,
   * Water Veil, Water Bubble, Thermal Exchange, Comatose or Purifying Salt): what Will-O-Wisp is worth into. */
  burnablePhysical?: number;
  special: number;
  contact: number;
  sound: number;
  /** Carry an attack that hits both opponents. */
  spread: number;
  /** Carry Protect (or a variant: Detect, Spiky Shield…): what moves that go through it are worth into. */
  protect?: number;
  /** Have Intimidate. */
  intimidate: number;
  /** Lower opponents' stats (Intimidate, Parting Shot, Snarl, Icy Wind, Charm, …). */
  statDrop: number;
  /** Carry a status move aimed at opponents (Spore, Taunt, Encore, Will-O-Wisp, Parting Shot). */
  status: number;
  /** Carry a move that puts to sleep, paralyses, burns or poisons for certain. */
  ailment: number;
  /** Carry a powder or spore move. */
  powder: number;
  /** Hold a berry. */
  berry: number;
  /** Carry a setup move (Swords Dance, Calm Mind, …). */
  setup: number;
  /** Set weather or terrain with an ability. */
  field: number;
  /** Set weather / terrain with an ability (each on its own). */
  weather: number;
  terrain: number;
  /** Carry an attack of each type. */
  types: Record<string, number>;
}

export const NO_EXPOSURE: FieldExposure = {
  priority: 0, fakeOut: 0, physical: 0, special: 0, contact: 0, spread: 0, sound: 0, intimidate: 0, statDrop: 0,
  status: 0, ailment: 0, powder: 0, berry: 0, setup: 0, field: 0, weather: 0, terrain: 0, types: {},
};

const ALLY_TARGETS = new Set(['Self', 'Ally', 'Adjacent Ally', 'Allies', 'All allies', 'Team', 'Self or Ally', 'Field']);
/** Lowers an opponent's stats for sure (move facts: a status move's drop, an attack's sure drop: Snarl, Icy Wind,
 * Rock Tomb, Parting Shot); chance drops (Moonblast's 30%) don't count. */
const isDropMove = (name: string) => {
  const f = moveFactsOf(name);
  return !!f?.tags.includes('statDrop') && (!f.tags.includes('attack') || !!f.target);
};
/** Puts to sleep, paralyses, burns or poisons for certain (move facts: status moves and attacks that always
 * inflict it on a hit, such as Zap Cannon and Nuzzle), plus Yawn. */
const SURE_CONDITIONS = new Set(['sleep', 'paralyze', 'burn', 'poison', 'tox']);
const isAilmentMove = (name: string) => name === 'Yawn' || SURE_CONDITIONS.has(moveFactsOf(name)?.condition ?? '');
const WEATHER_ABILITIES = ['Drizzle', 'Drought', 'Sand Stream', 'Snow Warning'];
const TERRAIN_ABILITIES = ['Electric Surge', 'Psychic Surge', 'Grassy Surge', 'Misty Surge'];
const FIELD_ABILITIES = new Set([...WEATHER_ABILITIES, ...TERRAIN_ABILITIES]);
/** Lowers its user's own stats (what a White Herb restores): move facts `selfDrop` (Close Combat, Draco Meteor,
 * Scale Shot…), and Shell Smash. */
const isSelfDropMove = (name: string) => name === 'Shell Smash' || !!moveFactsOf(name)?.tags.includes('selfDrop');

/** The format's exposure from its top Pokémon (usage-weighted): their ability, item and moves. */
/** Abilities a burn can't touch or that turn it around (Guts and Flare Boost hit harder burned). */
export const BURN_PROOF = new Set(['Guts', 'Flare Boost', 'Water Veil', 'Water Bubble', 'Thermal Exchange', 'Comatose', 'Purifying Salt', 'Quick Feet', 'Marvel Scale']);
/** Can a burn halve this Pokémon's physical attacks? */
export const burnable = (t: { types?: readonly string[]; ability?: string | null }) => !(t.types ?? []).includes('Fire') && !BURN_PROOF.has(t.ability ?? '');

export function fieldExposure(
  threats: readonly { usage: number; ability?: string | null; item?: string | null; types?: readonly string[]; moves: readonly UtilityMove[] }[],
): FieldExposure {
  const total = threats.reduce((a, t) => a + t.usage, 0);
  if (!(total > 0)) return NO_EXPOSURE;
  const share = (f: (t: (typeof threats)[number]) => number) => threats.reduce((a, t) => a + t.usage * f(t), 0) / total;
  const aimed = (m: UtilityMove) => !ALLY_TARGETS.has(m.target ?? '');
  const attacks = (t: (typeof threats)[number]) => t.moves.filter((m) => m.category && m.category !== 'status');
  const any = (f: (m: UtilityMove) => boolean) => share((t) => (t.moves.some(f) ? 1 : 0));
  const ofAttacks = (f: (m: UtilityMove) => boolean) =>
    share((t) => {
      const a = attacks(t);
      return a.length ? a.filter(f).length / a.length : 0;
    });
  const types: Record<string, number> = {};
  for (const type of new Set(threats.flatMap((t) => attacks(t).map((m) => m.type ?? '')))) if (type) types[type] = any((m) => m.category !== 'status' && m.type === type);
  return {
    priority: any((m) => (m.priority ?? 0) > 0 && aimed(m)),
    fakeOut: any((m) => m.name === 'Fake Out'),
    physical: ofAttacks((m) => m.category === 'physical'),
    burnablePhysical: share((t) => {
      const a = attacks(t);
      return a.length && burnable(t) ? a.filter((m) => m.category === 'physical').length / a.length : 0;
    }),
    special: ofAttacks((m) => m.category === 'special'),
    contact: ofAttacks((m) => !!m.flags?.includes('contact')),
    spread: any((m) => hitsBothFoes(m.target, m.category ?? 'status')),
    protect: any((m) => !!moveFactsOf(m.name)?.tags.includes('protect')),
    sound: ofAttacks((m) => !!m.flags?.includes('sound')),
    intimidate: share((t) => (t.ability === 'Intimidate' ? 1 : 0)),
    statDrop: share((t) => (t.ability === 'Intimidate' || t.moves.some((m) => isDropMove(m.name)) ? 1 : 0)),
    // Curse is aimed at a foe only from a Ghost type (moveTags.BY_USER_TYPE); Snorlax's raises its own stats.
    status: share((t) => (t.moves.some((m) => m.category === 'status' && aimed(m) && !(BY_USER_TYPE[m.name] && !t.types?.includes(BY_USER_TYPE[m.name]!.type))) ? 1 : 0)),
    ailment: any((m) => isAilmentMove(m.name)),
    powder: any((m) => !!m.flags?.includes('powder')),
    berry: share((t) => (t.item?.endsWith(' Berry') ? 1 : 0)),
    setup: share((t) => (t.moves.some((m) => isSetupFor(m.name, t.types)) ? 1 : 0)),
    field: share((t) => (t.ability && FIELD_ABILITIES.has(t.ability) ? 1 : 0)),
    weather: share((t) => (t.ability && WEATHER_ABILITIES.includes(t.ability) ? 1 : 0)),
    terrain: share((t) => (t.ability && TERRAIN_ABILITIES.includes(t.ability) ? 1 : 0)),
    types,
  };
}

/** One team member, as it battles (a Mega's own ability). */
export interface UtilityMember {
  ability?: string | null;
  item?: string | null;
  moves: readonly { name: string }[];
}

interface Ctx {
  x: FieldExposure;
  me: UtilityMember;
  team: readonly UtilityMember[];
}
export interface UtilityDef {
  /** Copies of one kind count half as much each time, unless `own`. */
  kind: string;
  /** Works for its holder alone: every copy counts in full. */
  own?: boolean;
  /** What it does, for the rating's notes. */
  note: string;
  /** Units (1 = a redirection user). */
  value: (c: Ctx) => number;
}

const own = (d: UtilityDef): UtilityDef => ({ ...d, own: true });
const flat = (kind: string, v: number, note: string): UtilityDef => ({ kind, note, value: () => v });
const vs = (kind: string, base: number, of: (x: FieldExposure) => number, note: string): UtilityDef => ({ kind, note, value: (c) => base * of(c.x) });
const has = (m: UtilityMember, moves: readonly string[]) => m.moves.some((mv) => moves.includes(mv.name));
const teamHas = (c: Ctx, abilities: readonly string[], moves: readonly string[]) =>
  c.team.some((m) => (m.ability && abilities.includes(m.ability)) || has(m, moves));
/** Scores only when the holder (or, with `team`, anyone on the team) has what it needs. */
const needs = (kind: string, v: number, abilities: string[], moves: string[], note: string, team = false): UtilityDef => ({
  kind,
  note,
  value: (c) => ((team ? teamHas(c, abilities, moves) : (c.me.ability && abilities.includes(c.me.ability)) || has(c.me, moves)) ? v : 0),
});

const redirect = flat('redirection', 1, 'draws single-target moves away from its partner');
// Above a redirection user at full exposure: it is always on, costs no turn and covers both slots.
const blockPriority = vs('priority block', 1.3, (x) => x.priority, 'opposing priority moves can’t hit it or its partner');
const protect = own(flat('Protect', 0.2, 'blocks a turn of attacks'));
const intimidateProof = (note: string): UtilityDef => own(vs('Intimidate proof', 0.3, (x) => x.intimidate, note));
const noDrops = own(vs('stat drops blocked', 0.35, (x) => x.statDrop, 'its stats can’t be lowered'));
const punishDrops = own(vs('stat drops punished', 0.5, (x) => x.statDrop, 'a stat drop sharply raises its attacking stat'));
const contactPunish = (v: number, note: string): UtilityDef => own(vs('contact punish', v, (x) => x.contact, note));
const sleep = (v: number): UtilityDef => flat('sleep', v, 'puts a target to sleep');
const heal = (v: number, note: string): UtilityDef => own(flat('healing', v, note));
const typeDraw = (type: string): UtilityDef => vs(`${type} draw`, 0.6, (x) => x.types[type] ?? 0, `draws ${type} moves away from its partner`);
const rock = (weatherAbility: string, move: string, weather: string): UtilityDef => needs('longer field', 0.3, [weatherAbility], [move], `its ${weather} lasts 8 turns`);
const seed = (terrain: string, ability: string, move: string): UtilityDef => own(needs('seed', 0.4, [ability], [move], `+1 defence stat when ${terrain} Terrain is up`, true));

// Contesting the field: its own weather or terrain replaces the opponent's on entry (what the setter's
// condition does for its own team is fieldSynergy's).
const contestWeather = vs('weather control', 0.5, (x) => x.weather, 'replaces the opponent’s weather when it comes in');
const contestTerrain = vs('terrain control', 0.5, (x) => x.terrain, 'replaces the opponent’s terrain when it comes in');

export const UTILITY_ABILITIES: Readonly<Record<string, UtilityDef>> = {
  ...Object.fromEntries(WEATHER_ABILITIES.map((a) => [a, contestWeather])),
  ...Object.fromEntries(TERRAIN_ABILITIES.map((a) => [a, contestTerrain])),
  'Armor Tail': blockPriority,
  'Queenly Majesty': blockPriority,
  Dazzling: blockPriority,
  Intimidate: vs('Intimidate', 0.8, (x) => x.physical, 'lowers both opponents’ Attack'),
  'Lightning Rod': typeDraw('Electric'),
  'Storm Drain': typeDraw('Water'),
  'Friend Guard': flat('ally damage cut', 0.5, 'its partner takes 25% less damage'),
  Telepathy: flat('safe partner', 0.15, 'its partner’s spread moves don’t hit it'),
  'Inner Focus': own({ kind: 'Intimidate proof', note: 'can’t flinch (Fake Out) or be Intimidated', value: (c) => 0.3 * c.x.fakeOut + 0.3 * c.x.intimidate }),
  Oblivious: intimidateProof('can’t be Intimidated or Taunted'),
  'Own Tempo': intimidateProof('can’t be Intimidated or confused'),
  Scrappy: intimidateProof('can’t be Intimidated'),
  'Hyper Cutter': intimidateProof('its Attack can’t be lowered'),
  'Clear Body': noDrops,
  'White Smoke': noDrops,
  'Full Metal Body': noDrops,
  'Mirror Armor': { ...noDrops, note: 'bounces stat drops back' },
  Defiant: punishDrops,
  Competitive: punishDrops,
  'Rough Skin': contactPunish(0.3, 'contact attackers lose 1/8 of their HP'),
  'Iron Barbs': contactPunish(0.3, 'contact attackers lose 1/8 of their HP'),
  'Flame Body': contactPunish(0.2, 'contact may burn the attacker'),
  Static: contactPunish(0.2, 'contact may paralyse the attacker'),
  'Effect Spore': contactPunish(0.2, 'contact may give the attacker a status'),
  'Poison Point': contactPunish(0.15, 'contact may poison the attacker'),
  'Toxic Debris': own(vs('contact punish', 0.2, (x) => x.physical, 'physical hits lay Toxic Spikes')),
  'Cursed Body': own(flat('disable', 0.15, 'may disable a move that hits it')),
  Stamina: own(flat('bulk on hit', 0.3, 'each hit raises its Defense')),
  'Good as Gold': own(vs('status immunity', 0.5, (x) => x.status, 'opposing status moves fail against it')),
  'Magic Bounce': own(vs('status immunity', 0.6, (x) => x.status, 'bounces opposing status moves back')),
  'Flower Veil': vs('stat drops blocked', 0.25, (x) => Math.max(x.statDrop, x.ailment), 'Grass-type allies can’t have stats lowered or get a status'),
  'Sweet Veil': vs('sleep proof', 0.3, (x) => x.ailment, 'it and its partner can’t fall asleep'),
  'Aroma Veil': vs('Taunt proof', 0.3, (x) => x.status, 'it and its partner can’t be Taunted or Encored'),
  Hospitality: heal(0.3, 'heals its partner by 1/4 on entering'),
  Regenerator: heal(0.3, 'heals 1/3 on switching out'),
  'Natural Cure': own(flat('status cure', 0.15, 'cures its status on switching out')),
  Healer: flat('status cure', 0.15, 'may cure its partner’s status'),
  Unnerve: vs('berries blocked', 0.3, (x) => x.berry, 'opponents can’t eat berries'),
  Prankster: { kind: 'Prankster', note: 'its status moves go first', value: (c) => (c.me.moves.some((m) => PRANKSTER_MOVES.has(m.name)) ? 0.4 : 0) },
  Soundproof: own(vs('sound immunity', 0.4, (x) => x.sound, 'immune to sound moves')),
  'Cloud Nine': vs('weather off', 0.4, (x) => x.field, 'switches weather effects off'),
  'Air Lock': vs('weather off', 0.4, (x) => x.field, 'switches weather effects off'),
  Overcoat: own(vs('powder immunity', 0.3, (x) => x.powder, 'immune to powder moves and weather damage')),
  Infiltrator: flat('through screens', 0.1, 'ignores screens and Substitute'),
  Unaware: vs('ignores boosts', 0.4, (x) => x.setup, 'ignores opponents’ stat boosts'),
  Symbiosis: flat('item pass', 0.1, 'passes its item to its partner'),
  'Unseen Fist': own(vs('through Protect', 0.3, (x) => x.protect ?? 0, 'its contact moves hit through Protect')),
};

/** Status moves worth running first (Prankster). */
const PRANKSTER_MOVES = new Set(['Tailwind', 'Thunder Wave', 'Taunt', 'Encore', 'Reflect', 'Light Screen', 'Will-O-Wisp', 'Spore', 'Sleep Powder', 'Trick Room', 'Rain Dance', 'Sunny Day', 'Safeguard', 'Charm', 'Fake Tears', 'Haze', 'Disable', 'Quash', 'After You', 'Helping Hand', 'Parting Shot', 'Yawn', 'Toxic', 'Substitute', 'Leech Seed', 'Roar', 'Whirlwind', 'Aurora Veil', 'Coaching', 'Decorate', 'Soak']);

const protectLike = ['Protect', 'Detect', 'Spiky Shield', 'Baneful Bunker', "King's Shield", 'Silk Trap', 'Burning Bulwark', 'Obstruct'];
const recovery = ['Recover', 'Roost', 'Slack Off', 'Soft-Boiled', 'Synthesis', 'Moonlight', 'Morning Sun', 'Shore Up', 'Milk Drink', 'Strength Sap', 'Rest'];

/** Moves (Speed control, weather, terrain and setup moves are scored by their own rating parts). */
export const UTILITY_MOVES: Readonly<Record<string, UtilityDef>> = {
  'Follow Me': redirect,
  'Rage Powder': redirect,
  Spotlight: redirect,
  'Fake Out': flat('Fake Out', 0.5, 'makes a target flinch on its first turn'),
  'Helping Hand': flat('Helping Hand', 0.4, 'its partner’s move does 50% more'),
  'Wide Guard': vs('Wide Guard', 0.6, (x) => x.spread, 'blocks spread moves for both'),
  'Quick Guard': vs('Quick Guard', 0.5, (x) => x.priority, 'blocks priority moves for both'),
  ...Object.fromEntries(protectLike.map((m) => [m, protect])),
  Reflect: vs('physical screen', 0.5, (x) => x.physical, 'physical damage to the team is cut by a third'),
  'Light Screen': vs('special screen', 0.5, (x) => x.special, 'special damage to the team is cut by a third'),
  'Aurora Veil': needs('both screens', 0.8, ['Snow Warning'], ['Snowscape'], 'all damage to the team is cut by a third in snow', true),
  'Will-O-Wisp': vs('burn', 0.4, (x) => x.burnablePhysical ?? x.physical, 'burns a target: its physical moves do half (into the physical attackers a burn can touch)'),
  Snarl: vs('special drop', 0.35, (x) => x.special, 'lowers both opponents’ Sp. Atk'),
  'Parting Shot': flat('pivot', 0.45, 'lowers a target’s Attack and Sp. Atk, then switches out'),
  Charm: vs('attack drop', 0.3, (x) => x.physical, 'sharply lowers a target’s Attack'),
  Taunt: vs('Taunt', 0.4, (x) => x.status, 'stops a target’s status moves'),
  Encore: flat('Encore', 0.35, 'locks a target into its last move'),
  Disable: flat('disable', 0.2, 'disables a target’s last move'),
  Imprison: flat('Imprison', 0.25, 'opponents can’t use moves it knows'),
  Spore: sleep(0.6),
  'Sleep Powder': sleep(0.45),
  Hypnosis: sleep(0.35),
  Yawn: sleep(0.3),
  Haze: vs('boosts cleared', 0.4, (x) => x.setup, 'clears stat boosts'),
  'Clear Smog': vs('boosts cleared', 0.3, (x) => x.setup, 'clears a target’s stat boosts'),
  Roar: vs('phazing', 0.25, (x) => x.setup, 'forces a target out'),
  Whirlwind: vs('phazing', 0.25, (x) => x.setup, 'forces a target out'),
  'Perish Song': flat('Perish Song', 0.3, 'everything on the field faints in three turns'),
  Safeguard: vs('status proof', 0.3, (x) => x.ailment, 'the team can’t get a status'),
  'Life Dew': heal(0.3, 'heals itself and its partner'),
  'Pollen Puff': heal(0.25, 'heals its partner'),
  'Heal Pulse': heal(0.3, 'heals its partner'),
  Wish: heal(0.2, 'heals the next turn'),
  ...Object.fromEntries(recovery.map((m) => [m, heal(0.25, 'heals itself')])),
  'Leech Seed': flat('Leech Seed', 0.2, 'drains a target each turn'),
  Coaching: flat('ally boost', 0.3, 'raises its partner’s Attack and Defense'),
  Decorate: flat('ally boost', 0.5, 'sharply raises its partner’s Attack and Sp. Atk'),
  'Ally Switch': flat('Ally Switch', 0.3, 'swaps places with its partner'),
  'After You': flat('After You', 0.2, 'its partner moves next'),
  Quash: flat('Quash', 0.2, 'a target moves last'),
  Substitute: own(flat('Substitute', 0.2, 'takes hits and status for it')),
  Trick: flat('item swap', 0.2, 'swaps items with a target'),
  Switcheroo: flat('item swap', 0.2, 'swaps items with a target'),
  'Knock Off': flat('item removal', 0.2, 'removes a target’s item'),
  Feint: flat('Feint', 0.15, 'breaks Protect for its partner'),
  Toxic: flat('poison', 0.1, 'badly poisons a target'),
  Soak: flat('Soak', 0.15, 'turns a target into a Water type'),
};

export const UTILITY_ITEMS: Readonly<Record<string, UtilityDef>> = {
  'Sitrus Berry': heal(0.3, 'heals 1/4 once below half HP'),
  'Rocky Helmet': contactPunish(0.3, 'contact attackers lose 1/6 of their HP'),
  'White Herb': {
    own: true,
    kind: 'stat drops undone',
    note: 'undoes one stat drop',
    value: (c) => Math.max(c.me.moves.some((m) => isSelfDropMove(m.name)) ? 0.4 : 0, 0.3 * c.x.statDrop),
  },
  'Clear Amulet': noDrops,
  'Mental Herb': own(vs('Taunt proof', 0.3, (x) => x.status, 'cures Taunt or Encore once')),
  'Covert Cloak': own(vs('Fake Out proof', 0.35, (x) => x.fakeOut, 'ignores moves’ added effects (Fake Out’s flinch)')),
  'Safety Goggles': own(vs('powder immunity', 0.3, (x) => x.powder, 'immune to powder moves and weather damage')),
  'Lum Berry': own(vs('status cure', 0.35, (x) => x.ailment, 'cures a status once')),
  'Eject Button': own(flat('pivot', 0.3, 'switches out when hit')),
  'Eject Pack': flat('pivot', 0.2, 'switches out when a stat drops'),
  'Red Card': flat('phazing', 0.2, 'forces its attacker out'),
  'Light Clay': needs('longer screens', 0.4, [], ['Reflect', 'Light Screen', 'Aurora Veil'], 'its screens last 8 turns'),
  'Damp Rock': rock('Drizzle', 'Rain Dance', 'rain'),
  'Heat Rock': rock('Drought', 'Sunny Day', 'sun'),
  'Smooth Rock': rock('Sand Stream', 'Sandstorm', 'sandstorm'),
  'Icy Rock': rock('Snow Warning', 'Snowscape', 'snow'),
  'Terrain Extender': needs('longer field', 0.3, ['Electric Surge', 'Psychic Surge', 'Grassy Surge', 'Misty Surge'], ['Electric Terrain', 'Psychic Terrain', 'Grassy Terrain', 'Misty Terrain'], 'its terrain lasts 8 turns'),
  'Electric Seed': seed('Electric', 'Electric Surge', 'Electric Terrain'),
  'Psychic Seed': seed('Psychic', 'Psychic Surge', 'Psychic Terrain'),
  'Grassy Seed': seed('Grassy', 'Grassy Surge', 'Grassy Terrain'),
  'Misty Seed': seed('Misty', 'Misty Surge', 'Misty Terrain'),
  'Air Balloon': own(vs('Ground immunity', 0.3, (x) => x.types.Ground ?? 0, 'immune to Ground moves until hit')),
  'Shed Shell': flat('escape', 0.05, 'can always switch out'),
  'Quick Claw': flat('Quick Claw', 0.1, 'sometimes moves first'),
  "King's Rock": flat('flinch', 0.1, 'its attacks may make targets flinch'),
  'Bright Powder': flat('evasion', 0.1, 'opposing moves miss a little more'),
};

/**
 * Each kind of effect's value × this (1 when not listed): fitted to tournament results by
 * server/src/analysis/utilityFit.ts (the method, its limits and how to refit are there). Kept within
 * 0.75..1.5: results say little about utility once the Pokémon are known, so they only nudge the values.
 * Fitted 2026-11-16 on 15,747 regulation teams (115,756 games).
 */
export const UTILITY_FIT: Readonly<Record<string, number>> = {
  seed: 0.75,
  disable: 0.75,
  'Intimidate proof': 0.75,
  redirection: 0.75,
  'Fake Out': 0.75,
  Taunt: 0.75,
  'status cure': 0.75,
  'item removal': 0.75,
  'berries blocked': 0.75,
};

/**
 * A move with no entry above that inflicts a condition for certain (move facts: Zap Cannon, Nuzzle, Inferno,
 * Thunder Wave, Dynamic Punch…), valued from its data like the listed ones, × the chance it lands (its
 * accuracy): a burn like Will-O-Wisp (its physical attacks do half), sleep like the sleep moves, paralysis
 * the turns a target loses (its Speed is the speed-control part's), poison and confusion a little.
 */
function conditionUtility(name: string): UtilityDef | undefined {
  const f = moveFactsOf(name);
  if (!f?.condition) return undefined;
  // × the chance it lands for its user (No Guard: always).
  const scaled = (d: UtilityDef): UtilityDef => ({ ...d, value: (c) => d.value(c) * landChance(name, c.me.ability) });
  switch (f.condition) {
    case 'burn':
      return scaled(vs('burn', 0.4, (x) => x.burnablePhysical ?? x.physical, 'burns a target: its physical moves do half (into the physical attackers a burn can touch)'));
    case 'sleep':
      return scaled(flat('sleep', 0.5, 'puts a target to sleep'));
    case 'paralyze':
      return scaled(flat('paralysis', 0.15, 'paralyses a target: it may lose its turn'));
    case 'poison':
    case 'tox':
      return scaled(flat('poison', 0.1, 'poisons a target'));
    case 'confuse':
      return scaled(flat('confusion', 0.1, 'confuses a target'));
    default:
      return undefined;
  }
}
/**
 * An attack with no entry above that Protect doesn't stop (move facts `throughProtect`: Phantom Force, Future Sight):
 * worth a little, by how much the field runs Protect. Feint has its own entry (it also lifts Protect for its partner).
 */
const throughProtect = vs('through Protect', 0.15, (x) => x.protect ?? 0, 'its attack hits through Protect');
const protectUtility = (name: string): UtilityDef | undefined => {
  const t = moveFactsOf(name)?.tags;
  return t?.includes('throughProtect') && t.includes('attack') ? throughProtect : undefined;
};
const moveDef = (name: string): UtilityDef | undefined => UTILITY_MOVES[name] ?? conditionUtility(name) ?? protectUtility(name);

/** Utility kinds that inflict a status condition (only one per target). */
const STATUS_FAMILY = new Set(['burn', 'paralysis', 'sleep', 'poison']);

const TABLES = { ability: UTILITY_ABILITIES, item: UTILITY_ITEMS, move: UTILITY_MOVES } as const;
export type UtilitySource = keyof typeof TABLES;

/** Is this ability, item or move scored here (rather than by usage alone)? */
export const knownUtility = (source: UtilitySource, name: string | null | undefined): boolean =>
  !!name && (name in TABLES[source] || (source === 'move' && (!!conditionUtility(name) || !!protectUtility(name))));

export interface UtilityCredit {
  /** Index of the member in the list given. */
  member: number;
  source: UtilitySource;
  name: string;
  kind: string;
  note: string;
  /** Units it adds to the team (after halving for copies of its kind). */
  value: number;
  own?: boolean;
}

/** A team's utility: every scored effect with what it adds, and the total in units (1 = a redirection user). */
export function teamUtility(
  team: readonly UtilityMember[],
  x: FieldExposure,
  fit: Readonly<Record<string, number>> = UTILITY_FIT,
): { units: number; credits: UtilityCredit[] } {
  const all: UtilityCredit[] = [];
  team.forEach((me, member) => {
    const add = (source: UtilitySource, name: string | null | undefined) => {
      const def = name ? (source === 'move' ? moveDef(name) : TABLES[source][name]) : undefined;
      const value = def ? def.value({ x, me, team }) * (fit[def.kind] ?? 1) : 0;
      if (def && value > 0) all.push({ member, source, name: name!, kind: def.kind, note: def.note, value, own: def.own });
    };
    add('ability', me.ability);
    add('item', me.item);
    for (const name of new Set(me.moves.map((m) => m.name))) add('move', name);
  });
  all.sort((a, b) => b.value - a.value);
  const seen = new Map<string, number>();
  const credits = all.map((c) => {
    if (c.own) return c;
    // A target carries one status condition at a time (burned, it can't also be paralysed or put to sleep): every
    // status-condition effect is one family, the strongest in full and each more at half (the choice of which to
    // inflict on which target is still worth something).
    const family = STATUS_FAMILY.has(c.kind) ? 'status condition' : c.kind;
    const n = seen.get(family) ?? 0;
    seen.set(family, n + 1);
    return { ...c, value: c.value * 0.5 ** n };
  });
  return { units: credits.reduce((a, c) => a + c.value, 0), credits };
}

/** The rating's Utility part: the team's units over the ceiling (`teamRating.utilityFull`), 0..1. */
export function teamUtilityScore(team: readonly UtilityMember[], full: number, x: FieldExposure, fit = UTILITY_FIT): number {
  return full > 0 ? Math.min(1, teamUtility(team, x, fit).units / full) : 0;
}
