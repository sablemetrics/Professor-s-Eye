import { useState } from 'react';
import type { TutorLiveState, TutorStatus } from '@sablemetrics/shared';
import { ApiError, sendJson } from '../lib/api';
import { useDex } from '../lib/dex';
import { dateTime } from '../lib/fmt';
import { useFormat } from '../lib/format';
import { href, query, useRoute } from '../lib/router';
import { ToolsTabs } from '../components/ToolsTabs';
import { Card, Empty } from '../components/ui';
import { INPUT, PRIMARY, SUBTLE, SwitchScreen, TeamSelect, pct, setWatching, usePoll } from '../components/MatchScreen';
import { teamParam } from '../lib/localStore';
import { useT } from '../lib/i18n';

/**
 * Learn › Live Tutor: the Switch capture-card tutor (`sim tutor`), for practice and casual play
 * only. The Switch screen shows the capture card (with game sound) right in the page, so you can
 * play from it (full screen keeps the tutor's panel beside the game); started on "this screen" the
 * tutor reads the frames the page sends it, so only the browser opens the card. It shows the
 * tracked battle, BillBot's pick for your actives, the opponents' usual sets and the turn log; or
 * review a recording of your own game turn by turn against BillBot (with its video).
 * `#/tools/tutor?popout=1` is the live view alone, for a small window next to OBS.
 */
export function TutorPage() {
  const t = useT();
  const route = useRoute();
  const popout = query(route).get('popout') === '1';
  const status = usePoll<TutorStatus>('/api/tutor', 1500);
  const live = status.data?.live ?? null;
  const [screenOn, setScreenOn] = useState(false);
  const ctl = useTutorControls(status.data, status.refresh, screenOn);

  if (popout) return <LiveView running={!!live} team={live?.team ?? null} />;
  return (
    <div className="space-y-4">
      <ToolsTabs active="tutor" />
      <div>
        <h1 className="text-xl font-bold tracking-tight md:text-2xl">{t('Live Tutor')}</h1>
        <p className="mt-1 max-w-prose text-sm text-ink-3">
          Reads your Switch through the capture card (or a recording of your own game): the battle so far, what the
          opposing Pokémon usually run, the speed order and BillBot’s pick for your Pokémon. To review a recorded game
          turn by turn, open it in Match Viewer.
        </p>
      </div>
      <div
        role="note"
        className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm font-medium text-ink"
      >
        Practice and casual play only: never use the Live Tutor in ranked or official play.
      </div>
      {status.data && !status.data.python && (
        <p className="text-sm text-ink-3">The simulator runtime isn’t set up yet: start the battle server once on the Sim page.</p>
      )}
      <SwitchScreen
        on={screenOn}
        onChange={setScreenOn}
        sending={live?.source.kind === 'screen'}
        watching={!!status.data?.watch}
        onWatch={(on) => setWatching(on, status.refresh)}
        recording={status.data?.recording ?? null}
        onRecorded={status.refresh}
        quality={status.data?.quality}
        toolbar={
          live ? (
            <button type="button" className={PRIMARY} disabled={ctl.busy} onClick={() => ctl.send(false)}>
              Stop tutor
            </button>
          ) : (
            <>
              <label className="flex items-center gap-2 text-xs text-ink-2">
                <input type="checkbox" checked={ctl.agree} onChange={(e) => ctl.setAgree(e.target.checked)} />
                Practice / casual only
              </label>
              <button type="button" className={PRIMARY} disabled={!ctl.canStart} onClick={() => ctl.send(true)}>
                Start tutor
              </button>
            </>
          )
        }
        panel={
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs text-ink-3">
                {live ? `Tutor running since ${dateTime(live.startedAt)}` : 'Tutor not running'}
              </span>
              <button
                type="button"
                className={SUBTLE}
                onClick={() => window.open('#/tools/tutor?popout=1', 'sablemetrics-tutor', 'width=440,height=860')}
              >
                Pop out
              </button>
            </div>
            <LiveView running={!!live} team={live?.team ?? null} />
            {live?.output && (
              <details className="mt-3 text-xs text-ink-3">
                <summary className="cursor-pointer">Tutor output</summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{live.output}</pre>
              </details>
            )}
          </>
        }
      />
      <Controls status={status.data} ctl={ctl} screenOn={screenOn} />
      <p className="text-sm text-ink-3">
        Your recordings (watch them back, the turn log, BillBot’s review) are in{' '}
        <a className="text-accent hover:underline" href={href('/tools/viewer')}>
          Match Viewer
        </a>
        .
      </p>
    </div>
  );
}

type TutorControls = ReturnType<typeof useTutorControls>;

/** The Start settings (team, source, opt-in) and Start / Stop, shared by the Start card and the
 * Switch screen's toolbar (so the tutor can be started and stopped from full screen). */
function useTutorControls(status: TutorStatus | null, onChange: () => void, screenOn: boolean) {
  const { format } = useFormat();
  const [team, setTeam] = useState('');
  const [source, setSource] = useState('screen');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await sendJson('POST', '/api/tutor/live', {
        on,
        ...(on && {
          practiceOnly: agree,
          ...(team && { team: teamParam(team) }),
          ...(format && { format: format.id }),
          source: source === 'screen' || source === 'card' ? { kind: source } : { kind: 'recording', file: source },
        }),
      });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
      onChange();
    }
  };
  const canStart = !busy && agree && !!status?.python && !(source === 'screen' && !screenOn);
  return { format, team, setTeam, source, setSource, agree, setAgree, busy, error, send, canStart };
}

function Controls({ status, ctl, screenOn }: { status: TutorStatus | null; ctl: TutorControls; screenOn: boolean }) {
  const { format, team, setTeam, source, setSource, agree, setAgree, busy, error, send } = ctl;
  const live = status?.live ?? null;

  return (
    <Card title="Start" subtitle={`Meta data from ${format?.name ?? 'the selected format'}.`}>
      <div className="space-y-3 text-sm">
        <label className="block">
          <span className="text-xs text-ink-3">Your team (for BillBot’s pick)</span>
          <TeamSelect value={team} onChange={setTeam} />
        </label>
        <label className="block">
          <span className="text-xs text-ink-3">Read from</span>
          <select className={INPUT} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="screen">The Switch screen above (recommended)</option>
            <option value="card">Capture card directly (when the screen above is off)</option>
            {(status?.recordings ?? []).map((r) => (
              <option key={r.file} value={r.file}>
                Recording: {r.file}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>I’m using this for practice or casual play only, not in ranked or official play.</span>
        </label>
        {live ? (
          <button type="button" className={PRIMARY} disabled={busy} onClick={() => send(false)}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className={PRIMARY}
            disabled={!ctl.canStart}
            onClick={() => send(true)}
          >
            Start Live Tutor
          </button>
        )}
        {!live && source === 'screen' && !screenOn && (
          <p className="text-xs text-ink-3">Turn on the Switch screen above first: the tutor reads what it shows.</p>
        )}
        {error && <p className="text-sm text-ink-2">{error}</p>}
        <p className="text-xs text-ink-3">
          Reading the capture card directly needs camera permission for Sablemetrics’ server (System Settings › Privacy
          &amp; Security › Camera); the Switch screen only needs your browser’s. Record games with the Switch
          screen’s Record button (or <code>sim tutor record</code>); watch and review them in Match Viewer.
        </p>
      </div>
    </Card>
  );
}

function LiveView({ running, team }: { running: boolean; team: number | null }) {
  const { data, error } = usePoll<TutorLiveState>('/api/tutor/state', 700, running);
  if (!running) return <Empty>The Live Tutor isn’t running.</Empty>;
  if (!data) return <Empty>{error ?? 'Waiting for the game…'}</Empty>;
  const before = data.state.turn === 0 && !data.state.sides.foe.active.length; // team preview / not started
  return (
    <>
      {before && <PreviewEditor foe={data.state.preview?.foe ?? []} />}
      <LiveBody data={data} team={team} />
    </>
  );
}

/** Their six at team preview, typed in when the screen reader can't see them (it reads names only
 * so far; the preview shows icons). BillBot then picks your leads, and expects their switch-ins. */
function PreviewEditor({ foe }: { foe: string[] }) {
  const dex = useDex().data;
  const [names, setNames] = useState<string[]>(() => [...foe, '', '', '', '', '', ''].slice(0, 6));
  const [msg, setMsg] = useState<string | null>(null);
  const species = [...new Set((dex?.pokemon ?? []).filter((p) => !p.isMega).map((p) => p.name))].sort();
  const save = async () => {
    setMsg(null);
    try {
      await sendJson('POST', '/api/tutor/preview', { foe: names.map((n) => n.trim()).filter(Boolean) });
      setMsg('Saved: BillBot is thinking about your leads.');
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : String(e));
    }
  };
  return (
    <details className="mb-3 rounded-lg border border-line px-3 py-2 text-sm" open={!foe.length}>
      <summary className="cursor-pointer font-medium">Their team preview{foe.length ? `: ${foe.join(', ')}` : ''}</summary>
      <datalist id="tutor-species">
        {species.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {names.map((n, i) => (
          <input
            key={i}
            className={INPUT}
            list="tutor-species"
            value={n}
            placeholder={`Pokémon ${i + 1}`}
            aria-label={`Their Pokémon ${i + 1}`}
            onChange={(e) => setNames(names.map((x, j) => (j === i ? e.target.value : x)))}
          />
        ))}
      </div>
      <button type="button" className={`${SUBTLE} mt-2`} onClick={save}>
        Set their team
      </button>
      {msg && <p className="mt-1 text-xs text-ink-3">{msg}</p>}
    </details>
  );
}

/** The live tutor's view of the battle (exported for tests). */
export function LiveBody({ data, team }: { data: TutorLiveState; team: number | null }) {
  const { state, advice, billbot } = data;
  const f = state.field;
  const field =
    [
      f.weather &&
        f.weather + (f.weather_by ? ` (${f.weather_by.foe ? 'their' : 'your'} ${f.weather_by.actor}${f.weather_by.how ? `’s ${f.weather_by.how}` : ''})` : ''),
      f.terrain && `${f.terrain} terrain`,
      f.trick_room && `Trick Room (${f.trick_room})`,
      f.tailwind.you && 'your Tailwind',
      f.tailwind.foe && 'their Tailwind',
    ]
      .filter(Boolean)
      .join(' · ') || 'none';
  const H = 'mt-4 mb-1 text-xs font-semibold uppercase tracking-wide text-ink-3';
  return (
    <div className="text-sm">
      <p>
        Turn {state.turn}
        {state.result && ` · ${state.result}`} · Field: {field}
      </p>
      {state.prompt?.actor && (
        <p className="mt-2 rounded-lg border border-line px-3 py-2">
          What will <b>{state.prompt.actor}</b> do? <span className="text-ink-3">{state.prompt.options.join(' · ')}</span>
        </p>
      )}
      {team != null && !billbot && state.sides.you.active.length > 0 && (
        <p className="mt-2 text-xs text-ink-3">
          No BillBot pick: {state.sides.you.active.join(' / ')} isn’t on the team you picked (or the opponents aren’t known yet).
        </p>
      )}
      {billbot?.preview && (
        <>
          <h3 className={H}>BillBot would bring</h3>
          <div className="rounded-lg border border-line px-3 py-2">
            Lead <b>{billbot.preview.leads.join(' + ')}</b>
            {billbot.preview.back.length > 0 && <>, with {billbot.preview.back.join(' and ')} in the back</>}
            <div className="text-xs text-ink-3">From each Pokémon’s matchup into their six (types, moves, Speed).</div>
          </div>
        </>
      )}
      {billbot && billbot.slots.length > 0 && (
        <>
          <h3 className={H}>BillBot would</h3>
          {billbot.slots.map((s, i) => (
            <div key={i} className="mb-2 rounded-lg border border-line px-3 py-2">
              <b>{s.pokemon}</b>: {s.chosen}
              <div className="text-xs text-ink-3">
                Its policy’s ranking: {s.options.map((o) => `${o.move} ${pct(o.p)}`).join(' · ')}
              </div>
            </div>
          ))}
        </>
      )}
      <h3 className={H}>{state.sides.foe.active.length || !state.preview?.foe.length ? 'Their Pokémon' : 'Their team'}</h3>
      {advice.foes.length ? (
        advice.foes.map((m) => (
          <div key={m.name} className="mb-2 rounded-lg border border-line px-3 py-2">
            <b>{m.name}</b>
            {m.hp != null && ` · ${m.hp}%`}
            <div>Shown: {m.shown.join(', ') || <span className="text-ink-3">nothing yet</span>}</div>
            {m.likely && (
              <div className="text-xs text-ink-3">
                Usually: {m.likely.move.map((x) => `${x.name} ${pct(x.share)}`).join(', ')}
                <br />
                Item: {m.likely.item.map((x) => `${x.name} ${pct(x.share)}`).join(', ')} · Ability:{' '}
                {m.likely.ability.map((x) => `${x.name} ${pct(x.share)}`).join(', ')}
              </div>
            )}
          </div>
        ))
      ) : (
        <p className="text-ink-3">None seen yet.</p>
      )}
      <h3 className={H}>Speed order (base Speed)</h3>
      <ol className="list-decimal pl-5">
        {advice.speed_order.map((s) => (
          <li key={s.side + s.name}>
            {s.side === 'foe' ? 'Their' : 'Your'} {s.name} <span className="text-ink-3">{s.base}</span>
          </li>
        ))}
      </ol>
      {advice.notes.map((n) => (
        <p key={n} className="text-ink-3">
          {n}
        </p>
      ))}
      <h3 className={H}>Turn log</h3>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">{data.log || '—'}</pre>
    </div>
  );
}


