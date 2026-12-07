import fs from 'node:fs';
import path from 'node:path';
import {
  calcStat,
  formatPaste,
  NATURES,
  parsePaste,
  type ReverseClue,
  type ReversedMon,
  type ReversedTeam,
  type StatPoints,
  type StatTable,
  type TeamSlot,
  type TutorGameLog,
} from '@sablemetrics/shared';
import { calculateDamage, type CalcMon, type Terrain, type Weather } from '@sablemetrics/shared/damage';
import { REPO_ROOT } from './paths';
import { dataVersion, dexFromDb, sharedDb, sharedDbPath } from './sharedDb';
import { publishedDex } from './gameData';

/**
 * View Opponent's Team, worked out in Professor's Eye on its own: a recording's turn log → their team as the match
 * showed it (team preview's six; the moves each used; items and abilities that came up) and, given your imported
 * team, what the match proves about their stats. Nothing guessed: no likely sets.
 *
 *  - Speed: each time one of theirs moved before or after one of yours (the log's speed clues: Trick Room already
 *    flipped, Tailwind marked), your Pokémon's Speed (its set, Choice Scarf, Tailwind) bounds theirs. Speed ties go
 *    either way, so the bounds are inclusive.
 *  - Damage: each of their hits on your Pokémon bounds their Attack / Sp. Atk; each of yours on theirs bounds their HP
 *    and Defense / Sp. Def. The shared damage engine runs the hit at every nature effect and stat point value, with
 *    the HP, stat stages (stat changes, Intimidate), weather, terrain and crits the log recorded at the time. Their
 *    item counts only when it came up (else none).
 *  - Out: per stat, the points that fit under a nature that raises / leaves / lowers it; the natures with points that
 *    explain everything (66 at most); for export, the lowest such points.
 *
 * Game data (base stats, Megas and their stones, learnsets to tell a nickname by its moves) is sim/dex.json, exported
 * from the Sablemetrics database by `npm run names` with the reader's names.
 *
 * ponytail: screens, Helping Hand, Friend Guard and abilities that change damage mid-battle aren't read from the log;
 * a spread move that hit one target is taken either way. A clue nothing explains shows as not fitting.
 */
export interface DexMon {
  slug: string;
  name: string;
  form: string | null;
  types: string[];
  base: StatTable;
  megaOf?: string;
  stone?: string;
  ability?: string;
}
export interface Dex {
  pokemon: DexMon[];
  learnsets: Record<string, string[]>;
  /** The game's items (to try only legal ones); absent in older exports. */
  items?: string[];
}

/** Items that raise damage without showing themselves, in the order tried after no item. */
const DAMAGE_ITEMS = [
  'Charcoal', 'Mystic Water', 'Miracle Seed', 'Magnet', 'Never-Melt Ice', 'Black Belt', 'Poison Barb', 'Soft Sand', 'Sharp Beak',
  'Twisted Spoon', 'Silver Powder', 'Hard Stone', 'Spell Tag', 'Dragon Fang', 'Black Glasses', 'Metal Coat', 'Silk Scarf',
  'Fairy Feather', 'Muscle Band', 'Wise Glasses', 'Expert Belt', 'Life Orb', 'Choice Band', 'Choice Specs',
];

let dexCache: { key: string; dex: Dex } | null = null;
/**
 * The game data: the published database's files when they're pulled (gameData.ts publishedDex), else the shared
 * database, read directly (sharedDb.ts dexFromDb: current after every database update, Sablemetrics running or not),
 * else the snapshot bundled with the app (sim/dex.json, written by scripts/export_names.py); an empty one when there's
 * none. Rebuilt only when the data changes.
 */
export function loadDex(file = path.join(REPO_ROOT, 'sim', 'dex.json')): Dex {
  const published = publishedDex();
  if (published?.pokemon.length) return published;
  const db = sharedDb();
  if (db) {
    const key = `db:${sharedDbPath()}:${dataVersion(db)}`;
    if (dexCache?.key === key) return dexCache.dex;
    try {
      const dex = dexFromDb(db);
      if (dex.pokemon.length) {
        dexCache = { key, dex };
        return dex;
      }
    } catch {
      /* an unreadable database: the bundled snapshot */
    }
  }
  const key = `file:${file}`;
  if (dexCache?.key === key) return dexCache.dex;
  let dex: Dex;
  try {
    dex = JSON.parse(fs.readFileSync(file, 'utf8')) as Dex;
  } catch {
    dex = { pokemon: [], learnsets: {} };
  }
  dexCache = { key, dex };
  return dex;
}

const TOL = 2; // HP % the screen's HP bar can be off by
const SP = Array.from({ length: 33 }, (_, i) => i);
const STAGE: Record<string, keyof StatTable> = { Attack: 'atk', Defense: 'def', 'Sp. Atk': 'spa', 'Sp. Def': 'spd', Speed: 'spe' };
/** Only the stats a calc reads vary (the others don't change it, and a full set plus them could pass 66). */
const ZERO: StatTable = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };

type Stages = Partial<Record<'atk' | 'def' | 'spa' | 'spd' | 'spe', number>>;
interface Hit {
  turn: number;
  attacker: string;
  attackerFoe: boolean;
  move: string;
  target: string;
  from: number;
  to: number;
  crit: boolean;
  attackerHp: number;
  atkStages: Stages;
  defStages: Stages;
  weather: Weather | null;
  terrain: Terrain | null;
}

const weatherOf = (text: string): Weather | null =>
  /sun/i.test(text) ? 'Sun' : /rain/i.test(text) ? 'Rain' : /sand/i.test(text) ? 'Sand' : /snow|hail/i.test(text) ? 'Snow' : null;
const terrainOf = (text: string): Terrain | null =>
  /weird|psychic/i.test(text) ? 'Psychic' : /electric/i.test(text) ? 'Electric' : /grass/i.test(text) ? 'Grassy' : /mist/i.test(text) ? 'Misty' : null;
const ENDED = /faded|stopped|subsided|ended|disappeared|returned to normal/i;

/** Every damaging hit in the log, with the state at the time (HP, stages, weather, terrain). */
export function hitsOf(log: TutorGameLog): Hit[] {
  const key = (name: string, foe: boolean | undefined) => `${foe ? 'foe' : 'you'}:${name}`;
  const hp = new Map<string, number>();
  const stages = new Map<string, Stages>();
  let weather: Weather | null = null;
  let terrain: Terrain | null = null;
  const out: Hit[] = [];
  const stage = (k: string, stat: keyof Stages, by: number) => {
    const s = stages.get(k) ?? {};
    s[stat] = Math.max(-6, Math.min(6, (s[stat] ?? 0) + by));
    stages.set(k, s);
  };
  for (const t of log.log) {
    for (const [k, v] of Object.entries(t.hp ?? {})) hp.set(k, v);
    const ev = t.events;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i]!;
      const actor = typeof e.actor === 'string' ? e.actor : '';
      const targets = (Array.isArray(e.targets) ? e.targets : []) as { actor: string; foe?: boolean }[];
      if (e.type === 'switch_in' || e.type === 'switch_out') stages.delete(key(actor, e.foe));
      else if (e.type === 'stat') {
        for (const x of targets) for (const st of (e.stats as string[]) ?? []) if (STAGE[st] && STAGE[st] !== 'hp') stage(key(x.actor, x.foe), STAGE[st] as keyof Stages, Number(e.change) || 0);
      } else if (e.type === 'ability' && e.ability === 'Intimidate') {
        for (const x of targets) stage(key(x.actor, x.foe), 'atk', -1);
      }
      else if (e.type === 'weather') weather = ENDED.test(String(e.weather)) ? null : weatherOf(String(e.weather));
      else if (e.type === 'weather_end') weather = null;
      else if (e.type === 'terrain') terrain = ENDED.test(String(e.terrain)) ? null : terrainOf(String(e.terrain));
      else if (e.type === 'terrain_end') terrain = null;
      else if (e.type === 'hp') hp.set(key(actor, e.foe), Number(e.hp));
      else if (e.type === 'move_used' && typeof e.move === 'string') {
        const a = key(actor, e.foe);
        const hit: Hit[] = [];
        let j = i + 1;
        // A move's results: damage, how effective, crits, knockouts; a target that protected or avoided it doesn't end them.
        for (; j < ev.length && ['hp', 'effective', 'crit', 'fainted', 'protected', 'avoided'].includes(ev[j]!.type); j++) {
          const x = ev[j]!;
          const tk = key(String(x.actor), x.foe as boolean | undefined);
          if (x.type === 'hp') {
            const from = Number(x.from);
            const to = Number(x.hp);
            if (tk !== a && from > to)
              hit.push({
                turn: t.turn, attacker: actor, attackerFoe: !!e.foe, move: e.move, target: String(x.actor), from, to, crit: false,
                attackerHp: hp.get(a) ?? 100, atkStages: { ...(stages.get(a) ?? {}) }, defStages: { ...(stages.get(tk) ?? {}) }, weather, terrain,
              });
            hp.set(tk, to);
          } else if (x.type === 'crit') {
            const h = hit.findLast((y) => key(y.target, !y.attackerFoe) === tk);
            if (h) h.crit = true;
          }
        }
        out.push(...hit);
        i = j - 1;
      }
    }
  }
  return out;
}

/** Why the engine last refused a calc (shown on the clue: an item or move it doesn't know). */
let refused = '';
/** The damage range (% of max HP) of a hit, or null when the engine can't read it. */
function range(att: CalcMon, def: CalcMon, h: Hit): [number, number] | null {
  try {
    const r = calculateDamage({ attacker: { ...att, hpPercent: h.attackerHp }, defender: def, move: { name: h.move, crit: h.crit }, field: { weather: h.weather, terrain: h.terrain } });
    return [r.minPercent, r.maxPercent];
  } catch (e) {
    refused = e instanceof Error ? e.message : String(e);
    return null;
  }
}
const calcText = (r: [number, number] | null) => (r ? ` (calc ${r[0]}–${r[1]}%)` : ` (no calc: ${refused})`);
/** Whether a range explains a hit: the HP it took (a knockout only says it took at least what was left). */
const fits = (r: [number, number] | null, h: Hit) => !!r && r[1] >= h.from - h.to - TOL && (h.to <= 0 || r[0] <= h.from - h.to + TOL);


const MULTS = [1.1, 1, 0.9] as const;
const multOf = (nature: string, stat: keyof StatTable) => {
  const e = NATURES[nature];
  return !e ? 1 : e[0] === stat ? 1.1 : e[1] === stat ? 0.9 : 1;
};
/** A nature that raises (1.1), leaves (1) or lowers (0.9) one stat (the others don't change the calc). */
const natureFor = (stat: keyof StatTable, mult: number) =>
  mult === 1 ? 'Hardy' : Object.entries(NATURES).find(([, e]) => e && (mult > 1 ? e[0] === stat : e[1] === stat))![0];
const span = (vs: number[]): [number, number] | null => (vs.length ? [vs[0]!, vs.at(-1)!] : null);
const norm = (x: string) => x.trim().toLowerCase();

/** A Pokémon as the damage engine plays it: its form (a Mega when it holds that Mega's stone), ability and set. */
interface Mon {
  form: DexMon;
  ability: string | null;
  item: string | null;
  nature: string | null;
  sp: StatTable;
}
const asCalc = (m: Mon, o: Partial<CalcMon> = {}): CalcMon => ({ species: m.form.slug, ability: m.ability, item: m.item, nature: m.nature, sp: m.sp, ...o });

/** The non-Mega Pokémon by a name the screen shows ("Indeedee", "Indeedee-F", "Kommo-o"). */
export function byName(dex: Dex, name: string): DexMon | null {
  const n = norm(name);
  const hits = dex.pokemon.filter((p) => !p.megaOf && (norm(p.name) === n || (p.form && norm(`${p.name}-${p.form}`) === n) || norm(p.slug) === n));
  return hits.find((p) => !p.form) ?? hits[0] ?? null;
}

function monOf(dex: Dex, species: DexMon, s: { item: string | null; ability: string | null; nature?: string | null; sp?: StatTable }): Mon {
  const mega = s.item ? dex.pokemon.find((p) => p.megaOf === species.slug && p.stone && norm(p.stone) === norm(s.item!)) : undefined;
  return { form: mega ?? species, ability: mega?.ability ?? s.ability, item: s.item, nature: s.nature ?? null, sp: s.sp ?? ZERO };
}

/**
 * The names the battle text used (a species, or a nickname) → the team's Pokémon (keys): the same species first, then
 * a nickname (a name that isn't a Pokémon's) by elimination: one whose moves only one unlinked Pokémon learns (or the
 * last one left).
 */
export function linkNames(dex: Dex, actors: string[], team: { key: string; species: DexMon | null }[], movesOf: (actor: string) => string[]): Map<string, string> {
  const out = new Map<string, string>();
  const free = new Set(team.map((t) => t.key));
  for (const a of actors) {
    const t = team.find((x) => free.has(x.key) && (norm(x.key) === norm(a) || (x.species && norm(x.species.name) === norm(a))));
    if (t) {
      out.set(a, t.key);
      free.delete(t.key);
    }
  }
  const can = (sp: DexMon | null, moves: string[]) => {
    const learn = new Set((sp ? dex.learnsets[sp.slug] ?? [] : []).map(norm));
    return !!sp && moves.every((m) => learn.has(norm(m)));
  };
  // Only a nickname (a name that isn't a Pokémon's) is linked by elimination: a Pokémon's name means that Pokémon.
  const nick = (a: string) => !byName(dex, a);
  for (let progress = true; progress; ) {
    progress = false;
    const left = actors.filter((a) => !out.has(a) && nick(a));
    for (const a of left) {
      const fit = team.filter((t) => free.has(t.key) && can(t.species, movesOf(a)));
      const only = fit.length === 1 ? fit[0] : left.length === 1 && free.size === 1 ? team.find((t) => free.has(t.key)) : undefined;
      if (only) {
        out.set(a, only.key);
        free.delete(only.key);
        progress = true;
      }
    }
  }
  return out;
}

const categories = new Map<string, string>();
/** A move's category, as the damage engine reads it (physical / special). */
function categoryOf(move: string, att: CalcMon, def: CalcMon): string {
  if (!categories.has(move)) {
    try {
      categories.set(move, calculateDamage({ attacker: att, defender: def, move: { name: move } }).move.category.toLowerCase());
    } catch {
      return 'special';
    }
  }
  return categories.get(move)!;
}

/** The names the battle used on one side (nicknames too), and the moves each used (to link a nickname). */
function sideNames(log: TutorGameLog, hits: Hit[], foe: boolean): { actors: string[]; movesOf: (actor: string) => string[] } {
  const events = log.log.flatMap((t) => t.events);
  const actors = [
    ...new Set([
      ...Object.keys(log.sides?.[foe ? 'foe' : 'you']?.seen ?? {}),
      ...hits.flatMap((h) => [h.attackerFoe === foe ? h.attacker : null, h.attackerFoe !== foe ? h.target : null]).filter((x): x is string => !!x),
      ...(log.speed ?? []).flatMap((c) => c.order.filter((o) => !!o.foe === foe).map((o) => o.actor)),
    ]),
  ];
  const movesOf = (actor: string) => [...new Set(events.filter((e) => e.type === 'move_used' && !!e.foe === foe && e.actor === actor).map((e) => String(e.move)))];
  return { actors, movesOf };
}

/** A pasted team's Pokémon the game data knows, and the names it doesn't (a typo, another game's Pokémon). */
export function readTeam(paste: string, dex: Dex = loadDex()): { mons: { key: string; mon: Mon; species: DexMon }[]; unknown: string[] } {
  const mons: { key: string; mon: Mon; species: DexMon }[] = [];
  const unknown: string[] = [];
  for (const p of parsePaste(paste, { championsOnly: true })) {
    const sp = byName(dex, p.species);
    if (sp) mons.push({ key: sp.name, mon: monOf(dex, sp, { item: p.item, ability: p.ability, nature: p.nature, sp: { ...ZERO, ...p.sp } }), species: sp });
    else unknown.push(p.species);
  }
  return { mons, unknown };
}

/**
 * Your team against a recording: your Pokémon as the battle named them (nicknames by their moves), and the ones the
 * recording showed (team preview or battle) that the team doesn't have.
 */
export function matchYourTeam(log: TutorGameLog, paste: string, dex: Dex = loadDex(), hits: Hit[] = hitsOf(log)) {
  const mine = readTeam(paste, dex).mons;
  const mineBy = new Map(mine.map((m) => [norm(m.key), m.mon]));
  const { actors, movesOf } = sideNames(log, hits, false);
  for (const [actor, key] of linkNames(dex, actors, mine.map((m) => ({ key: m.key, species: m.species })), movesOf)) mineBy.set(norm(actor), mineBy.get(norm(key))!);
  const shown = [...new Set([...(log.preview?.you ?? []), ...actors])];
  const missing = mine.length ? shown.filter((n) => !mineBy.has(norm(n))) : shown;
  return { mine, mineBy, missing, matched: shown.length - missing.length };
}

const SPEED_WHY: Record<string, string> = {
  'entry abilities': 'Abilities that activate as Pokémon come in go fastest first',
  switches: 'Switches at the start of a turn go fastest first',
  'Mega Evolution': 'Mega Evolution at the start of a turn goes fastest first',
  moves: 'Moves of the same priority go fastest first',
};

/** What one Speed clue saw and why it says something about Speed, for learning where the bound comes from:
 *  "Turn 0: its Psychic Surge activated before your Incineroar's Intimidate. Abilities that activate as Pokémon
 *  come in go fastest first, so it's at least as fast as your Incineroar (Speed 80)". */
export function speedClueText(
  c: { turn: number; how: string; trick_room?: boolean },
  it: { what?: string },
  other: { actor: string; what?: string },
  faster: boolean,
  otherSpeed: number,
  otherMods: (string | false)[],
  itsMods: (string | false)[],
): string {
  const did = (what: string | undefined, who: string) =>
    c.how === 'entry abilities' ? `${who === 'it' ? 'its' : `${who}'s`} ${what ?? 'ability'} activated`
    : c.how === 'switches' ? `${who} switched out`
    : c.how === 'Mega Evolution' ? `${who} Mega Evolved`
    : `${who} used ${what ?? 'a move'}`;
  const object = (what: string | undefined) =>
    c.how === 'entry abilities' ? `your ${other.actor}'s ${what ?? 'ability'}`
    : c.how === 'moves' && what ? `your ${other.actor}'s ${what}` : `your ${other.actor}`;
  // Under Trick Room the slower went first, so what was seen is the reverse of the Speed order.
  const wentFirst = c.trick_room ? !faster : faster;
  const seen = `Turn ${c.turn}: ${did(it.what, 'it')} ${wentFirst ? 'before' : 'after'} ${object(other.what)}`;
  const why = `${SPEED_WHY[c.how] ?? 'Order follows Speed'}${c.trick_room ? ', reversed under Trick Room' : ''}`;
  const mods = (m: (string | false)[]) => m.filter(Boolean).join(' and ');
  const theirMods = mods(otherMods);
  const itsOwn = mods(itsMods);
  return `${seen}. ${why}, so it's ${faster ? 'at least as fast as' : 'no faster than'} your ${other.actor} (Speed ${otherSpeed}${theirMods ? ` with ${theirMods}` : ''})${itsOwn ? `, counting its ${itsOwn}` : ''}`;
}

export function reverseOpponent(log: TutorGameLog, paste: string, dex: Dex = loadDex()): ReversedTeam {
  const hits = hitsOf(log);
  const events = log.log.flatMap((t) => t.events);
  const { mine, mineBy, missing: unmatched } = matchYourTeam(log, paste, dex, hits);
  const missing = mine.length ? unmatched : [];
  const yours = (name: string) => mineBy.get(norm(name));
  const them = sideNames(log, hits, true);

  // Their six (team preview, else everyone who came in), each linked to the name the battle used.
  const names = (log.preview?.foe ?? []).length ? log.preview.foe : Object.keys(log.sides?.foe?.seen ?? {});
  const species = names.map((n) => byName(dex, n));
  const links = linkNames(dex, them.actors, names.map((n, i) => ({ key: n, species: species[i]! })), them.movesOf);
  const actorOf = new Map([...links].map(([actor, key]) => [key, actor]));

  const mons: ReversedMon[] = names.map((name, i) => {
    const actor = actorOf.get(name) ?? name;
    const s = log.sides?.foe?.seen?.[actor] as { moves?: string[]; item?: string } | undefined;
    const ability = events.find((e) => e.type === 'ability' && e.foe && e.actor === actor)?.ability;
    const item = s?.item ?? (events.find((e) => e.type === 'item' && e.foe && e.actor === actor)?.item as string | undefined) ?? null;
    const seen = { moves: [...new Set(s?.moves ?? [])].slice(0, 4), item, ability: typeof ability === 'string' ? ability : null };
    const sp = species[i];
    const slot: TeamSlot = { species: sp?.slug ?? null, nickname: null, item: seen.item, ability: seen.ability, nature: null, sp: { ...ZERO }, moves: seen.moves };
    const none = { name, species: sp?.slug ?? null, seen, speed: { min: null, max: null }, natures: null, stats: {}, slot, items: null, clues: [] as ReverseClue[] };
    if (!sp || !mine.length) return none;
    const base = monOf(dex, sp, seen).form.base;

    // Speed bounds on its stat as built, from each order clue against a Pokémon of yours you imported.
    let min: number | null = null;
    let max: number | null = null;
    const speedClues: { text: string; lo?: number; hi?: number }[] = [];
    for (const c of log.speed ?? []) {
      const at = c.order.findIndex((o) => o.foe && o.actor === actor);
      if (at < 0) continue;
      for (const [k, o] of c.order.entries()) {
        const m = !o.foe ? yours(o.actor) : undefined;
        if (!m || k === at) continue;
        const tw = (side: 'you' | 'foe') => (c.tailwind?.includes(side) ? 2 : 1);
        const scarf = m.item === 'Choice Scarf';
        const theirs = Math.floor(calcStat('spe', m.form.base.spe, m.sp.spe, m.nature) * (scarf ? 1.5 : 1)) * tw('you');
        const mult = (seen.item === 'Choice Scarf' ? 1.5 : 1) * tw('foe');
        const faster = at < k;
        const text = speedClueText(c, c.order[at]!, o, faster, theirs, [scarf && 'Choice Scarf', tw('you') > 1 && 'Tailwind'], [seen.item === 'Choice Scarf' && 'Choice Scarf', tw('foe') > 1 && 'Tailwind']);
        if (faster) {
          const lo = Math.ceil(theirs / mult);
          min = Math.max(min ?? 0, lo);
          speedClues.push({ text: `${text}: Speed ${lo}+`, lo });
        } else {
          const hi = Math.floor(theirs / mult);
          max = Math.min(max ?? Infinity, hi);
          speedClues.push({ text: `${text}: Speed ${hi} or less`, hi });
        }
      }
    }
    const dealt = hits.filter((h) => h.attackerFoe && h.attacker === actor && yours(h.target));
    const taken = hits.filter((h) => !h.attackerFoe && h.target === actor && yours(h.attacker));
    if (!speedClues.length && !dealt.length && !taken.length) return { ...none, speed: { min, max } };

    // Which points fit: Speed by its bounds, Attack / Sp. Atk by its hits, HP with Defense / Sp. Def by yours.
    const speOk = (mult: number) => SP.filter((v) => {
      const st = calcStat('spe', base.spe, v, natureFor('spe', mult));
      return (min == null || st >= min) && (max == null || st <= max);
    });
    const statOf = (h: Hit, attacker: CalcMon, defender: CalcMon, side: 'atk' | 'def') => {
      const physical = categoryOf(h.move, attacker, defender) === 'physical';
      return side === 'atk' ? (physical ? 'atk' : 'spa') : physical ? 'def' : 'spd';
    };
    /** For one item: which points fit each hit, and the natures (with their lowest points) that explain everything. */
    const solve = (mon: Mon) => {
      const off = new Map<string, boolean[]>();
      const offense = (stat: 'atk' | 'spa', mult: number) => {
        const k = `${stat}|${mult}`;
        if (!off.has(k)) {
          const mine_ = dealt.filter((h) => statOf(h, asCalc(mon), asCalc(yours(h.target)!), 'atk') === stat);
          off.set(k, SP.map((v) => mine_.every((h) => fits(range(asCalc(mon, { nature: natureFor(stat, mult), sp: { ...ZERO, [stat]: v }, boosts: h.atkStages }), asCalc(yours(h.target)!, { boosts: h.defStages, hpPercent: h.from }), h), h))));
        }
        return off.get(k)!;
      };
      const blk = new Map<string, boolean[][]>();
      const bulk = (stat: 'def' | 'spd', mult: number) => {
        const k = `${stat}|${mult}`;
        if (!blk.has(k)) {
          const mine_ = taken.filter((h) => statOf(h, asCalc(yours(h.attacker)!), asCalc(mon), 'def') === stat);
          blk.set(k, SP.map((hpv) => SP.map((v) => mine_.every((h) => fits(range(asCalc(yours(h.attacker)!, { boosts: h.atkStages }), asCalc(mon, { nature: natureFor(stat, mult), sp: { ...ZERO, hp: hpv, [stat]: v }, boosts: h.defStages, hpPercent: h.from }), h), h)))));
        }
        return blk.get(k)!;
      };

      // The natures with points explaining everything (66 at most), and the lowest such points for each.
      const lowest = new Map<string, StatTable>();
      for (const nature of Object.keys(NATURES)) {
        const spe = speOk(multOf(nature, 'spe'));
        const atk = SP.filter((v) => offense('atk', multOf(nature, 'atk'))[v]);
        const spa = SP.filter((v) => offense('spa', multOf(nature, 'spa'))[v]);
        if (!spe.length || !atk.length || !spa.length) continue;
        const def = bulk('def', multOf(nature, 'def'));
        const spd = bulk('spd', multOf(nature, 'spd'));
        let best: StatTable | null = null;
        for (const hpv of SP) {
          const d = SP.find((v) => def[hpv]![v]);
          const f = SP.find((v) => spd[hpv]![v]);
          if (d == null || f == null) continue;
          const pts = { hp: hpv, atk: atk[0]!, def: d, spa: spa[0]!, spd: f, spe: spe[0]! };
          const sum = (t: StatTable) => t.hp + t.atk + t.def + t.spa + t.spd + t.spe;
          if (sum(pts) <= 66 && (!best || sum(pts) < sum(best))) best = pts;
        }
        if (best) lowest.set(nature, best);
      }
      const natures = [...lowest.keys()];
      const total = (t: StatTable) => t.hp + t.atk + t.def + t.spa + t.spd + t.spe;
      const pick = natures.sort((a, b) => total(lowest.get(a)!) - total(lowest.get(b)!) || Number(!!NATURES[a]) - Number(!!NATURES[b]))[0];
      return { offense, bulk, natures, lowest, pick };
    };

    // Its item: what came up, else no item, else each damage item legal in the game that the match doesn't rule out
    // (a Life Orb shows itself when it hits; a Choice item allows one move) and that changes its damage. The first
    // that explains every clue is used; every one that does is listed.
    const ref = (item: string | null, h: Hit) =>
      range(asCalc(monOf(dex, sp, { ...seen, item }), { nature: 'Hardy', sp: { ...ZERO, atk: 32, spa: 32 } }), asCalc(yours(h.target)!, { hpPercent: h.from }), h);
    const same = (a: [number, number] | null, b: [number, number] | null) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
    const legal = new Set(dex.items ?? DAMAGE_ITEMS);
    const options: (string | null)[] = seen.item || !dealt.length
      ? [seen.item]
      : [
          null,
          ...DAMAGE_ITEMS.filter(
            (it) => legal.has(it) && it !== 'Life Orb' && !(/^Choice /.test(it) && seen.moves.length > 1) && dealt.some((h) => !same(ref(it, h), ref(null, h))),
          ),
        ];
    const tried = options.map((item) => ({ item, mon: monOf(dex, sp, { ...seen, item }) })).map((o) => ({ ...o, r: solve(o.mon) }));
    const used = tried.find((o) => o.r.natures.length) ?? tried[0]!;
    const { offense, bulk, natures, lowest, pick } = used.r;
    const mon = used.mon;
    const itemsThatFit = seen.item ? null : tried.filter((o) => o.r.natures.length).map((o) => o.item);

    // Per stat a clue bounds: the points that fit by nature effect.
    const stats: ReversedMon['stats'] = {};
    const by = (f: (mult: number) => number[]): StatPoints => ({ plus: span(f(1.1)), neutral: span(f(1)), minus: span(f(0.9)) });
    if (min != null || max != null) stats.spe = by(speOk);
    for (const stat of ['atk', 'spa'] as const) if (dealt.some((h) => statOf(h, asCalc(mon), asCalc(yours(h.target)!), 'atk') === stat)) stats[stat] = by((m) => SP.filter((v) => offense(stat, m)[v]));
    for (const stat of ['def', 'spd'] as const) {
      if (!taken.some((h) => statOf(h, asCalc(yours(h.attacker)!), asCalc(mon), 'def') === stat)) continue;
      stats[stat] = by((m) => SP.filter((v) => SP.some((hpv) => bulk(stat, m)[hpv]![v])));
      const hp = SP.filter((hpv) => MULTS.some((m) => SP.some((v) => bulk(stat, m)[hpv]![v])));
      const prev = stats.hp?.neutral;
      const both = prev ? hp.filter((v) => v >= prev[0] && v <= prev[1]) : hp;
      stats.hp = { plus: null, neutral: span(both), minus: null };
    }

    // Each clue against the lowest points that explain everything (or, when none do, plain 0 points).
    const set = pick ? { nature: pick, sp: lowest.get(pick)! } : { nature: null, sp: { ...ZERO } };
    const final = { ...mon, ...set };
    const clues: ReverseClue[] = speedClues.map((x) => {
      const st = calcStat('spe', base.spe, set.sp.spe, set.nature);
      return { kind: 'speed' as const, text: x.text, fits: (x.lo == null || st >= x.lo) && (x.hi == null || st <= x.hi) };
    });
    const pct = (h: Hit) => `${(h.from - h.to).toFixed(1)}%${h.to <= 0 ? ' (knocked out)' : ''}${h.crit ? ' (critical hit)' : ''}`;
    for (const h of dealt) {
      const r = range(asCalc(final, { boosts: h.atkStages }), asCalc(yours(h.target)!, { boosts: h.defStages, hpPercent: h.from }), h);
      clues.push({ kind: 'attack', text: `${h.move} → your ${h.target}: ${pct(h)}${calcText(r)}, turn ${h.turn}`, fits: fits(r, h) });
    }
    for (const h of taken) {
      const r = range(asCalc(yours(h.attacker)!, { boosts: h.atkStages }), asCalc(final, { boosts: h.defStages, hpPercent: h.from }), h);
      clues.push({ kind: 'bulk', text: `Your ${h.attacker}'s ${h.move} → it: ${pct(h)}${calcText(r)}, turn ${h.turn}`, fits: fits(r, h) });
    }
    return {
      ...none,
      speed: { min, max },
      natures: natures.length ? natures : [],
      stats,
      slot: pick ? { ...slot, item: used.item, nature: pick, sp: lowest.get(pick)! } : slot,
      items: itemsThatFit && options.length > 1 ? { fits: itemsThatFit, tried: options.length } : null,
      clues,
    };
  });

  const text = formatPaste(
    mons.map((m) => ({ species: m.name, nickname: null, item: m.slot.item, ability: m.slot.ability, nature: m.slot.nature, sp: m.slot.sp, moves: m.slot.moves })),
  );
  return { mons, paste: text, yours: mine.length > 0, missing };
}
