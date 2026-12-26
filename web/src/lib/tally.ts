import { useSyncExternalStore } from 'react';
import { load, save } from './storage';

/** The Win-Loss-Draw counter in the header: auto-recorded matches add to it, you can correct it, and it stays until Reset. */
export type Tally = { won: number; lost: number; draw: number };
const KEY = 'sablemetrics.tally';
const CHANGED = 'profeye-tally';

export function readTally(raw = load(KEY)): Tally {
  let t: Partial<Tally> | null = null;
  try {
    t = JSON.parse(raw ?? '{}') as Partial<Tally> | null;
  } catch {
    /* unreadable: start at 0 */
  }
  const n = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0);
  return { won: n(t?.won), lost: n(t?.lost), draw: n(t?.draw) };
}
const write = (t: Tally | null) => {
  save(KEY, t && JSON.stringify(t));
  window.dispatchEvent(new Event(CHANGED));
};
/** Adds `by` (−1 to take one away; never below 0). */
export const addToTally = (k: keyof Tally, by = 1) => {
  const t = readTally();
  write({ ...t, [k]: Math.max(0, t[k] + by) });
};
export const resetTally = () => write(null);

const subscribe = (f: () => void) => {
  window.addEventListener(CHANGED, f);
  return () => window.removeEventListener(CHANGED, f);
};
export const useTally = () => readTally(useSyncExternalStore(subscribe, () => load(KEY), () => null));
