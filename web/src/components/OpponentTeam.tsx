import { useEffect, useState } from 'react';
import type { MyTeam } from './MyTeam';
import type { ReversedMon, ReversedTeam, StatPoints, StatTable, TutorGameLog } from '@sablemetrics/shared';
import { getJson, sendJson, useApi } from '../lib/api';
import { SUBTLE } from './MatchScreen';
import { currentGameNames, gameName } from '../lib/gameNames';
import { natureText } from '../lib/fmt';

const STATS: [keyof StatTable, string][] = [['hp', 'HP'], ['atk', 'Atk'], ['def', 'Def'], ['spa', 'SpA'], ['spd', 'SpD'], ['spe', 'Spe']];
const spText = (sp: StatTable) => STATS.filter(([k]) => sp[k] > 0).map(([k, l]) => `${sp[k]} ${l}`).join(' / ') || 'no stat points';

/**
 * View Opponent's Team (a recording in Match Viewer): the opposing team as the recording showed it (the six from team
 * preview, the moves they chose, items and abilities that came up) and what the match proves about their stats,
 * worked out from Speed order and damage against your imported team (server reverse.ts; nothing guessed). Export it
 * as a paste for the Sablemetrics Team Builder or Damage Calc.
 */
export function OpponentTeam({ file }: { file: string }) {
  const teams = useApi<MyTeam[]>('/api/my-teams');
  /** The team you picked for this recording (null: the best match). */
  const [picked, setPicked] = useState<number | null>(null);
  const [answer, setAnswer] = useState<{ result: ReversedTeam; team: { id: number; name: string } | null; auto: boolean; mismatch: string[] } | null>(null);
  const data = answer?.result ?? null;
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const log = await getJson<TutorGameLog>(`/api/tutor/recordings/${encodeURIComponent(file)}/log`);
        const r = await sendJson<NonNullable<typeof answer>>('POST', '/api/opponent-team', { log, ...(picked != null && { team: picked }) });
        if (live) setAnswer(r);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [file, picked, teams.data]);

  const list = teams.data ?? [];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data!.paste);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copying was blocked: use Download instead.');
    }
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data!.paste], { type: 'text/plain' }));
    a.download = `${file.replace(/\.[^.]+$/, '')} opponent.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-line bg-surface-2 p-3">
      {list.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
          Your team in this match
          <select className="input" value={picked ?? ''} onChange={(e) => setPicked(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Best match{answer?.auto && answer.team ? ` (${answer.team.name})` : ''}</option>
            {list.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!list.length && (
        <p role="alert" className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink">
          ⚠ Their stats can&apos;t be calculated until you import your team (Your teams, above): their Speed and damage are measured against your Pokémon&apos;s stats.
        </p>
      )}
      {answer && answer.mismatch.length > 0 && (
        <p role="alert" className="rounded-md border border-red px-3 py-2 text-sm text-red">
          ✗ {answer.team?.name ?? 'This team'} doesn&apos;t match this recording: {answer.mismatch.join(', ')} {answer.mismatch.length === 1 ? 'isn’t' : 'aren’t'} on it.
          {answer.auto ? ' None of your teams has them: import the team you played.' : ' Pick the team you played, or import it.'} Clues involving them are skipped.
        </p>
      )}
      {error && <p className="text-sm text-ink-2">{error}</p>}
      {!data && !error && <p className="text-sm text-ink-3">Reading the recording…</p>}
      {data && (
        <>
          <div className="grid gap-2 md:grid-cols-2">
            {data.mons.map((m, i) => (
              <Mon key={i} m={m} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={SUBTLE} onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy as paste'}
            </button>
            <button type="button" className={SUBTLE} onClick={download}>
              Download .txt
            </button>
            <span className="text-xs text-ink-3">
              Import it in the Sablemetrics Team Builder or Damage Calc. Stat points in it are the lowest that explain the match.
            </span>
          </div>
        </>
      )}
    </div>
  );
}

const NAMES: Record<keyof StatTable, string> = { hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' };
const span = (r: [number, number] | null) => (!r ? null : r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`);
/** "28–32 with + nature · 32 neutral · none with −", or "any" when every value fits every way. */
function pointsText(p: StatPoints): string {
  const all = (r: [number, number] | null) => !!r && r[0] === 0 && r[1] === 32;
  if (all(p.neutral) && (p.plus === null || all(p.plus)) && (p.minus === null || all(p.minus))) return 'any (nothing narrows it)';
  const parts = [
    p.plus !== undefined && p.plus !== null ? `${span(p.plus)} with a + nature` : null,
    p.neutral ? `${span(p.neutral)} neutral` : 'none neutral',
    p.minus !== undefined && p.minus !== null ? `${span(p.minus)} with a − nature` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

function Mon({ m }: { m: ReversedMon }) {
  const stats = (Object.keys(NAMES) as (keyof StatTable)[]).filter((k) => m.stats[k]);
  return (
    <div className="rounded-md border border-line bg-surface p-2 text-sm">
      <div className="font-semibold">
        {(m.species && currentGameNames()?.pokemon[m.species]) || m.name}
        {m.seen.item && <span className="font-normal text-ink-3"> @ {gameName('item', m.seen.item)}</span>}
      </div>
      {m.items && m.items.fits.length > 0 && (
        <div className="text-xs">
          {m.items.fits[0] === null ? (
            <span className="text-ink-3">Its damage needs no item (its item never came up)</span>
          ) : (
            <>
              <span className="text-ink-3">Item, worked out from its damage:</span> {gameName('item', m.items.fits[0])}
              {m.items.fits.length > 1 && <span className="text-ink-3"> (also fits: {m.items.fits.slice(1).map((x) => (x ? gameName('item', x) : 'no item')).join(', ')})</span>}
            </>
          )}
        </div>
      )}
      {m.seen.ability && <div className="text-xs text-ink-3">{gameName('ability', m.seen.ability)}</div>}
      <ul className="mt-1 text-xs">
        {m.seen.moves.length ? m.seen.moves.map((mv) => <li key={mv}>{gameName('move', mv)}</li>) : <li className="text-ink-3">No moves used</li>}
      </ul>
      <div className="mt-1 space-y-0.5 text-xs">
        {(m.speed.min != null || m.speed.max != null) && (
          <div>
            Speed stat {m.speed.min ?? '?'}–{m.speed.max ?? '?'}
          </div>
        )}
        {stats.map((k) => (
          <div key={k}>
            <span className="text-ink-3">{NAMES[k]} points:</span> {pointsText(m.stats[k]!)}
          </div>
        ))}
        {m.natures && m.natures.length === 0 && (
          <div className="text-ink-2">
            No nature, stat points or damage item explain every clue: the log may have missed something (a screen, Helping Hand, a stat
            change), or your imported team differs from the one played.
          </div>
        )}
        {m.natures && m.natures.length > 0 && m.natures.length < 25 && <div className="text-ink-3">Natures that fit: {m.natures.map((n) => gameName('nature', n)).join(', ')}</div>}
        {m.slot.nature && (
          <div className="text-ink-3">
            Lowest stat points that fit: {natureText(m.slot.nature)} · {spText(m.slot.sp)}
          </div>
        )}
      </div>
      {m.clues.length > 0 && (
        <ul className="mt-1 space-y-0.5 border-t border-line pt-1 text-[11px] text-ink-3">
          {m.clues.map((c, i) => (
            <li key={i}>
              <span className={c.fits ? 'text-green' : 'text-red'}>{c.fits ? '✓' : '✗'}</span> {c.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
