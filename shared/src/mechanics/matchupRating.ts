import type { CalcOutput } from './damage';

/**
 * The "Match Up Rating" — a 0–100 head-to-head rating of which side has the advantage and by
 * how much. 50 is even; above 50 favors the first side (the attacker, or the Team-1 Pokémon),
 * below 50 the second. The margin (`|rating - 50|`) is the "by how much".
 *
 * Pure and deterministic: it only reads the damage engine's `CalcOutput` rows, so the web UI
 * (which already asks the server for them) and the tests share the exact same logic. No data,
 * no clock, no external calls — the app's "local algorithms only" rule.
 *
 * How a side's threat is scored (`threatScore`), best move wins:
 *   - guaranteed OHKO            → 1.00
 *   - chance KO (some rolls KO)  → 0.50 + 0.50 × chance   (0.50 … 1.00)
 *   - deterministic 2HKO         → 0.62
 *   - deterministic 3HKO+        → 0.55
 *   - no KO                      → 0.05 + 0.55 × (avg % / 100)   (0.05 … < 0.60)
 *
 * KO-ability ranks above raw damage (a KO is worth more than chip damage), and any KO outranks a
 * non-KO. This mirrors the counters' "who checks it" ranking, so the rating agrees with the rest
 * of the analysis. When both sides are KO-capable (≥ 0.5) the faster side gets a small nudge — in
 * a mirror where both can KO, speed usually decides the battle.
 */

/** One side of a head-to-head: how threatening its moves are against the other, plus its best move. */
export interface ThreatSide {
  /** 0..1 "how threatening" — the best move's threat score (see the module comment). */
  score: number;
  /** The side's attacker effective Speed (engine value; for the speed tiebreak). */
  speed: number;
  /** The single most threatening move, or null when no damaging move landed. */
  bestMove: BestMove | null;
}

/** Summary of a side's best damaging move. */
export interface BestMove {
  name: string;
  minPercent: number;
  maxPercent: number;
  /** The engine's KO label, e.g. "OHKO", "2HKO", "no KO". */
  ko: string;
}

/**
 * A Pokémon-vs-Pokémon Match Up Rating. `rating` is 0–100 with `a` as the reference side (the
 * caller's Team-1 Pokémon); >50 favors `a`, <50 favors `b`, 50 even. `margin` is the "by how
 * much". `twoSided` is false when one side had no damaging rows (the rating is still shown but is
 * one-sided and is excluded from the team rating).
 */
export interface PokemonMatchupRating {
  rating: number;
  leader: 'a' | 'b' | 'even';
  margin: number;
  aScore: number;
  bScore: number;
  aSpeed: number;
  bSpeed: number;
  aBestMove: BestMove | null;
  bBestMove: BestMove | null;
  twoSided: boolean;
  note: string;
}

/**
 * A team-vs-team Match Up Rating. `rating` is 0–100 with Team 1 as the reference side (>50 favors
 * Team 1). Built by averaging the fair (two-sided) pair ratings, so an even team still reads 50.
 */
export interface TeamMatchupRating {
  rating: number;
  leader: 'team1' | 'team2' | 'even';
  margin: number;
  /** Number of fair (two-sided) pairs averaged. */
  pairs: number;
  note: string;
}


/** A damaging, non-immune row that can actually hit. */
function hits(r: CalcOutput): boolean {
  return !r.heal && r.max > 0 && !r.immunity;
}

/**
 * How threatening one side's set of moves is against the other. Picks the single best move (by
 * `rowThreat`) and returns its threat score, the side's Speed, and the move summary. Returns a
 * zero side (score 0, no best move) when no move deals damage.
 */
export function threatScore(rows: readonly CalcOutput[]): ThreatSide {
  let best: ThreatSide = { score: 0, speed: 0, bestMove: null };
  let bestVal = -1;
  for (const r of rows) {
    if (!hits(r)) continue;
    const v = rowThreat(r);
    if (v > bestVal) {
      bestVal = v;
      best = {
        score: v,
        speed: r.attacker.stats.spe,
        bestMove: {
          name: r.move.name,
          minPercent: r.minPercent,
          maxPercent: r.maxPercent,
          ko: r.ko.text,
        },
      };
    }
  }
  return best;
}

/**
 * A head-to-head Pokémon Match Up Rating.
 *
 * @param a rows for `a`'s moves against `b` (a's threat to b).
 * @param b rows for `b`'s moves against `a` (b's threat to a).
 *
 * `rating` is 0–100 with `a` as the reference side: >50 favors `a`, <50 favors `b`, 50 even.
 */
export function pokemonMatchup(
  a: readonly CalcOutput[],
  b: readonly CalcOutput[],
): PokemonMatchupRating {
  const aSide = threatScore(a);
  const bSide = threatScore(b);

  // Base rating from the threat difference (each side 0..1 → edge -1..1 → rating 0..100).
  let rating = 50 + (aSide.score - bSide.score) * 50;

  // Speed tiebreak, only when both sides are genuinely threatening (both ≥ 0.5, i.e. KO-capable):
  // in that case who moves first usually decides, so the faster side gets a small edge.
  if (aSide.score >= 0.5 && bSide.score >= 0.5) {
    const speedEdge = (aSide.speed - bSide.speed) / Math.max(1, aSide.speed + bSide.speed);
    rating += speedEdge * 10;
  }

  // Not rounded or capped: 50 is even, and a lopsided matchup keeps its full margin.
  const leader: PokemonMatchupRating['leader'] = rating > 50 ? 'a' : rating < 50 ? 'b' : 'even';
  const margin = Math.abs(rating - 50);
  const twoSided = aSide.score > 0 && bSide.score > 0;

  let note: string;
  if (!twoSided) {
    note =
      aSide.score > 0
        ? 'One-sided — only A’s damage is calculated. Add B → A for a full head-to-head rating.'
        : 'One-sided — only B’s damage is calculated. Add A → B for a full head-to-head rating.';
  } else if (leader === 'even') {
    note = 'Even — the two trade back and forth.';
  } else {
    const lead = leader === 'a' ? aSide : bSide;
    const trail = leader === 'a' ? bSide : aSide;
    const who = leader === 'a' ? 'A' : 'B';
    note = lead.bestMove
      ? `${who} leads with ${lead.bestMove.name} (${lead.bestMove.ko}) vs ${
          trail.bestMove ? trail.bestMove.name : 'weaker damage'
        }.`
      : `${who} has the advantage.`;
  }

  return {
    rating,
    leader,
    margin,
    aScore: aSide.score,
    bScore: bSide.score,
    aSpeed: aSide.speed,
    bSpeed: bSide.speed,
    aBestMove: aSide.bestMove,
    bBestMove: bSide.bestMove,
    twoSided,
    note,
  };
}

/**
 * A team-vs-team Match Up Rating. Each pair must already be oriented with `a` = the Team-1 member
 * and `b` = the Team-2 member (so `rating > 50` consistently means "Team 1 favored"). Only fair
 * (two-sided) pairs count, so an even team still reads 50 and a one-sided entry never inflates it.
 */
export function teamMatchup(pairs: readonly PokemonMatchupRating[]): TeamMatchupRating {
  const fair = pairs.filter((p) => p.twoSided);
  if (fair.length === 0) {
    return {
      rating: 50,
      leader: 'even',
      margin: 0,
      pairs: 0,
      note: 'Add both ways (A → B and B → A) to rate the teams against each other.',
    };
  }
  // Average each pair's edge (rating - 50)/50 → -1..1, from Team 1's perspective.
  let sum = 0;
  for (const p of fair) sum += (p.rating - 50) / 50;
  const rating = 50 + (sum / fair.length) * 50; // not rounded or capped
  const leader: TeamMatchupRating['leader'] = rating > 50 ? 'team1' : rating < 50 ? 'team2' : 'even';
  const margin = Math.abs(rating - 50);
  const note =
    leader === 'even'
      ? `Even — the teams are matched across ${fair.length} head-to-head${fair.length > 1 ? 's' : ''}.`
      : `Team ${leader === 'team1' ? '1' : '2'} has the edge by ${margin.toFixed(1)} across ${fair.length} head-to-head${
          fair.length > 1 ? 's' : ''
        }.`;

  return { rating, leader, margin, pairs: fair.length, note };
}

/** Threat score (0..1) of a single move against the defender. */
function rowThreat(r: CalcOutput): number {
  if (!hits(r)) return 0;
  // Chance KO (some rolls OHKO): a chance KO also reports hits === 1, so check this first and
  // scale by the chance (0.5–1).
  if (r.ko.chance != null) return 0.5 + 0.5 * r.ko.chance;
  // Guaranteed OHKO (min ≥ max HP): full threat.
  if (r.ko.hits === 1) return 1;
  // Deterministic N-hit KO (max ≥ max HP): strong, just below a chance KO.
  if (r.ko.hits >= 2) return r.ko.hits === 2 ? 0.62 : 0.55;
  // No KO: pure damage, always below any KO so KOs rank higher.
  const avg = (Math.min(100, r.minPercent) + Math.min(100, r.maxPercent)) / 2;
  return 0.05 + 0.55 * (avg / 100);
}
