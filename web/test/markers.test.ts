import { describe, expect, it } from 'vitest';
import { markLabel, PREVIEW_MARK, turnMarks } from '../src/components/MatchScreen';

const turns = [
  { turn: 0, events: [], t: 119.5 },
  { turn: 1, events: [], t: 146.5 },
];

describe('replay bookmarks', () => {
  it('puts Team Preview before the leads and the turns', () => {
    expect(turnMarks({ log: turns, preview_t: 2 })).toEqual([{ turn: PREVIEW_MARK, t: 2 }, { turn: 0, t: 119.5 }, { turn: 1, t: 146.5 }]);
    expect(['Team Preview', 'Leads', 'Turn 1']).toEqual(turnMarks({ log: turns, preview_t: 2 }).map((m) => markLabel(m.turn)));
  });

  it('reads team preview from an older log’s start, only when it is clearly before the leads', () => {
    expect(turnMarks({ log: turns, started_t: 0 })[0]).toEqual({ turn: PREVIEW_MARK, t: 0 });
    expect(turnMarks({ log: turns, started_t: 118 })[0]!.turn).toBe(0);
    expect(turnMarks(null)).toEqual([]);
  });
});
