import { describe, expect, it } from 'vitest';
import { linkTarget, noteWhere, turnAt, viewerLink } from '../src/lib/notes';
import { filterNotes } from '../src/pages/ReviewPage';

describe('turn notes in the page', () => {
  const marks = [{ turn: -1, t: 5 }, { turn: 0, t: 40 }, { turn: 1, t: 60 }, { turn: 2, t: 95 }];
  it('places a moment in its turn and names it', () => {
    expect(turnAt(marks, 2)).toBeNull();
    expect(turnAt(marks, 41)).toBe(0);
    expect(turnAt(marks, 100)).toBe(2);
    expect([noteWhere({ t: 100, turn: 2 }), noteWhere({ t: 41, turn: 0 }), noteWhere({ t: 6, turn: -1 }), noteWhere({ t: 75, turn: null })]).toEqual(['Turn 2', 'Leads', 'Team preview', '1:15']);
  });
  it('links to a recording at a moment and reads the link back', () => {
    const link = viewerLink('2026-11-04 21-18-50 vs Maury.mp4', 95.7);
    expect(linkTarget(link.slice(1))).toEqual({ file: '2026-11-04 21-18-50 vs Maury.mp4', t: 95 });
    expect(linkTarget('/tools/viewer')).toBeNull();
  });
  it('filters by tag and words', () => {
    const n = (id: string, tags: ('misplay' | 'good-read')[], text: string, file = 'a.mp4') => ({ id, t: 0, turn: null, tags, text, createdAt: '', file, opponent: 'Maury', result: null });
    const all = [n('1', ['misplay'], 'Protect turn 2'), n('2', ['good-read'], 'Read the Fake Out'), n('3', ['misplay'], 'Wrong target', 'b.mp4')];
    expect(filterNotes(all, 'misplay', '').map((x) => x.id)).toEqual(['1', '3']);
    expect(filterNotes(all, '', 'fake').map((x) => x.id)).toEqual(['2']);
    expect(filterNotes(all, '', 'maury b.mp4').map((x) => x.id)).toEqual(['3']);
  });
});
