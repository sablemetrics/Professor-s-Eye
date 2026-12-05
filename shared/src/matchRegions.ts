import type { MatchRegion } from './types';

export const MATCH_REGIONS: readonly Exclude<MatchRegion, 'all'>[] = ['North America', 'Latin America', 'Europe', 'Oceania', 'Asia'];

/** Country code (ISO, any case) → its rating region, as official events group players. Others (and unknown): null. */
const BY_COUNTRY: Record<string, Exclude<MatchRegion, 'all'>> = {};
const add = (region: Exclude<MatchRegion, 'all'>, codes: string) => codes.split(' ').forEach((c) => (BY_COUNTRY[c] = region));
add('North America', 'us ca pr');
add('Latin America', 'mx br ar cl co pe ec uy py bo ve cr pa gt sv hn ni do cu jm tt gy sr');
add('Europe', 'gb uk ie fr de it es pt nl be lu ch at dk se no fi is pl cz sk hu ro bg gr hr si rs ba me mk al ee lv lt ua by md tr cy mt il ae sa qa kw bh om za eg ma');
add('Oceania', 'au nz');
add('Asia', 'jp kr tw hk mo cn sg my id th ph vn in');

export function regionOfCountry(code: string | null | undefined): Exclude<MatchRegion, 'all'> | null {
  return (code && BY_COUNTRY[code.toLowerCase()]) || null;
}

/** An event's region label as stored ("Europe", "North America"…), when it is one of the rating regions. */
export function regionOfEvent(region: string | null | undefined): Exclude<MatchRegion, 'all'> | null {
  return (MATCH_REGIONS as readonly string[]).includes(region ?? '') ? (region as Exclude<MatchRegion, 'all'>) : null;
}
