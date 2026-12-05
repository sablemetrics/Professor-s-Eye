import { useEffect, useState } from 'react';

/**
 * Connection state for the offline banner: the browser's online flag, plus whether the last API
 * response came from the service worker's cache (server unreachable, header x-sablemetrics-offline).
 */
let fromCache = false;
const listeners = new Set<() => void>();

export function noteResponse(res: Response) {
  const cached = res.headers.get('x-sablemetrics-offline') === '1';
  if (cached !== fromCache) {
    fromCache = cached;
    listeners.forEach((l) => l());
  }
}

export function useOffline(): boolean {
  const [state, setState] = useState(() => !navigator.onLine || fromCache);
  useEffect(() => {
    const update = () => setState(!navigator.onLine || fromCache);
    listeners.add(update);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      listeners.delete(update);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return state;
}
