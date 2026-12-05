import { useEffect, useState } from 'react';

/**
 * Hash routing (#/path), so the app works from any host on the LAN and from a static build
 * without server rewrites.
 */
const current = () => window.location.hash.replace(/^#/, '') || '/';

export function useRoute(): string {
  const [route, setRoute] = useState(current);
  useEffect(() => {
    const onChange = () => {
      setRoute(current());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export const href = (path: string) => `#${path}`;

export function navigate(path: string) {
  window.location.hash = path;
}

/** Path segments without the query: "/pokemon/garchomp" → ["pokemon", "garchomp"]. */
export const segments = (route: string) =>
  route.split('?')[0]!.split('/').filter(Boolean).map(decodeURIComponent);

/** The first path segment, for highlighting navigation ("/pokemon/garchomp" → "/pokemon"). */
export const section = (route: string) => `/${route.split('/')[1] ?? ''}`;

/** Query parameters of a hash route: "/calc?p1=garchomp" → URLSearchParams. */
export const query = (route: string) => new URLSearchParams(route.split('?')[1] ?? '');
