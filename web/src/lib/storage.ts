/** localStorage that never throws (private windows and blocked storage just forget). */
export function load(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function save(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

/**
 * The keys' prefix before the 2026-12-01 rename. Run once at startup (main.tsx), before anything reads a setting: each
 * value still under it moves to its `sablemetrics.` key (one already there wins). Delete this before the public
 * repository starts (DEVELOPMENT_PLAN.md, the 2026-12-01 rename entry).
 */
const RENAMED_PREFIX = 'billspc.';
export function moveRenamedKeys() {
  try {
    const ls = window.localStorage;
    const old = Array.from({ length: ls.length }, (_, i) => ls.key(i)).filter((k): k is string => !!k?.startsWith(RENAMED_PREFIX));
    for (const k of old) {
      const to = 'sablemetrics.' + k.slice(RENAMED_PREFIX.length);
      if (ls.getItem(to) === null) ls.setItem(to, ls.getItem(k)!);
      ls.removeItem(k);
    }
  } catch {
    // no storage: nothing to move
  }
}
