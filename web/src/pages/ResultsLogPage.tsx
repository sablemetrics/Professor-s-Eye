import { Fragment, useState } from 'react';
import { sendJson, useApi } from '../lib/api';
import { ToolsTabs } from '../components/ToolsTabs';
import { Card, Empty, ErrorNote, Skeleton } from '../components/ui';
import { tr, trf } from '../lib/i18n';

/** GET /api/results (server/src/results.ts). */
export interface ResultsGame {
  file: string;
  at: string | null;
  result: 'win' | 'loss' | 'tie' | null;
  yours: string[];
  theirs: string[];
  brought: string[];
  theirBrought: string[];
  /** Knockouts by a move (`foe`: theirs knocked out yours). */
  kos: { by: string; target: string; foe: boolean }[];
  team: { id: number; name: string } | null;
  teamPicked: boolean;
  notes: string;
  hidden: boolean;
}
interface SavedTeam {
  id: number;
  name: string;
}

export interface Record {
  games: number;
  wins: number;
  losses: number;
  ties: number;
  /** Ties count half. */
  rate: number;
}

export function record(games: ResultsGame[]): Record {
  const done = games.filter((g) => g.result);
  const wins = done.filter((g) => g.result === 'win').length;
  const losses = done.filter((g) => g.result === 'loss').length;
  const ties = done.length - wins - losses;
  return { games: done.length, wins, losses, ties, rate: done.length ? (wins + ties / 2) / done.length : 0 };
}

/** Your record by team, and against each Pokémon on an opponent's six (most met first). */
export function stats(games: ResultsGame[]) {
  const shown = games.filter((g) => !g.hidden && g.result);
  const group = (key: (g: ResultsGame) => string[]) => {
    const m = new Map<string, ResultsGame[]>();
    for (const g of shown) for (const k of new Set(key(g))) m.set(k, [...(m.get(k) ?? []), g]);
    return [...m].map(([name, gs]) => ({ name, record: record(gs) })).sort((a, b) => b.record.games - a.record.games || a.name.localeCompare(b.name));
  };
  return {
    all: record(shown),
    byTeam: group((g) => [g.team?.name ?? tr('No saved team')]),
    byOpponent: group((g) => g.theirs),
  };
}

export interface Matchup {
  name: string;
  record: Record;
  /** Times yours knocked it out, and times it knocked out one of yours. */
  kos: number;
  lost: number;
}
export const MATCHUP_ORDER = { met: 'Most faced', worst: 'You lose to most', best: 'You beat most' } as const;

/**
 * How you do against each Pokémon opponents brought (seen in battle), with one saved team or all of them, and with each
 * Pokémon of yours that was in those games. Best and worst go by wins minus losses, not the win rate, so one lost game
 * doesn't outrank a Pokémon you keep losing to.
 */
export function matchups(games: ResultsGame[], team: number | null = null, order: keyof typeof MATCHUP_ORDER = 'met'): (Matchup & { yours: Matchup[] })[] {
  const shown = games.filter((g) => !g.hidden && g.result && (team == null || g.team?.id === team));
  const net = (m: Matchup) => m.record.wins - m.record.losses;
  const met = (a: Matchup, b: Matchup) => b.record.games - a.record.games || a.name.localeCompare(b.name);
  const best = (a: Matchup, b: Matchup) => net(b) - net(a) || b.kos - b.lost - (a.kos - a.lost) || met(a, b);
  const row = (name: string, gs: ResultsGame[], foe: string, mine?: string): Matchup => {
    const kos = gs.flatMap((g) => g.kos);
    const count = (theirs: boolean) =>
      kos.filter((k) => k.foe === theirs && (theirs ? k.by : k.target) === foe && (!mine || (theirs ? k.target : k.by) === mine)).length;
    return { name, record: record(gs), kos: count(false), lost: count(true) };
  };
  return [...new Set(shown.flatMap((g) => g.theirBrought))]
    .map((foe) => {
      const gs = shown.filter((g) => g.theirBrought.includes(foe));
      const mine = [...new Set(gs.flatMap((g) => g.brought))];
      return { ...row(foe, gs, foe), yours: mine.map((m) => row(m, gs.filter((g) => g.brought.includes(m)), foe, m)).sort(best) };
    })
    .sort(order === 'met' ? met : order === 'best' ? best : (a, b) => net(a) - net(b) || a.kos - a.lost - (b.kos - b.lost) || met(a, b));
}

const recText = (r: Record) => `${r.wins}–${r.losses}${r.ties ? `–${r.ties}` : ''} (${Math.round(r.rate * 100)}%)`;
const RESULT_TEXT = { win: 'Win', loss: 'Loss', tie: 'Tie' } as const;

function Matchups({ games }: { games: ResultsGame[] }) {
  const [team, setTeam] = useState<number | null>(null);
  const [order, setOrder] = useState<keyof typeof MATCHUP_ORDER>('met');
  const [open, setOpen] = useState<string | null>(null);
  const teams = [...new Map(games.flatMap((g) => (g.team && !g.hidden && g.result ? [[g.team.id, g.team.name] as const] : [])))];
  const picked = teams.some(([id]) => id === team) ? team : null; // its last game was hidden or moved to another team
  const rows = matchups(games, picked, order);
  const cells = (m: Matchup) => (
    <>
      <td className="py-1 pl-2 text-right whitespace-nowrap">{recText(m.record)}</td>
      <td className="py-1 pl-2 text-right">{m.kos}</td>
      <td className="py-1 pl-2 text-right">{m.lost}</td>
    </>
  );
  return (
    <Card
      title={tr('Matchups')}
      subtitle={tr('Your record when they brought each Pokémon, and who knocked out whom. Pick one to see how each of yours did against it.')}
      action={
        <div className="flex flex-wrap gap-2">
          <select aria-label={tr('Team')} className="input py-0.5 text-xs" value={picked ?? ''} onChange={(e) => setTeam(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{tr('All teams')}</option>
            {teams.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select aria-label={tr('Order')} className="input py-0.5 text-xs" value={order} onChange={(e) => setOrder(e.target.value as keyof typeof MATCHUP_ORDER)}>
            {Object.entries(MATCHUP_ORDER).map(([k, label]) => (
              <option key={k} value={k}>
                {tr(label)}
              </option>
            ))}
          </select>
        </div>
      }
    >
      {rows.length ? (
        <div className="max-h-96 overflow-auto pr-4">
          <table className="w-full text-sm tabular-nums">
            <thead className="sticky top-0 bg-surface text-xs text-ink-3">
              <tr>
                <th className="py-1 text-left font-medium">{tr('They brought')}</th>
                <th className="py-1 pl-2 text-right font-medium">{tr('Record')}</th>
                <th className="py-1 pl-2 text-right font-medium">{tr("You KO'd it")}</th>
                <th className="py-1 pl-2 text-right font-medium">{tr("It KO'd yours")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <Fragment key={m.name}>
                  <tr className="border-t border-line">
                    <td className="py-1">
                      <button type="button" className="text-left hover:underline" aria-expanded={open === m.name} onClick={() => setOpen(open === m.name ? null : m.name)}>
                        {m.name}
                      </button>
                    </td>
                    {cells(m)}
                  </tr>
                  {open === m.name &&
                    m.yours.map((y) => (
                      <tr key={y.name} className="bg-surface-2 text-xs text-ink-2">
                        <td className="py-1 pl-4">{trf('with {0}', [y.name])}</td>
                        {cells(y)}
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-ink-3">{tr('Nothing yet: a game counts once it has a result. Set a missing one under Games.')}</p>
      )}
    </Card>
  );
}

/**
 * Results Log (it moved here from Sablemetrics): your games, filled in from your match footage. Each recording with a
 * turn log (recorded, streamed or watched live, then read) is a game: its result, both teams from team preview, what
 * each side brought, and which of your saved teams it was (the closest match; pick another if it's wrong). Your record
 * overall, by team and against each Pokémon, with knockouts (Matchups). Corrections and notes stay on this computer.
 */
export function ResultsLogPage() {
  const [version, setVersion] = useState(0);
  const games = useApi<ResultsGame[]>('/api/results', version);
  const teams = useApi<SavedTeam[]>('/api/my-teams').data ?? [];
  const [showHidden, setShowHidden] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const edit = async (g: ResultsGame, change: Partial<{ result: ResultsGame['result']; team: number | null; notes: string; hidden: boolean }>) => {
    try {
      await sendJson('PUT', `/api/results/${encodeURIComponent(g.file)}`, change);
      setVersion((v) => v + 1);
    } catch (e) {
      setError(e as Error);
    }
  };
  const list = (games.data ?? []).filter((g) => showHidden || !g.hidden);
  const s = stats(games.data ?? []);
  return (
    <div className="space-y-4">
      <ToolsTabs active="results" />
      <header>
        <h1 className="text-2xl font-bold">{tr('Results Log')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-3">
          {tr(
            'Your games, filled in from your match footage: every recording read into a turn log is a game, with its result, both teams, what each side brought and which of your saved teams it was. Correct anything it got wrong; it stays on this computer.',
          )}
        </p>
      </header>
      {games.loading && !games.data && <Skeleton rows={4} />}
      {games.error && <ErrorNote error={games.error} />}
      {error && <ErrorNote error={error} />}
      {games.data && !games.data.length && (
        <Empty>{tr('No games yet: record or watch a match, and it appears here once its turn log is read.')}</Empty>
      )}
      {games.data && games.data.length > 0 && (
        <>
          <div className={`grid gap-4 ${s.byOpponent.length ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
            <Card title={tr('Overall')}>
              <p className="text-2xl font-bold tabular-nums">{recText(s.all)}</p>
              <p className="text-xs text-ink-3">{trf('{0} games with a result', [s.all.games])}</p>
            </Card>
            <Card title={tr('By team')}>
              <ul className="space-y-1 text-sm">
                {s.byTeam.map((t) => (
                  <li key={t.name} className="flex justify-between gap-2">
                    <span className="truncate">{t.name}</span>
                    <span className="tabular-nums text-ink-2">{recText(t.record)}</span>
                  </li>
                ))}
              </ul>
            </Card>
            {s.byOpponent.length > 0 && (
              <Card title={tr('Against each Pokémon')} subtitle={tr('On their six, most met first')}>
                <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
                  {s.byOpponent.map((t) => (
                    <li key={t.name} className="flex justify-between gap-2">
                      <span className="truncate">{t.name}</span>
                      <span className="tabular-nums text-ink-2">{recText(t.record)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
          <Matchups games={games.data} />
          <Card
            title={tr('Games')}
            action={
              <label className="flex items-center gap-1.5 text-xs text-ink-2">
                <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />
                {tr('Show hidden')}
              </label>
            }
          >
            <ul className="divide-y divide-line">
              {list.map((g) => (
                <li key={g.file} className={`space-y-1 py-2 text-sm ${g.hidden ? 'opacity-50' : ''}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-ink-3">{g.at ? new Date(g.at).toLocaleString() : g.file}</span>
                    <select
                      aria-label={tr('Result')}
                      className="input py-0.5 text-xs"
                      value={g.result ?? ''}
                      onChange={(e) => void edit(g, { result: (e.target.value || null) as ResultsGame['result'] })}
                    >
                      <option value="">{tr('No result')}</option>
                      {(['win', 'loss', 'tie'] as const).map((r) => (
                        <option key={r} value={r}>
                          {tr(RESULT_TEXT[r])}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={tr('Your team')}
                      className="input py-0.5 text-xs"
                      value={g.team?.id ?? ''}
                      onChange={(e) => void edit(g, { team: e.target.value ? Number(e.target.value) : null })}
                    >
                      <option value="">{tr('No saved team')}</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    {g.team && !g.teamPicked && <span className="text-[11px] text-ink-3">{tr('(matched automatically)')}</span>}
                    <button type="button" className="ml-auto text-xs text-ink-3 hover:text-ink" onClick={() => void edit(g, { hidden: !g.hidden })}>
                      {g.hidden ? tr('Show') : tr('Hide')}
                    </button>
                  </div>
                  <p className="text-xs">
                    <span className="text-ink-3">{tr('You brought:')}</span> {g.brought.join(', ') || '—'}
                    <span className="ml-3 text-ink-3">{tr('Their six:')}</span> {g.theirs.join(', ') || '—'}
                    {g.theirBrought.length > 0 && (
                      <>
                        <span className="ml-3 text-ink-3">{tr('They brought:')}</span> {g.theirBrought.join(', ')}
                      </>
                    )}
                  </p>
                  <input
                    className="input w-full py-0.5 text-xs"
                    aria-label={tr('Notes')}
                    placeholder={tr('Notes')}
                    defaultValue={g.notes}
                    onBlur={(e) => e.target.value !== g.notes && void edit(g, { notes: e.target.value })}
                  />
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
