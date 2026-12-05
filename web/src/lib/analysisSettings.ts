import type { AnalysisSettings } from '@sablemetrics/shared';

/**
 * This browser's own analysis settings (Settings › Analysis and App), so each person can tune how the
 * meta is weighed and shown without changing it for anyone else. Null = the server's settings.
 *
 * The server builds its own copy of the analysis for them (server/src/analysisVariants.ts): the
 * settings are registered once (POST /api/settings/variant → a key) and every request carries the key
 * in the `X-Analysis-Settings` header (lib/api.ts). Kept in localStorage.
 */
const KEY = 'sablemetrics.analysisSettings.v1';
export const VARIANT_HEADER = 'X-Analysis-Settings';

let variant: { key: string | null } | null = null; // null = not registered yet (this page load)
let registering: Promise<string | null> | null = null;

export function localSettings(): AnalysisSettings | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    return raw ? (JSON.parse(raw) as AnalysisSettings) : null;
  } catch {
    return null;
  }
}

/** Save this browser's settings (null: go back to the server's). */
export function setLocalSettings(s: AnalysisSettings | null): void {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    throw new Error('This browser could not save its settings (storage is full or blocked).');
  }
  forgetVariant();
}

/** Register again on the next request (the server restarted, or the settings changed). */
export function forgetVariant(): void {
  variant = null;
  registering = null;
}

/**
 * The header value for this browser's settings: null when it uses the server's (none saved, or the
 * same values). Registers with the server the first time.
 */
export async function variantKey(post: (settings: AnalysisSettings) => Promise<{ key: string | null }>): Promise<string | null> {
  const s = localSettings();
  if (!s) return null;
  if (variant) return variant.key;
  registering ??= post(s).then(
    (r) => {
      variant = { key: r.key };
      return r.key;
    },
    (e: unknown) => {
      registering = null;
      throw e;
    },
  );
  return registering;
}
