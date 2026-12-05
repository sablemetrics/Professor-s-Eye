import { NATURES } from './mechanics/natures';
import { MAX_SP_PER_STAT, MAX_SP_TOTAL } from './mechanics/stats';
import type { DexIndex, PokemonRef, StatKey, StatTable, TeamSlot } from './types';

/**
 * Showdown team paste ↔ sets. This is a Pokémon Champions app, so sets use **stat points
 * (SP)**: up to 32 per stat and 66 in total.
 *
 *  - Export writes the stat points **directly** ("SPs:", the raw value, e.g. "32 SpA") — the
 *    Champions system. We do *not* re-express them as old-generation EVs.
 *  - Import reads "SPs:" lines as raw stat points. For "EVs:" lines the mode matters:
 *    - **Champions-only** (the app's team builder / damage calculator imports): an "EVs:" line is
 *      read exactly like "SPs:" — the value *is* the stat points, capped at 32. The old-generation
 *      EV→stat-point conversion is not applied.
 *    - **Default** (ingesting pastes from the web, e.g. the munchstats and VGCPastes scrapers): an
 *      "EVs:" line is read as stat points when it can be (every value ≤ 32, ≤ 66 in all: how
 *      Champions pastes write them), else converted from old-generation EVs (4 EVs → 1 point, then
 *      every 8 EVs → 1 more; 252 → 32) via `evToSp`.
 *
 * Level, IVs, Tera Type, Shiny, Gender and Happiness lines are ignored (fixed or not in Champions).
 */
export interface PasteSet {
  /** Species as written ("Arcanine-Hisui", "Charizard-Mega-Y"). */
  species: string;
  nickname: string | null;
  item: string | null;
  ability: string | null;
  nature: string | null;
  sp: StatTable;
  moves: string[];
}

const STAT_NAMES: Record<string, StatKey> = {
  hp: 'hp',
  atk: 'atk',
  def: 'def',
  spa: 'spa',
  spd: 'spd',
  spe: 'spe',
};
const STAT_LABELS: Record<StatKey, string> = {
  hp: 'HP',
  atk: 'Atk',
  def: 'Def',
  spa: 'SpA',
  spd: 'SpD',
  spe: 'Spe',
};
const zero = (): StatTable => ({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 });

/**
 * Old-generation EVs (0–252) → Pokémon Champions stat points (0–32).
 *
 * At level 50, 4 EVs are worth one stat point and every additional 8 EVs is another
 * (2 → 0, 4 → 1, 12 → 2, 20 → 3, …, 252 → 32), capped at the 32-point per-stat limit. This is
 * the reverse of Champions' own system — where you *distribute* stat points rather than farm EVs —
 * and lets us read an old "EVs: 252 / 252 / …" paste back into a legal Champions spread.
 */
export function evToSp(ev: number): number {
  if (ev <= 0) return 0;
  const sp = 1 + Math.floor((ev - 4) / 8);
  return Math.max(0, Math.min(MAX_SP_PER_STAT, sp));
}

/** "Nick (Species) (M) @ Item" | "Species (F) @ Item" | "Species" → parts. */
function parseHeader(line: string): Pick<PasteSet, 'species' | 'nickname' | 'item'> {
  const [left, ...rest] = line.split(' @ ');
  const item = rest.join(' @ ').trim() || null;
  let name = left!.trim().replace(/\s*\((?:M|F)\)\s*$/, '');
  let nickname: string | null = null;
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(name);
  if (m && m[2]!.length > 1) {
    nickname = m[1]!.trim() || null;
    name = m[2]!.trim();
  }
  return { species: name, nickname, item };
}

function parseStats(spec: string, kind: 'ev' | 'sp', championsOnly: boolean): StatTable {
  const raw: [StatKey, number][] = [];
  for (const part of spec.split('/')) {
    const m = /^\s*(\d+)\s+([A-Za-z]+)\s*$/.exec(part);
    const key = m && STAT_NAMES[m[2]!.toLowerCase()];
    if (m && key) raw.push([key, Number(m[1])]);
  }
  // An "EVs:" line is old-generation EVs only when it can't be Champions stat points (a value over 32
  // or over 66 in all): Champions pastes write their stat points on an "EVs:" line ("EVs: 32 Atk / 2 HP").
  const points =
    championsOnly || kind === 'sp' || (raw.every(([, n]) => n <= MAX_SP_PER_STAT) && raw.reduce((a, [, n]) => a + n, 0) <= MAX_SP_TOTAL);
  const sp = zero();
  for (const [key, n] of raw) sp[key] = points ? Math.min(MAX_SP_PER_STAT, n) : evToSp(n);
  return sp;
}

export interface ParseOptions {
  /**
   * Treat every stat line as Pokémon Champions stat points (raw value, capped at 32). When true,
   * an "EVs:" line is read exactly like an "SPs:" line and the old-generation EV→stat-point
   * conversion is skipped. The app's team-builder and damage-calculator imports use this; leave
   * false (the default) when ingesting pastes written in old-generation EV notation.
   */
  championsOnly?: boolean;
}

export function parsePaste(text: string, options: ParseOptions = {}): PasteSet[] {
  const { championsOnly = false } = options;
  const sets: PasteSet[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    const set: PasteSet = {
      ...parseHeader(lines[0]!),
      ability: null,
      nature: null,
      sp: zero(),
      moves: [],
    };
    if (!set.species) continue;
    for (const line of lines.slice(1)) {
      let m: RegExpExecArray | null;
      if ((m = /^Ability:\s*(.+)$/i.exec(line))) set.ability = m[1]!.trim();
      else if ((m = /^EVs:\s*(.+)$/i.exec(line))) set.sp = parseStats(m[1]!, 'ev', championsOnly);
      else if ((m = /^SPs?:\s*(.+)$/i.exec(line))) set.sp = parseStats(m[1]!, 'sp', championsOnly);
      else if ((m = /^([A-Za-z]+)\s+Nature$/i.exec(line)))
        set.nature = m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
      else if ((m = /^[-~]\s*(.+)$/.exec(line))) {
        if (set.moves.length < 4) set.moves.push(m[1]!.replace(/\s*\[.*\]$/, '').trim());
      }
      // Level, IVs, Tera Type, Shiny, Gender, Happiness: ignored.
    }
    sets.push(set);
  }
  return sets.slice(0, 6);
}

export function formatPaste(sets: PasteSet[]): string {
  return sets
    .map((s) => {
      const name = s.nickname ? `${s.nickname} (${s.species})` : s.species;
      const lines = [s.item ? `${name} @ ${s.item}` : name];
      if (s.ability) lines.push(`Ability: ${s.ability}`);
      lines.push('Level: 50');
      const sps = (Object.keys(STAT_LABELS) as StatKey[])
        .filter((k) => s.sp[k] > 0)
        .map((k) => `${Math.min(MAX_SP_PER_STAT, s.sp[k])} ${STAT_LABELS[k]}`);
      if (sps.length) lines.push(`SPs: ${sps.join(' / ')}`);
      if (s.nature) lines.push(`${s.nature} Nature`);
      for (const m of s.moves.filter(Boolean)) lines.push(`- ${m}`);
      return lines.join('\n');
    })
    .join('\n\n');
}

/** Showdown-style name: "Raichu-Mega-Y", "Arcanine-Hisui". */
export const monName = (p: Pick<PokemonRef, 'name' | 'form'>) =>
  p.form ? `${p.name}-${p.form}` : p.name;

/**
 * A Pokémon's name for people to read: a Mega reads "Mega Raichu Y" / "Mega Venusaur" (forms "Mega",
 * "Mega-X", "Mega-Y", "Mega-Z"); other forms as monName ("Arcanine-Hisui"). monName stays the Showdown /
 * paste spelling ("Raichu-Mega-Y"), which pastes and the simulator need.
 */
export const displayName = (p: Pick<PokemonRef, 'name' | 'form'>) => {
  const m = p.form ? /^Mega(?:-([A-Z]))?$/.exec(p.form) : null;
  return m ? `Mega ${p.name}${m[1] ? ` ${m[1]}` : ''}` : monName(p);
};

const byName = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || a.localeCompare(b);

/**
 * The team-order rule (server teamOrder.ts): Pokémon in alphabetical order (empty slots last) and
 * each Pokémon's moves in alphabetical order (blank move boxes last), so the same team always reads
 * the same whatever order it was entered in. Returns new slots; the input is left as it is.
 */
export function sortTeamSlots(slots: TeamSlot[]): TeamSlot[] {
  return slots
    .map((s, i) => ({ s, i }))
    .sort((a, b) =>
      a.s.species && b.s.species ? byName(a.s.species, b.s.species) || a.i - b.i : Number(!a.s.species) - Number(!b.s.species) || a.i - b.i,
    )
    .map(({ s }) => {
      const named = s.moves.filter((m) => m.trim()).sort(byName);
      return { ...s, moves: [...named, ...s.moves.filter((m) => !m.trim())] };
    });
}

export const emptySlot = (): TeamSlot => ({
  species: null,
  nickname: null,
  item: null,
  ability: null,
  nature: null,
  sp: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
  moves: ['', '', '', ''],
});

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Name lookups against the dex (case/punctuation-insensitive), for paste import. */
export function resolver(dex: Pick<DexIndex, 'pokemon' | 'items' | 'moves' | 'abilities'>) {
  const mons = new Map(dex.pokemon.map((p) => [norm(monName(p)), p]));
  const names = (list: { name: string }[]) => new Map(list.map((x) => [norm(x.name), x.name]));
  const items = names(dex.items);
  const moves = names(dex.moves);
  const abilities = names(dex.abilities);
  const natures = new Map(Object.keys(NATURES).map((n) => [norm(n), n]));
  return {
    /** Base-form slug for a species name; a Mega name resolves to its base form. */
    species(name: string) {
      const hit = mons.get(norm(name));
      if (hit && !hit.isMega) return hit;
      const base = name.replace(/-Mega(-[XYZ])?$/i, '');
      return [...mons.values()].find((p) => !p.isMega && norm(monName(p)) === norm(base));
    },
    item: (n: string | null) => (n ? (items.get(norm(n)) ?? null) : null),
    move: (n: string) => moves.get(norm(n)) ?? null,
    ability: (n: string | null) => (n ? (abilities.get(norm(n)) ?? null) : null),
    nature: (n: string | null) => (n ? (natures.get(norm(n)) ?? null) : null),
  };
}

/** Paste sets → slots; names that match nothing are kept and reported. */
export function slotsFromPaste(
  sets: PasteSet[],
  dex: Pick<DexIndex, 'pokemon' | 'items' | 'moves' | 'abilities'>,
): { slots: TeamSlot[]; unknown: string[] } {
  const r = resolver(dex);
  const unknown: string[] = [];
  const keep = (resolved: string | null, raw: string | null, what: string) => {
    if (raw && !resolved) unknown.push(`${what} “${raw}”`);
    return resolved ?? raw;
  };
  const slots = sets.map((s): TeamSlot => {
    const mon = r.species(s.species);
    if (!mon) unknown.push(`Pokémon “${s.species}”`);
    const moves = s.moves.map((m) => keep(r.move(m), m, 'move')!);
    return {
      species: mon?.slug ?? null,
      nickname: s.nickname,
      item: keep(r.item(s.item), s.item, 'item'),
      ability: keep(r.ability(s.ability), s.ability, 'ability'),
      nature: keep(r.nature(s.nature), s.nature, 'nature'),
      sp: s.sp,
      moves: [...moves, '', '', '', ''].slice(0, 4),
    };
  });
  while (slots.length < 6) slots.push(emptySlot());
  return { slots, unknown };
}
