import { displayName, type GameNames, type PokemonRef } from '@sablemetrics/shared';

/**
 * The game's names in the page language (Pokémon, moves, abilities, items, natures, types: the shared database's
 * official names, GET /api/names/:lang), for every page to show in place of the English. One module-level table, set
 * by the app when the language changes (lib/gameNamesProvider.tsx, which also redraws the pages); English, or a name
 * the language doesn't have, shows the database's own name. Shared with the other apps (fmt.ts's monName uses it), so
 * it has no React or network code.
 *
 * Only for showing: pastes, the calculator's fields and anything matched against Showdown keep the English names.
 */
let names: GameNames | null = null;

export function setGameNames(n: GameNames | null): void {
  names = n;
}

/** The page language's names table, or null (English). */
export const currentGameNames = () => names;

type Kind = 'move' | 'ability' | 'item' | 'nature' | 'type';

/** A move, ability, item, nature or type (by its English name) in the page language. */
export function gameName<T extends string | null | undefined>(kind: Kind, english: T): T | string {
  if (!english || !names) return english;
  return names[kind][english] ?? english;
}

/** Does a move, ability or item's English or page-language name contain `q` (already lowercased)? For list filters. */
export const nameHas = (kind: Kind, english: string, q: string): boolean =>
  english.toLowerCase().includes(q) || gameName(kind, english).toLowerCase().includes(q);

/**
 * Any English game name a picker holds (a move, ability, item, nature, or a Pokémon in Showdown spelling) in the page
 * language, or null when it's the same or unknown: for pickers whose values stay English, to show and match it too.
 */
export function localName(english: string): string | null {
  if (!names) return null;
  const n =
    names.move[english] ??
    names.ability[english] ??
    names.item[english] ??
    names.nature[english] ??
    names.pokemon[english.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')] ??
    names.pokemonByName[english];
  return n && n !== english ? n : null;
}

/** The game's short text for a move, ability or item in the page language, else null. */
export function gameText(kind: 'move' | 'ability' | 'item', english: string | null | undefined): string | null {
  return (english && names?.text[kind][english]) || null;
}

/** A Pokémon's name as pages show it ("Mega Raichu Y"), in the page language. */
export function pokemonName(p: Pick<PokemonRef, 'name' | 'form'> & { slug?: string | null }): string {
  const en = displayName(p);
  if (!names) return en;
  return (p.slug && names.pokemon[p.slug]) || names.pokemonByName[en] || en;
}
