import { useState } from 'react';
import type { TutorStatus } from '@sablemetrics/shared';
import { ToolsTabs } from '../components/ToolsTabs';
import { SwitchScreen, setWatching, usePoll } from '../components/MatchScreen';
import { href } from '../lib/router';
import { useT } from '../lib/i18n';

/**
 * Tools › Match Recorder: the Switch screen to play from, recording your matches (by hand, or
 * automatically from team preview / the first turn to a few seconds after the result) with each
 * turn's time for the replay's turn markers. Records only: no tutor, no BillBot, no advice while
 * you play. Watching, importing, reviewing and managing recordings is in Match Viewer.
 */
export function MatchRecorderPage() {
  const t = useT();
  const status = usePoll<TutorStatus>('/api/tutor', 1500);
  const [screenOn, setScreenOn] = useState(false);
  return (
    <div className="space-y-4">
      <ToolsTabs active="recorder" />
      <div>
        <h1 className="text-xl font-bold tracking-tight md:text-2xl">{t('Match Recorder')}</h1>
        <p className="mt-1 max-w-prose text-sm text-ink-3">
          Play from the Switch screen and record your matches, by hand or automatically: <b>Auto-record matches</b> starts
          a recording when a match starts and stops it after the result, with markers for every turn so you can jump
          between them when you watch it back. It only records: no tutor, BillBot or advice while you play.
        </p>
      </div>
      <SwitchScreen
        on={screenOn}
        onChange={setScreenOn}
        sending={false}
        watching={!!status.data?.watch}
        onWatch={(on) => setWatching(on, status.refresh)}
        recording={status.data?.recording ?? null}
        onRecorded={status.refresh}
        quality={status.data?.quality}
      />
      <p className="text-sm text-ink-3">
        <b>Stream overlay:</b> while Auto-record is detecting matches, add{' '}
        <code className="rounded bg-surface-2 px-1">{`${location.origin}/#/overlay`}</code>{' '}
        <button type="button" className="text-accent hover:underline" onClick={() => void navigator.clipboard.writeText(`${location.origin}/#/overlay`)}>
          Copy
        </button>{' '}
        to OBS as a Browser Source (1280 × 200 works well). It shows the turn, team preview and each side’s Pokémon with
        their HP, all read from the screen: nothing the screen doesn’t show, and no advice.
      </p>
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
