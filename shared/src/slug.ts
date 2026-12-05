/**
 * A name that stands for "not known yet" rather than naming anything: blank, "?", "???", "--", "TBA", "TBD", "Unknown",
 * or one with nothing to slug ("…"). Such a name never becomes a Pokémon, move, item or ability (Serebii's empty
 * ability link for Mega Tatsugiri was once saved as a nameless ability).
 */
export function isPlaceholderName(name: string | null | undefined): boolean {
  const s = (name ?? '').trim();
  return !slugify(s) || /^(\?+|-+|—+|tba|tbd|unknown|n\/?a|none)$/i.test(s);
}

/** The facts an entry doesn't know yet (its `unknown` column, a JSON array); [] for a bad or empty value. */
export function unknownFacts(json: unknown): string[] {
  try {
    const v = JSON.parse(String(json ?? '[]')) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Whether a Pokémon's stats and types are known, so analysis can use it (not a placeholder entry: migration 049). */
export const analysable = (p: { unknown?: string[] }): boolean => !p.unknown?.some((f) => f === 'stats' || f === 'types');

/** "Mega Charizard X" → "mega-charizard-x", "Farfetch’d" → "farfetchd", "Flabébé" → "flabebe". */
export function slugify(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’.:%]/g, '')
    .replace(/♀/g, '-f')
    .replace(/♂/g, '-m')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
