import type { TutorStatus } from '@sablemetrics/shared';
import { ToolsTabs } from '../components/ToolsTabs';
import { Recordings, usePoll } from '../components/MatchScreen';
import { MyTeamsCard } from '../components/MyTeam';
import { useT } from '../lib/i18n';

/**
 * Tools › Match Viewer: your recorded matches, from Match Recorder, Live Tutor or an imported video.
 * Watch them with turn markers, read the turn log, have BillBot review your moves, and import,
 * favourite, compress or delete recordings. Recording itself is in Match Recorder.
 */
export function MatchViewerPage() {
  const t = useT();
  const status = usePoll<TutorStatus>('/api/tutor', 1500);
  return (
    <div className="space-y-4">
      <ToolsTabs active="viewer" />
      <div>
        <h1 className="text-xl font-bold tracking-tight md:text-2xl">{t('Match Viewer')}</h1>
        <p className="mt-1 max-w-prose text-sm text-ink-3">
          Watch your recorded matches with a marker for every turn, read the turn log (HP, damage, what caused it), and have
          BillBot review your moves turn by turn. Recordings come from Match Recorder, Live Tutor or a video you import.
        </p>
      </div>
      <MyTeamsCard />
      <Recordings status={status.data} onChange={status.refresh} />
    </div>
  );
}
