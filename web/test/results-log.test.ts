import { describe, expect, it } from 'vitest';
import { matchups, record, stats, type ResultsGame } from '../src/pages/ResultsLogPage';
import { pageFor } from '../src/App';

const game = (o: Partial<ResultsGame>): ResultsGame => ({
  file: 'f', at: null, result: 'win', yours: [], theirs: ['Pikachu', 'Mew'], brought: [], theirBrought: [], kos: [], team: { id: 1, name: 'Kanto' }, teamPicked: false, notes: '', hidden: false, ...o,
});

describe('Results Log', () => {
  it('counts ties as half, skips games without a result and hidden games', () => {
    expect(record([game({}), game({ result: 'loss' }), game({ result: 'tie' }), game({ result: null })])).toMatchObject({ games: 3, wins: 1, losses: 1, ties: 1, rate: 0.5 });
    const s = stats([game({}), game({ result: 'loss', theirs: ['Mew'] }), game({ hidden: true }), game({ team: null })]);
    expect(s.all.games).toBe(3);
    expect(s.byTeam.map((t) => [t.name, t.record.games])).toEqual([['Kanto', 2], ['No saved team', 1]]);
    expect(s.byOpponent[0]).toMatchObject({ name: 'Mew', record: { games: 3, wins: 2 } });
  });

  it('counts matchups by what they brought: your record, knockouts and how each of yours did, by team', () => {
    const ko = (by: string, target: string, foe = false) => ({ by, target, foe });
    const games = [
      game({ brought: ['Raichu', 'Latios'], theirBrought: ['Mew', 'Pikachu'], kos: [ko('Raichu', 'Mew'), ko('Mew', 'Latios', true)] }),
      game({ brought: ['Raichu'], theirBrought: ['Mew'], result: 'loss', kos: [ko('Mew', 'Raichu', true)], team: { id: 2, name: 'Johto' } }),
      game({ brought: ['Raichu'], theirBrought: ['Mew', 'Onix'], result: 'loss' }),
      game({ theirBrought: ['Mew'], result: null }),
      game({ theirBrought: ['Mew'], hidden: true }),
    ];
    const [mew] = matchups(games);
    expect(mew).toMatchObject({ name: 'Mew', record: { games: 3, wins: 1, losses: 2 }, kos: 1, lost: 2 });
    expect(mew!.yours.map((y) => [y.name, y.record.wins, y.record.losses, y.kos, y.lost])).toEqual([['Latios', 1, 0, 0, 1], ['Raichu', 1, 2, 1, 1]]);
    expect(matchups(games, 2).map((m) => [m.name, m.record.games])).toEqual([['Mew', 1]]);
    expect(matchups(games, null, 'best').map((m) => m.name)).toEqual(['Pikachu', 'Onix', 'Mew']);
    expect(matchups(games, null, 'worst').map((m) => m.name)).toEqual(['Mew', 'Onix', 'Pikachu']);
  });

  it('has its own tab', () => {
    expect(pageFor('/tools/results').type).toBeTypeOf('function');
  });
});
