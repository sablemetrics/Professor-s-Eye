import type { PokemonType, StatKey, StatTable } from '../types';
import { attackMultiplier } from './resist';
import { calcStat } from './stats';
import { targetKind } from './targetKind';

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

export type TechKind = 'hit' | 'stats' | 'faint' | 'ability' | 'copy';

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
}

export interface TechContext {
  /** Tatsugiri is on the team (or, for a search, in the format): Dondozo is commanded (+2 to every stat). */
  commander?: boolean;
  /** Pokémon brought (Beat Up hits once per healthy one). */
  brought?: number;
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

// ── hit: an attack into the partner's ability or item ──────────────────────────

/** Abilities a hit triggers: `absorbs` takes no damage. Stat changes are per hit unless `once`. */
const ABILITY_HIT: Record<string, { types?: string[]; flag?: string; crit?: boolean; physical?: boolean; changes?: Partial<Record<StatKey, number>>; once?: boolean; heal?: boolean; what?: string; absorbs?: boolean }> = {
  'Storm Drain': { types: ['Water'], changes: { spa: 1 }, once: true, absorbs: true },
  'Lightning Rod': { types: ['Electric'], changes: { spa: 1 }, once: true, absorbs: true },
  'Motor Drive': { types: ['Electric'], changes: { spe: 1 }, once: true, absorbs: true },
  'Sap Sipper': { types: ['Grass'], changes: { atk: 1 }, once: true, absorbs: true },
  'Well-Baked Body': { types: ['Fire'], changes: { def: 2 }, once: true, absorbs: true },
  'Wind Rider': { flag: 'wind', changes: { atk: 1 }, once: true, absorbs: true },
  'Flash Fire': { types: ['Fire'], what: 'its Fire attacks powered up', once: true, absorbs: true },
  'Water Absorb': { types: ['Water'], heal: true, absorbs: true },
  'Dry Skin': { types: ['Water'], heal: true, absorbs: true },
  'Volt Absorb': { types: ['Electric'], heal: true, absorbs: true },
  'Earth Eater': { types: ['Ground'], heal: true, absorbs: true },
  Justified: { types: ['Dark'], changes: { atk: 1 } },
  'Water Compaction': { types: ['Water'], changes: { def: 2 } },
  'Thermal Exchange': { types: ['Fire'], changes: { atk: 1 } },
  'Steam Engine': { types: ['Water', 'Fire'], changes: { spe: 6 }, once: true },
  Rattled: { types: ['Bug', 'Dark', 'Ghost'], changes: { spe: 1 } },
  'Anger Point': { crit: true, changes: { atk: 12 }, once: true },
  'Weak Armor': { physical: true, changes: { def: -1, spe: 2 } },
  Stamina: { changes: { def: 1 } },
};
/** Items a hit triggers (Weakness Policy: a super-effective one), once. */
const ITEM_HIT: Record<string, { types?: string[]; superEffective?: boolean; physical?: boolean; special?: boolean; changes: Partial<Record<StatKey, number>> }> = {
  'Weakness Policy': { superEffective: true, changes: { atk: 2, spa: 2 } },
  'Absorb Bulb': { types: ['Water'], changes: { spa: 1 } },
  'Cell Battery': { types: ['Electric'], changes: { atk: 1 } },
  'Luminous Moss': { types: ['Water'], changes: { spd: 1 } },
  Snowball: { types: ['Ice'], changes: { atk: 1 } },
  'Kee Berry': { physical: true, changes: { def: 1 } },
  'Maranga Berry': { special: true, changes: { spd: 1 } },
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

function hitReactions(user: TechMon, userAbility: string | null, move: TechMove, ally: TechMon, ability: string | null, item: string | null, brought: number) {
  const hits = hitsOf(move, brought);
  const ab = ability ? ABILITY_HIT[ability] : undefined;
  const abTriggers = !!ab && (ab.types ? ab.types.includes(move.type) : ab.flag ? !!move.flags?.includes(ab.flag) : ab.crit ? alwaysCrits(move) : ab.physical ? move.category === 'physical' : true);
  let changes: Partial<Record<StatKey, number>> = {};
  const parts: string[] = [];
  let heal = false;
  if (abTriggers && ab) {
    if (ab.changes) changes = addChanges(changes, ab.changes, ab.once ? 1 : hits);
    if (ab.heal) heal = true;
    parts.push(ab.what ? `${ability}: ${ab.what}` : heal ? `${ability}: it heals instead` : `${ability}`);
    if (ab.absorbs) return { changes, parts, heal, absorbs: true, damage: 0, triggered: ability ?? '', mult: 0 };
  }
  const mult = attackMultiplier({ name: move.name, type: move.type as PokemonType, flags: move.flags }, ally.types, ability).mult;
  if (!mult) return null;
  const it = item ? ITEM_HIT[item] : undefined;
  const itTriggers = !!it && (it.superEffective ? mult >= 2 : it.types ? it.types.includes(move.type) : it.physical ? move.category === 'physical' : it.special ? move.category === 'special' : false);
  if (itTriggers && it) {
    changes = addChanges(changes, it.changes);
    parts.push(item!);
  }
  // A sure stat drop the attack causes (Mud-Slap's accuracy, Icy Wind's Speed): Defiant / Competitive answer it.
  if ((move.statChance ?? 0) >= 100) {
    // Only drops: no attack raises its target's stats (the data files a few user boosts, like Trailblaze's, as the target's).
    const drops = { ...move, ailment: null, statChanges: (move.statChanges ?? []).filter((c) => c.stage < 0) };
    const side = statMoveOutcome(drops, ally, ability, item, true);
    if (side) {
      changes = addChanges(changes, side.changes);
      for (const x of side.parts) if (!parts.includes(x)) parts.push(x);
    } else {
      for (const c of drops.statChanges.filter((x) => x.who === 'target')) {
        const k = statOf(c.stat);
        if (k) changes = addChanges(changes, { [k]: c.stage });
      }
    }
  }
  if (!parts.length) return null;
  return { changes, parts, heal, absorbs: false, damage: estimateDamage(user, userAbility, move, ally, ability, brought), triggered: [abTriggers ? ability : null, itTriggers ? item : null].filter(Boolean).join(' and '), mult };
}

// ── stats: a stat-changing move aimed at the partner ───────────────────────────

function statMoveOutcome(move: TechMove, ally: TechMon, ability: string | null, item: string | null, sideEffect = false) {
  const raw = (move.statChanges ?? []).filter((c) => c.who === 'target');
  if (sideEffect && !raw.length) return null;
  if (!raw.length && !move.ailment) return null;
  let changes: Partial<Record<StatKey, number>> = {};
  const contrary = ability === 'Contrary';
  let drops = 0;
  for (const c of raw) {
    const k = statOf(c.stat); // null for accuracy and evasion: they count as drops but aren't valued
    const n = contrary ? -c.stage : c.stage;
    if (n < 0) {
      if (ability === 'Clear Body' || ability === 'White Smoke' || ability === 'Full Metal Body' || ability === 'Mirror Armor') continue;
      drops++;
    }
    if (k) changes = addChanges(changes, { [k]: n });
  }
  const parts: string[] = [];
  if (drops && ability === 'Defiant') {
    changes = addChanges(changes, { atk: 2 }, drops);
    parts.push('Defiant');
  }
  if (drops && ability === 'Competitive') {
    changes = addChanges(changes, { spa: 2 }, drops);
    parts.push('Competitive');
  }
  if (contrary && raw.length) parts.push('Contrary');
  if (drops && item === 'White Herb') {
    for (const k of Object.keys(changes) as StatKey[]) if ((changes[k] ?? 0) < 0) changes[k] = 0;
    parts.push('White Herb');
  }
  // Swagger, Flatter: confusion, unless its ability or berry stops it.
  let confused = move.ailment === 'confuse';
  if (confused && (ability === 'Own Tempo' || item === 'Persim Berry' || item === 'Lum Berry')) {
    confused = false;
    parts.push(ability === 'Own Tempo' ? 'Own Tempo' : item!);
  }
  if (!parts.length) return null; // nothing of the partner's changes it: plain support, not a tech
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
  const allyItems = ally.items.length ? ally.items : [null];
  const commanded = ally.slug === 'dondozo' && !!ctx.commander;
  const tech = (t: Omit<Tech, 'user' | 'ally'>) => out.push({ ...t, user: user.slug, ally: ally.slug, gain: Math.round(t.gain * 100) / 100 });

  // hit (and faint: a self-KO spread attack hits the partner too)
  // A self-KO attack aimed at one target (Final Gambit) goes at a foe: it's a faint tech below, not a hit on the partner.
  const attacks = techMoves(user.moves).filter((m) => isAttack(m) && reach(m) && !(SELF_KO_MOVES.has(m.name) && !SELF_KO_SPREAD.has(m.name)));
  for (const m of attacks) {
    const where = reach(m)!;
    for (const ua of SELF_KO_MOVES.has(m.name) ? userAbilities : [userAbilities.reduce((a, b) => ((b === 'Huge Power' || b === 'Pure Power') ? b : a), userAbilities[0] ?? null)]) {
      for (const ab of allyAbilities)
        for (const it of allyItems) {
          const r = hitReactions(user, ua, m, ally, ab, it, brought);
          const receives = SELF_KO_MOVES.has(m.name) && (ab === 'Receiver' || ab === 'Power of Alchemy') && ua && !UNCOPYABLE.has(ua) ? abilityValue(ua, ally) : 0;
          if (!r && !receives) continue;
          const damage = r?.damage ?? (SELF_KO_SPREAD.has(m.name) ? estimateDamage(user, ua, m, ally, ab, brought) : 0);
          if (damage >= 95) continue; // it would knock the partner out
          const boost = r ? statsValue(ally, r.changes) + (r.heal ? 0.25 : 0) + (r.parts.some((x) => x.startsWith('Flash Fire')) ? 0.5 : 0) : 0;
          const gain = boost + receives - (damage / 100) * 0.6 + (where === 'spread' ? 0.05 : 0);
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
            summary: `${user.name}'s ${m.name} ${bits.join('; then ')}`,
            gain,
            damage,
            pieces: [],
          });
        }
    }
  }

  // faint without hitting the partner (Memento, Healing Wish, Final Gambit at a foe)
  for (const m of user.moves.filter((x) => SELF_KO_MOVES.has(x.name) && !SELF_KO_SPREAD.has(x.name)))
    for (const ua of userAbilities)
      for (const ab of allyAbilities.filter((a) => a === 'Receiver' || a === 'Power of Alchemy')) {
        if (!ua || UNCOPYABLE.has(ua)) continue;
        const gain = abilityValue(ua, ally);
        if (gain <= 0.05) continue;
        tech({ kind: 'faint', move: m.name, userAbility: ua, allyAbility: ab, allyItem: null, summary: `${user.name} uses ${m.name} and faints; ${ab} gives ${ally.name} ${ua}`, gain, damage: 0, pieces: [] });
      }

  // stats: aimed at the partner
  for (const m of user.moves.filter((x) => x.category === 'status' && targetKind(x.target, x.category) === 'one-foe'))
    for (const ab of allyAbilities)
      for (const it of allyItems) {
        const o = statMoveOutcome(m, ally, ab, it);
        if (!o || o.confused) continue;
        const gain = statsValue(ally, o.changes);
        if (gain <= 0.15) continue;
        tech({
          kind: 'stats', move: m.name, userAbility: null,
          allyAbility: o.parts.includes(ab ?? '\u0000') ? ab : null, allyItem: o.parts.includes(it ?? '\u0000') ? it : null,
          summary: `${user.name}'s ${m.name} on ${ally.name} with ${o.parts.join(' and ')}: ${describe(o.changes)}`,
          gain, damage: 0, pieces: [],
        });
      }

  // ability: changing the partner's
  const has = (n: string) => user.moves.find((m) => m.name === n);
  for (const ab of allyAbilities) {
    const lost = abilityValue(ab, ally);
    const simple = has('Simple Beam');
    if (simple && ab !== 'Simple' && !(ab && UNCOPYABLE.has(ab) && ab !== 'Commander')) {
      const sources: { gain: number; text: string; item?: string }[] = [];
      if (commanded) sources.push({ gain: statsValue(ally, double(COMMANDED)) - statsValue(ally, COMMANDED) + 0.4, text: `when Tatsugiri commands it, +4 to every stat instead of +2` });
      for (const s of SETUP_SOURCES(ally)) {
        const ch = selfBoost(s);
        sources.push({ gain: statsValue(ally, double(ch)) - statsValue(ally, ch), text: `${s.name} gives ${describe(double(ch))}` });
      }
      for (const it of allyItems.filter((x) => x === 'Weakness Policy'))
        sources.push({ gain: statsValue(ally, { atk: 4, spa: 4 }) - statsValue(ally, { atk: 2, spa: 2 }), text: 'Weakness Policy gives +4 Attack and Sp. Atk', item: it! });
      const best = sources.sort((a, b) => b.gain - a.gain)[0];
      if (best) {
        const gain = best.gain - Math.max(0, lost);
        if (gain > 0.1)
          tech({ kind: 'ability', move: 'Simple Beam', userAbility: null, allyAbility: null, allyItem: best.item ?? null, summary: `${user.name}'s Simple Beam makes ${ally.name} Simple: ${best.text}`, gain, damage: 0, pieces: [] });
      }
    }
    for (const ua of userAbilities) {
      if (!ua || UNCOPYABLE.has(ua)) continue;
      if (has('Entrainment') && ab !== ua) {
        const gain = abilityValue(ua, ally) - lost;
        if (gain > 0.3) tech({ kind: 'ability', move: 'Entrainment', userAbility: ua, allyAbility: ab, allyItem: null, summary: `${user.name}'s Entrainment gives ${ally.name} ${ua}${ab && ab in BAD ? ` in place of ${ab}` : ''}`, gain, damage: 0, pieces: [] });
      }
      if (has('Skill Swap') && ab && !UNCOPYABLE.has(ab) && ab !== ua) {
        const gain = abilityValue(ua, ally) - lost + (abilityValue(ab, user) - abilityValue(ua, user)) * 0.5;
        if (gain > 0.3) tech({ kind: 'ability', move: 'Skill Swap', userAbility: ua, allyAbility: ab, allyItem: null, summary: `${user.name}'s Skill Swap gives ${ally.name} ${ua} and takes ${ab}`, gain, damage: 0, pieces: [] });
      }
    }
    if (ab && ab in BAD)
      for (const n of ['Gastro Acid', 'Worry Seed', 'Simple Beam'] as const)
        if (has(n)) tech({ kind: 'ability', move: n, userAbility: null, allyAbility: ab, allyItem: null, summary: `${user.name}'s ${n} takes ${ally.name}'s ${ab} away`, gain: BAD[ab]!, damage: 0, pieces: [] });
  }

  // copy: Psych Up the partner's raised stats
  if (has('Psych Up')) {
    const sources = [...(commanded ? [{ ch: COMMANDED, text: "a commanded Dondozo's +2 to every stat" }] : []), ...SETUP_SOURCES(ally).map((s) => ({ ch: selfBoost(s), text: `${ally.name}'s ${s.name}` }))];
    const best = sources.map((s) => ({ ...s, gain: statsValue(user, s.ch) })).sort((a, b) => b.gain - a.gain)[0];
    if (best && best.gain > 0.2)
      tech({ kind: 'copy', move: 'Psych Up', userAbility: null, allyAbility: null, allyItem: null, summary: `${user.name}'s Psych Up copies ${best.text}: ${describe(best.ch)}`, gain: best.gain * 0.6, damage: 0, pieces: [] });
  }

  // Pieces, and the best per kind and partner piece.
  for (const t of out) {
    t.pieces = [
      { who: 'user', kind: 'move', name: t.move },
      ...(t.userAbility ? [{ who: 'user' as const, kind: 'ability' as const, name: t.userAbility }] : []),
      ...(t.allyAbility ? [{ who: 'ally' as const, kind: 'ability' as const, name: t.allyAbility }] : []),
      ...(t.allyItem ? [{ who: 'ally' as const, kind: 'item' as const, name: t.allyItem }] : []),
    ];
  }
  const best = new Map<string, Tech>();
  for (const t of out.sort((a, b) => b.gain - a.gain)) {
    const k = `${t.kind}|${t.allyAbility}|${t.allyItem}|${t.userAbility}|${t.kind === 'hit' || t.kind === 'faint' ? '' : t.move}`;
    if (!best.has(k)) best.set(k, t);
  }
  return [...best.values()].sort((a, b) => b.gain - a.gain);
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
/** GET /api/formats/:id/techs: each known tech's examples in the format. */
export interface KnownTechExamples {
  key: string;
  pairs: number;
  seenTeams: number;
  examples: TechResult[];
}

const ABSORBING = new Set(['Storm Drain', 'Lightning Rod', 'Motor Drive', 'Sap Sipper', 'Well-Baked Body', 'Wind Rider', 'Flash Fire', 'Water Absorb', 'Dry Skin', 'Volt Absorb', 'Earth Eater']);
const HIT_BOOSTERS = new Set(['Justified', 'Water Compaction', 'Thermal Exchange', 'Steam Engine', 'Rattled', 'Weak Armor', 'Stamina']);
/**
 * The known techs (Meta › Tech), first match wins: a tech the search finds is one of these, else novel. Their names
 * and explanations are the page's (web/src/pages/Tech.tsx), so they translate.
 */
export const KNOWN_TECHS: { key: string; match: (t: Tech) => boolean }[] = [
  { key: 'receiver', match: (t) => t.kind === 'faint' },
  { key: 'simple-beam', match: (t) => t.move === 'Simple Beam' && t.kind === 'ability' && !(t.allyAbility && t.allyAbility in BAD) },
  { key: 'weakness-policy', match: (t) => t.allyItem === 'Weakness Policy' },
  { key: 'anger-point', match: (t) => t.kind === 'hit' && t.allyAbility === 'Anger Point' },
  { key: 'hit-boost', match: (t) => t.kind === 'hit' && !!t.allyAbility && HIT_BOOSTERS.has(t.allyAbility) },
  { key: 'absorb', match: (t) => t.kind === 'hit' && !!t.allyAbility && ABSORBING.has(t.allyAbility) },
  { key: 'confusion', match: (t) => t.move === 'Swagger' || t.move === 'Flatter' },
  { key: 'stat-drop', match: (t) => t.kind !== 'ability' && ['Defiant', 'Competitive', 'Contrary'].includes(t.allyAbility ?? '') },
  { key: 'ability-swap', match: (t) => t.kind === 'ability' },
  { key: 'psych-up', match: (t) => t.kind === 'copy' },
];
