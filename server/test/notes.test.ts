import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/app';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-notes-'));
  fs.writeFileSync(path.join(dir, 'game 1.webm'), '0123456789');
  fs.writeFileSync(path.join(dir, 'game 2.mp4'), '0123456789');
  const app = buildServer({
    sablemetrics: { dir: null } as never,
    tutor: { recordingsDir: dir, python: process.execPath, settingsFile: path.join(dir, 'settings.json'), probe: () => 'vp8' },
  });
  return { app, dir };
}
const note = (id: string, t: number, tags: string[] = [], text = 'x') => ({ id, t, turn: null, text, tags, createdAt: `2026-12-05T10:00:0${id.length}Z` });

describe('turn notes', () => {
  it('keeps notes per recording, sorted by time, listed for review with their recording', async () => {
    const { app } = setup();
    const url = (f: string) => `/api/tutor/recordings/${encodeURIComponent(f)}/notes`;
    expect((await app.inject({ method: 'GET', url: url('game 1.webm') })).json()).toEqual({ notes: [] });
    const put = await app.inject({ method: 'PUT', url: url('game 1.webm'), payload: { notes: [note('b', 90, ['misplay'], ' Should have protected '), note('a', 12.5, ['good-read'])] } });
    expect(put.statusCode).toBe(200);
    expect(put.json().notes.map((n: { id: string; text: string }) => [n.id, n.text])).toEqual([['a', 'x'], ['b', 'Should have protected']]);
    await app.inject({ method: 'PUT', url: url('game 2.mp4'), payload: { notes: [note('c', 5, ['check-calc'])] } });
    const all = (await app.inject({ method: 'GET', url: '/api/tutor/notes' })).json().notes as { file: string; id: string }[];
    expect(all.map((n) => `${n.file}:${n.id}`).sort()).toEqual(['game 1.webm:a', 'game 1.webm:b', 'game 2.mp4:c']);
  });

  it('refuses unknown tags and recordings, and drops a deleted recording’s notes', async () => {
    const { app, dir } = setup();
    const url = (f: string) => `/api/tutor/recordings/${encodeURIComponent(f)}/notes`;
    expect((await app.inject({ method: 'PUT', url: url('game 1.webm'), payload: { notes: [note('a', 1, ['tilted'])] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: url('nope.mp4'), payload: { notes: [] } })).statusCode).toBe(404);
    await app.inject({ method: 'PUT', url: url('game 2.mp4'), payload: { notes: [note('c', 5)] } });
    expect((await app.inject({ method: 'DELETE', url: '/api/tutor/recordings/game%202.mp4' })).statusCode).toBe(204);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'notes.json'), 'utf8'))).toEqual({});
  });

  it('a compressed recording (same name, .mp4) keeps its notes', async () => {
    const { app, dir } = setup();
    const url = (f: string) => `/api/tutor/recordings/${encodeURIComponent(f)}/notes`;
    await app.inject({ method: 'PUT', url: url('game 1.webm'), payload: { notes: [note('a', 3)] } });
    fs.renameSync(path.join(dir, 'game 1.webm'), path.join(dir, 'game 1.mp4'));
    expect((await app.inject({ method: 'GET', url: url('game 1.mp4') })).json().notes.map((n: { id: string }) => n.id)).toEqual(['a']);
  });
});
