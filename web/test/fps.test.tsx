import { describe, expect, it } from 'vitest';
import { pictureChanges } from '../src/components/Fps';

const picture = (level: number, noisy = 0) => new Uint8ClampedArray(240 * 135 * 4).fill(level).fill(level + 60, 0, noisy * 4);

describe('FPS counter', () => {
  it('counts a repeated picture once, compression noise included', () => {
    const changed = pictureChanges();
    // 30 pictures a second in a 60 Hz signal: each comes again, slightly different.
    const seen = [picture(0), picture(0, 3), picture(100), picture(100, 40), picture(0), picture(0, 40)].map(changed);
    expect(seen).toEqual([true, false, true, false, true, false]);
  });
  it('never misses a small change twice', () => {
    const changed = pictureChanges();
    [picture(0), picture(100)].forEach(changed);
    expect([changed(picture(100, 10)), changed(picture(100, 10))]).toEqual([false, true]);
  });
});
