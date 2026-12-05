import { natureLabel } from '@sablemetrics/shared';
import { gameName } from './gameNames';
import { currentLang } from './languages';
import { tr } from './i18n';
/** 0.532 → "53.2%". */
export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;

/** Percentage-point change with a sign: 0.265 → "+26.5 pp", −0.189 → "−18.9 pp". */
export const pp = (delta: number, digits = 1) =>
  `${delta >= 0 ? '+' : '−'}${Math.abs(delta * 100).toFixed(digits)} pp`;

export const int = (n: number) => n.toLocaleString();
/** A count with its noun: count(1, 'team') → "1 team", count(1234, 'team') → "1,234 teams". */
export const count = (n: number, one: string, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
/** A score or rating to one decimal (scores aren't capped at 100 or rounded, so close ones stay apart). */
export const rating = (n: number) => n.toFixed(1);
/** 1 → "1st", 2 → "2nd", 11 → "11th", 23 → "23rd". */
export const ordinal = (n: number) => {
  const v = n % 100;
  return `${n}${v >= 11 && v <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
};

// Dates in the page language (English: the viewer's own locale, as before), one formatter per language.
const formatters = new Map<string, { date: Intl.DateTimeFormat; dateTime: Intl.DateTimeFormat }>();
function formats() {
  const lang = currentLang();
  let f = formatters.get(lang);
  if (!f) {
    const locale = lang === 'en' ? undefined : lang;
    f = {
      date: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
      dateTime: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    };
    formatters.set(lang, f);
  }
  return f;
}
/** "2026-10-10" → "Oct 10, 2026" (dates are calendar days, so format in UTC). A full timestamp
 * ("2026-11-04T03:00:00Z") is a moment: its day where the viewer is. */
export const date = (d: string | null) =>
  !d ? '—' : d.length > 10 ? formats().date.format(new Date(Date.parse(d) - new Date(d).getTimezoneOffset() * 60_000)) : formats().date.format(new Date(`${d}T00:00:00Z`));
/** "2026-11-04T03:00:00Z" → "Nov 3, 2026, 7:00 PM" in the viewer's time zone. */
export const dateTime = (d: string | null) => (d ? formats().dateTime.format(new Date(d)) : '—');

/**
 * Append the event's year to its name so same-named events across years are tellable apart
 * (e.g. "Indianapolis Regional" → "Indianapolis Regional (2026)"). No-op when the name already
 * carries that year or the event has no date.
 */
export const eventYear = (name: string, d: string | null | undefined): string => {
  if (!d) return name;
  const year = d.slice(0, 4);
  if (!/^\d{4}$/.test(year)) return name;
  if (new RegExp(`(^|[^\\d])${year}([^\\d]|$)`).test(name)) return name;
  return `${name} (${year})`;
};

// Pokémon names on the page read "Mega Raichu Y", in the page language (lib/gameNames.ts); speciesName keeps the
// Showdown spelling ("Raichu-Mega-Y") for pastes, the calculator's species fields and anything matched against Showdown.
export { pokemonName as monName } from './gameNames';
export { monName as speciesName } from '@sablemetrics/shared';

/** A nature with what it does: "Modest (+SpA −Atk)" (shared natureLabel); a neutral one is just its name; none is "—". */
export const natureText = (nature: string | null | undefined): string =>
  nature ? natureLabel(nature).replace(nature, gameName('nature', nature)) : '—';

/**
 * A move's power, accuracy, PP or category as pages show it: "Unknown" when the source doesn't know it yet (migration
 * 049), which is never the same as "—" (no fixed power, never misses) or a guessed value.
 */
export function moveFact(
  m: { unknown?: string[]; category: string; power: number | null; accuracy: number | null; pp: number | null },
  fact: 'power' | 'accuracy' | 'pp' | 'category',
): string {
  if (m.unknown?.includes(fact) || (fact === 'power' && m.unknown?.includes('category'))) return tr('Unknown');
  if (fact === 'category') return tr(m.category === 'physical' ? 'Physical' : m.category === 'special' ? 'Special' : 'Status');
  if (fact === 'power') return m.category === 'status' ? tr('Status') : String(m.power ?? '—');
  if (fact === 'accuracy') return m.accuracy == null ? '—' : `${m.accuracy}%`;
  return String(m.pp ?? '—');
}

/** An ability's or item's effect, or "Not known yet" when the source doesn't have it yet. */
export const effectText = (x: { unknown?: string[]; effect: string | null }, local?: string | null): string | null =>
  x.unknown?.includes('effect') && !x.effect ? tr('Effect not known yet.') : (local ?? x.effect);
