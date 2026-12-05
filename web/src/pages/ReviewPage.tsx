import { useState } from 'react';
import { useApi } from '../lib/api';
import { NOTE_TAGS, noteWhere, tagLabel, viewerLink, type ListedNote, type NoteTag } from '../lib/notes';
import { ToolsTabs } from '../components/ToolsTabs';
import { Card, Empty, Skeleton } from '../components/ui';
import { useT } from '../lib/i18n';

/** Notes matching a tag filter and words (exported for tests). */
export function filterNotes(notes: ListedNote[], tag: NoteTag | '', q: string): ListedNote[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return notes.filter(
    (n) => (!tag || n.tags.includes(tag)) && words.every((w) => `${n.text} ${n.file} ${n.opponent ?? ''}`.toLowerCase().includes(w)),
  );
}

/**
 * Tools › Review: every note you've left on your recordings, newest first: filter by tag (misplays to go over, reads,
 * calcs to check) or words, and open a recording at the noted moment.
 */
export function ReviewPage() {
  const t = useT();
  const { data, error } = useApi<{ notes: ListedNote[] }>('/api/tutor/notes');
  const [tag, setTag] = useState<NoteTag | ''>('');
  const [q, setQ] = useState('');
  const shown = filterNotes(data?.notes ?? [], tag, q);
  const counts = Object.fromEntries(NOTE_TAGS.map((x) => [x.key, (data?.notes ?? []).filter((n) => n.tags.includes(x.key)).length]));
  return (
    <div className="space-y-4">
      <ToolsTabs active="review" />
      <div>
        <h1 className="text-xl font-bold tracking-tight md:text-2xl">{t('Review')}</h1>
        <p className="mt-1 max-w-prose text-sm text-ink-3">
          Every note you left on your recordings in Match Viewer. Go over your misplays, check the calcs you flagged, and open any
          recording right at the moment you noted.
        </p>
      </div>
      <Card
        title={data ? `${shown.length} of ${data.notes.length} notes` : 'Notes'}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <select value={tag} onChange={(e) => setTag(e.target.value as NoteTag | '')} className="input" aria-label="Tag">
              <option value="">Every tag</option>
              {NOTE_TAGS.map((x) => (
                <option key={x.key} value={x.key}>
                  {x.label} ({counts[x.key]})
                </option>
              ))}
            </select>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes" className="input w-44" aria-label="Search notes" />
          </div>
        }
      >
        {error && <p className="text-sm text-down">{error.message}</p>}
        {!data && !error && <Skeleton rows={4} />}
        {data && !data.notes.length && <Empty>No notes yet. In Match Viewer, watch a recording and add a note at any moment.</Empty>}
        {data && data.notes.length > 0 && !shown.length && <Empty>No notes match.</Empty>}
        {shown.length > 0 && (
          <ul className="divide-y divide-line">
            {shown.map((n) => (
              <li key={`${n.file}-${n.id}`} className="flex flex-wrap items-baseline gap-2 py-2 text-sm">
                <a href={viewerLink(n.file, n.t)} className="tabular-nums text-accent hover:underline">
                  {noteWhere(n)}
                </a>
                {n.tags.map((x) => (
                  <span key={x} className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-2">
                    {tagLabel(x)}
                  </span>
                ))}
                <span className="min-w-0 flex-1">{n.text}</span>
                <span className="w-full text-xs text-ink-3">
                  {n.file}
                  {n.result ? ` · ${n.result}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
