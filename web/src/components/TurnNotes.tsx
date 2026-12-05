import { useEffect, useState } from 'react';
import { getJson, invalidateApi, sendJson } from '../lib/api';
import { NOTE_TAGS, newNoteId, noteWhere, tagLabel, turnAt, type NoteTag, type TurnNote } from '../lib/notes';

/**
 * A recording's notes, under its player: add one at the current moment (with tags: misplay, good read, check the calc,
 * key moment), jump to any, edit or remove them. Every note is also in the Review list.
 */
export function TurnNotes({
  file,
  marks,
  now,
  onSeek,
}: {
  file: string;
  marks: { turn: number; t: number }[];
  now: number;
  onSeek: (t: number) => void;
}) {
  const url = `/api/tutor/recordings/${encodeURIComponent(file)}/notes`;
  const [notes, setNotes] = useState<TurnNote[] | null>(null);
  const [text, setText] = useState('');
  const [tags, setTags] = useState<NoteTag[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getJson<{ notes: TurnNote[] }>(url).then((r) => setNotes(r.notes), () => setNotes([]));
  }, [url]);

  const save = async (next: TurnNote[]) => {
    setError(null);
    try {
      setNotes((await sendJson<{ notes: TurnNote[] }>('PUT', url, { notes: next })).notes);
      invalidateApi('/api/tutor/notes'); // the Review list reads them fresh
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  const add = async () => {
    if (!notes || (!text.trim() && !tags.length)) return;
    const next = editing
      ? notes.map((n) => (n.id === editing ? { ...n, text: text.trim(), tags } : n))
      : [...notes, { id: newNoteId(), t: Math.round(now * 10) / 10, turn: turnAt(marks, now), text: text.trim(), tags, createdAt: new Date().toISOString() }];
    if (await save(next)) {
      setText('');
      setTags([]);
      setEditing(null);
    }
  };
  const toggle = (k: NoteTag) => setTags((t) => (t.includes(k) ? t.filter((x) => x !== k) : [...t, k]));

  return (
    <div className="mt-3 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Notes</h3>
        <a href="#/tools/review" className="text-xs text-ink-3 hover:text-ink-2">
          All notes →
        </a>
      </div>
      {notes && notes.length > 0 && (
        <ul className="mt-2 divide-y divide-line">
          {notes.map((n) => (
            <li key={n.id} className="flex flex-wrap items-baseline gap-2 py-1.5 text-sm">
              <button type="button" onClick={() => onSeek(n.t)} className="tabular-nums text-accent hover:underline" title="Jump here">
                {noteWhere(n)}
              </button>
              {n.tags.map((t) => (
                <span key={t} className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-2">
                  {tagLabel(t)}
                </span>
              ))}
              <span className="min-w-0 flex-1 text-ink-2">{n.text}</span>
              <button
                type="button"
                onClick={() => {
                  setEditing(n.id);
                  setText(n.text);
                  setTags(n.tags);
                }}
                className="text-xs text-ink-3 hover:text-ink-2"
              >
                Edit
              </button>
              <button type="button" onClick={() => void save(notes.filter((x) => x.id !== n.id))} className="text-xs text-ink-3 hover:text-down">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 space-y-2">
        <div className="flex flex-wrap gap-1">
          {NOTE_TAGS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={tags.includes(t.key)}
              onClick={() => toggle(t.key)}
              className={`rounded-md border px-2 py-0.5 text-xs ${tags.includes(t.key) ? 'border-accent bg-surface-2 text-ink' : 'border-line text-ink-3 hover:text-ink-2'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void add()}
            placeholder={editing ? 'Edit the note' : `A note at ${noteWhere({ t: now, turn: turnAt(marks, now) })}`}
            className="input min-w-0 flex-1"
            maxLength={2000}
          />
          <button type="button" onClick={() => void add()} disabled={!text.trim() && !tags.length} className="rounded-md bg-accent px-3 py-1 text-sm font-semibold text-accent-ink disabled:opacity-50">
            {editing ? 'Save' : 'Add note'}
          </button>
          {editing && (
            <button type="button" onClick={() => (setEditing(null), setText(''), setTags([]))} className="rounded-md border border-line px-2 py-1 text-sm">
              Cancel
            </button>
          )}
        </div>
        {error && <p className="text-xs text-down">{error}</p>}
      </div>
    </div>
  );
}
