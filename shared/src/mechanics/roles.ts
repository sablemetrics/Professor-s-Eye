import type { Role, SpeedTool } from '../types';
import { isSetupFor, landChance, moveFactsOf, movesWith, speedToolOf, speedValueOf, supportValueOf } from './moveTags';

/**
 * Roles, tempo and the intrinsic score.
 *
 * The four roles — attacker, defender, supporter, setup — are the ways a Pokémon can be
 * useful on a team, and speed control is the glue that lets them land: a setup Pokémon that
 * gets paralyzed never sets up, a support move that goes second can be punished. So this
 * module scores both, and everything is driven by settings (ceilings + weights) with no magic
 * numbers. Pure and synchronous: no DB, no randomness — the builder, the auto-tuner and the
 * web all call the same functions, so the team rating and the individual intrinsic score can't
 * disagree with each other.
 *
 * Stat ceilings (attackerFull, defenderFull, …) are in base-stat units: a stat at the ceiling
 * scores 1, higher is clamped. Move counts are ceilings too (supportFull = how many support
 * moves make a full "supporter", setupFull = how many make a full "setup").
 */

/** One Pokémon's inputs: its stats and its move list (names + priority). */
export interface MemberProfile {
  atk: number;
  spa: number;
  def: number;
  spd: number;
  spe: number;
  /** The moves it can run; `priority > 0` is a priority (speed-control) tool. */
  moves: readonly { name: string; priority: number }[];
  /** Its ability: No Guard makes its inaccurate speed control land (Zap Cannon). */
  ability?: string | null;
  /** Its types: a move that works differently by type counts as this user's form (Curse: setup on Snorlax, a curse
   * on a Ghost type; moveTags.BY_USER_TYPE). */
  types?: readonly (string | null | undefined)[] | null;
  /** Setup moves a teammate's ability gives it (Commander: Tatsugiri's +2 to all of Dondozo's stats counts as one). */
  grantedSetup?: number;
}

/**
 * Commander: a Tatsugiri beside a Dondozo jumps into its mouth on entry (it can't act until Dondozo faints, nor be hit)
 * and raises all five of Dondozo's stats by 2: one +2-to-everything setup move Dondozo gets at once, as an ability. The
 * team sheet's ability decides (a Tatsugiri holding its stone still commands on entry, so never Mega Evolves).
 */
export const COMMANDER_HOST = 'dondozo';
export const isCommander = (m: { slug: string; ability: string | null | undefined }) => /^tatsugiri/.test(m.slug) && m.ability === 'Commander';
/** The setup each member gets from a teammate's ability (memberRoleScores' grantedSetup), in team order. */
export function grantedSetups(members: readonly { slug: string; ability: string | null | undefined }[]): number[] {
  const commander = members.some(isCommander);
  return members.map((m) => (commander && m.slug === COMMANDER_HOST ? 1 : 0));
}

/** Ceilings that map raw stats / move counts to 0..1 (all in settings). */
export interface RoleCeilings {
  /** Offensive stat (max of Atk/SpA) that scores a full attacker. */
  attackerFull: number;
  /** Defensive stat (max of Def/SpD) that scores a full defender. */
  defenderFull: number;
  /** Distinct support moves that make a full supporter (0..1 scaled). */
  supportFull: number;
  /** Distinct setup moves that make a full setup Pokémon. */
  setupFull: number;
  /** Base Speed that scores a full intrinsic speed part. */
  speedFull: number;
  /** Offensive stat that scores a full intrinsic damage part. */
  damageFull: number;
}

/** Relative weights of the individual intrinsic score (speed / damage / role). */
export interface IntrinsicWeights {
  speed: number;
  damage: number;
  role: number;
}

/** The four roles, in order. */
export const ROLES: readonly Role[] = ['attacker', 'defender', 'supporter', 'setup'];

/**
 * The move lists below come from the live move facts (moveTags.ts): speed control (Tailwind, Trick Room,
 * sure paralysis, a sure Speed drop; priority moves count by their priority value), support (status moves
 * aimed at allies, foes or the field, and attacks with a sure support effect such as Fake Out, pivots, Icy
 * Wind, Snarl; not Protect, not the user's own setup or healing), setup (status moves raising the user's
 * stats) and redirection (Follow Me, Rage Powder: in Doubles the battery absorbs single-target attacks while
 * a partner sets up; spread moves bypass it).
 */
export const speedControlTools = (name: string): readonly SpeedTool[] => {
  const t = speedToolOf(name);
  return t ? [t] : [];
};
export const isSupportMove = (name: string) => movesWith('support').has(name);
export const isSetupMove = (name: string) => movesWith('setup').has(name);
export const isRedirectionMove = (name: string) => movesWith('redirect').has(name);

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

/** How well one member fits each role, each part 0..1. */
export function memberRoleScores(p: MemberProfile, c: RoleCeilings): Record<Role, number> {
  const offense = Math.max(p.atk, p.spa);
  // A stat drop a switch undoes (Scary Face, Charm) counts half (moveTags supportValue); a Trick Room setter's
  // own Speed drops and paralysis nothing: it uses them under its own Trick Room, where they help the foe.
  const setsRoom = p.moves.some((m) => speedToolOf(m.name) === 'trickRoom');
  const support = p.moves.reduce((a, m) => {
    const t = speedToolOf(m.name);
    return setsRoom && (t === 'slow' || t === 'paralyze') ? a : a + supportValueOf(m.name, p.types);
  }, 0);
  const setup = p.moves.filter((m) => isSetupFor(m.name, p.types)).length + (p.grantedSetup ?? 0);
  return {
    attacker: clamp01(offense / c.attackerFull),
    defender: clamp01(Math.max(p.def, p.spd) / c.defenderFull),
    supporter: c.supportFull > 0 ? clamp01(support / c.supportFull) : 0,
    setup: c.setupFull > 0 ? clamp01(setup / c.setupFull) : 0,
  };
}


/** What a priority attack and a field Speed ability (Swift Swim with its rain: another weather replaces it)
 * are worth as speed control, next to the move values (moveTags speedControlValue: Tailwind 1). */
const PRIORITY_VALUE = 0.5;
/** What a Speed drop or paralysis is worth next to your own Trick Room (it helps the foe under it). */
const TR_CONFLICT = 0.25;
/** Base attacking stat below which a speed-control attack's damage doesn't count toward its worth. */
const WEAK_ATTACKER = 80;
const FIELD_VALUE = 0.8;

/** A member's speed-control tools and what each is worth (its best move of each kind, 0..1). */
export function memberSpeedToolValues(
  p: MemberProfile,
  /** Does this attack do real damage (the server's damage engine, teamAnalysis.usefulAttacks)? Without it, a base
   * attacking stat of WEAK_ATTACKER stands in. */
  useful?: (move: string) => boolean,
): Partial<Record<SpeedTool, number>> {
  const out: Partial<Record<SpeedTool, number>> = {};
  const put = (t: SpeedTool, v: number) => (out[t] = Math.max(out[t] ?? 0, v));
  for (const m of p.moves) {
    if (m.priority > 0) put('priority', PRIORITY_VALUE);
    const t = speedToolOf(m.name);
    // A Trick Room setter's own Speed drops and paralysis work against its Trick Room: no speed control.
    if ((t === 'slow' || t === 'paralyze') && p.moves.some((x) => speedToolOf(x.name) === 'trickRoom')) continue;
    // The value is priced at the move's accuracy; with No Guard it always lands. A Speed drop's damage bonus (×1.3)
    // needs it to do real damage from this user (Musharna's Rock Tomb, Attack 55: no bonus).
    const f = moveFactsOf(m.name);
    const hits = useful ? useful(m.name) : (f?.cat === 'physical' ? p.atk : p.spa) >= WEAK_ATTACKER;
    const weak = t === 'slow' && f?.cat && !hits ? 1.3 : 1;
    if (t) put(t, Math.min(1, (speedValueOf(m.name) * landChance(m.name, p.ability)) / landChance(m.name, null) / weak));
  }
  return out;
}

/** The team's tools: each kind at its best member's value, plus a field Speed ability with its setter. */
export function teamSpeedToolValues(members: readonly Partial<Record<SpeedTool, number>>[], fieldTool = false): Partial<Record<SpeedTool, number>> {
  const out: Partial<Record<SpeedTool, number>> = fieldTool ? { field: FIELD_VALUE } : {};
  for (const m of members) for (const [t, v] of Object.entries(m) as [SpeedTool, number][]) out[t] = Math.max(out[t] ?? 0, v);
  return out;
}

/** Team role coverage: for each role, the best member's score (0..1). */
export function teamRoleCoverage(
  members: readonly Record<Role, number>[],
): Record<Role, number> {
  const out: Record<Role, number> = { attacker: 0, defender: 0, supporter: 0, setup: 0 };
  for (const m of members) for (const r of ROLES) out[r] = Math.max(out[r], m[r] ?? 0);
  return out;
}

/** The `roles` rating part: the mean of the four role coverages (0..1). */
export function teamRolesScore(coverage: Record<Role, number>): number {
  return ROLES.reduce((a, r) => a + coverage[r], 0) / ROLES.length;
}

/**
 * The `speedControl` rating part: the team's speed-control tools, each kind at its value (Tailwind and
 * Trick Room 1, sure paralysis 0.8, a Speed drop 0.35–0.75 since a switch undoes it, priority 0.5), over a
 * ceiling (`full`, e.g. 3 = full). Tailwind loses up to half its value by the share of the field that sets
 * Trick Room (`foeTrickRoom`, usage-weighted): under their Trick Room your doubled Speed moves you last.
 * Unless the team sets Trick Room too: it can undo theirs (Trick Room ends Trick Room) and play either way.
 * A team with no tempo control scores 0.
 */
export function teamSpeedControlScore(
  tools: Partial<Record<SpeedTool, number>>,
  full: number,
  foeTrickRoom = 0,
  /** Team members slow enough to move first under Trick Room (base Speed TR_SLOW_SPEED or less); unknown: assume enough. */
  slowMembers?: number,
): number {
  if (full <= 0) return 0;
  const v = { ...tools };
  if (v.tailwind && !v.trickRoom) v.tailwind *= 1 - 0.5 * clamp01(foeTrickRoom);
  // Trick Room is an offense plan only with slow members to use it (two make one, as the speed plans count). On a
  // fast team it is defence: it undoes the foe's Trick Room, worth what the field sets it (and a floor).
  const offense = slowMembers == null || slowMembers >= 2;
  if (v.trickRoom && !offense) v.trickRoom = Math.min(v.trickRoom, Math.max((slowMembers ?? 0) / 2, trickRoomDefence(foeTrickRoom)));
  // Your own offensive Trick Room turns your Speed drops and paralysis around (a slowed foe moves earlier under it):
  // they only help on the turns without it, so they count a quarter. A defensive one isn't up on your turns.
  if (v.trickRoom && offense) for (const k of ['slow', 'paralyze'] as const) if (v[k]) v[k] *= TR_CONFLICT;
  return clamp01(Object.values(v).reduce((a, x) => a + (x ?? 0), 0) / full);
}

/** Base Speed at which a member moves first under Trick Room against most of the field (the speed plans' cut). */
export const TR_SLOW_SPEED = 70;
/** A fast team's Trick Room, worth undoing the foe's: a floor, plus twice the field's Trick Room share. */
export const trickRoomDefence = (foeTrickRoom: number) => clamp01(0.25 + 2 * foeTrickRoom);

/** The usage-weighted share of a field that sets Trick Room. */
export const trickRoomShare = (field: readonly { usage: number; moves: readonly { name: string }[] }[]): number => {
  const total = field.reduce((a, t) => a + t.usage, 0);
  return total > 0 ? field.filter((t) => t.moves.some((m) => speedToolOf(m.name) === 'trickRoom')).reduce((a, t) => a + t.usage, 0) / total : 0;
};

export interface IntrinsicScore {
  /** 0..100. */
  score: number;
  speed: number;
  damage: number;
  role: number;
  /** Its strongest role (offensive vs defensive), for display. */
  dominantRole: Role;
}

/**
 * A Pokémon's intrinsic score from its own base stats: how fast it is, how hard it hits, and how
 * clearly it fits an offensive or defensive role. Independent of usage data. Weights are
 * normalized, so any positive mix works (all zero scores 0).
 */
export function intrinsicScore(
  base: { atk: number; spa: number; def: number; spd: number; spe: number },
  c: RoleCeilings,
  w: IntrinsicWeights,
): IntrinsicScore {
  const speed = clamp01(base.spe / c.speedFull);
  const damage = clamp01(Math.max(base.atk, base.spa) / c.damageFull);
  const attacker = clamp01(Math.max(base.atk, base.spa) / c.attackerFull);
  const defender = clamp01(Math.max(base.def, base.spd) / c.defenderFull);
  const role = Math.max(attacker, defender);
  const dominantRole: Role = attacker >= defender ? 'attacker' : 'defender';
  const total = w.speed + w.damage + w.role;
  const score = total <= 0 ? 0 : (100 * (w.speed * speed + w.damage * damage + w.role * role)) / total;
  return { score, speed, damage, role, dominantRole };
}