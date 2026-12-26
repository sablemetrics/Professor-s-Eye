import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { dlssSize as serverSize } from '../../server/src/dlss';
import { DlssBlocked, DlssOptions } from '../src/components/Dlss';
import { DLSS_DEFAULTS, cleanDlss, dlssSize, dlssSummary, readFinished, usableDlss, type DlssInfo } from '../src/lib/dlss';

const info: DlssInfo = { available: true, maxFps: 180, neural: true, folder: 'C:/app/dlss', gpu: 'RTX', reason: '', live: true };

describe('finished frames', () => {
  it('are cut out of the stream, however it is chopped up', async () => {
    const one = (len: number, at: number) => {
      const b = Buffer.alloc(20 + len, at);
      [len, at, 2, 1].forEach((v, i) => b.writeUInt32LE(v, i * 4));
      b.writeFloatLE(5.5, 16);
      return b;
    };
    const all = new Uint8Array(Buffer.concat([one(7, 1), one(30, 2), one(9, 3).subarray(0, 25)])); // the last is cut short
    for (const size of [1, 19, 26, 100]) {
      let i = 0;
      const body = new ReadableStream({ type: 'bytes', pull: (c) => (i < all.length ? c.enqueue(all.slice(i, (i += size))) : (c.close(), c.byobRequest?.respond(0))) });
      const got: unknown[] = [];
      await readFinished(body, (f) => got.push(f));
      expect(got).toEqual([{ frame: new Uint8Array(7).fill(1), at: 1, of: 2, gap: 1, ms: 5.5 }, { frame: new Uint8Array(30).fill(2), at: 2, of: 2, gap: 1, ms: 5.5 }]);
    }
  });
});

describe('DLSS settings', () => {
  it('keeps valid remembered settings and drops the rest', () => {
    expect(cleanDlss(null)).toEqual({ ...DLSS_DEFAULTS, on: false });
    expect(cleanDlss({ on: true, height: 2160, model: 99, sharpen: 7, fps: 240 })).toEqual({ ...DLSS_DEFAULTS, on: true, height: 2160, sharpen: 1 });
  });
  it('sizes the picture as the server does', () => {
    for (const [w, h, to] of [[1920, 1080, 2160], [1280, 720, 1440], [640, 360, 2160], [3840, 2160, 0]] as const) expect(dlssSize(w, h, to)).toEqual(serverSize(w, h, to));
  });
  it('exports only what the card can do, and says what', () => {
    const s = usableDlss({ ...info, maxFps: 60, neural: false }, { ...DLSS_DEFAULTS, on: true, fps: 180, neural: true, sharpen: 0.2 });
    expect(s).toEqual({ ...DLSS_DEFAULTS, fps: 60, sharpen: 0.2 }); // no `on`: the server refuses it
    expect(dlssSummary(s)).toBe('1440p, Super Resolution, up to 60 fps, sharpening 20%');
  });
  it('says how to add DLSS 5 without its DLL, and what a bad file does', () => {
    const html = (neural: boolean) => renderToStaticMarkup(<DlssOptions info={{ ...info, neural }} value={{ ...DLSS_DEFAULTS, on: true, neural: true }} onChange={() => {}} idPrefix="t" />);
    expect(html(true)).toContain('Skin detail');
    expect(html(false)).not.toContain('Skin detail');
    expect(html(false)).toContain('put your own <code>nvngx_dlssnr.dll</code>');
    expect(renderToStaticMarkup(<DlssBlocked info={{ ...info, reason: 'x.dll isn’t as NVIDIA signed it.' }} />)).toContain('x.dll');
  });
  it('offers only the frame rates the card can make', () => {
    const html = (maxFps: number) => renderToStaticMarkup(<DlssOptions info={{ ...info, maxFps }} value={{ ...DLSS_DEFAULTS, on: true }} onChange={() => {}} idPrefix="t" />);
    expect(html(180)).toContain('180 fps');
    expect(html(120)).not.toContain('180 fps');
    expect(html(0)).not.toContain('Frame Generation');
  });
});
