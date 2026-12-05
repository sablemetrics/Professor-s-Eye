/**
 * Official VGC team list (the printable "Pokémon Video Game Team List" form).
 *
 * The server fills a copy of the official PDF (imported by URL, or the bundled current
 * version) with the team and player data. These are the shared types plus the pure
 * helpers both the web UI and the server use to map our data onto the form.
 */

/** The official form's "Age Division" checkboxes (plural, as printed on the form). */
export type FormDivision = 'Juniors' | 'Seniors' | 'Masters';
export const FORM_DIVISIONS: FormDivision[] = ['Juniors', 'Seniors', 'Masters'];

/**
 * The final stats printed in the staff page's stat column (HP/Atk/Def/Sp.Atk/Sp.Def/Speed) so
 * tournament staff can see the Pokémon's profile: the base form's stats (a Mega slot uses its
 * base form, not the Mega's) with the slot's stat points (EVs) and nature applied at level 50.
 * Held items are not applied.
 */
export interface TeamListStats {
  hp: string | number | null;
  atk: string | number | null;
  def: string | number | null;
  spa: string | number | null;
  spd: string | number | null;
  spe: string | number | null;
}

/** One row of the team list, in battle order ("exactly as they appear in the Battle Team"). */
export interface TeamListPokemon {
  /** Name as it appears in the battle team (nickname, or species if none). */
  name: string;
  /** The nature's name (e.g. "Adamant") as printed in the form's "Stat Alignment" cell; null = left blank. */
  statAlignment: string | null;
  ability: string | null;
  item: string | null;
  /** Up to four moves, in order. */
  moves: string[];
  /** The final stats (EVs + nature applied, level 50, no held items) for the staff page's stat column (never printed on the opponents page); null to leave the blank. */
  stats: TeamListStats | null;
}

/** Everything the generator needs to fill the form (player block + up to six Pokémon). */
export interface TeamListInput {
  playerName: string;
  /** Which Age Division box gets checked; null = none checked. */
  division: FormDivision | null;
  /** "Trainer Name in Game" on the form. */
  trainerName: string | null;
  /** "Player ID" on the form (the in-game trainer ID). */
  playerId: string | null;
  /** "Battle Team Number / Name" on the form. */
  playerTeam: string | null;
  /** Date of birth, 'YYYY-MM-DD' (printed month / day / year); null = left blank. */
  dateOfBirth: string | null;
  switchProfile: string | null;
  supportId: string | null;
  pokemon: TeamListPokemon[];
}

/** One imported official-form PDF (see POST /api/team-list/template). */
export interface TeamListTemplateInfo {
  id: number;
  name: string;
  sourceUrl: string | null;
  createdAt: string;
  isCurrent: boolean;
}

/** The current official team-list PDF (paste a new URL when a new version is released). */
export const OFFICIAL_TEAM_LIST_URL =
  'https://www.pokemon.com/static-assets/content-assets/cms2/pdf/play-pokemon/rules/play-pokemon-vg-team-list.pdf';

/**
 * Map a saved player profile's division ("Junior"/"Senior"/"Masters", or a free-text
 * legacy value) to the form's Age Division checkbox; null when it can't be inferred and
 * the user should pick one.
 */
export function formDivision(saved: string | null | undefined): FormDivision | null {
  const s = (saved ?? '').trim().toLowerCase();
  if (/junior/.test(s)) return 'Juniors';
  if (/senior/.test(s)) return 'Seniors';
  if (/master/.test(s)) return 'Masters';
  return null;
}

/** 'YYYY-MM-DD' → ['MM', 'DD', 'YYYY'] for the form's three date blanks; null if unparseable. */
export function dobParts(dob: string | null | undefined): [string, string, string] | null {
  const m = typeof dob === 'string' ? dob.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!m) return null;
  return [m[2]!, m[3]!, m[1]!];
}

/**
 * The ability the team sheet prints for a slot: always the **base form's** ability.
 *
 * A Mega Evolution's own ability (e.g. Golisopod-M's Tough Claws) never goes on the sheet —
 * the base form's ability does (Golisopod → Emergency Exit). The slot may still hold the Mega's
 * ability (older saved teams stored it that way); in that case fall back to the base form's
 * primary ability. Empty / `undefined` ability lists mean "no data available" → the stored
 * value is returned as-is (so a custom ability is never dropped).
 */
export function printedAbility(
  slotAbility: string | null | undefined,
  baseAbilities: readonly (string | null | undefined)[],
  megaAbilities: readonly (string | null | undefined)[],
): string | null {
  const isName = (a: string | null | undefined): a is string => !!a && a.trim() !== '';
  const base = baseAbilities.filter(isName);
  const mega = megaAbilities.filter(isName);
  const a = (slotAbility ?? '').trim() || null;
  if (!a) return base[0] ?? null; // none stored → the base form's primary ability
  if (base.includes(a)) return a; // already a base-form ability → keep it
  if (mega.includes(a)) return base[0] ?? a; // stored the Mega ability → use the base form's
  return a; // custom / other ability → keep it
}

/**
 * The file name for a generated team sheet, following the naming convention
 * **DAYMONTHYEAR-TRAINERNAME-TEAMNAME.pdf** (e.g. "02112026-oliviapika-team-7.pdf").
 *
 * Names are slugified to filesystem-safe characters (lowercase, hyphen-separated); a
 * missing trainer or team name falls back to a neutral placeholder so the name is always
 * well-formed. The date is the generation date (local time), zero-padded day then month
 * then the four-digit year.
 */
export function teamSheetFileName(opts: {
  date?: Date;
  trainerName?: string | null;
  teamName?: string | null;
}): string {
  const d = opts.date ?? new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  const slug = (v: string | null | undefined): string =>
    (v ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const trainer = slug(opts.trainerName) || 'trainer';
  const team = slug(opts.teamName) || 'team';
  return `${dd}${mm}${yyyy}-${trainer}-${team}.pdf`;
}
