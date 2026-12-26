import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/app';
import { tutorCommand, type Sablemetrics } from '../src/sablemetrics';
import { compressCommand, openCommand, pythonPath } from '../src/platform';
import { loadDex } from '../src/reverse';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A folder with BillBot (sim/billbot) and its Python (stand-in files). */
function sablemetricsDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-sablemetrics-'));
  fs.mkdirSync(path.join(dir, 'sim', 'billbot'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'sim', 'billbot', 'player.py'), '');
  const py = process.platform === 'win32' ? path.join(dir, 'sim', '.venv', 'Scripts', 'python.exe') : path.join(dir, 'sim', '.venv', 'bin', 'python');
  fs.mkdirSync(path.dirname(py), { recursive: true });
  fs.writeFileSync(py, '');
  return dir;
}

function setup(b: Sablemetrics) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-recordings-'));
  fs.writeFileSync(path.join(dir, 'game 1.mp4'), '0123456789');
  const app = buildServer({
    sablemetrics: b,
    tutor: {
      recordingsDir: dir,
      python: process.execPath,
      settingsFile: path.join(dir, 'settings.json'),
      probe: () => 'vp8',
      // The reader: writes the .log.json `sim tutor log` would (and notes how it was run).
      command: (args) => {
        const out = args[0] === 'log' ? args[1]!.replace(/\.mp4$/, '.log.json') : '';
        return { cmd: process.execPath, args: ['-e', out ? `require('fs').writeFileSync(${JSON.stringify(out)}, '{"turn":1}')` : ''] };
      },
    },
  });
  return { app, dir };
}

/** A small stand-in for the shared database: one format, one Pokémon and its Mega, a move, and a translated name. */
function sharedDatabase(): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-db-')), 'sablemetrics.db');
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE formats (id INTEGER PRIMARY KEY, name TEXT, slug TEXT, kind TEXT, source TEXT, is_deletable INTEGER, gimmick TEXT,
      created_at TEXT, starts_on TEXT, ends_on TEXT);
    CREATE TABLE tournaments (id INTEGER PRIMARY KEY, format_id INTEGER, name TEXT, date TEXT);
    CREATE TABLE teams (id INTEGER PRIMARY KEY, tournament_id INTEGER, record_w INTEGER, record_l INTEGER, placement INTEGER);
    CREATE TABLE team_members (team_id INTEGER, pokemon_id INTEGER);
    CREATE TABLE pokemon (id INTEGER PRIMARY KEY, dex_no INTEGER, name TEXT, form TEXT, slug TEXT, type1 TEXT, type2 TEXT, image_path TEXT,
      hp INTEGER, atk INTEGER, def INTEGER, spa INTEGER, spd INTEGER, spe INTEGER, is_mega INTEGER, mega_base_id INTEGER, mega_stone_item_id INTEGER);
    CREATE TABLE moves (id INTEGER PRIMARY KEY, slug TEXT, name TEXT, type TEXT, category TEXT);
    CREATE TABLE items (id INTEGER PRIMARY KEY, slug TEXT, name TEXT, image_path TEXT);
    CREATE TABLE abilities (id INTEGER PRIMARY KEY, slug TEXT, name TEXT);
    CREATE TABLE pokemon_abilities (pokemon_id INTEGER, ability_id INTEGER, slot TEXT);
    CREATE TABLE learnsets (pokemon_id INTEGER, move_id INTEGER);
    CREATE TABLE natures (name TEXT);
    CREATE TABLE localized_names (kind TEXT, slug TEXT, lang TEXT, name TEXT, description TEXT);
    INSERT INTO formats VALUES (4, 'Regulation M-C', 'regulation-m-c', 'regulation', 'auto', 1, 'mega', '2026-01-01', NULL, NULL);
    INSERT INTO pokemon VALUES (1, 6, 'Charizard', NULL, 'charizard', 'Fire', 'Flying', NULL, 78, 84, 78, 109, 85, 100, 0, NULL, NULL),
      (2, 6, 'Charizard', 'Mega-Y', 'charizard-mega-y', 'Fire', 'Flying', NULL, 78, 104, 78, 159, 115, 100, 1, 1, 1);
    INSERT INTO items VALUES (1, 'charizardite-y', 'Charizardite Y', NULL);
    INSERT INTO abilities VALUES (1, 'drought', 'Drought');
    INSERT INTO pokemon_abilities VALUES (2, 1, 'normal');
    INSERT INTO moves VALUES (1, 'heat-wave', 'Heat Wave', 'Fire', 'special');
    INSERT INTO learnsets VALUES (1, 1);
    INSERT INTO localized_names VALUES ('pokemon', 'charizard', 'ja', 'リザードン', NULL), ('move', 'heat-wave', 'ja', 'ねっぷう', NULL);
  `);
  db.close();
  return file;
}

describe("Professor's Eye's server", () => {
  it('serves the recordings API shared with Sablemetrics', async () => {
    const { app, dir } = setup({ dir: null });
    const s = (await app.inject({ url: '/api/tutor' })).json();
    expect(s.recordings.map((r: { file: string }) => r.file)).toEqual(['game 1.mp4']);
    const rev = await app.inject({ method: 'POST', url: '/api/tutor/review', payload: { file: 'game 1.mp4' } });
    expect(rev.statusCode).toBeLessThan(300);
    for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, 'game 1.log.json')); i++) await sleep(20);
    expect((await app.inject({ url: '/api/tutor' })).json().recordings[0].hasLog).toBe(true);
  });

  it('says what it has, and answers empty lists before the shared database is there', async () => {
    const { app } = setup({ dir: null });
    const v = (await app.inject({ url: '/api/profeye' })).json();
    expect(v.billbot).toEqual({ found: false, review: false });
    expect(v.database).toBe(false);
    expect((await app.inject({ url: '/api/saved-teams' })).json()).toEqual([]);
    expect((await app.inject({ url: '/api/formats' })).json()).toEqual([]);
    expect((await app.inject({ url: '/api/dex' })).json().pokemon).toEqual([]);
  });

  it('reads the shared database directly (no Sablemetrics running): formats, the Pokémon index, names, the game data', async () => {
    process.env.PROFEYE_DB = sharedDatabase();
    try {
      const { app } = setup({ dir: sablemetricsDir() });
      const v = (await app.inject({ url: '/api/profeye' })).json();
      expect(v).toMatchObject({ billbot: { found: true, review: true }, database: true });
      expect((await app.inject({ url: '/api/formats' })).json()).toMatchObject([{ id: 4, name: 'Regulation M-C', tournamentCount: 0 }]);
      const dex = (await app.inject({ url: '/api/dex' })).json();
      expect(dex.pokemon.map((p: { slug: string }) => p.slug)).toEqual(['charizard', 'charizard-mega-y']);
      expect(dex.moves[0]).toMatchObject({ name: 'Heat Wave' });
      expect((await app.inject({ url: '/api/names/ja' })).json()).toMatchObject({ pokemon: { charizard: 'リザードン' }, move: { 'Heat Wave': 'ねっぷう' } });
      // View Opponent's Team's game data comes from it too (base stats, which stone makes which Mega, learnsets).
      const game = loadDex();
      expect(game.pokemon.find((p) => p.slug === 'charizard-mega-y')).toMatchObject({ megaOf: 'charizard', stone: 'Charizardite Y', ability: 'Drought', base: { spa: 159 } });
      expect(game.learnsets.charizard).toEqual(['Heat Wave']);
    } finally {
      delete process.env.PROFEYE_DB;
    }
  });

  it('has Sablemetrics run BillBot’s review; everything else runs on its own reader', () => {
    const dir = sablemetricsDir();
    const run = tutorCommand('/profeye/python', { dir });
    expect(run(['watch', '/frames', '--port', '8795'])).toEqual({ cmd: '/profeye/python', args: ['-m', 'sim', 'tutor', 'watch', '/frames', '--port', '8795'] });
    expect(run(['log', '/r/game.mp4'])).toEqual({ cmd: '/profeye/python', args: ['-m', 'sim', 'tutor', 'log', '/r/game.mp4'] });
    const review = run(['log', '/r/game.mp4', '--team', '3']);
    expect(review.cmd).toContain(path.join(dir, 'sim', '.venv'));
    expect(review.args.slice(0, 1)).toEqual(['-c']);
    expect(review.args[1]).toContain(JSON.stringify(dir));
    expect(review.args.slice(2)).toEqual(['tutor', 'log', '/r/game.mp4', '--team', '3']);
    // Without BillBot the reader does it (and says the review needs BillBot).
    expect(tutorCommand('/profeye/python', { dir: null })(['log', '/r/g.mp4', '--team', '3']).cmd).toBe('/profeye/python');
  });

  it('fills in each OS’s steps', () => {
    expect(compressCommand('darwin')('a.webm', 'b.mp4', 2000).args).toEqual(expect.arrayContaining(['hevc_videotoolbox', '2000k', '2500k']));
    // An NVIDIA card compresses when there is one; software is held to part of the processor.
    expect(compressCommand('win32', () => true)('a.webm', 'b.mp4', 700).args).toEqual(expect.arrayContaining(['hevc_nvenc', '700k', '875k']));
    const software = compressCommand('win32', () => false)('a.webm', 'b.mp4', 700).args;
    expect(software).toContain('libx265');
    expect(software.join(' ')).toMatch(/pools=\d+/);
    expect(compressCommand('linux', () => false)('a.webm', 'b.mp4', 12000).args.at(-1)).toBe('b.mp4');
    expect(openCommand('darwin')('/x').cmd).toBe('open');
    expect(openCommand('win32')('C:\\x').cmd).toBe('explorer');
    expect(openCommand('linux')('/x').cmd).toBe('xdg-open');
    const saved = process.env.PROFEYE_PYTHON;
    delete process.env.PROFEYE_PYTHON;
    expect(pythonPath('/root', 'win32')).toBe(path.join('/root', 'sim', '.venv', 'Scripts', 'python.exe'));
    expect(pythonPath('/root', 'linux')).toBe(path.join('/root', 'sim', '.venv', 'bin', 'python'));
    if (saved) process.env.PROFEYE_PYTHON = saved;
  });
});
