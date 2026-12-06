import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/app';

describe('clips', () => {
  it('cuts a stretch into the Clips folder, names it, refuses bad ranges and serves it for download', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-clips-'));
    fs.writeFileSync(path.join(dir, 'game 1.mp4'), '0123456789');
    const asked: number[][] = [];
    const app = buildServer({
      sablemetrics: { dir: null } as never,
      tutor: {
        recordingsDir: dir,
        python: process.execPath,
        settingsFile: path.join(dir, 'settings.json'),
        probe: () => 'h264',
        // Stands in for ffmpeg: writes the output and notes the range.
        clip: (input, output, from, length) => (asked.push([from, length]), { cmd: process.execPath, args: ['-e', `require('fs').copyFileSync(${JSON.stringify(input)}, ${JSON.stringify(output)})`] }),
      },
    });
    const url = '/api/tutor/recordings/game%201.mp4/clip';
    expect((await app.inject({ method: 'POST', url, payload: { from: 30, to: 10 } })).statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url, payload: { from: 59, to: 95.5, label: 'Turn 2 / ../x' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().clip).toBe('game 1 Turn 2 _ .._x.mp4');
    expect(asked).toEqual([[59, 36.5]]);
    expect(fs.existsSync(path.join(dir, 'Clips', 'game 1 Turn 2 _ .._x.mp4'))).toBe(true);
    // The same label again: a new name, never an overwrite.
    expect((await app.inject({ method: 'POST', url, payload: { from: 59, to: 95.5, label: 'Turn 2 / ../x' } })).json().clip).toBe('game 1 Turn 2 _ .._x (2).mp4');
    const dl = await app.inject({ method: 'GET', url: `/api/tutor/clips/${encodeURIComponent('game 1 Turn 2 _ .._x.mp4')}` });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-disposition']).toMatch(/attachment/);
    expect((await app.inject({ method: 'GET', url: '/api/tutor/clips/..%2Fgame%201.mp4' })).statusCode).toBe(404);
  });
});
