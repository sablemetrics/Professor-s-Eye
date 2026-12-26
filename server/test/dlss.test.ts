import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/app';
import { dlssArgs, dlssSize, type DlssSettings } from '../src/dlss';

const settings: DlssSettings = { height: 2160, upscale: true, model: 0, motion: true, sharpen: 0.2, fps: 120, neural: true, neuralStyle: 1, neuralIntensity: 1, neuralTone: 0.5, neuralStructure: 1, neuralSkin: 0, neuralMask: true };

describe('DLSS export', () => {
  it('sizes the output: even, never smaller than the source, at most 3×', () => {
    expect(dlssSize(1920, 1080, 2160)).toEqual({ width: 3840, height: 2160 });
    expect(dlssSize(1920, 1080, 0)).toEqual({ width: 1920, height: 1080 });
    expect(dlssSize(2560, 1440, 1440)).toEqual({ width: 2560, height: 1440 });
    expect(dlssSize(3840, 2160, 1440)).toEqual({ width: 3840, height: 2160 });
    expect(dlssSize(640, 360, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(dlssArgs(settings, 1920, 1080, '601')).toEqual(['in=1920x1080', 'out=3840x2160', 'matrix=601', 'sr=1', 'preset=0', 'motion=1', 'sharpen=0.2', 'fg=2',
      'nr=1', 'nrstyle=1', 'nrintensity=1', 'nrtone=0.5', 'nrstructure=1', 'nrskin=0', 'nrmask=1']);
  });

  it('makes a new file in Exports/, one job at a time, leaves the recording alone and cleans up a failure', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-dlss-test-'));
    const source = path.join(dir, 'game 1.mp4');
    fs.writeFileSync(source, 'original');
    let finish = (_error?: Error) => {};
    const app = buildServer({
      sablemetrics: { dir: null } as never,
      tutor: {
        recordingsDir: dir,
        python: process.execPath,
        settingsFile: path.join(dir, 'settings.json'),
        probe: () => 'hevc',
        dlss: (_input, output, _s, onProgress) => {
          fs.writeFileSync(output, 'better');
          onProgress(0.5);
          return { done: new Promise((ok, no) => (finish = (e) => (e ? no(e) : ok()))), cancel: () => finish(new Error('Cancelled.')) };
        },
      },
    });
    const url = '/api/tutor/recordings/game%201.mp4/export';
    const post = (s: object = settings) => app.inject({ method: 'POST', url, payload: { settings: s } });
    const ended = async () => {
      await new Promise((r) => setTimeout(r, 20));
      return (await app.inject({ url })).json().job;
    };
    expect((await post({ ...settings, height: 99 })).statusCode).toBe(400);
    expect((await post()).statusCode).toBe(202);
    expect((await app.inject({ url })).json().job).toMatchObject({ progress: 0.5, finishedAt: null });
    expect((await post()).statusCode).toBe(409);
    expect((await app.inject({ method: 'DELETE', url: '/api/tutor/recordings/game%201.mp4' })).statusCode).toBe(409); // in use
    finish();
    expect(await ended()).toMatchObject({ output: 'game 1 DLSS.mp4', error: null });
    expect(fs.readFileSync(path.join(dir, 'Exports', 'game 1 DLSS.mp4'), 'utf8')).toBe('better');

    // Again: a new name; cancelled: no half video left.
    expect((await post()).json().output).toBe('game 1 DLSS (2).mp4');
    await app.inject({ method: 'DELETE', url });
    expect((await ended()).error).toBe('Cancelled.');
    expect(fs.readdirSync(path.join(dir, 'Exports'))).toEqual(['game 1 DLSS.mp4']);
    // Raw: a plain copy.
    expect((await app.inject({ method: 'POST', url, payload: {} })).json().output).toBe('game 1.mp4');
    expect(await ended()).toMatchObject({ error: null });
    expect(fs.readFileSync(path.join(dir, 'Exports', 'game 1.mp4'), 'utf8')).toBe('original');
    expect(fs.readFileSync(source, 'utf8')).toBe('original');
    await app.close();
  });
});
