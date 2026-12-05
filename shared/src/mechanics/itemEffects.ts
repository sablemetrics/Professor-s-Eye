/**
 * How held items change a Pokémon's value, honestly: single-use items count once, and chance-based
 * items aren't treated as reliable.
 *
 *  - **Single-use damage items** (type-resist berries, Focus Sash) protect against one hit. The damage
 *    library treats a resist berry as if it halved every hit when counting hits to KO, and ignores
 *    Focus Sash entirely. `singleUseKo` recounts hits-to-KO exactly with the item spent on the first
 *    hit, so the analysis (answers, counters, the Match Up Rating) neither overrates berries nor
 *    underrates a Sash.
 *  - **Chance-based items** (Quick Claw, Focus Band, King's Rock, Bright Powder) do nothing most of the
 *    time. Their teams' good results are partly luck, so their strength counts only
 *    CHANCE_ITEM_CONSISTENCY of their measured edge *above* the format average (below-average
 *    results count in full).
 */

/** Berries that halve one super-effective hit of their type (Chilan: one Normal hit). */
export const RESIST_BERRIES = new Set([
  'Occa Berry', 'Passho Berry', 'Wacan Berry', 'Rindo Berry', 'Yache Berry', 'Chople Berry',
  'Kebia Berry', 'Shuca Berry', 'Coba Berry', 'Payapa Berry', 'Tanga Berry', 'Charti Berry',
  'Kasib Berry', 'Haban Berry', 'Colbur Berry', 'Babiri Berry', 'Roseli Berry', 'Chilan Berry',
]);

/** Items whose effect triggers at random, by slug, with the trigger chance. */
export const CHANCE_ITEMS: Record<string, number> = {
  'quick-claw': 0.2,
  'focus-band': 0.1,
  'kings-rock': 0.1,
  'razor-fang': 0.1,
  'bright-powder': 0.1,
  'lax-incense': 0.1,
};

/**
 * Share of a chance-based item's above-average win-rate / top-cut edge that counts toward its strength.
 * ponytail: one flat factor for all random items; upgrade path: scale by trigger chance once there's
 * enough data to tell luck from effect per item.
 */
export const CHANCE_ITEM_CONSISTENCY = 0.5;

/** The strength consistency factor for an item slug (1 = reliable). */
export const itemConsistency = (slug: string | null | undefined): number =>
  slug && slug in CHANCE_ITEMS ? CHANCE_ITEM_CONSISTENCY : 1;

const MAX_HITS = 4;

/** Damage-sum distribution (value → count) of `n` independent hits from roll lists. */
function convolve(dist: Map<number, number>, rolls: number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const [sum, c] of dist) for (const r of rolls) out.set(sum + r, (out.get(sum + r) ?? 0) + c);
  return out;
}

export interface SingleUseKo {
  hits: number;
  chance: number | null;
  text: string;
}

/**
 * Hits-to-KO when the first hit is different from the rest (a single-use item spent on it): the
 * first hit deals one of `first`, each later hit one of `rest`, all rolls equally likely. Returns the
 * fewest hits with any chance to KO (up to 4), its probability, and Showdown-style text
 * ("guaranteed 2HKO", "37.5% chance to OHKO"); `hits` 0 when no KO within 4 hits.
 */
export function singleUseKo(first: number[], rest: number[], hp: number, note: string): SingleUseKo {
  let dist = new Map<number, number>([[0, 1]]);
  for (let n = 1; n <= MAX_HITS; n++) {
    dist = convolve(dist, n === 1 ? first : rest);
    let ko = 0;
    let total = 0;
    for (const [sum, c] of dist) {
      total += c;
      if (sum >= hp) ko += c;
    }
    if (ko > 0) {
      const chance = ko / total;
      const label = n === 1 ? 'OHKO' : `${n}HKO`;
      return {
        hits: n,
        chance,
        text: `${chance >= 1 ? 'guaranteed' : `${Math.round(chance * 1000) / 10}% chance to`} ${label} ${note}`,
      };
    }
  }
  return { hits: 0, chance: null, text: '' };
}
