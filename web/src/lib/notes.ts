/**
 * Turn notes: your notes on moments of a recording (the server keeps them in notes.json in the save folder,
 * server/src/routes/tutor.ts has the same tag list), and the links that open a recording at one.
 */
export const NOTE_TAGS = [
  { key: 'misplay', label: 'Misplay' },
  { key: 'good-read', label: 'Good read' },
  { key: 'check-calc', label: 'Check the calc' },
  { key: 'key-moment', label: 'Key moment' },
] as const;
export type NoteTag = (typeof NOTE_TAGS)[number]['key'];

export interface TurnNote {
  id: string;
  /** Seconds into the recording. */
  t: number;
  /** The turn it falls in (-1 team preview, 0 the leads), when the recording has a turn log. */
  turn: number | null;
  text: string;
  tags: NoteTag[];
  createdAt: string;
}
/** A note in the review list: with its recording. */
export interface ListedNote extends TurnNote {
  file: string;
  opponent: string | null;
  result: string | null;
}

export const tagLabel = (k: NoteTag) => NOTE_TAGS.find((t) => t.key === k)?.label ?? k;

/** "Turn 3", "Leads", "Team preview" or the time, for a note. */
export const noteWhere = (n: Pick<TurnNote, 't' | 'turn'>) =>
  n.turn == null ? clock(n.t) : n.turn > 0 ? `Turn ${n.turn}` : n.turn === 0 ? 'Leads' : 'Team preview';
export const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** The turn a moment falls in, from the recording's turn marks (the last one at or before it). */
export const turnAt = (marks: { turn: number; t: number }[], t: number): number | null =>
  marks.reduce<number | null>((turn, m) => (m.t <= t + 0.25 ? m.turn : turn), null);

/** Match Viewer, opening a recording at a moment (#/tools/viewer?file=…&t=…). */
export const viewerLink = (file: string, t: number) => `#/tools/viewer?file=${encodeURIComponent(file)}&t=${Math.floor(t)}`;
/** The recording and moment a viewer link asks for. */
export function linkTarget(route: string): { file: string; t: number } | null {
  const q = new URLSearchParams(route.split('?')[1] ?? '');
  const file = q.get('file');
  return file ? { file, t: Math.max(0, Number(q.get('t')) || 0) } : null;
}

export const newNoteId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
