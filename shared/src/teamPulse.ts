import type { PokemonRef } from './types';

/**
 * A team's standing in the meta at one moment (POST /api/formats/:id/team-pulse): its expected win chance against
 * the field (the matchup spread), each field lineup's matchup, its answers to the top threats and its Team rating,
 * stamped with the data it was read from. Two pulses compared (`pulseDiff`) say what changed: the meta moving under
 * a saved team (Dashboard alerts), or one version of a team against another (team versions).
 */
export interface TeamPulse {
  /** The data and mechanics it was read from: a new stamp means new results or a balance change. */
  stamp: string;
  at: string;
  rating: number | null;
  expected: number;
  field: { key: string; pokemon: (PokemonRef | null)[]; win: number; share: number }[];
  threats: { pokemon: PokemonRef; usage: number; answers: number }[];
}

export type PulseAlertKind = 'expected' | 'rating' | 'new-opponent' | 'opponent-rising' | 'opponent' | 'threat-rising' | 'new-threat' | 'answers';
export interface PulseAlert {
  kind: PulseAlertKind;
  /** bad: worse for the team; good: better; info: neither. Bad ones come first. */
  tone: 'bad' | 'good' | 'info';
  text: string;
  pokemon: PokemonRef[];
}

const PP = (x: number) => `${(x * 100).toFixed(1)}%`;
const name = (p: PokemonRef) => (p.form ? `${p.name}-${p.form}` : p.name);
const lineup = (ps: (PokemonRef | null)[]) => ps.filter((p): p is PokemonRef => !!p);
const lineupText = (ps: (PokemonRef | null)[]) => lineup(ps).map(name).join(' / ');

/** Changes too small to mention. */
export const PULSE_MIN = { expected: 0.003, rating: 1, share: 0.005, usage: 0.02, win: 0.005 };

/**
 * What changed from `prev` to `cur`, worst first. With the same team it's the meta moving (new lineups, rising
 * threats, a lower expected win chance); with the same data it's the team changing (answers gained or lost, the
 * matchups that moved).
 */
export function pulseDiff(prev: TeamPulse, cur: TeamPulse): PulseAlert[] {
  const out: PulseAlert[] = [];
  const dE = cur.expected - prev.expected;
  if (Math.abs(dE) >= PULSE_MIN.expected)
    out.push({ kind: 'expected', tone: dE < 0 ? 'bad' : 'good', text: `Expected win chance against the field ${dE < 0 ? 'fell' : 'rose'} ${PP(prev.expected)} → ${PP(cur.expected)}`, pokemon: [] });
  if (prev.rating != null && cur.rating != null && Math.abs(cur.rating - prev.rating) >= PULSE_MIN.rating)
    out.push({ kind: 'rating', tone: cur.rating < prev.rating ? 'bad' : 'good', text: `Team rating ${prev.rating.toFixed(1)} → ${cur.rating.toFixed(1)}`, pokemon: [] });

  const before = new Map(prev.field.map((r) => [r.key, r]));
  for (const r of cur.field) {
    const was = before.get(r.key);
    const weak = r.win < cur.expected - PULSE_MIN.win;
    if (!was) {
      if (weak) out.push({ kind: 'new-opponent', tone: 'bad', text: `${lineupText(r.pokemon)} is now among the most played (${PP(r.share)} of sheets): you're ${PP(r.win)} into it`, pokemon: lineup(r.pokemon) });
      continue;
    }
    if (weak && r.share - was.share >= PULSE_MIN.share)
      out.push({ kind: 'opponent-rising', tone: 'bad', text: `${lineupText(r.pokemon)} is rising (${PP(was.share)} → ${PP(r.share)} of sheets): you're ${PP(r.win)} into it`, pokemon: lineup(r.pokemon) });
    else if (Math.abs(r.win - was.win) >= PULSE_MIN.win * 2)
      out.push({ kind: 'opponent', tone: r.win < was.win ? 'bad' : 'good', text: `Into ${lineupText(r.pokemon)}: ${PP(was.win)} → ${PP(r.win)}`, pokemon: lineup(r.pokemon) });
  }

  const threatsBefore = new Map(prev.threats.map((t) => [t.pokemon.slug, t]));
  for (const t of cur.threats) {
    const was = threatsBefore.get(t.pokemon.slug);
    if (!was) {
      if (t.answers <= 1) out.push({ kind: 'new-threat', tone: 'bad', text: `${name(t.pokemon)} entered the top threats (${PP(t.usage)} usage) and you have ${t.answers ? 'one answer' : 'no answer'} to it`, pokemon: [t.pokemon] });
      continue;
    }
    if (t.answers < was.answers)
      out.push({ kind: 'answers', tone: 'bad', text: `Answers to ${name(t.pokemon)}: ${was.answers} → ${t.answers}`, pokemon: [t.pokemon] });
    else if (t.answers > was.answers)
      out.push({ kind: 'answers', tone: 'good', text: `Answers to ${name(t.pokemon)}: ${was.answers} → ${t.answers}`, pokemon: [t.pokemon] });
    else if (t.answers <= 1 && t.usage - was.usage >= PULSE_MIN.usage)
      out.push({ kind: 'threat-rising', tone: 'bad', text: `${name(t.pokemon)} is rising (${PP(was.usage)} → ${PP(t.usage)} usage) and you have ${t.answers ? 'one answer' : 'no answer'} to it`, pokemon: [t.pokemon] });
  }
  const order = { bad: 0, good: 1, info: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
