import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/app';
import type { TutorOptions } from '../src/routes/tutor';

function setup(more: TutorOptions = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-categories-'));
  fs.writeFileSync(path.join(dir, 'game 1.webm'), '0123456789');
  fs.writeFileSync(path.join(dir, 'game 2.mp4'), '0123456789');
  const app = buildServer({
    sablemetrics: { dir: null } as never,
    tutor: {
      recordingsDir: dir,
      python: process.execPath,
      settingsFile: path.join(dir, 'settings.json'),
      probe: () => 'vp8',
      // "Compressing" copies the file: input → output.
      compress: (input, output) => ({ cmd: process.execPath, args: ['-e', 'require("fs").copyFileSync(process.argv[1], process.argv[2])', input, output] }),
      ...more,
    },
  });
  const send = async (method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, ...(payload && { payload }) });
  const status = async () => {
    const s = (await send('GET', '/api/tutor')).json();
    return { ...s.categories, of: Object.fromEntries(s.recordings.map((r: { file: string; category: string | null }) => [r.file, r.category])) };
  };
  return { app, dir, send, status };
}
const cat = (file: string) => `/api/tutor/recordings/${encodeURIComponent(file)}/category`;

describe('recording categories', () => {
  it('start in Default; moving one adds the category, whatever case it is typed in later', async () => {
    const { send, status } = setup();
    expect(await status()).toEqual({ names: [], current: null, of: { 'game 1.webm': null, 'game 2.mp4': null } });
    expect((await send('PUT', cat('game 1.webm'), { category: ' Tournament XYZ ' })).json().category).toBe('Tournament XYZ');
    expect((await send('PUT', cat('game 2.mp4'), { category: 'tournament xyz' })).json().category).toBe('Tournament XYZ');
    expect((await send('PUT', cat('game 2.mp4'), { category: 'default' })).json().category).toBeNull();
    expect(await status()).toEqual({ names: ['Tournament XYZ'], current: null, of: { 'game 1.webm': 'Tournament XYZ', 'game 2.mp4': null } });
    expect((await send('PUT', cat('nope.mp4'), { category: 'A' })).statusCode).toBe(404);
    expect((await send('PUT', cat('game 2.mp4'), { category: 'x'.repeat(61) })).statusCode).toBe(400);
  });

  it('put new recordings in the chosen one, and keep it through compressing', async () => {
    const { dir, send, status } = setup();
    await send('PUT', '/api/tutor/category', { name: 'Tournament XYZ' });
    const { file } = (await send('POST', '/api/tutor/recording', { on: true, type: 'video/webm' })).json().recording;
    fs.writeFileSync(path.join(dir, file), 'video');
    await send('PUT', '/api/tutor/category', { name: null }); // changing it later doesn't move that one
    await send('POST', '/api/tutor/recording', { on: false, file });
    const mp4 = file.replace('.webm', '.mp4');
    await expect.poll(async () => (await status()).of[mp4]).toBe('Tournament XYZ');
    const imported = (await send('POST', '/api/tutor/recording', { on: true, name: 'old.mp4' })).json().recording.file;
    expect((await status()).of[imported]).toBeNull();
  });

  it('stay with a recording named after its opponent', async () => {
    // The detector, stubbed: a match against Rival with a turn seen now.
    const detector = http.createServer((_req, res) => res.end(JSON.stringify({ opponent: 'Rival', log: [{ turn: 1, events: [], t: Date.now() / 1000 }] })));
    await new Promise<void>((ready) => detector.listen(0, '127.0.0.1', ready));
    const { send, status } = setup({ watchPort: (detector.address() as AddressInfo).port, command: () => ({ cmd: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] }) });
    await send('POST', '/api/tutor/watch', { on: true });
    await send('PUT', '/api/tutor/category', { name: 'Tournament XYZ' });
    const { file } = (await send('POST', '/api/tutor/recording', { on: true, type: 'video/mp4', auto: true })).json().recording;
    const named = (await send('POST', '/api/tutor/recording', { on: false, file })).json().file;
    expect(named).toBe(file.replace('.mp4', ' vs Rival.mp4'));
    expect((await status()).of[named]).toBe('Tournament XYZ');
    await send('POST', '/api/tutor/watch', { on: false });
    detector.close();
  });

  it('rename and delete: the recordings stay, and go along or back to Default', async () => {
    const { dir, send, status } = setup();
    await send('PUT', cat('game 1.webm'), { category: 'Regional' });
    await send('PUT', '/api/tutor/category', { name: 'Regional' });
    await send('PUT', cat('game 2.mp4'), { category: 'Ladder' });
    expect((await send('PATCH', '/api/tutor/categories/Regional', { name: 'ladder' })).statusCode).toBe(409);
    expect((await send('PATCH', '/api/tutor/categories/Regional', { name: 'Default' })).statusCode).toBe(409);
    expect((await send('PATCH', '/api/tutor/categories/Regional', { name: ' ' })).statusCode).toBe(400);
    expect((await send('PATCH', '/api/tutor/categories/Regional', { name: 'Regional / 50%' })).statusCode).toBe(200);
    expect(await status()).toMatchObject({ names: ['Ladder', 'Regional / 50%'], current: 'Regional / 50%', of: { 'game 1.webm': 'Regional / 50%' } });
    expect((await send('DELETE', `/api/tutor/categories/${encodeURIComponent('Regional / 50%')}`)).statusCode).toBe(204);
    expect(await status()).toEqual({ names: ['Ladder'], current: null, of: { 'game 1.webm': null, 'game 2.mp4': 'Ladder' } });
    expect((await send('DELETE', '/api/tutor/categories/nope')).statusCode).toBe(404);
    await send('DELETE', '/api/tutor/recordings/game%202.mp4');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'categories.json'), 'utf8'))).toEqual({ names: ['Ladder'], current: null, of: {} });
  });
});
