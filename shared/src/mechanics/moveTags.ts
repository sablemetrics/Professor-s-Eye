import type { SpeedTool } from '../types';
import { DEFAULT_MOVE_TABLE } from './moveTable';
import { aimedAtFoes, hitsBothFoes, targetKind } from './targetKind';

/**
 * What every move is for, in one place (the Team rating's roles and speed control, Auto Finish's strategies,
 * the anti-meta synergy, the KO sequences' stage changes…). `moveFacts` reads a move's data (category,
 * priority, target, ailment, every stat change and whom it hits, flinch, drain / recoil, healing; imported
 * from PokeAPI) plus the short curated lists below for what the data can't say (a Protect, a pivot,
 * redirection, a weather setter). The tools look moves up by name in the live facts (`moveFactsOf`,
 * `movesWith`, `speedToolOf`, `moveStages`): the server rebuilds them from the database on open and after every
 * move import (`loadMoveFacts`, server/src/moveFacts.ts), so a new move is classified the moment its data
 * is imported. moveTable.ts (`npm run moves:table`) is the committed fallback for the web app and a
 * database without move data.
 *
 * Tags:
 *   attack       deals damage (physical / special)
 *   priority     an attack with priority > 0 (Grassy Glide in its terrain is handled where the field is known)
 *   spread       hits both foes (or everyone adjacent)
 *   throughProtect  aimed at foes and not stopped by their Protect (Feint, Phantom Force, Roar, Perish Song): `blockedByProtect`
 *   protect      protects the user (Protect, Detect, Spiky Shield…); defensive, not support
 *   guard        protects the side (Wide Guard, Quick Guard…); also support
 *   setup        a status move that raises the user's own stats (Swords Dance, Iron Defense, Shell Smash…)
 *   selfBoost    an attack that surely raises the user's stats (Flame Charge, Power-Up Punch)
 *   selfDrop     an attack that lowers the user's stats (Close Combat, Draco Meteor): a drawback
 *   statDrop     lowers the target's stats (any chance; `target` holds the sure ones)
 *   status       inflicts a condition for certain: status moves (Thunder Wave, Will-O-Wisp, Spore) and attacks
 *                that always inflict it when they hit (Zap Cannon, Nuzzle, Inferno), which are `secondary` too
 *   secondary    an attack with a chance of a condition (Scald; Nuzzle always)
 *   flinch       can flinch (Fake Out: always)
 *   speedControl changes turn order: `speedTool` says how (Tailwind, Trick Room, paralysis, a Speed drop)
 *   heal / drain / recoil   restores HP (itself or an ally) / heals by damage dealt / hurts the user
 *   screen, field, hazard, trap, redirect, pivot, disrupt   as named; utility: self-centred (Substitute)
 *   support      helps the team or hinders the foes rather than attacking or boosting itself: status moves
 *                aimed at others or the field, plus attacks with a sure support effect (Fake Out, pivots,
 *                sure Speed / stat drops, sure conditions, disruption)
 */
export type MoveTag =
  | 'attack'
  | 'priority'
  | 'spread'
  | 'throughProtect'
  | 'protect'
  | 'guard'
  | 'setup'
  | 'selfBoost'
  | 'selfDrop'
  | 'statDrop'
  | 'status'
  | 'secondary'
  | 'flinch'
  | 'speedControl'
  | 'heal'
  | 'drain'
  | 'recoil'
  | 'screen'
  | 'field'
  | 'hazard'
  | 'trap'
  | 'redirect'
  | 'pivot'
  | 'disrupt'
  | 'utility'
  | 'support';

export type Stages = Partial<Record<'atk' | 'def' | 'spa' | 'spd' | 'spe', number>>;

/** A move's data as the database stores it. */
export interface MoveRow {
  name: string;
  category: string;
  priority: number;
  target: string | null;
  ailment: string | null;
  ailmentChance: number | null;
  flinchChance: number | null;
  statChance: number | null;
  statChanges: { stat: string; stage: number; who: 'user' | 'ally' | 'target' }[] | null;
  drain: number | null;
  healing: number | null;
  /** Accuracy (null: never misses). Optional: older rows / the fallback table have none. */
  accuracy?: number | null;
  /** Its flags ("protect": Protect stops it). Optional: without them nothing is tagged `throughProtect`. */
  flags?: readonly string[] | null;
}

export interface MoveFacts {
  tags: MoveTag[];
  speedTool?: Exclude<SpeedTool, 'priority' | 'field'>;
  /** What its speed control is worth, 0..1 (speedControlValue): Tailwind / Trick Room 1, sure paralysis 0.8,
   * a Speed drop 0.35–0.75 by reach, damage and size. */
  speedValue?: number;
  /** What it counts for the supporter role (default 1): 0.5 for a status move whose only effect is a stat
   * drop on the target (Scary Face, Charm), which a switch undoes. */
  supportValue?: number;
  /** The condition it inflicts for certain (status moves; attacks that always do on a hit), and the chance
   * it lands (its accuracy, 0..1): what the Utility part values it at (utility.ts). */
  condition?: string;
  conditionChance?: number;
  /** Its accuracy (0..1) when it can miss: No Guard (the user's or the target's) makes it land anyway. */
  acc?: number;
  /** Its chance to make the target flinch (0..1), when it can: Fake Out 1, Rock Slide 0.3 (a regulation may change it). */
  flinch?: number;
  /** A speed-control attack's category: its damage bonus in speedValue counts only from a user that hits hard
   * enough with it (roles.memberSpeedToolValues). */
  cat?: 'physical' | 'special';
  /** Stages the move surely changes on its user (any move) / on the target it hits (attacks) each use. */
  self?: Stages;
  target?: Stages;
  /** A move that works differently for a user of one type (Curse): these facts when the user has `type`; the
   * rest of this entry is everyone else's. Read through moveFactsFor (the user's types). */
  byType?: { type: string; facts: MoveFacts };
}

// ── Curated: what the data can't say ─────────────────────────────────────────
/**
 * Moves that work differently for a user of one type: what that type's user does (its target) and what everyone
 * else's does (target, stat changes). Curse: a Ghost type loses half its HP to curse one foe (through Protect);
 * anyone else (Snorlax) raises its Attack and Defense and lowers its Speed, a setup move.
 */
export const BY_USER_TYPE: Readonly<Record<string, { type: string; target: string; other: { target: string; changes: { stat: string; stage: number; who: 'user' }[] } }>> = {
  Curse: { type: 'Ghost', target: 'Selected Target', other: { target: 'Self', changes: [{ stat: 'atk', stage: 1, who: 'user' }, { stat: 'def', stage: 1, who: 'user' }, { stat: 'spe', stage: -1, who: 'user' }] } },
};
/**
 * Moves whose targets change with the battle, each form in the data's target vocabulary (targetKind.ts), for the move
 * page's pictures (moveTargets.moveTargetForms). `when`: a key the page words. Curse's forms come from BY_USER_TYPE.
 */
export const TARGET_FORMS: Readonly<Record<string, readonly { when: string; target: string }[]>> = {
  // In Psychic Terrain (a grounded user) it hits both foes at 1.5× power.
  'Expanding Force': [{ when: 'noTerrain', target: 'Selected Target' }, { when: 'psychicTerrain', target: 'All Adjacent Foes' }],
  // Two hits: one on each foe; both on one when the other is gone, protected or immune.
  'Dragon Darts': [{ when: 'twoFoes', target: 'All Adjacent Foes' }, { when: 'oneFoe', target: 'Selected Target' }],
  // An attack on a foe, a heal on the ally.
  'Pollen Puff': [{ when: 'onFoe', target: 'Selected Target' }, { when: 'onAlly', target: 'Adjacent Ally' }],
};
const PROTECT = ['Protect', 'Detect', "King's Shield", 'Spiky Shield', 'Baneful Bunker', 'Silk Trap', 'Burning Bulwark', 'Obstruct', 'Max Guard'];
const GUARD = ['Wide Guard', 'Quick Guard', 'Mat Block', 'Crafty Shield'];
const REDIRECT = ['Follow Me', 'Rage Powder', 'Spotlight'];
const PIVOT = ['U-turn', 'Volt Switch', 'Flip Turn', 'Parting Shot', 'Teleport', 'Shed Tail', 'Baton Pass', 'Chilly Reception'];
const SCREEN = ['Reflect', 'Light Screen', 'Aurora Veil'];
const FIELD = [
  'Rain Dance', 'Sunny Day', 'Sandstorm', 'Snowscape', 'Chilly Reception',
  'Electric Terrain', 'Grassy Terrain', 'Psychic Terrain', 'Misty Terrain',
  'Trick Room', 'Gravity', 'Magic Room', 'Wonder Room', 'Tailwind',
];
const HAZARD = ['Stealth Rock', 'Spikes', 'Toxic Spikes', 'Sticky Web', 'Stone Axe', 'Ceaseless Edge'];
const TRAP = ['Mean Look', 'Block', 'Spirit Shackle', 'Anchor Shot', 'Jaw Lock', 'Octolock', 'Fairy Lock', 'Thousand Waves'];
const DISRUPT = [
  'Fake Out', 'Taunt', 'Encore', 'Disable', 'Torment', 'Imprison', 'Quash', 'Spite', 'Trick', 'Switcheroo', 'Knock Off',
  'Yawn', 'Haze', 'Clear Smog', 'Roar', 'Whirlwind', 'Dragon Tail', 'Circle Throw', 'Skill Swap', 'Entrainment',
  'Simple Beam', 'Worry Seed', 'Gastro Acid', 'Soak', 'Magic Powder', 'Trick-or-Treat', "Forest's Curse", 'Perish Song',
  'Destiny Bond', 'Corrosive Gas', 'Court Change', 'Topsy-Turvy', 'Speed Swap', 'Power Split', 'Guard Split', 'Defog',
  'Feint', 'Throat Chop', 'Psychic Noise', 'Salt Cure', 'Leech Seed', 'Spicy Extract',
];
/** Self-targeted (by the data) but for the team: switching, sacrificing, healing a slot, redirecting. */
const TEAM_SELF = ['Ally Switch', 'Wish', 'Healing Wish', 'Lunar Dance', 'Revival Blessing', 'Destiny Bond', 'Memento'];
/** Boosts allies, not (only) the user: support, not setup (PokeAPI files some as the user's). */
const ALLY_BOOST = ['Coaching', 'Howl', 'Decorate', 'Aromatic Mist', 'Magnetic Flux', 'Helping Hand', 'Dragon Cheer', 'Acupressure'];
/**
 * Moves meant for the ally that can also be aimed at a foe (Decorate, Heal Pulse, Instruct): the move page shows them
 * aimed at the ally, the move's intent.
 */
const AT_ALLY = [...ALLY_BOOST, 'Heal Pulse', 'Floral Healing', 'After You', 'Instruct'];
export const aimsAtAlly = (name: string): boolean => AT_ALLY.includes(name);
/** Setup the data doesn't carry stages for. */
const SETUP_EXTRA = ['Belly Drum', 'Shelter', 'Geomancy', 'Fillet Away', 'Focus Energy', 'Tail Glow', 'Victory Dance', 'Tidy Up', 'Stockpile'];
/** Heals the user or an ally without a healing value in the data. */
const HEAL_EXTRA = ['Wish', 'Rest', 'Pain Split', 'Strength Sap', 'Aqua Ring', 'Ingrain', 'Life Dew', 'Jungle Healing', 'Lunar Blessing', 'Pollen Puff', 'Heal Pulse', 'Floral Healing', 'Swallow', 'Leech Seed'];

/** Self-centred utility with no team role (Substitute, Endure…): tagged so the audit knows they're seen. */
const UTILITY = ['Substitute', 'Endure', 'Copycat', 'Magnet Rise', 'Power Trick', 'Recycle', 'Sleep Talk', 'Transform'];
/**
 * PokeAPI's stat changes corrected (checked against the move texts): newer moves it files as hitting the
 * target that hit the user (Armor Cannon, Make It Rain: −1 Sp. Atk), and ones it has none for.
 */
type Change = NonNullable<MoveRow['statChanges']>[number];
const u = (stat: string, stage: number): Change => ({ stat, stage, who: 'user' });
const STAGE_FIX: Record<string, Change[]> = {
  'Headlong Rush': [u('def', -1), u('spd', -1)],
  'Armor Cannon': [u('def', -1), u('spd', -1)],
  'Make It Rain': [u('spatk', -1)],
  'Scale Shot': [u('def', -1), u('spe', 1)],
  'Psyshield Bash': [u('def', 1)],
  'Meteor Beam': [u('spatk', 1)],
  'Bitter Malice': [{ stat: 'atk', stage: -1, who: 'target' }],
};

/** A "100%" condition that only lands in some situations (the data can't say which). */
const CONDITIONAL = ['Burning Jealousy', 'Alluring Voice'];

const has = (list: readonly string[], name: string) => list.includes(name);
/**
 * Attacks the data lists without the "protect" flag that Protect does stop (checked against the games: only Feint,
 * Phantom Force, Shadow Force, the Hyperspace moves and Future Sight get through among attacks).
 */
const PROTECT_FLAG_MISSING = ['Fling', 'Heat Crash', 'Heavy Slam', 'Freeze-Dry', 'Flying Press'];
/** Whether Protect stops this move (its "protect" flag, with the data's misses corrected). */
export const blockedByProtect = (name: string, flags: readonly string[]): boolean => flags.includes('protect') || PROTECT_FLAG_MISSING.includes(name);
const SELF_TARGETS = new Set(['Self', 'user', 'User']);
const STAGE_KEY: Record<string, keyof Stages | undefined> = { atk: 'atk', def: 'def', spatk: 'spa', spa: 'spa', spd: 'spd', spe: 'spe' };
const CONDITIONS = new Set(['burn', 'paralyze', 'poison', 'tox', 'sleep', 'freeze', 'confuse']);

/** Sure: a status move always applies it, an attack when its chance is 100 (or none given). */
const sure = (chance: number | null) => chance == null || chance >= 100;

export function moveFacts(m: MoveRow): MoveFacts {
  const split = BY_USER_TYPE[m.name];
  if (split) {
    // Everyone else's form is the entry (so a lookup without the user reads Curse as setup); the type's in byType.
    const other = factsOf({ ...m, target: split.other.target, statChanges: split.other.changes });
    return { ...other, byType: { type: split.type, facts: factsOf({ ...m, target: split.target, statChanges: [] }) } };
  }
  return factsOf(m);
}

function factsOf(m: MoveRow): MoveFacts {
  const tags = new Set<MoveTag>();
  const out: MoveFacts = { tags: [] };
  const attack = m.category !== 'status';
  const name = m.name;
  if (attack) tags.add('attack');
  if (attack && m.priority > 0) tags.add('priority');
  if (hitsBothFoes(m.target, m.category)) tags.add('spread');
  if (m.flags && aimedAtFoes(m.target, m.category) && !aimsAtAlly(name) && !blockedByProtect(name, m.flags)) tags.add('throughProtect');
  if (has(PROTECT, name)) tags.add('protect');
  if (has(GUARD, name)) tags.add('guard');
  if (has(REDIRECT, name)) tags.add('redirect');
  if (has(PIVOT, name)) tags.add('pivot');
  if (has(SCREEN, name)) tags.add('screen');
  if (has(FIELD, name)) tags.add('field');
  if (has(HAZARD, name)) tags.add('hazard');
  if (has(TRAP, name)) tags.add('trap');
  if (has(DISRUPT, name)) tags.add('disrupt');
  if (has(UTILITY, name)) tags.add('utility');

  // Stat changes, by whom they hit.
  // An attack never raises its target's stats: a raise PokeAPI files on the target is the user's (Torch Song,
  // Aqua Step, Electro Shot).
  const changes = (STAGE_FIX[name] ?? m.statChanges ?? []).map((c) => (attack && c.who === 'target' && c.stage > 0 ? { ...c, who: 'user' as const } : c));
  const sureStages = !attack || sure(m.statChance);
  const self: Stages = {};
  const target: Stages = {};
  for (const c of changes) {
    const k = STAGE_KEY[c.stat];
    if (c.who === 'user' && !has(ALLY_BOOST, name)) {
      if (c.stage > 0) tags.add(attack ? (sureStages ? 'selfBoost' : 'secondary') : 'setup');
      if (c.stage < 0 && attack) tags.add('selfDrop');
      if (k && sureStages) self[k] = c.stage;
    }
    if (c.who === 'target' && c.stage < 0) {
      tags.add('statDrop');
      if (k && sureStages) target[k] = c.stage;
    }
  }
  if (!attack && has(SETUP_EXTRA, name)) tags.add('setup');
  if (Object.keys(self).length) out.self = self;
  if (attack && Object.keys(target).length) out.target = target;

  // Conditions. An attack that always inflicts one when it hits (Zap Cannon, Nuzzle) is a status-condition move
  // too; one whose condition depends on something else isn't (Burning Jealousy: only a target whose stats rose).
  const sureCondition = !!m.ailment && CONDITIONS.has(m.ailment) && (!attack || (m.ailmentChance != null && sure(m.ailmentChance) && !has(CONDITIONAL, name)));
  if (m.ailment && CONDITIONS.has(m.ailment)) tags.add(attack ? 'secondary' : 'status');
  if (sureCondition) {
    tags.add('status');
    out.condition = m.ailment!;
    out.conditionChance = m.accuracy == null ? 1 : Math.min(1, m.accuracy / 100);
  }
  // Binding attacks (Fire Spin, Snap Trap): the target can't switch out while bound.
  if (attack && m.ailment === 'flee' && sure(m.ailmentChance)) tags.add('trap');
  if ((m.flinchChance ?? 0) > 0) {
    tags.add('flinch');
    out.flinch = Math.min(1, (m.flinchChance ?? 0) / 100);
  }

  // Speed control: Tailwind, Trick Room, sure paralysis, a sure Speed drop on the target.
  if (name === 'Tailwind') out.speedTool = 'tailwind';
  else if (name === 'Trick Room') out.speedTool = 'trickRoom';
  else if (m.ailment === 'paralyze' && sure(m.ailmentChance)) out.speedTool = 'paralyze';
  else if (changes.some((c) => c.who === 'target' && c.stat === 'spe' && c.stage < 0) && sureStages) out.speedTool = 'slow';
  if (out.speedTool) {
    tags.add('speedControl');
    out.speedValue = speedControlValue(out.speedTool, m, attack, changes);
  }

  // HP.
  if ((m.healing ?? 0) > 0 || has(HEAL_EXTRA, name)) tags.add('heal');
  if ((m.drain ?? 0) > 0) tags.add('drain');
  if ((m.drain ?? 0) < 0) tags.add('recoil');

  // Support: status moves aimed at others or the field (not setup, Protect or self-healing), the team's
  // self-targeted moves, ally boosts; and attacks whose sure side effect helps the team.
  const selfOnly = !m.target || SELF_TARGETS.has(m.target);
  if (!attack) {
    const forTeam = !selfOnly || has(TEAM_SELF, name) || has(ALLY_BOOST, name) || tags.has('redirect') || tags.has('pivot') || tags.has('guard');
    if (forTeam && !tags.has('protect') && !(tags.has('setup') && selfOnly)) tags.add('support');
  } else if (
    tags.has('pivot') ||
    tags.has('disrupt') ||
    tags.has('trap') ||
    tags.has('speedControl') ||
    tags.has('heal') ||
    (m.flinchChance ?? 0) >= 100 ||
    (tags.has('statDrop') && Object.keys(target).length > 0) ||
    sureCondition
  )
    tags.add('support');

  // A status move that only drops the target's stats: a switch undoes it (Scary Face, Charm, Feather Dance).
  const only = ['statDrop', 'support', 'speedControl'];
  if (!attack && tags.has('statDrop') && [...tags].every((t) => only.includes(t)) && !(m.ailment && CONDITIONS.has(m.ailment))) out.supportValue = 0.5;

  if (m.accuracy != null && m.accuracy < 100) out.acc = m.accuracy / 100;
  if (attack && out.speedTool) out.cat = m.category === 'physical' ? 'physical' : 'special';
  out.tags = [...tags];
  return out;
}

/** The chance a move lands for this user: No Guard never misses (Mega Raichu-Y's Zap Cannon). */
export const landChance = (name: string, ability: string | null | undefined): number =>
  (ability ?? '').toLowerCase().replace(/[^a-z]/g, '') === 'noguard' ? 1 : table()[name]?.acc ?? 1;

/**
 * What a speed-control move is worth (0..1), for the Team rating's speed-control part:
 *   Tailwind, Trick Room   1    the whole side / field for 4–5 turns; a switch doesn't undo it (Tailwind's
 *                               risk, the foe's Trick Room turning it around, is priced in the rating:
 *                               roles.teamSpeedControlScore)
 *   sure paralysis         0.8  stays through a switch, one target (× accuracy: Zap Cannon 0.4 without No Guard)
 *   a sure Speed drop      0.35 one target, and a switch undoes it; × 1.6 hitting both foes (× 1.3 when
 *                               it hits the ally too: Bulldoze), × 1.3 when it also deals damage, × 1.2 for
 *                               −2 or more, × accuracy, at most 0.75
 * So Icy Wind / Electroweb ≈ 0.7, Bulldoze 0.6, Rock Tomb 0.43, Scary Face 0.42.
 * ponytail: judgement values (relative to Tailwind), not fitted to results; upgrade: fit to BillBot's games.
 */
function speedControlValue(tool: NonNullable<MoveFacts['speedTool']>, m: MoveRow, attack: boolean, changes: NonNullable<MoveRow['statChanges']>): number {
  const acc = m.accuracy == null ? 1 : Math.min(1, m.accuracy / 100);
  if (tool === 'tailwind' || tool === 'trickRoom') return 1;
  if (tool === 'paralyze') return Math.round(0.8 * acc * 100) / 100;
  const k = targetKind(m.target, m.category);
  const reach = k === 'both-foes' ? 1.6 : k === 'foes-and-ally' ? 1.3 : 1;
  const size = Math.max(0, ...changes.filter((c) => c.stat === 'spe' && c.who === 'target').map((c) => -c.stage)) >= 2 ? 1.2 : 1;
  return Math.round(Math.min(0.75, 0.35 * reach * (attack ? 1.3 : 1) * size * acc) * 100) / 100;
}

// ── The live facts ───────────────────────────────────────────────────────────
let live: Record<string, MoveFacts> = { ...DEFAULT_MOVE_TABLE };
/**
 * The facts for the regulation being analysed (a balance change: Rock Slide's accuracy and flinch chance in M-D),
 * when the host sets a scope (the server: the request's format, mechanicsScope.ts); else the base facts.
 */
let scope: (() => { key: string; facts: Record<string, MoveFacts> } | undefined) | null = null;
export function setMoveFactsScope(fn: typeof scope): void {
  scope = fn;
  memo.clear();
}
const table = (): Record<string, MoveFacts> => scope?.()?.facts ?? live;
const memo = new Map<string, unknown>();
const cached = <T>(key: string, make: () => T): T => {
  const k = `${scope?.()?.key ?? ''}|${key}`;
  if (!memo.has(k)) memo.set(k, make());
  return memo.get(k) as T;
};
const idOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Status moves no role explains: a new move the curated lists above don't cover yet (the import logs them). */
export function unexplainedMoves(table: Readonly<Record<string, MoveFacts>> = live): string[] {
  const role: MoveTag[] = ['setup', 'support', 'protect', 'guard', 'heal', 'status', 'speedControl', 'screen', 'field', 'hazard', 'trap', 'redirect', 'pivot', 'disrupt', 'utility'];
  return Object.entries(table)
    .filter(([, f]) => !f.tags.includes('attack') && !f.tags.some((t) => role.includes(t)))
    .map(([n]) => n);
}

/** Replace the live facts with the database's moves (classified now), over the committed fallback; returns
 * the audit (unexplainedMoves). */
export function loadMoveFacts(rows: readonly MoveRow[]): string[] {
  live = { ...DEFAULT_MOVE_TABLE, ...Object.fromEntries(rows.map((r) => [r.name, moveFacts(r)])) };
  memo.clear();
  return unexplainedMoves();
}

/** Every move's facts, by name. */
export const allMoveFacts = (): Readonly<Record<string, MoveFacts>> => table();
export const moveFactsOf = (name: string): MoveFacts | undefined => table()[name];
/** A move's facts for this user: its type's form of a move that works differently by type (BY_USER_TYPE: Curse on a
 * Ghost type curses a foe; on Snorlax it is setup). Without types, everyone else's form. */
export const moveFactsFor = (name: string, types?: readonly (string | null | undefined)[] | null): MoveFacts | undefined => {
  const f = table()[name];
  return f?.byType && types?.includes(f.byType.type) ? f.byType.facts : f;
};
/** Whether this user's form of the move is setup (Curse: not on a Ghost type). */
export const isSetupFor = (name: string, types?: readonly (string | null | undefined)[] | null): boolean => !!moveFactsFor(name, types)?.tags.includes('setup');
/** Move names carrying `tag`. */
export const movesWith = (tag: MoveTag): ReadonlySet<string> =>
  cached(`n:${tag}`, () => new Set(Object.entries(table()).filter(([, f]) => f.tags.includes(tag)).map(([n]) => n)));
/** The same as ids (lower-case letters and digits: 'partingshot'). */
export const moveIdsWith = (tag: MoveTag): readonly string[] => cached(`i:${tag}`, () => [...movesWith(tag)].map(idOf));
/** Move names giving this speed tool (Tailwind, Trick Room, sure paralysis, a sure Speed drop). */
export const movesWithSpeedTool = (tool: NonNullable<MoveFacts['speedTool']>): readonly string[] =>
  cached(`s:${tool}`, () => Object.entries(table()).filter(([, f]) => f.speedTool === tool).map(([n]) => n));
export const speedToolOf = (name: string): MoveFacts['speedTool'] => table()[name]?.speedTool;
/** Its flinch chance (0..1; 0 when it can't flinch). */
export const flinchChanceOf = (name: string): number => table()[name]?.flinch ?? 0;
/** Its speed-control value (0 when it isn't speed control). */
export const speedValueOf = (name: string): number => table()[name]?.speedValue ?? (table()[name]?.speedTool ? 1 : 0);
/** What it counts for the supporter role: 0 if it isn't support, 0.5 for a stat drop a switch undoes. */
export const supportValueOf = (name: string, types?: readonly (string | null | undefined)[] | null): number => {
  const f = moveFactsFor(name, types);
  return f?.tags.includes('support') ? (f.supportValue ?? 1) : 0;
};
/** The stages an attack surely changes on its user / target each use (the KO sequences). */
export const moveStages = (name: string): { self?: Stages; target?: Stages } | undefined => {
  const f = table()[name];
  return f?.tags.includes('attack') && (f.self || f.target) ? { ...(f.self ? { self: f.self } : {}), ...(f.target ? { target: f.target } : {}) } : undefined;
};

// ── Roles: the move tags users browse in the Database (Moves › a role) ─────
export interface MoveRole {
  /** URL key (/moves/role/speed-control). */
  key: string;
  tag: MoveTag;
  label: string;
  description: string;
}
export const MOVE_ROLES: readonly MoveRole[] = [
  { key: 'speed-control', tag: 'speedControl', label: 'Speed control', description: 'Changes who moves first: Tailwind and Trick Room, sure paralysis, and sure Speed drops on the target. Worth (0–1) is what the Team rating counts it for: Tailwind and Trick Room are worth most; a Speed drop is worth less because a switch undoes it, more when it hits both foes and deals damage.' },
  { key: 'setup', tag: 'setup', label: 'Setup', description: "Status moves that raise the user's own stats (Swords Dance, Nasty Plot, Shell Smash). A switch resets them." },
  { key: 'self-boost', tag: 'selfBoost', label: 'Attacks that boost', description: "Attacks that surely raise the user's stats as they hit (Flame Charge, Torch Song)." },
  { key: 'support', tag: 'support', label: 'Support', description: 'Helps the team or hinders the foes rather than attacking or boosting itself: status moves aimed at allies, foes or the field, and attacks with a sure support effect (Fake Out, pivots, Icy Wind, Snarl). A move whose only effect is a stat drop a switch undoes counts half for the supporter role.' },
  { key: 'protect', tag: 'protect', label: 'Protect', description: 'Protects the user for the turn (Protect, Detect, Spiky Shield…).' },
  { key: 'guard', tag: 'guard', label: 'Side guards', description: 'Protects the whole side from a kind of move (Wide Guard: spread moves; Quick Guard: priority).' },
  { key: 'redirection', tag: 'redirect', label: 'Redirection', description: 'Draws single-target attacks to the user (Follow Me, Rage Powder). Spread moves get past it.' },
  { key: 'pivot', tag: 'pivot', label: 'Pivots', description: 'Switch the user out as part of the move (U-turn, Parting Shot, Volt Switch), resetting its stat drops.' },
  { key: 'priority', tag: 'priority', label: 'Priority attacks', description: 'Attacks that move before others (Fake Out, Sucker Punch, Extreme Speed). Grassy Glide gains priority in Grassy Terrain.' },
  { key: 'spread', tag: 'spread', label: 'Spread attacks', description: 'Hit both foes (or everyone next to the user) at 75% power in Doubles.' },
  { key: 'status', tag: 'status', label: 'Status conditions', description: 'Inflict a condition for certain: status moves (Thunder Wave, Will-O-Wisp, Spore) and attacks that always inflict it when they hit (Zap Cannon, Nuzzle, Inferno), valued by how likely they are to land. Conditions stay through a switch.' },
  { key: 'secondary', tag: 'secondary', label: 'Attacks with a condition', description: 'Attacks with a chance to inflict a condition (Scald, Nuzzle, Zap Cannon).' },
  { key: 'stat-drop', tag: 'statDrop', label: 'Stat drops', description: "Lower the target's stats (Snarl, Icy Wind, Charm). A switch undoes them." },
  { key: 'self-drop', tag: 'selfDrop', label: 'Drawbacks', description: "Attacks that lower the user's own stats (Close Combat, Draco Meteor, Overheat). A switch resets them." },
  { key: 'recoil', tag: 'recoil', label: 'Recoil', description: 'Attacks that hurt the user by a share of the damage dealt (Brave Bird, Flare Blitz).' },
  { key: 'heal', tag: 'heal', label: 'Healing', description: 'Restore HP to the user or an ally (Recover, Life Dew, Pollen Puff).' },
  { key: 'drain', tag: 'drain', label: 'Draining attacks', description: 'Heal the user by a share of the damage dealt (Drain Punch, Giga Drain).' },
  { key: 'flinch', tag: 'flinch', label: 'Flinch', description: 'Can make the target flinch (Fake Out always; Rock Slide, Air Slash sometimes).' },
  { key: 'screen', tag: 'screen', label: 'Screens', description: 'Halve the damage the side takes for 5 turns (Reflect, Light Screen, Aurora Veil).' },
  { key: 'field', tag: 'field', label: 'Weather, terrain and rooms', description: 'Set the field: weather, terrain, Trick Room and other rooms, Tailwind.' },
  { key: 'hazard', tag: 'hazard', label: 'Hazards', description: 'Damage Pokémon switching in on the foe’s side (Stealth Rock, Spikes).' },
  { key: 'trap', tag: 'trap', label: 'Trapping', description: 'Stop the target from switching out (Mean Look, Spirit Shackle).' },
  { key: 'disrupt', tag: 'disrupt', label: 'Disruption', description: 'Stop or change what the foe does (Fake Out, Taunt, Encore, Knock Off, Perish Song).' },
  { key: 'utility', tag: 'utility', label: 'Self utility', description: 'Help only the user, with no team role (Substitute, Endure).' },
];

/** A move's role keys (MOVE_ROLES), from the live facts. */
export const moveRolesOf = (name: string, types?: readonly (string | null | undefined)[] | null): string[] => {
  const f = moveFactsFor(name, types);
  // No user (the move's own page): a move that works differently by type lists both forms' roles (Curse: setup, support).
  const tags = !types && f?.byType ? [...f.tags, ...f.byType.facts.tags] : f?.tags;
  return tags ? MOVE_ROLES.filter((r) => tags.includes(r.tag)).map((r) => r.key) : [];
};

const STAT_NAMES: Record<string, string> = { atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };
const stagesText = (st: Stages | undefined) =>
  st ? Object.entries(st).map(([k, v]) => `${STAT_NAMES[k] ?? k} ${v! > 0 ? '+' : ''}${v}`).join(', ') : '';
const TOOL_NAMES: Record<string, string> = { tailwind: 'Tailwind', trickRoom: 'Trick Room', paralyze: 'paralysis', slow: 'Speed drop' };

/** What a move does in one role, briefly ("Speed drop · worth 0.69"; "Atk +2"), or null. */
export function moveRoleDetail(name: string, key: string): string | null {
  const f = table()[name];
  if (!f) return null;
  if (key === 'speed-control' && f.speedTool) return `${TOOL_NAMES[f.speedTool]} · worth ${(f.speedValue ?? 1).toFixed(2)}`;
  if (key === 'setup' || key === 'self-boost' || key === 'self-drop') return stagesText(f.self) || null;
  if (key === 'stat-drop') return stagesText(f.target) || null;
  if (key === 'support' && f.supportValue) return `counts ${f.supportValue} for the supporter role`;
  return null;
}
