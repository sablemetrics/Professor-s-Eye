import { describe, expect, it } from 'vitest';
import { clipRange } from '../src/components/ClipMaker';
import { opponentGames } from '../src/components/MatchScreen';

describe('clips and opponent history', () => {
  const marks = [{ t: 5 }, { t: 40 }, { t: 60 }, { t: 95 }];
  it('covers from just before the first turn to the start of the turn after the last', () => {
    expect(clipRange(marks, 1, 2, 300)).toEqual({ from: 39, to: 95 });
    expect(clipRange(marks, 3, 3, 300)).toEqual({ from: 94, to: 300 }); // the last turn runs to the end
    expect(clipRange(marks, 2, 1, 300)).toEqual({ from: 39, to: 95 }); // picked backwards
  });
  it('counts your games and record against one opponent, by name', () => {
    const recs = [{ opponent: 'Maury', result: 'won' }, { opponent: 'maury ', result: 'lost' }, { opponent: 'Vanne', result: 'won' }, { opponent: null, result: null }];
    expect(opponentGames(recs, 'Maury')).toEqual({ games: 2, won: 1, lost: 1, draw: 0 });
  });
});
