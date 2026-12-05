/**
 * Championship Series (VGC) age divisions.
 *
 * A competitor's division is set at the start of the tournament season from their
 * year of birth and doesn't change during the season. 2027 season: Junior born
 * 2015 or later, Senior 2011–2014, Masters 2010 or earlier. Each new season shifts
 * every boundary +1 year (2028: Junior 2016+, Senior 2012–2015, Masters 2011 or
 * earlier), and so on.
 */

/**
 * The season active on a date. Seasons flip around September: the 2026 season ended
 * with the August 2026 World Championships and the 2027 season began with the
 * September 2026 regionals.
 */
export const seasonYear = (d: Date) =>
  d.getMonth() >= 8 ? d.getFullYear() + 1 : d.getFullYear();

/**
 * Age division for a birth year in a season: 'Junior', 'Senior' or 'Masters'.
 * Null when the birth year isn't a plausible year.
 */
export const ageDivision = (
  birthYear: number,
  season: number = seasonYear(new Date()),
): string | null => {
  const y = Math.trunc(birthYear);
  if (!Number.isInteger(y) || y < 1000) return null;
  if (y >= season - 12) return 'Junior';
  if (y >= season - 16) return 'Senior';
  return 'Masters';
};
