import type { StatTable, TeamSlot } from './types';
import { natureLabel } from './mechanics/natures';

/** Saved versions kept per team (the oldest go first). */
export const TEAM_VERSIONS = 30;

/** One slot's change between two versions of a team, in words ("Leftovers → Sitrus Berry"). */
export interface SlotChange {
  /** The Pokémon (slug) before and after; equal unless it was replaced. */
  from: string | null;
  to: string | null;
  changes: string[];
}

const STATS: [keyof StatTable, string][] = [['hp', 'HP'], ['atk', 'Atk'], ['def', 'Def'], ['spa', 'SpA'], ['spd', 'SpD'], ['spe', 'Spe']];
const spText = (sp: StatTable) => STATS.filter(([k]) => (sp[k] ?? 0) > 0).map(([k, l]) => `${sp[k]} ${l}`).join(' / ') || 'none';
const norm = (x: string | null | undefined) => (x ?? '').trim().toLowerCase();

/**
 * What changed from team `a` to team `b`. Slots are matched by Pokémon first (a team's order doesn't matter), then
 * the rest pair up in order as replacements. Equal teams give [].
 */
export function teamDiff(a: TeamSlot[], b: TeamSlot[]): SlotChange[] {
  const left = a.filter((s) => s.species);
  const right = b.filter((s) => s.species);
  const pairs: [TeamSlot | null, TeamSlot | null][] = [];
  const used = new Set<number>();
  const rest: TeamSlot[] = [];
  for (const x of left) {
    const j = right.findIndex((y, k) => !used.has(k) && y.species === x.species);
    if (j >= 0) {
      used.add(j);
      pairs.push([x, right[j]!]);
    } else rest.push(x);
  }
  const added = right.filter((_, k) => !used.has(k));
  for (let i = 0; i < Math.max(rest.length, added.length); i++) pairs.push([rest[i] ?? null, added[i] ?? null]);

  const out: SlotChange[] = [];
  for (const [x, y] of pairs) {
    const changes: string[] = [];
    if (!x || !y) {
      out.push({ from: x?.species ?? null, to: y?.species ?? null, changes: [x ? 'removed' : 'added'] });
      continue;
    }
    if (x.species !== y.species) changes.push('replaced');
    if (norm(x.item) !== norm(y.item)) changes.push(`${x.item || 'no item'} → ${y.item || 'no item'}`);
    if (norm(x.ability) !== norm(y.ability)) changes.push(`${x.ability || 'no ability'} → ${y.ability || 'no ability'}`);
    if (norm(x.nature) !== norm(y.nature)) changes.push(`${x.nature ? natureLabel(x.nature) : 'no nature'} → ${y.nature ? natureLabel(y.nature) : 'no nature'}`);
    if (spText(x.sp) !== spText(y.sp)) changes.push(`${spText(x.sp)} → ${spText(y.sp)}`);
    const mx = x.moves.filter((m) => m.trim());
    const my = y.moves.filter((m) => m.trim());
    const gone = mx.filter((m) => !my.some((n) => norm(n) === norm(m)));
    const come = my.filter((m) => !mx.some((n) => norm(n) === norm(m)));
    if (gone.length || come.length) changes.push(`${gone.join(', ') || 'nothing'} → ${come.join(', ') || 'nothing'}`);
    if (changes.length) out.push({ from: x.species, to: y.species, changes });
  }
  return out;
}

/** Whether two teams are the same team (order aside). */
export const sameTeam = (a: TeamSlot[], b: TeamSlot[]) => teamDiff(a, b).length === 0;
