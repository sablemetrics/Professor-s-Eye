import { useState } from 'react';
import { sendJson } from '../lib/api';

const LEAD_IN = 1; // s before the first turn's marker, as when jumping to a turn

/** A mark's name: Team preview, Leads, Turn N. */
const markName = (turn: number) => (turn > 0 ? `Turn ${turn}` : turn === 0 ? 'Leads' : 'Team preview');

/**
 * The seconds a clip of turns `a` to `b` (indexes into the turn marks) covers: from just before `a` starts to where the
 * turn after `b` starts (the end of the video for the last). Exported for tests.
 */
export function clipRange(marks: { t: number }[], a: number, b: number, duration: number): { from: number; to: number } {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const from = Math.max(0, (marks[lo]?.t ?? 0) - LEAD_IN);
  const to = marks[hi + 1]?.t ?? duration;
  return { from: Math.round(from * 10) / 10, to: Math.round(to * 10) / 10 };
}

/**
 * Save a stretch of a recording as its own video: pick the first and last turn, and it's cut (a quick copy, no
 * re-encoding) into the Clips folder beside your recordings, with a link to download it. Streamer Mode's covers aren't
 * applied: they're drawn over the live screen, not into the recording.
 */
export function ClipMaker({ file, marks, duration }: { file: string; marks: { turn: number; t: number }[]; duration: number }) {
  const [a, setA] = useState(0);
  const [picked, setB] = useState<number | null>(null); // null: the last turn (the marks arrive after the first render)
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!marks.length || !duration) return null;
  const b = Math.min(picked ?? marks.length - 1, marks.length - 1);
  const range = clipRange(marks, a, b, duration);
  const save = async () => {
    setBusy(true);
    setError(null);
    setMade(null);
    try {
      const label = a === b ? markName(marks[a]!.turn) : `${markName(marks[Math.min(a, b)]!.turn)} to ${markName(marks[Math.max(a, b)]!.turn).toLowerCase()}`;
      setMade((await sendJson<{ clip: string }>('POST', `/api/tutor/recordings/${encodeURIComponent(file)}/clip`, { ...range, label })).clip);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const pick = (value: number, set: (i: number) => void, label: string) => (
    <select value={value} onChange={(e) => set(Number(e.target.value))} className="input w-auto" aria-label={label}>
      {marks.map((m, i) => (
        <option key={i} value={i}>
          {markName(m.turn)}
        </option>
      ))}
    </select>
  );
  return (
    <div className="mt-3 rounded-lg border border-line p-3">
      <h3 className="text-sm font-semibold">Save a clip</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        {pick(a, setA, 'First turn')}
        <span className="text-ink-3">to the end of</span>
        {pick(b, setB, 'Last turn')}
        <span className="text-xs tabular-nums text-ink-3">{Math.round(range.to - range.from)} s</span>
        <button type="button" onClick={() => void save()} disabled={busy} className="rounded-md bg-accent px-3 py-1 text-sm font-semibold text-accent-ink disabled:opacity-50">
          {busy ? 'Saving…' : 'Save clip'}
        </button>
      </div>
      {made && (
        <p className="mt-2 text-xs text-ink-2">
          Saved in the Clips folder:{' '}
          <a href={`/api/tutor/clips/${encodeURIComponent(made)}`} download className="text-accent hover:underline">
            {made}
          </a>
        </p>
      )}
      {error && <p className="mt-2 text-xs text-down">{error}</p>}
      <p className="mt-1 text-[11px] text-ink-3">A quick copy, so it may start a moment early. Streamer Mode’s covers aren’t in recordings, so they aren’t in clips either.</p>
    </div>
  );
}
