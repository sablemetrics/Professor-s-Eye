import { describe, expect, it } from 'vitest';
import { hpColour, leftOf } from '../src/pages/OverlayPage';

describe('stream overlay page', () => {
  it('counts what is left and colours HP as the game does', () => {
    expect([leftOf({ active: [], seen: 3, fainted: 1 }), leftOf(null)]).toEqual([3, 4]);
    expect([hpColour(80), hpColour(30), hpColour(10)]).toEqual(['#4ade80', '#facc15', '#f87171']);
  });
});
