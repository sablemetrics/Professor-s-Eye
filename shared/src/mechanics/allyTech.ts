import type { PokemonType, StatKey, StatTable } from '../types';
import { attackMultiplier } from './resist';
import { natureMultiplier } from './natures';
import { calcStat } from './stats';
import { targetKind } from './targetKind';
import { ABILITY_FLAGS, REACTIONS } from './reactionTable';
import type { GenReaction } from './reactionTypes';

/**
 * Ally techs: a move one Pokémon uses on purpose so its partner gains (Meta › Tech, Deep Interaction Search, the Team
 * rating's pair synergy, Team Builder's tech ideas). In Doubles any single-target move can be aimed at the partner, and
 * a spread move that hits the user's own side hits it anyway, so:
 *
 *  - hit:      an attack into an ability or item it triggers (Surf into Storm Drain, a super-effective Misty
 *              Explosion into Weakness Policy, Beat Up into Justified once per hit, Frost Breath's sure critical
 *              hit into Anger Point);
 *  - stats:    a stat-changing move aimed at the partner, changed by its ability or item (Parting Shot into
 *              Defiant: −1 / −1 then +4 Attack; Swagger into Own Tempo or a Persim Berry: +2 Attack, no confusion;
 *              Spicy Extract into Defiant);
 *  - faint:    the user knocks itself out (Explosion, Memento, Healing Wish …) and Receiver or Power of Alchemy hands
 *              its ability to the partner (Huge Power Azumarill's Misty Explosion: Passimian's Weakness Policy, then
 *              Huge Power);
 *  - ability:  Simple Beam, Entrainment, Skill Swap, Gastro Acid or Worry Seed changing the partner's ability
 *              (Simple Beam on Dondozo before Tatsugiri commands it: +4 to every stat instead of +2; Skill Swap
 *              taking Slow Start away);
 *  - copy:     Psych Up copying the partner's raised stats (a commanded Dondozo's +2s).
 *
 * `gain` (0..~1.5) is how much it helps: the stat stages as they matter to that Pokémon (its main attacking stat
 * counts most), less the damage the partner takes (an estimate: no stat points on either, the user's ability that
 * doubles Attack counted) and less what the partner loses (Simple Beam replaces its own ability). A hit that would
 * knock the partner out is no tech. Pure, no database: the server loads the Pokémon (server/src/analysis/allyTech.ts).
 */

export type TechKind = 'hit' | 'stats' | 'faint' | 'ability' | 'copy' | 'foe' | 'self';

export interface TechMove {
  name: string;
  type: string;
  category: string;
  power: number | null;
  target: string | null;
  flags?: string[];
  minHits?: number | null;
  maxHits?: number | null;
  critRate?: number | null;
  /** The move's stat changes (moves.stat_changes): `who` 'target' or 'user'; stat names as the data spells them. */
  statChanges?: { stat: string; stage: number; who: string }[] | null;
  /** The chance (%) an attack's stat changes happen (a status move's always do). */
  statChance?: number | null;
  /** Its priority (Sucker Punch +1): it goes before the user's hit, so a boost from that hit isn't up yet. */
  priority?: number | null;
  ailment?: string | null;
}

/** A Pokémon as the engine reads it: its possible abilities, moves and items (one each for a built set). */
export interface TechMon {
  slug: string;
  name: string;
  types: PokemonType[];
  stats: StatTable;
  abilities: string[];
  moves: TechMove[];
  /** Items it could hold (null: none). */
  items: (string | null)[];
  /** A built set: `moves` are all its moves (a search's Pokémon keep only the ones a tech can use). */
  built?: boolean;
  /** A Mega: it always holds its Mega Stone, so it can never hold another item (no Weakness Policy, no Choice Scarf). */
  mega?: boolean;
  /** A built set's nature and stat points (its Speed decides who moves first). */
  nature?: string | null;
  sp?: Partial<StatTable>;
}

export interface TechContext {
  /** Tatsugiri is on the team (or, for a search, in the format): Dondozo is commanded (+2 to every stat). */
  commander?: boolean;
  /** Pokémon brought (Beat Up hits once per healthy one). */
  brought?: number;
  /**
   * What the format's opponents do (server: their usage): the share of teams with an Intimidate user, and of their
   * attacks physical, special and of each type. Self techs (drawing attacks, answering Intimidate) are weighed by it.
   */
  meta?: { intimidate: number; physical: number; special: number; byType: Record<string, number> };
  /** The team runs Trick Room (built teams: true or false); a search (unset) tries it as an option. */
  trickRoom?: boolean;
}

export interface Tech {
  kind: TechKind;
  user: string;
  ally: string;
  move: string;
  userAbility: string | null;
  allyAbility: string | null;
  allyItem: string | null;
  /** What happens, in one sentence. */
  summary: string;
  gain: number;
  /** Estimated % of the partner's HP the move takes (0 when it takes none). */
  damage: number;
  /** The partner's own move it needs (the setup move Simple Beam doubles or Psych Up copies). */
  allyMove?: string | null;
  /** The stat stages it leaves the Pokémon it helps with (the partner; the user for a self tech), when it changes them. */
  changes?: Partial<Record<StatKey, number>>;
  /** The pieces it needs, for matching teams and applying it: the user's move (and ability), the partner's ability / item. */
  pieces: { who: 'user' | 'ally'; kind: 'move' | 'ability' | 'item'; name: string }[];
}

// ── reading the data ───────────────────────────────────────────────────────────

const STAT_NAMES: Record<string, StatKey> = { atk: 'atk', def: 'def', spatk: 'spa', spa: 'spa', spdef: 'spd', spd: 'spd', spe: 'spe', speed: 'spe' };
const LABEL: Record<StatKey, string> = { hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' };
const statOf = (s: string): StatKey | null => STAT_NAMES[s.toLowerCase().replace(/[^a-z]/g, '')] ?? null;

/** Attacks that knock their user out whatever they hit, and those of them that hit the user's own partner too. */
export const SELF_KO_MOVES = new Set(['Explosion', 'Self-Destruct', 'Misty Explosion', 'Memento', 'Final Gambit', 'Healing Wish', 'Lunar Dance']);
const SELF_KO_SPREAD = new Set(['Explosion', 'Self-Destruct', 'Misty Explosion']);
/** Attacks that always land a critical hit (the data's crit_rate 6, and the ones it misses). */
const ALWAYS_CRIT = new Set(['Frost Breath', 'Storm Throw', 'Wicked Blow', 'Surging Strikes', 'Flower Trick', 'Zippy Zap']);

const isAttack = (m: TechMove) => m.category !== 'status';
/** Where an attack can reach the user's own partner: aimed at it (any single-target move), or hitting it anyway. */
function reach(m: TechMove): 'aimed' | 'spread' | null {
  if (SELF_KO_SPREAD.has(m.name)) return 'spread';
  const k = targetKind(m.target, m.category);
  if (k === 'foes-and-ally' || k === 'everyone') return 'spread';
  if (k === 'one-foe') return 'aimed';
  return null;
}
const hitsOf = (m: TechMove, brought: number) => (m.name === 'Beat Up' ? brought : m.maxHits && m.maxHits > 1 ? Math.round(((m.minHits ?? m.maxHits) + m.maxHits) / 2) : 1);
const alwaysCrits = (m: TechMove) => ALWAYS_CRIT.has(m.name) || (m.critRate ?? 0) >= 6;
const physicalMon = (p: TechMon) => p.stats.atk >= p.stats.spa;

// ── how much stat stages are worth to a Pokémon ────────────────────────────────

const STAGE_VALUE = [0, 0.35, 0.6, 0.72, 0.82, 0.92, 1];
const stageValue = (n: number) => Math.sign(n) * STAGE_VALUE[Math.min(6, Math.abs(Math.round(n)))]!;
/** The worth of stat changes to this Pokémon: its main attacking stat full, the other one a fifth, the rest less. */
function statsValue(p: TechMon, changes: Partial<Record<StatKey, number>>): number {
  const main: StatKey = physicalMon(p) ? 'atk' : 'spa';
  const weight: Record<StatKey, number> = { hp: 0, atk: main === 'atk' ? 1 : 0.2, spa: main === 'spa' ? 1 : 0.2, spe: 0.6, def: 0.35, spd: 0.35 };
  let v = 0;
  for (const [k, n] of Object.entries(changes) as [StatKey, number][]) v += weight[k] * stageValue(n);
  return v;
}
const describe = (changes: Partial<Record<StatKey, number>>) =>
  (Object.entries(changes) as [StatKey, number][])
    .filter(([, n]) => n)
    .map(([k, n]) => `${n > 0 ? '+' : ''}${n} ${LABEL[k]}`)
    .join(', ');

// ── abilities as something to have ─────────────────────────────────────────────

/** Abilities Receiver / Power of Alchemy can't take (and Entrainment / Skill Swap can't move). */
const UNCOPYABLE = new Set([
  'Receiver', 'Power of Alchemy', 'Trace', 'Forecast', 'Flower Gift', 'Multitype', 'Illusion', 'Wonder Guard', 'Zen Mode', 'Imposter',
  'Stance Change', 'Power Construct', 'Schooling', 'Comatose', 'Shields Down', 'Disguise', 'RKS System', 'Battle Bond', 'Ice Face',
  'Gulp Missile', 'Neutralizing Gas', 'Hunger Switch', 'Commander', 'Protosynthesis', 'Quark Drive', 'Zero to Hero', 'Tera Shift',
  'Poison Puppeteer', 'As One (Glastrier)', 'As One (Spectrier)',
]);
/** An ability flag from Showdown (reactionTable ABILITY_FLAGS): noreceiver, failskillswap, noentrain, failroleplay. */
const flagged = (ability: string | null | undefined, flag: string) => !!ability && (ABILITY_FLAGS[ability] ?? []).includes(flag);
/** Abilities worth taking away from a Pokémon (what losing them is worth). */
const BAD: Record<string, number> = { Truant: 0.9, 'Slow Start': 0.9, Defeatist: 0.5, Klutz: 0.3, Stall: 0.3 };
/** What having an ability is worth to this Pokémon, once in battle (entry effects like Intimidate count nothing). */
export function abilityValue(ability: string | null | undefined, p: TechMon): number {
  if (!ability) return 0;
  if (ability in BAD) return -BAD[ability]!;
  const phys = physicalMon(p);
  const table: Record<string, number> = {
    'Huge Power': phys ? 1 : 0.05, 'Pure Power': phys ? 1 : 0.05, 'Gorilla Tactics': phys ? 0.5 : 0, Hustle: phys ? 0.35 : 0,
    'Tough Claws': phys ? 0.35 : 0.05, Moxie: phys ? 0.45 : 0, 'Strong Jaw': 0.15, 'Iron Fist': 0.15, Sharpness: 0.2,
    Adaptability: 0.6, 'Speed Boost': 0.6, 'Beast Boost': 0.35, 'Sheer Force': 0.35, Technician: 0.25, Protean: 0.35, Libero: 0.35,
    'Magic Guard': 0.3, Regenerator: 0.2, Levitate: 0.25, Multiscale: 0.25, Unaware: 0.25, Prankster: 0.3, Contrary: 0.15,
    Aerilate: 0.4, Pixilate: 0.4, Refrigerate: 0.4, Galvanize: 0.4, 'Solar Power': phys ? 0 : 0.2, 'Swift Swim': 0.25,
    Chlorophyll: 0.25, 'Sand Rush': 0.25, 'Slush Rush': 0.25, 'Unseen Fist': 0.2, 'Good as Gold': 0.3, 'Armor Tail': 0.2,
    'Inner Focus': 0.15, Simple: 0.2, Intimidate: 0, Drought: 0, Drizzle: 0, 'Sand Stream': 0, 'Snow Warning': 0,
  };
  return table[ability] ?? 0.1;
}

// ── reactions: read from Showdown's code (reactionTable.ts) ────────────────────

const reactionsOf = (name: string | null | undefined, on: GenReaction['on']) => (name ? REACTIONS.filter((r) => r.name === name && r.on === on && !r.conditional) : []);
const has = (name: string | null | undefined, on: GenReaction['on']) => reactionsOf(name, on).length > 0;
const toStats = (b: Record<string, number> | undefined): Partial<Record<StatKey, number>> => {
  const out: Partial<Record<StatKey, number>> = {};
  for (const [k, n] of Object.entries(b ?? {})) {
    const s = statOf(k);
    if (s) out[s] = n;
  }
  return out;
};
const addChanges = (a: Partial<Record<StatKey, number>>, b: Partial<Record<StatKey, number>>, times = 1) => {
  const out = { ...a };
  for (const [k, n] of Object.entries(b) as [StatKey, number][]) out[k] = Math.max(-6, Math.min(6, (out[k] ?? 0) + n * times));
  return out;
};

/** About how much of the partner's HP the attack takes (Lv. 50, no stat points, an average roll). */
export function estimateDamage(user: TechMon, userAbility: string | null, move: TechMove, ally: TechMon, allyAbility: string | null, brought = 4): number {
  const mult = attackMultiplier({ name: move.name, type: move.type as PokemonType, flags: move.flags }, ally.types, allyAbility).mult;
  if (!mult) return 0;
  const special = move.category === 'special';
  let a = calcStat(special ? 'spa' : 'atk', special ? user.stats.spa : user.stats.atk);
  if (!special && (userAbility === 'Huge Power' || userAbility === 'Pure Power')) a *= 2;
  const d = calcStat(special ? 'spd' : 'def', special ? ally.stats.spd : ally.stats.def);
  // Beat Up: about 15 a hit; a power that depends on weight, HP or level (Heat Crash, Grass Knot, Seismic Toss): 80.
  const power = move.name === 'Beat Up' ? 15 : move.power || 80;
  const hits = hitsOf(move, brought);
  const stab = user.types.includes(move.type as PokemonType) ? 1.5 : 1;
  const spread = reach(move) === 'spread' ? 0.75 : 1;
  const crit = alwaysCrits(move) ? 1.5 : 1;
  const thickFat = allyAbility === 'Thick Fat' && (move.type === 'Fire' || move.type === 'Ice') ? 0.5 : 1;
  const per = (Math.floor(Math.floor((22 * power * a) / d) / 50) + 2) * spread * crit * stab * mult * thickFat * 0.925;
  return Math.round(((per * hits) / calcStat('hp', ally.stats.hp)) * 100);
}

/**
 * Stat drops on a Pokémon, through its ability and item: blocked (Clear Body, Mirror Armor), turned around (Contrary),
 * doubled (Simple), answered (Defiant, Competitive: only when a foe caused them), Intimidate's own answers (Rattled,
 * Guard Dog in place of the drop, Adrenaline Orb), reset (White Herb). `parts`: what of its own took part.
 */
export function dropOutcome(ability: string | null, item: string | null, drops: Partial<Record<StatKey, number>>, opts: { fromFoe: boolean; intimidate?: boolean; lowered?: number }) {
  let changes: Partial<Record<StatKey, number>> = { ...drops };
  const parts: string[] = [];
  const any = Object.values(drops).some((n) => n < 0) || (opts.lowered ?? 0) > 0;
  if (!any) return { changes, parts };
  if (has(ability, 'block') || has(ability, 'reflect')) return { changes: {}, parts: [ability!] };
  if (opts.intimidate)
    for (const who of [ability, item])
      for (const r of reactionsOf(who, 'intimidate')) {
        if (r.replaces) changes = {};
        changes = addChanges(changes, toStats(r.boosts));
        if (!parts.includes(who!)) parts.push(who!);
      }
  if (has(ability, 'invert')) {
    changes = Object.fromEntries(Object.entries(changes).map(([k, n]) => [k, -n]));
    parts.push(ability!);
  }
  if (has(ability, 'double')) changes = Object.fromEntries(Object.entries(changes).map(([k, n]) => [k, Math.max(-6, Math.min(6, n * 2))]));
  for (const r of reactionsOf(ability, 'drop'))
    if (opts.fromFoe || !r.foeOnly) {
      changes = addChanges(changes, toStats(r.boosts));
      parts.push(ability!);
    }
  if (has(item, 'resetDrops') && Object.values(changes).some((n) => n < 0)) {
    for (const k of Object.keys(changes) as StatKey[]) if ((changes[k] ?? 0) < 0) changes[k] = 0;
    parts.push(item!);
  }
  return { changes, parts };
}

/** What a Pokémon's ability or item does when an attack hits it (or would): absorbs, per-hit boosts, Weakness Policy. */
function hitReactions(user: TechMon, userAbility: string | null, move: TechMove, ally: TechMon, ability: string | null, item: string | null, brought: number, fromFoe = false) {
  const hits = hitsOf(move, brought);
  let changes: Partial<Record<StatKey, number>> = {};
  const parts: string[] = [];
  let heal = false;
  // Absorbing abilities: no damage, their own effect (Flash Fire: its Fire attacks powered up).
  for (const r of reactionsOf(ability, 'absorb'))
    if (r.types ? r.types.includes(move.type) : !!r.flag && !!move.flags?.includes(r.flag)) {
      if (!r.boosts && !r.heal && ability !== 'Flash Fire') return null; // an immunity, nothing gained (Soundproof)
      changes = toStats(r.boosts);
      heal = !!r.heal;
      parts.push(ability === 'Flash Fire' ? `${ability}: its Fire attacks powered up` : heal ? `${ability}: it heals instead` : ability!);
      return { changes, parts, heal, absorbs: true, damage: 0, triggered: ability ?? '', mult: 0 };
    }
  const mult = attackMultiplier({ name: move.name, type: move.type as PokemonType, flags: move.flags }, ally.types, ability).mult;
  if (!mult) return null;
  const category = move.category === 'physical' ? 'Physical' : 'Special';
  const triggers = (r: GenReaction) =>
    (!r.types || r.types.includes(move.type)) && (!r.category || r.category === category) && (!r.crit || alwaysCrits(move)) && (!r.superEffective || mult >= 2);
  let abTriggers = false;
  let itTriggers = false;
  for (const r of reactionsOf(ability, 'hit'))
    if (triggers(r)) {
      changes = addChanges(changes, toStats(r.boosts), r.perHit ? hits : 1);
      abTriggers = true;
    }
  for (const r of reactionsOf(item, 'hit'))
    if (triggers(r)) {
      changes = addChanges(changes, toStats(r.boosts));
      itTriggers = true;
    }
  if (abTriggers) parts.push(ability!);
  if (itTriggers) parts.push(item!);
  // A sure stat drop the attack causes (Mud-Slap's accuracy, Icy Wind's Speed), through its ability and item.
  // Only drops: no attack raises its target's stats (the data has filed a few user boosts as the target's).
  if ((move.statChance ?? 0) >= 100) {
    const raw = (move.statChanges ?? []).filter((c) => c.who === 'target' && c.stage < 0);
    if (raw.length) {
      const d = dropOutcome(ability, item, toStats(Object.fromEntries(raw.map((c) => [c.stat, c.stage]))), { fromFoe, lowered: raw.length });
      changes = addChanges(changes, d.changes);
      for (const x of d.parts) if (!parts.includes(x)) parts.push(x);
    }
  }
  if (!parts.length) return null;
  return { changes, parts, heal, absorbs: false, damage: estimateDamage(user, userAbility, move, ally, ability, brought), triggered: parts.join(' and '), mult };
}

// ── stats: a stat-changing move aimed at the partner ───────────────────────────

function statMoveOutcome(move: TechMove, ally: TechMon, ability: string | null, item: string | null) {
  const raw = (move.statChanges ?? []).filter((c) => c.who === 'target');
  if (!raw.length && !move.ailment) return null;
  const all = toStats(Object.fromEntries(raw.map((c) => [c.stat, c.stage])));
  const ups = Object.fromEntries(Object.entries(all).filter(([, n]) => n > 0)) as Partial<Record<StatKey, number>>;
  const downs = Object.fromEntries(Object.entries(all).filter(([, n]) => n < 0)) as Partial<Record<StatKey, number>>;
  // The partner's own side caused it: Defiant and Competitive don't answer (Showdown: `target.isAlly(source)`).
  const d = dropOutcome(ability, item, downs, { fromFoe: false, lowered: raw.filter((c) => c.stage < 0).length });
  let changes = addChanges(d.changes, has(ability, 'invert') ? Object.fromEntries(Object.entries(ups).map(([k, n]) => [k, -n])) : has(ability, 'double') ? Object.fromEntries(Object.entries(ups).map(([k, n]) => [k, n * 2])) : ups);
  const parts = [...d.parts];
  if (Object.keys(ups).length && (has(ability, 'invert') || has(ability, 'double')) && !parts.includes(ability!)) parts.push(ability!);
  // Swagger, Flatter: confusion, unless its ability or berry stops it.
  let confused = move.ailment === 'confuse';
  if (confused)
    for (const who of [ability, item])
      if (has(who, 'confusion')) {
        confused = false;
        parts.push(who!);
        break;
      }
  if (!parts.length) return null; // nothing of the partner's changes it: plain support, not a tech
  changes = Object.fromEntries(Object.entries(changes).filter(([, n]) => n));
  return { changes, parts, confused };
}

// ── only the moves that can make a tech ────────────────────────────────────────

const ABILITY_MOVES = new Set(['Simple Beam', 'Entrainment', 'Skill Swap', 'Gastro Acid', 'Worry Seed', 'Psych Up']);
/**
 * The moves of a Pokémon that can make a tech, once (a search reads each Pokémon against hundreds): of its attacks
 * that reach a partner, the weakest of each kind (type, category, aimed or spread, wind, sure critical hit, multi-hit)
 * and every self-KO move; its status moves that change a target's stats or confuse it, change abilities, copy
 * stats or raise its own (what Simple doubles). A built set (a few moves) passes through unchanged in effect.
 */
export function techMoves(moves: readonly TechMove[]): TechMove[] {
  const weakest = new Map<string, TechMove>();
  const out: TechMove[] = [];
  for (const m of moves) {
    if (SELF_KO_MOVES.has(m.name) || ABILITY_MOVES.has(m.name)) {
      out.push(m);
      continue;
    }
    if (m.category === 'status') {
      const target = (m.statChanges ?? []).some((c) => c.who === 'target') || m.ailment === 'confuse';
      const self = (m.statChanges ?? []).some((c) => c.who === 'user' && c.stage > 0);
      if ((target && targetKind(m.target, m.category) === 'one-foe') || self) out.push(m);
      continue;
    }
    const r = reach(m);
    if (!r) continue;
    const k = `${r}|${m.type}|${m.category}|${m.flags?.includes('wind') ? 1 : 0}|${alwaysCrits(m) ? 1 : 0}|${(m.maxHits ?? 1) > 1 || m.name === 'Beat Up' ? 1 : 0}`;
    const was = weakest.get(k);
    if (!was || (m.power || 80) < (was.power || 80)) weakest.set(k, m);
  }
  return [...out, ...weakest.values()];
}

// ── what a boost is worth once it lands: HP left and turn order ────────────────

/**
 * A boost is only worth as much as the partner gets to use it. HP: a partner at 42% after the hit that set it off
 * uses it far less than one at 86% (its value × HP left ^ 1.5: Earthquake into Kingambit's Weakness Policy, about
 * 58%, keeps a quarter of the boost's worth; Frost Breath into Anger Point, about 14%, four fifths).
 */
export const hpLeftFactor = (damage: number) => Math.pow(Math.max(0, 1 - damage / 100), 1.5);

/**
 * The items a Pokémon can hold for a tech. Hard rule: a Mega always holds its own Mega Stone (the stone is what makes
 * it Mega), which triggers nothing, so it never holds a reaction item or a Choice Scarf; its Mega ability still works.
 */
export const heldItems = (p: TechMon): (string | null)[] => (p.mega ? [null] : p.items.length ? p.items : [null]);

/** A Pokémon's Speed at level 50 (Champions: `floor(nature × (base + points + 20))`, Choice Scarf × 1.5). */
export function speedOf(base: number, points: number, nature: 1.1 | 1 | 0.9, scarf = false): number {
  const s = Math.floor(nature * (base + points + 20));
  return scarf ? Math.floor(s * 1.5) : s;
}
/** A built set's Speed (its nature, points and Choice Scarf); null when it isn't built or has no spread yet (no nature, no points). */
export function builtSpeed(p: TechMon): number | null {
  if (!p.built || (!p.nature && !Object.values(p.sp ?? {}).some((v) => (v ?? 0) > 0))) return null;
  const s = calcStat('spe', p.stats.spe, p.sp?.spe ?? 0, p.nature ?? null);
  return !p.mega && p.items[0] === 'Choice Scarf' ? Math.floor(s * 1.5) : s;
}
/** A partner this slow (base 70, no Speed points: 90) is usually hit by the foes before it acts. */
const SLOW_SPEED = 90;

/**
 * Turn order: an Attack or Sp. Atk boost helps the same turn only if the partner moves after the user's hit with an
 * attack of that kind that isn't a priority move (Sucker Punch goes first, before Weakness Policy is up). The Speeds
 * are the real level-50 numbers, not base stats: max Speed Azumarill (Speed nature, 32 points: 112) outspeeds
 * Passimian with no Speed points (100). A built set's own Speed (nature, points, Choice Scarf) is used, and its
 * team's Trick Room; a search tries, in order, the order as both are with no Speed points (× 1), the user with a
 * Speed nature and 32 points against the partner with none (× 0.9) or a Speed-lowering nature (× 0.85), the user
 * holding a Choice Scarf (× 0.8), and Trick Room (× 0.7, the slower first; × 0.65 with the Speeds pushed apart:
 * it takes a turn and a slot to set up). A built team's Trick Room counts × 0.8. A
 * priority attack by the user goes first anyway. Otherwise the boost waits a turn (× 0.6), less again for a slow
 * partner (× 0.75), which the foes hit before it acts. Speed and defensive boosts are for the turns after anyway.
 * A search's Pokémon (not built) is taken to have a non-priority attack. Returns the factor and how it reads.
 */
export function timingOf(user: TechMon, ally: TechMon, changes: Partial<Record<StatKey, number>>, ctx: TechContext = {}, move?: TechMove): { factor: number; note: string | null } {
  const stats = (['atk', 'spa'] as const).filter((k) => (changes[k] ?? 0) > 0);
  if (!stats.length || user === ally) return { factor: 1, note: null };
  const kinds: string[] = stats.map((k) => (k === 'atk' ? 'physical' : 'special'));
  const attacks = ally.built ? ally.moves.filter((m) => kinds.includes(m.category)) : [];
  const plain = !ally.built || attacks.some((m) => (m.priority ?? 0) <= 0);
  const u = user.name;
  const a = ally.name;
  if (!plain) return { factor: 0.6, note: `${a}'s attacks are priority moves, which go before the boost: it waits a turn` };
  if ((move?.priority ?? 0) > 0) return { factor: 1, note: `${move!.name} goes first with priority: ${a} is boosted the same turn` };
  const uBuilt = builtSpeed(user);
  const aBuilt = builtSpeed(ally);
  const wait = (why: string, aSpeed: number, trick: boolean) => {
    const slow = aSpeed < SLOW_SPEED && !trick;
    return { factor: 0.6 * (slow ? 0.75 : 1), note: `${why}: the boost waits a turn${slow ? `, and ${a} is slow` : ''}` };
  };
  // Built sets: their own Speeds, and the team's Trick Room.
  if (uBuilt != null && aBuilt != null) {
    if (uBuilt > aBuilt) return { factor: 1, note: `${u} (${uBuilt} Speed) outspeeds ${a} (${aBuilt}): boosted the same turn` };
    if (ctx.trickRoom && uBuilt < aBuilt) return { factor: 0.8, note: `${u} (${uBuilt} Speed) moves first under your Trick Room (${a}: ${aBuilt}): boosted the same turn there` };
    const fix = speedFix(user, aBuilt);
    if (uBuilt === aBuilt) return { factor: 0.8, note: `${u} and ${a} tie at ${uBuilt} Speed: boosted the same turn half the time${fix ? `; ${fix}` : ''}` };
    const w = wait(`${a} (${aBuilt} Speed) moves before ${u} (${uBuilt})`, aBuilt, false);
    return fix ? { ...w, note: `${w.note}; ${fix}` } : w;
  }
  // A search: the cheapest Speeds that put the user first.
  const ub = user.stats.spe;
  const ab = ally.stats.spe;
  const uNone = uBuilt ?? speedOf(ub, 0, 1);
  const uMax = uBuilt ?? speedOf(ub, 32, 1.1);
  const aNone = aBuilt ?? speedOf(ab, 0, 1);
  const aMin = aBuilt ?? speedOf(ab, 0, 0.9);
  const aMax = aBuilt ?? speedOf(ab, 32, 1.1);
  const uMin = uBuilt ?? speedOf(ub, 0, 0.9);
  if (uNone > aNone) return { factor: 1, note: `${u} (${uNone} Speed) outspeeds ${a} (${aNone}): boosted the same turn` };
  if (uMax > aNone) return { factor: 0.9, note: `${u} with a Speed nature and 32 Speed points (${uMax}) outspeeds ${a} with none (${aNone}): boosted the same turn` };
  if (uMax > aMin) return { factor: 0.85, note: `${u} with a Speed nature and 32 Speed points (${uMax}) outspeeds ${a} with a Speed-lowering nature (${aMin}): boosted the same turn` };
  // A Mega can't hold a Choice Scarf (it holds its stone).
  const scarf = uBuilt == null && !user.mega ? speedOf(ub, 32, 1.1, true) : null;
  if (scarf != null && scarf > aNone) return { factor: 0.8, note: `${u} with a Choice Scarf (${scarf} Speed) outspeeds ${a} (${aNone}): boosted the same turn` };
  if (ctx.trickRoom !== false) {
    if (uNone < aNone) return { factor: 0.7, note: `under Trick Room ${u} (${uNone} Speed) moves before ${a} (${aNone}): boosted the same turn` };
    if (uMin < aMax) return { factor: 0.65, note: `under Trick Room ${u} with a Speed-lowering nature (${uMin} Speed) moves before ${a} with 32 Speed points (${aMax}): boosted the same turn` };
  }
  return wait(`${a} moves first`, aNone, false);
}

/**
 * For a built set slower than its partner: the fewest Speed points that outspeed `target`, with its own nature, else
 * a Speed nature (Jolly for an attacker using Attack, Timid for Sp. Atk); null if 32 points can't. Points within the
 * 66 still free first; else `moved`: the points that must come out of its other stats (bulk first).
 */
export function speedPlan(user: TechMon, target: number): { spe: number; nature: string | null; speed: number; moved: number } | null {
  const now = user.sp?.spe ?? 0;
  const spent = Object.values(user.sp ?? {}).reduce<number>((n, v) => n + (v ?? 0), 0);
  const free = 66 - spent;
  const scarf = !user.mega && user.items[0] === 'Choice Scarf';
  const own = natureMultiplier(user.nature ?? null, 'spe') as 1.1 | 1 | 0.9;
  const tries: { nature: string | null; mult: 1.1 | 1 | 0.9 }[] = [{ nature: null, mult: own }, ...(own < 1.1 ? [{ nature: user.stats.atk >= user.stats.spa ? 'Jolly' : 'Timid', mult: 1.1 as const }] : [])];
  for (const within of [true, false])
    for (const t of tries)
      for (let sp = t.nature ? now : now + 1; sp <= (within ? Math.min(32, now + free) : 32); sp++) {
        const v = speedOf(user.stats.spe, sp, t.mult, scarf);
        if (v > target) return { spe: sp, nature: t.nature, speed: v, moved: Math.max(0, sp - now - free) };
      }
  return null;
}
function speedFix(user: TechMon, target: number): string | null {
  const p = speedPlan(user, target);
  if (!p) return null;
  const now = user.sp?.spe ?? 0;
  const moved = p.moved ? `, ${p.moved} of them moved from its other stats` : '';
  if (!p.nature) return `${p.spe} Speed points${moved} would put ${user.name} first (${p.speed})`;
  return `a Speed nature${p.spe > now ? ` and ${p.spe} Speed points${moved}` : ''} would put ${user.name} first (${p.speed})`;
}

// ── the techs between two Pokémon ──────────────────────────────────────────────

const SETUP_SOURCES = (p: TechMon) => p.moves.filter((m) => m.category === 'status' && (m.statChanges ?? []).some((c) => c.who === 'user' && c.stage > 0));
const selfBoost = (m: TechMove) => {
  let ch: Partial<Record<StatKey, number>> = {};
  for (const c of m.statChanges ?? []) {
    const k = statOf(c.stat);
    if (k && c.who === 'user') ch = addChanges(ch, { [k]: c.stage });
  }
  return ch;
};
const double = (ch: Partial<Record<StatKey, number>>) => Object.fromEntries(Object.entries(ch).map(([k, n]) => [k, Math.max(-6, Math.min(6, n * 2))])) as Partial<Record<StatKey, number>>;
const COMMANDED: Partial<Record<StatKey, number>> = { atk: 2, def: 2, spa: 2, spd: 2, spe: 2 };

/**
 * Every tech `user` can do for `ally` with the abilities, moves and items each could have: the best per kind of
 * interaction and partner piece, best first. A built set gives one ability, its moves and its item each.
 */
export function allyTechs(user: TechMon, ally: TechMon, ctx: TechContext = {}): Tech[] {
  if (user.slug === ally.slug) return [];
  const brought = ctx.brought ?? 4;
  const out: Tech[] = [];
  const userAbilities = user.abilities.length ? user.abilities : [null];
  const allyAbilities = ally.abilities.length ? ally.abilities : [null];
  const allyItems = heldItems(ally);
  // Only items that can react to what each kind of tech does (a search tries every pair: no wasted combinations).
  const itemsFor = (...on: GenReaction['on'][]) => allyItems.filter((i) => i === null || on.some((o) => has(i, o)));
  const hitItems = itemsFor('hit', 'resetDrops');
  const statItems = itemsFor('confusion', 'resetDrops');
  const foeItems = itemsFor('intimidate', 'resetDrops');
  const commanded = ally.slug === 'dondozo' && !!ctx.commander;
  const tech = (t: Omit<Tech, 'user' | 'ally'>) => out.push({ ...t, user: user.slug, ally: ally.slug, gain: Math.round(t.gain * 100) / 100 });

  // hit (and faint: a self-KO spread attack hits the partner too)
  // A self-KO attack aimed at one target (Final Gambit) goes at a foe: it's a faint tech below, not a hit on the partner.
  const attacks = techMoves(user.moves).filter((m) => isAttack(m) && reach(m) && !(SELF_KO_MOVES.has(m.name) && !SELF_KO_SPREAD.has(m.name)));
  for (const m of attacks) {
    const where = reach(m)!;
    for (const ua of SELF_KO_MOVES.has(m.name) ? userAbilities : [userAbilities.reduce((a, b) => ((b === 'Huge Power' || b === 'Pure Power') ? b : a), userAbilities[0] ?? null)]) {
      for (const ab of allyAbilities)
        for (const it of hitItems) {
          const r = hitReactions(user, ua, m, ally, ab, it, brought);
          const receives = SELF_KO_MOVES.has(m.name) && has(ab, 'receive') && ua && !UNCOPYABLE.has(ua) && !flagged(ua, 'noreceiver') ? abilityValue(ua, ally) : 0;
          if (!r && !receives) continue;
          const damage = r?.damage ?? (SELF_KO_SPREAD.has(m.name) ? estimateDamage(user, ua, m, ally, ab, brought) : 0);
          if (damage >= 95) continue; // it would knock the partner out
          const boost = r ? statsValue(ally, r.changes) + (r.heal ? 0.25 : 0) + (r.parts.some((x) => x.startsWith('Flash Fire')) ? 0.5 : 0) : 0;
          // What it's worth once it lands: the HP the partner keeps, and whether it uses the boost the same turn.
          const timing = timingOf(user, ally, { ...(r?.changes ?? {}), ...(receives && physicalMon(ally) ? { atk: 1 } : receives ? { spa: 1 } : {}) }, ctx, m);
          const gain = (boost + receives) * hpLeftFactor(damage) * timing.factor + (where === 'spread' ? 0.05 : 0);
          if (gain <= 0.05) continue;
          const bits: string[] = [];
          if (r) bits.push(`${r.absorbs ? 'into' : 'hits'} ${ally.name}'s ${r.parts.join(' and ')}${describe(r.changes) ? ` (${describe(r.changes)})` : ''}${damage ? `, about ${damage}% damage` : ''}`);
          else if (damage) bits.push(`hits ${ally.name} for about ${damage}%`);
          if (receives) bits.push(`${user.name} faints and ${ab} gives ${ally.name} ${ua}`);

          tech({
            kind: receives ? 'faint' : 'hit',
            move: m.name,
            userAbility: receives || (ua && /Power$/.test(ua) && m.category === 'physical') ? ua : null,
            allyAbility: (r?.triggered ?? '').includes(ab ?? '\u0000') || receives ? ab : null,
            allyItem: (r?.triggered ?? '').includes(it ?? '\u0000') ? it : null,
            summary: `${user.name}'s ${m.name} ${bits.join('; then ')}${timing.note && (boost > 0 || receives) ? ` (${timing.note})` : ''}`,
            gain,
            damage,
            ...(r ? { changes: r.changes } : {}),
            pieces: [],
          });
        }
    }
  }

  // faint without hitting the partner (Memento, Healing Wish, Final Gambit at a foe)
  for (const m of user.moves.filter((x) => SELF_KO_MOVES.has(x.name) && !SELF_KO_SPREAD.has(x.name)))
    for (const ua of userAbilities)
      for (const ab of allyAbilities.filter((a) => has(a, 'receive'))) {
        if (!ua || UNCOPYABLE.has(ua) || flagged(ua, 'noreceiver')) continue;
        const gain = abilityValue(ua, ally);
        if (gain <= 0.05) continue;
        tech({ kind: 'faint', move: m.name, userAbility: ua, allyAbility: ab, allyItem: null, summary: `${user.name} uses ${m.name} and faints; ${ab} gives ${ally.name} ${ua}`, gain, damage: 0, pieces: [] });
      }

  // stats: aimed at the partner
  for (const m of user.moves.filter((x) => x.category === 'status' && targetKind(x.target, x.category) === 'one-foe'))
    for (const ab of allyAbilities)
      for (const it of statItems) {
        const o = statMoveOutcome(m, ally, ab, it);
        if (!o || o.confused) continue;
        const timing = timingOf(user, ally, o.changes, ctx, m);
        const gain = statsValue(ally, o.changes) * timing.factor;
        if (gain <= 0.15) continue;
        tech({
          kind: 'stats', move: m.name, userAbility: null,
          allyAbility: o.parts.includes(ab ?? '\u0000') ? ab : null, allyItem: o.parts.includes(it ?? '\u0000') ? it : null,
          summary: `${user.name}'s ${m.name} on ${ally.name} with ${o.parts.join(' and ')}: ${describe(o.changes)}${timing.note ? ` (${timing.note})` : ''}`,
          gain, damage: 0, changes: o.changes, pieces: [],
        });
      }

  // ability: changing the partner's
  const hasMove = (n: string) => user.moves.find((m) => m.name === n);
  for (const ab of allyAbilities) {
    const lost = abilityValue(ab, ally);
    const simple = hasMove('Simple Beam');
    if (simple && ab !== 'Simple' && !(ab && UNCOPYABLE.has(ab) && ab !== 'Commander')) {
      const sources: { gain: number; text: string; item?: string; move?: string }[] = [];
      if (commanded) sources.push({ gain: statsValue(ally, double(COMMANDED)) - statsValue(ally, COMMANDED) + 0.4, text: `when Tatsugiri commands it, +4 to every stat instead of +2` });
      for (const s of SETUP_SOURCES(ally)) {
        const ch = selfBoost(s);
        sources.push({ gain: statsValue(ally, double(ch)) - statsValue(ally, ch), text: `${s.name} gives ${describe(double(ch))}`, move: s.name });
      }
      for (const it of allyItems.filter((x) => x === 'Weakness Policy'))
        sources.push({ gain: statsValue(ally, { atk: 4, spa: 4 }) - statsValue(ally, { atk: 2, spa: 2 }), text: 'Weakness Policy gives +4 Attack and Sp. Atk', item: it! });
      const best = sources.sort((a, b) => b.gain - a.gain)[0];
      if (best) {
        const gain = best.gain - Math.max(0, lost);
        if (gain > 0.1)
          tech({ kind: 'ability', move: 'Simple Beam', userAbility: null, allyAbility: null, allyItem: best.item ?? null, allyMove: best.move ?? null, summary: `${user.name}'s Simple Beam makes ${ally.name} Simple: ${best.text}`, gain, damage: 0, pieces: [] });
      }
    }
    for (const ua of userAbilities) {
      if (!ua || UNCOPYABLE.has(ua)) continue;
      if (hasMove('Entrainment') && ab !== ua && !flagged(ua, 'noentrain')) {
        const gain = abilityValue(ua, ally) - lost;
        if (gain > 0.3) tech({ kind: 'ability', move: 'Entrainment', userAbility: ua, allyAbility: ab, allyItem: null, summary: `${user.name}'s Entrainment gives ${ally.name} ${ua}${ab && ab in BAD ? ` in place of ${ab}` : ''}`, gain, damage: 0, pieces: [] });
      }
      if (hasMove('Skill Swap') && ab && !UNCOPYABLE.has(ab) && ab !== ua && !flagged(ua, 'failskillswap') && !flagged(ab, 'failskillswap')) {
        const gain = abilityValue(ua, ally) - lost + (abilityValue(ab, user) - abilityValue(ua, user)) * 0.5;
        if (gain > 0.3) tech({ kind: 'ability', move: 'Skill Swap', userAbility: ua, allyAbility: ab, allyItem: null, summary: `${user.name}'s Skill Swap gives ${ally.name} ${ua} and takes ${ab}`, gain, damage: 0, pieces: [] });
      }
    }
    if (ab && ab in BAD)
      for (const n of ['Gastro Acid', 'Worry Seed', 'Simple Beam'] as const)
        if (hasMove(n)) tech({ kind: 'ability', move: n, userAbility: null, allyAbility: ab, allyItem: null, summary: `${user.name}'s ${n} takes ${ally.name}'s ${ab} away`, gain: BAD[ab]!, damage: 0, pieces: [] });
  }

  // copy: Psych Up the partner's raised stats
  if (hasMove('Psych Up')) {
    const sources = [...(commanded ? [{ ch: COMMANDED, text: "a commanded Dondozo's +2 to every stat", move: null as string | null }] : []), ...SETUP_SOURCES(ally).map((s) => ({ ch: selfBoost(s), text: `${ally.name}'s ${s.name}`, move: s.name as string | null }))];
    const best = sources.map((s) => ({ ...s, gain: statsValue(user, s.ch) })).sort((a, b) => b.gain - a.gain)[0];
    if (best && best.gain > 0.2)
      tech({ kind: 'copy', move: 'Psych Up', userAbility: null, allyAbility: null, allyItem: null, allyMove: best.move, summary: `${user.name}'s Psych Up copies ${best.text}: ${describe(best.ch)}`, gain: best.gain * 0.6, damage: 0, changes: best.ch, pieces: [] });
  }

  // foe: the user gives a foe its entry ability (Skill Swap, Entrainment), which then works against the user's own side:
  // Intimidate on a foe Intimidates the partner, into its Defiant, Competitive, Rattled, Guard Dog or Adrenaline Orb.
  for (const n of ['Skill Swap', 'Entrainment'] as const) {
    if (!hasMove(n)) continue;
    for (const ua of userAbilities) {
      const entry = reactionsOf(ua, 'entry')[0];
      if (!ua || !entry || flagged(ua, n === 'Skill Swap' ? 'failskillswap' : 'noentrain')) continue;
      const drops = toStats(entry.boosts);
      for (const ab of allyAbilities)
        for (const it of foeItems) {
          const o = dropOutcome(ab, it, drops, { fromFoe: true, intimidate: ua === 'Intimidate', lowered: Object.keys(drops).length });
          if (!o.parts.length) continue;
          const gain = statsValue(ally, o.changes) - statsValue(user, drops) * 0.3; // the user is caught by it too
          if (gain <= 0.15) continue;
          tech({
            kind: 'foe', move: n, userAbility: ua, allyAbility: o.parts.includes(ab ?? '\u0000') ? ab : null, allyItem: o.parts.includes(it ?? '\u0000') ? it : null,
            summary: `${user.name}'s ${n} gives a foe ${ua}, which then hits ${ally.name}: ${o.parts.join(' and ')} (${describe(o.changes) || 'no drop'})`,
            gain, damage: 0, changes: o.changes, pieces: [],
          });
        }
    }
  }

  // Pieces, and the best per kind and partner piece.
  for (const t of out) {
    t.pieces = [
      { who: 'user', kind: 'move', name: t.move },
      ...(t.userAbility ? [{ who: 'user' as const, kind: 'ability' as const, name: t.userAbility }] : []),
      ...(t.allyAbility ? [{ who: 'ally' as const, kind: 'ability' as const, name: t.allyAbility }] : []),
      ...(t.allyItem ? [{ who: 'ally' as const, kind: 'item' as const, name: t.allyItem }] : []),
      ...(t.allyMove ? [{ who: 'ally' as const, kind: 'move' as const, name: t.allyMove }] : []),
    ];
  }
  const best = new Map<string, Tech>();
  for (const t of out.sort((a, b) => b.gain - a.gain)) {
    const k = `${t.kind}|${t.allyAbility}|${t.allyItem}|${t.userAbility}|${t.kind === 'hit' || t.kind === 'faint' ? '' : t.move}`;
    if (!best.has(k)) best.set(k, t);
  }
  return [...best.values()].sort((a, b) => b.gain - a.gain);
}

// ── self techs: drawing the foes into helping ──────────────────────────────────

const REDIRECTION = new Set(['Follow Me', 'Rage Powder']);
const typeShareOf = (meta: NonNullable<TechContext['meta']>, types: readonly string[]) => types.reduce((n, t) => n + (meta.byType[t] ?? 0), 0);

/**
 * Techs one Pokémon does on its own by drawing the foes in (techs need a partner otherwise): Follow Me or Rage Powder
 * pulling attacks into its own Weak Armor, Stamina, Justified or Weakness Policy, and its ability or item answering
 * the foes' Intimidate (Defiant, Competitive, Rattled, Guard Dog, Adrenaline Orb). Weighed by how often the format's
 * foes do it (`ctx.meta`): the share of their attacks that trigger it, the share of teams with Intimidate.
 */
export function selfTechs(mon: TechMon, ctx: TechContext = {}): Tech[] {
  const meta = ctx.meta;
  if (!meta) return [];
  const out: Tech[] = [];
  const abilities = mon.abilities.length ? mon.abilities : [null];
  const items = heldItems(mon);
  const tech = (t: Omit<Tech, 'user' | 'ally' | 'pieces' | 'damage'>, pieces: Tech['pieces']) =>
    out.push({ ...t, user: mon.slug, ally: mon.slug, damage: 0, gain: Math.round(t.gain * 100) / 100, pieces });
  const redirect = mon.moves.find((m) => REDIRECTION.has(m.name));
  if (redirect)
    for (const who of [...abilities.map((a) => ({ name: a, kind: 'ability' as const })), ...items.map((i) => ({ name: i, kind: 'item' as const }))])
      for (const r of reactionsOf(who.name, 'hit')) {
        // The share of the foes' attacks that trigger it.
        let p = r.types ? typeShareOf(meta, r.types) : 1;
        if (r.category === 'Physical') p *= meta.physical / Math.max(1e-9, meta.physical + meta.special);
        if (r.category === 'Special') p *= meta.special / Math.max(1e-9, meta.physical + meta.special);
        if (r.superEffective) {
          const weakTo = Object.keys(meta.byType).filter((t) => attackMultiplier({ name: '', type: t as PokemonType }, mon.types, null).mult >= 2);
          p *= typeShareOf(meta, weakTo) / Math.max(1e-9, typeShareOf(meta, Object.keys(meta.byType)));
        }
        if (r.crit) p *= 0.05;
        const ch = toStats(r.boosts);
        const gain = statsValue(mon, ch) * p;
        if (gain <= 0.1) continue;
        tech(
          { kind: 'self', move: redirect.name, userAbility: who.kind === 'ability' ? who.name : null, allyAbility: null, allyItem: who.kind === 'item' ? who.name : null,
            gain, changes: ch, summary: `${mon.name}'s ${redirect.name} draws the foes' attacks into its ${who.name}: ${describe(ch)} (about ${Math.round(p * 100)}% of their attacks trigger it)` },
          [{ who: 'user', kind: 'move', name: redirect.name }, { who: 'user', kind: who.kind, name: who.name! }],
        );
      }
  // The foes' Intimidate: answered by its ability or item.
  if (meta.intimidate > 0)
    for (const a of abilities)
      for (const i of items) {
        const o = dropOutcome(a, i, { atk: -1 }, { fromFoe: true, intimidate: true, lowered: 1 });
        if (!o.parts.length) continue;
        const gain = (statsValue(mon, o.changes) - statsValue(mon, { atk: -1 })) * meta.intimidate;
        if (gain <= 0.1) continue;
        tech(
          { kind: 'self', move: 'Intimidate', userAbility: o.parts.includes(a ?? '\u0000') ? a : null, allyAbility: null, allyItem: o.parts.includes(i ?? '\u0000') ? i : null,
            gain, changes: o.changes, summary: `The foes' Intimidate (on about ${Math.round(meta.intimidate * 100)}% of teams) into ${mon.name}'s ${o.parts.join(' and ')}: ${describe(o.changes) || 'no drop'}` },
          [...(o.parts.includes(a ?? '\u0000') ? [{ who: 'user' as const, kind: 'ability' as const, name: a! }] : []), ...(o.parts.includes(i ?? '\u0000') ? [{ who: 'user' as const, kind: 'item' as const, name: i! }] : [])],
        );
      }
  // Handing a foe a bad ability of its own (Skill Swap, Entrainment): the foe is slowed, the user freed of it.
  for (const n of ['Skill Swap', 'Entrainment'] as const)
    if (mon.moves.some((m) => m.name === n))
      for (const a of abilities)
        if (a && a in BAD && !flagged(a, n === 'Skill Swap' ? 'failskillswap' : 'noentrain'))
          tech(
            { kind: 'self', move: n, userAbility: a, allyAbility: null, allyItem: null, gain: BAD[a]! * (n === 'Skill Swap' ? 1.5 : 0.8),
              summary: `${mon.name}'s ${n} hands a foe its ${a}${n === 'Skill Swap' ? ' and takes the foe’s ability' : ''}` },
            [{ who: 'user', kind: 'move', name: n }, { who: 'user', kind: 'ability', name: a }],
          );
  const best = new Map<string, Tech>();
  for (const t of out.sort((x, y) => y.gain - x.gain)) {
    const k = `${t.move}|${t.userAbility}|${t.allyItem}`;
    if (!best.has(k)) best.set(k, t);
  }
  return [...best.values()];
}

// ── known techs and search results ─────────────────────────────────────────────

/** A tech found in a format: the Pokémon's names, their usage there (null: unused), tournament teams running it. */
export interface TechResult extends Tech {
  userName: string;
  allyName: string;
  usage: { user: number | null; ally: number | null };
  /** Tournament teams in the format with both Pokémon and every piece (0: nobody has run it). */
  seen: number;
  /** The known tech it is (KNOWN_TECHS), else null: a novel one. */
  known: string | null;
  /** Other Pokémon that can do it for the same partner (best first), and how many there are in all. */
  others?: { name: string; move: string }[];
  otherCount?: number;
}
/** GET /api/formats/:id/techs/search */
export interface TechSearch {
  total: number;
  offset: number;
  rows: TechResult[];
}
/** POST /api/formats/:id/team-analysis/techs: a tech a team's members could run (`missing`: pieces the sets lack). */
export interface TechIdea extends Tech {
  userName: string;
  allyName: string;
  userSlot: number;
  allySlot: number;
  missing: number;
}
/** A member's attacking stats with the boost a tech gives it (Optimize Offenses' model, KOs from a 90% chance). */
export interface TechOffense {
  tech: string;
  boosts: Partial<Record<StatKey, number>>;
  /** As built: its Attack / Sp. Atk points and the weighted offense score (0–100) before and after the boost. */
  now: { atk: number; spa: number; before: number; after: number };
  /** The fewest Attack / Sp. Atk points that keep the boosted score (spare points can go to bulk). */
  best: { atk: number; spa: number; after: number };
  /** Threats whose hits to KO the boost changes ("2HKO" → "OHKO"), with their share of the threats' weight. */
  thresholds: { name: string; move: string; before: string; after: string; share: number }[];
}
/** POST /api/formats/:id/team-analysis/tech-speed: a member's stats with the boosts its techs give it. */
export interface TechSpeedRow {
  slot: number;
  pokemon: import('../types').PokemonRef;
  tech: string;
  /** Speed stages a tech gives it (0: none; `now` / `best` null). */
  stage: number;
  /** As built, and the fewest Speed points (best nature) that outspeed the most once boosted: its Speed points,
   * nature, plain Speed, and the share (0–100) of the field's speed benchmarks it outspeeds before / after the boost. */
  now: { spe: number; nature: string | null; speed: number; before: number; after: number } | null;
  best: { spe: number; nature: string | null; speed: number; before: number; after: number } | null;
  /** Benchmarks it outspeeds only once boosted (the best plan). */
  beaten: string[];
  /** Its attacking stats with an Attack / Sp. Atk boost a tech gives it. */
  offense?: TechOffense;
  /**
   * Turn order for that boost: the partner whose move sets it off is slower as built, so the boost waits a turn; the
   * fewest Speed points (and nature) on that partner that let it move first, from real level-50 Speeds.
   */
  order?: { tech: string; userSlot: number; userName: string; userSpeed: number; speed: number; plan: { spe: number; nature: string | null; speed: number; moved: number } | null };
}
/** GET /api/formats/:id/techs: each known tech's examples in the format. */
export interface KnownTechExamples {
  key: string;
  pairs: number;
  seenTeams: number;
  examples: TechResult[];
  /** Who can do it and who it helps (most used in the format first), and how many there are in all. */
  users?: { name: string; usage: number }[];
  userCount?: number;
  partners?: { name: string; usage: number }[];
  partnerCount?: number;
}

/**
 * The known techs (Meta › Tech), first match wins: a tech the search finds is one of these, else novel. Their names
 * and explanations are the page's (web/src/pages/Tech.tsx), so they translate.
 */
export const KNOWN_TECHS: { key: string; match: (t: Tech) => boolean }[] = [
  { key: 'receiver', match: (t) => t.kind === 'faint' },
  { key: 'foe-intimidate', match: (t) => t.kind === 'foe' },
  { key: 'bad-ability', match: (t) => t.kind === 'self' && (t.move === 'Skill Swap' || t.move === 'Entrainment') },
  { key: 'intimidate-answer', match: (t) => t.kind === 'self' && t.move === 'Intimidate' },
  { key: 'bait', match: (t) => t.kind === 'self' && REDIRECTION.has(t.move) },
  { key: 'simple-beam', match: (t) => t.move === 'Simple Beam' && t.kind === 'ability' && !(t.allyAbility && t.allyAbility in BAD) },
  { key: 'weakness-policy', match: (t) => t.allyItem === 'Weakness Policy' },
  { key: 'anger-point', match: (t) => t.kind === 'hit' && t.allyAbility === 'Anger Point' },
  { key: 'hit-boost', match: (t) => t.kind === 'hit' && !!t.allyAbility && has(t.allyAbility, 'hit') },
  { key: 'absorb', match: (t) => t.kind === 'hit' && !!t.allyAbility && has(t.allyAbility, 'absorb') },
  { key: 'confusion', match: (t) => t.move === 'Swagger' || t.move === 'Flatter' },
  { key: 'stat-drop', match: (t) => (t.kind === 'stats' || t.kind === 'hit') && !!t.allyAbility && has(t.allyAbility, 'invert') },
  { key: 'ability-swap', match: (t) => t.kind === 'ability' },
  { key: 'psych-up', match: (t) => t.kind === 'copy' },
];
