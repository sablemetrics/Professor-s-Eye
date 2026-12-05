import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { TutorGameLog } from '@sablemetrics/shared';
import { calculateDamage } from '@sablemetrics/shared/damage';
import { opponentRoutes } from '../src/opponent';
import { hitsOf, reverseOpponent, type Dex } from '../src/reverse';

const z = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const dex: Dex = {
  pokemon: [
    { slug: 'venusaur', name: 'Venusaur', form: null, types: ['Grass', 'Poison'], base: { hp: 80, atk: 82, def: 83, spa: 100, spd: 100, spe: 80 } },
    { slug: 'charizard', name: 'Charizard', form: null, types: ['Fire', 'Flying'], base: { hp: 78, atk: 84, def: 78, spa: 109, spd: 85, spe: 100 } },
    { slug: 'indeedee-f', name: 'Indeedee', form: 'F', types: ['Psychic', 'Normal'], base: { hp: 70, atk: 55, def: 65, spa: 95, spd: 105, spe: 85 } },
  ],
  learnsets: { venusaur: ['Giga Drain', 'Protect', 'Sludge Bomb'], charizard: ['Heat Wave', 'Protect'], 'indeedee-f': ['Follow Me', 'Trick Room'] },
};
const yours = 'Charizard @ Life Orb\nAbility: Blaze\nTimid Nature\nSPs: 2 HP / 32 SpA / 32 Spe\n- Heat Wave\n- Protect';
const side = (seen: Record<string, { moves: string[]; item?: string }>) => ({
  active: [],
  fainted: [],
  seen: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, { ...v, hp: null, mega: false }])),
});

/** Their Venusaur (truly Modest, 32 Sp. Atk) Sludge Bombs your Charizard, moving after it; Life Orb recoil follows. */
function recording(): TutorGameLog {
  const truth = calculateDamage({
    attacker: { species: 'venusaur', ability: 'Chlorophyll', nature: 'Modest', sp: { ...z, spa: 32, hp: 32 } },
    defender: { species: 'charizard', ability: 'Blaze', item: 'Life Orb', nature: 'Timid', sp: { ...z, hp: 2, spa: 32, spe: 32 } },
    move: { name: 'Sludge Bomb' },
  });
  const dealt = Math.round(((truth.minPercent + truth.maxPercent) / 2) * 10) / 10;
  return {
    turn: 1,
    sides: { you: side({ Charizard: { moves: ['Protect'] } }), foe: side({ Venusaur: { moves: ['Sludge Bomb'] } }) },
    field: { weather: null, terrain: null, trick_room: 0, tailwind: { you: 0, foe: 0 } },
    result: null,
    prompt: null,
    preview: { you: ['Charizard'], foe: ['Venusaur'] },
    log: [
      {
        turn: 1,
        hp: { 'you:Charizard': 100, 'foe:Venusaur': 100 },
        events: [
          { type: 'move_used', actor: 'Charizard', move: 'Protect' },
          { type: 'move_used', actor: 'Venusaur', foe: true, move: 'Sludge Bomb' },
          { type: 'hp', actor: 'Charizard', from: 100, hp: 100 - dealt },
          { type: 'item', actor: 'Charizard', item: 'Life Orb' },
          { type: 'hp', actor: 'Charizard', from: 100 - dealt, hp: 90 - dealt },
        ],
      },
    ],
    speed: [{ turn: 1, how: 'moves', order: [{ actor: 'Charizard', foe: false, what: 'Flamethrower' }, { actor: 'Venusaur', foe: true, what: 'Sludge Bomb' }] }],
  };
}

describe("View Opponent's Team, on its own", () => {
  it('reads damaging hits only (not Life Orb recoil), with the HP at the time', () => {
    const hits = hitsOf(recording());
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ attacker: 'Venusaur', attackerFoe: true, move: 'Sludge Bomb', target: 'Charizard', from: 100 });
  });

  it('shows only what was seen, and works their stats back from damage and Speed order given your team', () => {
    const r = reverseOpponent(recording(), yours, dex);
    const v = r.mons[0]!;
    expect(v.seen).toEqual({ moves: ['Sludge Bomb'], item: null, ability: null });
    expect(v.slot.moves).toEqual(['Sludge Bomb']); // nothing guessed
    expect(v.speed.max).not.toBeNull(); // it moved after your Charizard
    const speed = v.clues.find((c) => c.kind === 'speed')!.text; // says what was seen and why it means Speed
    expect(speed).toMatch(/^Turn 1: it used Sludge Bomb after your Charizard's Flamethrower\. Moves of the same priority go fastest first, so it's no faster than your Charizard \(Speed \d+\): Speed \d+ or less$/);
    expect(v.natures).toContain('Modest');
    expect(v.stats.spa!.plus![1]).toBe(32); // the truth (Modest, 32) is in the + nature range
    expect(v.clues.every((c) => c.fits)).toBe(true);
    expect(r.paste).toContain('Venusaur');
    const blind = reverseOpponent(recording(), '', dex); // no team imported: what it showed, no stats
    expect(blind.yours).toBe(false);
    expect(blind.mons[0]!.natures).toBeNull();
    expect(blind.mons[0]!.seen.moves).toEqual(['Sludge Bomb']);
  });

  it('links nicknames by their moves, and team preview forms to the names the battle used', () => {
    const nick = JSON.parse(JSON.stringify(recording()).replaceAll('"Venusaur"', '"Sparky"').replaceAll('"Charizard"', '"Blaze"')) as TutorGameLog;
    nick.preview = { you: ['Charizard'], foe: ['Venusaur'] };
    const r = reverseOpponent(nick, yours, dex);
    expect(r.missing).toEqual([]);
    expect(r.mons[0]!.seen.moves).toEqual(['Sludge Bomb']);
    expect(r.mons[0]!.natures).toContain('Modest');
    const form = { ...recording(), preview: { you: [], foe: ['Indeedee-F'] }, sides: { you: side({}), foe: side({ Indeedee: { moves: ['Trick Room', 'Follow Me'] } }) } };
    form.log = [{ turn: 0, events: [{ type: 'ability', actor: 'Indeedee', foe: true, ability: 'Psychic Surge' }] }];
    expect(reverseOpponent(form, '', dex).mons[0]!.seen).toEqual({ moves: ['Trick Room', 'Follow Me'], item: null, ability: 'Psychic Surge' });
  });

  it('reads a hit after a protected target, and works out an item that never came up from its damage', () => {
    const truth = calculateDamage({
      attacker: { species: 'venusaur', ability: 'Chlorophyll', item: 'Poison Barb', nature: 'Modest', sp: { ...z, spa: 32 } },
      defender: { species: 'charizard', ability: 'Blaze', item: 'Life Orb', nature: 'Timid', sp: { ...z, hp: 2, spa: 32, spe: 32 } },
      move: { name: 'Sludge Bomb' },
    });
    const dealt = Math.round(((truth.minPercent + truth.maxPercent) / 2) * 10) / 10;
    const log = recording();
    log.speed = [];
    log.log[0]!.events = [
      { type: 'move_used', actor: 'Venusaur', foe: true, move: 'Sludge Bomb' },
      { type: 'protected', actor: 'Gholdengo' },
      { type: 'hp', actor: 'Charizard', from: 100, hp: 100 - dealt },
    ];
    expect(hitsOf(log)).toHaveLength(1);
    const v = reverseOpponent(log, yours, dex).mons[0]!;
    expect(v.items?.fits[0]).toBe('Poison Barb'); // no item is too weak; a Life Orb would have shown
    expect(v.items?.fits).not.toContain('Life Orb');
    expect(v.slot.item).toBe('Poison Barb');
    expect(v.clues.every((c) => c.fits)).toBe(true);
  });

  it('keeps your teams, picks the one that matches the recording, and calls out a team that does not', async () => {
    const app = Fastify();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-team-'));
    opponentRoutes(app, dir, dex);
    expect((await app.inject({ method: 'GET', url: '/api/my-teams' })).json()).toEqual([]);
    expect((await app.inject({ method: 'POST', url: '/api/my-teams', payload: { paste: '' } })).statusCode).toBe(400);
    const typo = await app.inject({ method: 'POST', url: '/api/my-teams', payload: { paste: 'Charizzard @ Life Orb\n- Heat Wave' } });
    expect(typo.statusCode).toBe(400);
    expect(typo.json().message).toMatch(/Charizzard/);
    const other = (await app.inject({ method: 'POST', url: '/api/my-teams', payload: { name: 'Grass', paste: 'Venusaur\n- Giga Drain' } })).json();
    const right = (await app.inject({ method: 'POST', url: '/api/my-teams', payload: { name: 'Fire', paste: yours } })).json();
    expect(right).toMatchObject({ id: 2, name: 'Fire', species: ['Charizard'] });

    const auto = (await app.inject({ method: 'POST', url: '/api/opponent-team', payload: { log: recording() } })).json();
    expect(auto).toMatchObject({ auto: true, team: { name: 'Fire' }, mismatch: [] });
    expect(auto.result.mons[0].natures).toContain('Modest');
    const wrong = (await app.inject({ method: 'POST', url: '/api/opponent-team', payload: { log: recording(), team: other.id } })).json();
    expect(wrong).toMatchObject({ auto: false, team: { name: 'Grass' }, mismatch: ['Charizard'] });

    await app.inject({ method: 'PUT', url: `/api/my-teams/${other.id}`, payload: { name: 'Grass 2' } });
    await app.inject({ method: 'DELETE', url: `/api/my-teams/${right.id}` });
    expect((await app.inject({ method: 'GET', url: '/api/my-teams' })).json().map((t: { name: string }) => t.name)).toEqual(['Grass 2']);
  });

  it('saves each team as its own file in the shared Teams/ folder, in the format Sablemetrics reads', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-team-'));
    const app = Fastify();
    opponentRoutes(app, dir, dex);
    // A team Sablemetrics wrote is one of yours here too.
    fs.writeFileSync(path.join(dir, '4.json'), JSON.stringify({ id: 4, name: 'From the builder', slots: [], paste: 'Venusaur\n- Giga Drain', app: 'sablemetrics' }));
    const t = (await app.inject({ method: 'POST', url: '/api/my-teams', payload: { name: 'Fire', paste: yours } })).json();
    expect(t.id).toBe(5); // after the highest id of any app
    const file = JSON.parse(fs.readFileSync(path.join(dir, '5.json'), 'utf8'));
    expect(file).toMatchObject({ id: 5, name: 'Fire', app: 'professorseye', species: ['charizard'], paste: yours });
    expect(file.slots[0]).toMatchObject({ species: 'charizard', item: 'Life Orb', nature: 'Timid', moves: ['Heat Wave', 'Protect', '', ''] });
    expect((await app.inject({ method: 'GET', url: '/api/my-teams' })).json().map((x: { name: string }) => x.name)).toEqual(['From the builder', 'Fire']);
  });
});
