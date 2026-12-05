import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { TutorGameLog } from '@sablemetrics/shared';
import { gameFrom, playedAt, resultsRoutes, type ResultsGame } from '../src/results';
import type { Dex } from '../src/reverse';

const base = { hp: 80, atk: 80, def: 80, spa: 80, spd: 80, spe: 80 };
const mon = (slug: string, name: string) => ({ slug, name, form: null, types: ['Normal'], base });
const SIX = ['Charizard', 'Venusaur', 'Blastoise', 'Pikachu', 'Gengar', 'Snorlax'];
const dex: Dex = { pokemon: SIX.map((n) => mon(n.toLowerCase(), n)), learnsets: {} };
const paste = SIX.map((n) => `${n}\nAbility: Pressure\n- Protect`).join('\n\n');
const seen = (names: string[]) => ({ active: [], fainted: [], seen: Object.fromEntries(names.map((n) => [n, { moves: [], hp: null, mega: false }])) });
const log = (result: string | null): TutorGameLog =>
  ({
    turn: 3,
    sides: { you: seen(['Charizard', 'Venusaur', 'Gengar']), foe: seen(['Pikachu']) },
    field: { weather: null, terrain: null, trick_room: 0, tailwind: { you: 0, foe: 0 } },
    result,
    prompt: null,
    preview: { you: SIX, foe: ['Pikachu', 'Raichu', 'Mew', 'Onix', 'Abra', 'Eevee'] },
    log: [],
    speed: [],
  }) as unknown as TutorGameLog;

describe('Results Log from match footage', () => {
  it('reads a game from a turn log: result, both sixes, who was brought, and your matching saved team', () => {
    const team = { id: 3, name: 'Kanto', paste, species: SIX, savedAt: '' };
    const g = gameFrom('2026-11-04 21-11-33', log('won'), [team], {}, dex)!;
    expect(g).toMatchObject({ at: '2026-11-04T21:11:33', result: 'win', yours: SIX, brought: ['Charizard', 'Venusaur', 'Gengar'], theirBrought: ['Pikachu'], team: { id: 3, name: 'Kanto' }, teamPicked: false });
    expect(gameFrom('x', log('lost'), [], {}, dex)!.result).toBe('loss');
    expect(gameFrom('x', log(null), [], {}, dex)!.result).toBeNull(); // not finished: no result yet
    expect(playedAt('match.log.json')).toBeNull();
  });

  it('lists games newest first and keeps your corrections (result, notes, hidden)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'results-'));
    const rec = path.join(dir, 'recordings');
    fs.mkdirSync(rec);
    fs.writeFileSync(path.join(rec, '2026-11-04 21-11-33.log.json'), JSON.stringify(log('won')));
    fs.writeFileSync(path.join(rec, '2026-11-05 10-00-00.log.json'), JSON.stringify(log('lost')));
    const app = Fastify();
    resultsRoutes(app, { dataDir: dir, teamsDir: path.join(dir, 'Teams'), recordingsDir: () => rec, dex });
    const list = (await app.inject({ method: 'GET', url: '/api/results' })).json() as ResultsGame[];
    expect(list.map((g) => g.result)).toEqual(['loss', 'win']);
    const put = await app.inject({ method: 'PUT', url: `/api/results/${encodeURIComponent('2026-11-05 10-00-00')}`, payload: { result: 'tie', notes: 'disconnect', hidden: true } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ result: 'tie', notes: 'disconnect', hidden: true });
    expect(((await app.inject({ method: 'GET', url: '/api/results' })).json() as ResultsGame[])[0]!.result).toBe('tie');
    expect((await app.inject({ method: 'PUT', url: '/api/results/nope', payload: { notes: 'x' } })).statusCode).toBe(404);
  });
});
