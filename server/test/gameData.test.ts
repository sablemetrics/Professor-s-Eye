import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GAME_DATA_FILES, gameDataStatus, publishedDex, pullGameData, readCsv } from '../src/gameData';

const CSV: Record<string, string> = {
  'pokemon.csv':
    'dex_no,name,form,slug,type1,type2,hp,atk,def,spa,spd,spe,is_mega,mega_base,mega_stone,height_m,weight_kg,unknown\n' +
    '894,Regieleki,,regieleki,Electric,,80,100,50,100,50,200,0,,,1.2,145,[]\n' +
    '398,Staraptor,Mega,staraptor-mega,Fighting,Flying,85,140,100,60,90,110,1,staraptor,Staraptite,1.2,24.9,[]\n',
  'abilities.csv': 'name,slug,effect_text\nTransistor,transistor,"Powers up Electric-type moves, a lot."\n',
  'items.csv': 'name,slug\nChoice Specs,choice-specs\n',
  'moves.csv': 'name,slug\nRising Voltage,rising-voltage\n',
  'pokemon_abilities.csv': 'pokemon,ability,slot\nregieleki,Transistor,normal\nstaraptor-mega,Intimidate,normal\n',
  'learnsets.csv': 'pokemon,move\nregieleki,Rising Voltage\n',
  'manifest.json': '{"format":"sablemetrics-db"}',
};

/** GitHub as the pull sees it: the data/ folder's latest commit, and its files at that commit. */
function github(sha: string, calls: string[] = []): typeof fetch {
  return (async (url: string) => {
    calls.push(url);
    if (url.includes('/commits?')) return new Response(JSON.stringify([{ sha, commit: { committer: { date: '2026-12-06T00:00:00Z' } } }]));
    const file = url.split('/').pop()!;
    return CSV[file] && url.includes(`/${sha}/data/`) ? new Response(CSV[file]) : new Response('', { status: 404 });
  }) as typeof fetch;
}

const before = process.env.PROFEYE_GAME_DATA;
afterEach(() => {
  if (before === undefined) delete process.env.PROFEYE_GAME_DATA;
  else process.env.PROFEYE_GAME_DATA = before;
});

describe('the published database, pulled and used as it is', () => {
  it('reads CSV as published (quoted commas, quotes, line breaks)', () => {
    expect(readCsv('a,b\r\n"x, ""y""","line\nbreak"\n1,\n')).toEqual([
      { a: 'x, "y"', b: 'line\nbreak' },
      { a: '1', b: '' },
    ]);
  });

  it('pulls the files at the latest commit, unchanged, and only again when there is a newer one', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-gamedata-'));
    process.env.PROFEYE_GAME_DATA = dir;
    expect(gameDataStatus()).toMatchObject({ hasData: false, version: null });
    expect(publishedDex()).toBeNull();

    const s = await pullGameData(github('abc'));
    expect(s).toMatchObject({ hasData: true, version: 'abc', error: null, source: 'sablemetrics/database/data' });
    for (const f of GAME_DATA_FILES) expect(fs.readFileSync(path.join(dir, f), 'utf8')).toBe(CSV[f]);

    const dex = publishedDex()!;
    expect(dex.pokemon.map((p) => p.slug)).toEqual(['regieleki', 'staraptor-mega']);
    expect(dex.pokemon[1]).toMatchObject({ megaOf: 'staraptor', stone: 'Staraptite', ability: 'Intimidate', types: ['Fighting', 'Flying'] });
    expect(dex.learnsets.regieleki).toEqual(['Rising Voltage']);

    const calls: string[] = [];
    await pullGameData(github('abc', calls));
    expect(calls).toHaveLength(1); // the same commit: nothing downloaded

    const failed = await pullGameData(async () => new Response('', { status: 403 }));
    expect(failed).toMatchObject({ hasData: true, version: 'abc' }); // the last good copy stays
    expect(failed.error).toMatch(/403/);
  });
});
