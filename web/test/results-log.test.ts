import { describe, expect, it } from 'vitest';
import { record, stats, type ResultsGame } from '../src/pages/ResultsLogPage';
import { pageFor } from '../src/App';

const game = (o: Partial<ResultsGame>): ResultsGame => ({
  file: 'f', at: null, result: 'win', yours: [], theirs: ['Pikachu', 'Mew'], brought: [], theirBrought: [], team: { id: 1, name: 'Kanto' }, teamPicked: false, notes: '', hidden: false, ...o,
});

describe('Results Log', () => {
  it('counts ties as half, skips games without a result and hidden games', () => {
    expect(record([game({}), game({ result: 'loss' }), game({ result: 'tie' }), game({ result: null })])).toMatchObject({ games: 3, wins: 1, losses: 1, ties: 1, rate: 0.5 });
    const s = stats([game({}), game({ result: 'loss', theirs: ['Mew'] }), game({ hidden: true }), game({ team: null })]);
    expect(s.all.games).toBe(3);
    expect(s.byTeam.map((t) => [t.name, t.record.games])).toEqual([['Kanto', 2], ['No saved team', 1]]);
    expect(s.byOpponent[0]).toMatchObject({ name: 'Mew', record: { games: 3, wins: 2 } });
  });

  it('has its own tab', () => {
    expect(pageFor('/tools/results').type).toBeTypeOf('function');
  });
});
