import { describe, expect, it } from 'vitest';
import sig from '../src/lib/streamerSignatures.json';
import { Cover, decode, shouldHide, type Signatures } from '../src/lib/streamer';

const fp = decode(sig as unknown as Signatures);
/** An RGB fingerprint as the RGBA a canvas gives. */
const rgba = (rgb: Uint8Array) => {
  const out = new Uint8ClampedArray((rgb.length / 3) * 4);
  for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) out.set([rgb[j]!, rgb[j + 1]!, rgb[j + 2]!, 255], i);
  return out;
};

describe('Streamer Mode', () => {
  it('has fingerprints for both kinds of screen', () => {
    expect(fp.hide.length).toBeGreaterThan(10);
    expect(fp.show.length).toBeGreaterThan(10);
    expect(fp.hide[0]!.length).toBe(fp.w * fp.h * 3);
  });

  it('hides the screens to hide, shows battle scenes, and hides what it has never seen', () => {
    expect(fp.hide.every((p) => shouldHide(rgba(p), fp))).toBe(true);
    expect(fp.show.filter((p) => !shouldHide(rgba(p), fp)).length).toBeGreaterThan(fp.show.length * 0.8);
    const noise = new Uint8ClampedArray(fp.w * fp.h * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 97) % 256));
    expect(shouldHide(noise, fp)).toBe(true); // fail closed
  });

  it('covers at once and reveals only after a safe stretch', () => {
    const c = new Cover(800);
    expect(c.update(false, 0)).toBe(true); // starts covered
    expect(c.update(false, 500)).toBe(true);
    expect(c.update(false, 800)).toBe(false);
    expect(c.update(true, 816)).toBe(true); // a menu: covered on its first frame
    expect(c.update(false, 1200)).toBe(true);
    expect(c.update(false, 1999)).toBe(true);
    expect(c.update(false, 2000)).toBe(false); // 800 ms after the screen first looked safe again
  });
});
