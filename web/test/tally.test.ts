import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addToTally, readTally, resetTally } from '../src/lib/tally';

beforeEach(() => {
  const m = new Map<string, string>();
  const localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage }));
});

describe('Win-Loss-Draw counter', () => {
  it('adds, takes away (never below 0) and resets', () => {
    addToTally('won');
    addToTally('won');
    addToTally('lost');
    addToTally('draw', -1);
    expect(readTally()).toEqual({ won: 2, lost: 1, draw: 0 });
    addToTally('won', -1);
    expect(readTally().won).toBe(1);
    resetTally();
    expect(readTally()).toEqual({ won: 0, lost: 0, draw: 0 });
  });
  it('reads anything unexpected as 0', () => {
    for (const raw of ['nonsense', 'null', '{"won":-2,"lost":"x","draw":1.5}']) expect(readTally(raw)).toEqual({ won: 0, lost: 0, draw: 0 });
  });
});
