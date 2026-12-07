import { parsePaste, type PasteSet, type StatTable } from '@sablemetrics/shared';

/** One of your saved teams (server opponent.ts: every team in the shared Teams/ folder, as a paste). */
export interface MyTeam {
  id: number;
  name: string;
  paste: string;
  species: string[];
  savedAt: string;
  /** When it was first saved. */
  createdAt?: string;
}

const STATS: [keyof StatTable, string][] = [['hp', 'HP'], ['atk', 'Atk'], ['def', 'Def'], ['spa', 'SpA'], ['spd', 'SpD'], ['spe', 'Spe']];

/** A team's Pokémon as the paste has them (exported for tests). */
export const teamSets = (t: Pick<MyTeam, 'paste'>): PasteSet[] => parsePaste(t.paste, { championsOnly: true });

/**
 * A whole team (Teams): each Pokémon with its item, ability, nature, stat points and moves. What the game hasn't
 * shown yet (a team summary has no natures or stat points) is marked as not read.
 */
export function TeamDetails({ team }: { team: MyTeam }) {
  const sets = teamSets(team);
  if (!sets.length) return <p className="text-sm text-ink-3">No Pokémon read for this team yet.</p>;
  const unread = <span className="text-ink-3">not read</span>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {sets.map((s, i) => {
        const sp = STATS.some(([k]) => s.sp[k] > 0);
        return (
          <li key={i} className="rounded-lg border border-line bg-surface-2 p-3 text-sm">
            <p className="font-semibold">
              {s.species}
              {s.nickname && <span className="font-normal text-ink-3"> “{s.nickname}”</span>}
            </p>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-ink-2">
              <dt className="text-ink-3">Item</dt>
              <dd>{s.item ?? unread}</dd>
              <dt className="text-ink-3">Ability</dt>
              <dd>{s.ability ?? unread}</dd>
              <dt className="text-ink-3">Nature</dt>
              <dd>{s.nature ?? unread}</dd>
              <dt className="text-ink-3">Stat points</dt>
              <dd>{sp ? STATS.filter(([k]) => s.sp[k] > 0).map(([k, l]) => `${s.sp[k]} ${l}`).join(' / ') : unread}</dd>
            </dl>
            <ul className="mt-2 grid grid-cols-2 gap-1">
              {[0, 1, 2, 3].map((m) => (
                <li key={m} className="truncate rounded bg-surface px-2 py-0.5 text-xs">
                  {s.moves[m] || <span className="text-ink-3">—</span>}
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
