/**
 * Who a move's `target` reaches in Doubles, read once for every tool (the move page's picture, the move tags' spread
 * tag and Speed-drop reach, the Utility part's exposure, What Wins' traits, the ally-hit check). The data mixes three
 * vocabularies: the sheet names ("All Adjacent Foes"), other sheet names ("All opponents", "Opponent's Side") and
 * PokeAPI's ("all-other-pokemon"). An attack filed under a side or ally target is read as hitting foes.
 */
export type TargetKind =
  | 'one-foe' | 'random-foe' | 'both-foes' | 'foes-and-ally' | 'everyone' | 'field' | 'foe-side' | 'your-side' | 'ally' | 'self' | 'self-or-ally';

const norm = (t: string | null | undefined) => (t ?? '').toLowerCase().replace(/é/g, 'e').replace(/[^a-z]+/g, ' ').trim();

export function targetKind(target: string | null | undefined, category: string): TargetKind | null {
  const t = norm(target);
  const damaging = category !== 'status';
  if (t === 'selected target' || t === 'selected pokemon' || t === 'previous opponent' || t === 'special') return 'one-foe';
  if (t === 'random target' || t === 'random opponent') return 'random-foe';
  if (t === 'all adjacent foes' || t === 'all adjacent opponents' || t === 'all opponents') return 'both-foes';
  if (t === 'opponent s side' || t === 'enemy side' || t === 'opponents field') return damaging ? 'both-foes' : 'foe-side';
  if (t === 'all adjacent pokemon' || t === 'all other pokemon') return 'foes-and-ally';
  if (t === 'all' || t === 'all pokemon') return 'everyone';
  if (t === 'field' || t === 'entire field') return 'field';
  // "Ally" is the user's side in this data (Tailwind, screens); an attack listed with it (Psyshield Bash) hits one foe.
  if (t === 'ally' || t === 'users field') return damaging ? 'one-foe' : 'your-side';
  if (t === 'team' || t === 'allies' || t === 'user and allies') return 'your-side';
  if (t === 'adjacent ally' || t === 'all allies') return 'ally';
  if (t === 'self' || t === 'user') return 'self';
  if (t === 'self or ally' || t === 'user or ally') return 'self-or-ally';
  return null;
}

/** An attack that hits both foes (75% each): Heat Wave, Earthquake, Matcha Gotcha, Burning Jealousy. */
export const hitsBothFoes = (target: string | null | undefined, category: string): boolean => {
  const k = targetKind(target, category);
  return category !== 'status' && (k === 'both-foes' || k === 'foes-and-ally' || k === 'everyone');
};

/** An attack that hits the user's own ally too (Earthquake, Surf, Discharge). */
export const hitsOwnAlly = (target: string | null | undefined, category: string): boolean => {
  const k = targetKind(target, category);
  return category !== 'status' && (k === 'foes-and-ally' || k === 'everyone');
};

/** Aimed at a foe (or foes), so a foe's Protect could stop it. */
export const aimedAtFoes = (target: string | null | undefined, category: string): boolean => {
  const k = targetKind(target, category);
  return k === 'one-foe' || k === 'random-foe' || k === 'both-foes' || k === 'foes-and-ally' || k === 'everyone';
};
