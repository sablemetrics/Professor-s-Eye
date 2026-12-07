import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { parsePaste, type TutorGameLog } from '@sablemetrics/shared';
import { importTeam, mergeTeam, opponentRoutes, readMyTeams } from '../src/opponent';

const SUMMARY = `Raichu @ Raichunite X
Ability: Lightning Rod
- Volt Switch
- Protect

Veterok (Whimsicott) @ Focus Sash
Ability: Prankster
- Tailwind
`;
const BOX = `Raichu @ Raichunite X
Ability: Lightning Rod
SPs: 32 Atk / 32 Spe
Jolly Nature
- Fake Out
- Volt Tackle
`;
const log = (you: string[]) => ({ log: [], preview: { you, foe: [] } }) as unknown as TutorGameLog;

describe('teams read from Pokémon Champions', () => {
  it('saves a team under its name, and a later read of that name updates it (keeping what that read lacks)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-teams-'));
    expect(importTeam(dir, 'M-D', SUMMARY)).toBe('M-D');
    expect(importTeam(dir, ' m-d ', BOX)).toBe('M-D'); // same team, by name
    const teams = readMyTeams(dir);
    expect(teams).toHaveLength(1);
    const [raichu, whimsicott] = parsePaste(teams[0]!.paste);
    expect(raichu).toMatchObject({ nature: 'Jolly', sp: { atk: 32, spe: 32 }, ability: 'Lightning Rod' });
    expect(raichu!.moves).toEqual(['Fake Out', 'Volt Tackle', 'Volt Switch', 'Protect']);
    expect(whimsicott).toMatchObject({ species: 'Whimsicott', nickname: 'Veterok' }); // not in the Box read: kept
    const file = JSON.parse(fs.readFileSync(path.join(dir, `${teams[0]!.id}.json`), 'utf8'));
    expect(file.slots.map((s: { species: string }) => s.species)).toEqual(['raichu', 'whimsicott']);
    importTeam(dir, 'M-C', BOX);
    expect(readMyTeams(dir).map((t) => t.name)).toEqual(['M-D', 'M-C']);
  });

  it('takes the name as this read has it: a nickname misread before goes', () => {
    const merged = mergeTeam(parsePaste('Incineroar @ Sitrus Berry\n- Fake Out'), parsePaste('Incineroat (Incineroar) @ Sitrus Berry\n- Snarl'));
    expect(merged[0]).toMatchObject({ species: 'Incineroar', nickname: null });
    expect(merged[0]!.moves).toEqual(['Fake Out', 'Snarl']);
  });

  it('merges no more than six Pokémon', () => {
    const six = parsePaste(['A', 'B', 'C', 'D', 'E', 'F'].map((x) => `${x}\n- Protect`).join('\n\n'));
    expect(mergeTeam(six, parsePaste('G\n- Protect')).map((s) => s.species)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('finds the team a recording was played with, or none', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-teams-'));
    importTeam(dir, 'M-D', SUMMARY);
    const app = Fastify();
    opponentRoutes(app, dir);
    const match = async (you: string[]) => (await app.inject({ method: 'POST', url: '/api/my-teams/match', payload: { log: log(you) } })).json();
    expect(await match(['Raichu', 'Whimsicott'])).toEqual({ team: { id: 1, name: 'M-D' } });
    expect(await match(['Raichu', 'Garchomp'])).toEqual({ team: null }); // Garchomp isn't on it: Team Not Found
  });
});
