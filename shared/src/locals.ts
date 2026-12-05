/**
 * Locals (local in-person VGC events near a zip code, from events.pokemon.com).
 *
 * The import is rate-limited (the site's WAF is sensitive to request velocity), so we pull
 * as much as possible in one pass — every event we can find within the import radius, with
 * its venue's coordinates — and store it locally. From then on, the Locals page searches
 * the local database by zip + miles, computing distance client-side, with no further
 * requests to the origin site.
 *
 * `LOCALS_MILES_MIN` / `LOCALS_MILES_MAX` bound the miles slider in the UI and are enforced
 * by `clampLocalsMiles` on both the server and the client, so a bad query can't slip through.
 *
 * NOTE: events.pokemon.com caps the locator's search radius at 100 miles, so `LOCALS_MILES_MAX`
 * is 100 — asking the origin for a wider radius would be meaningless (and it clamps/rejects it).
 */
export const LOCALS_MILES_MIN = 25;
/** The origin's hard cap on the search radius (events.pokemon.com allows at most 100 miles). */
export const LOCALS_MILES_MAX = 100;
export const LOCALS_MILES_DEFAULT = 100;

/** Clamp a user-supplied miles value into [LOCALS_MILES_MIN, LOCALS_MILES_MAX]. */
export function clampLocalsMiles(n: unknown): number {
  const x = typeof n === 'number' && Number.isFinite(n) ? n : LOCALS_MILES_DEFAULT;
  return Math.min(LOCALS_MILES_MAX, Math.max(LOCALS_MILES_MIN, Math.round(x)));
}

/** Great-circle distance in miles (haversine). Shared so the UI and the scraper agree. */
export function haversineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8; // Earth radius, miles
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** One local VGC event, as stored and as served by the API (server/src/routes/locals.ts). */
export interface LocalEvent {
  id: number;
  /** Stable event key from the origin (its Guid; name+date fallback). */
  eventKey: string;
  name: string;
  /** Origin event type label (League, Challenge, Friendly Tournament, …); null when absent. */
  eventType: string | null;
  /** ISO date the event starts. */
  startDate: string;
  venue: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  /** Venue coordinates (from the origin's venue record); null when the origin didn't give them. */
  lat: number | null;
  lng: number | null;
  /** Product tags the origin listed for this event (e.g. ["vg","tcg"]). */
  products: string[];
  /** The event's own registration page (origin's Third_party_registration_website / Event_website). */
  registrationUrl: string | null;
  /** A sign-up link pulled from the event's details text when the origin gives no explicit one. */
  eventUrl: string | null;
  email: string | null;
  phone: string | null;
  admission: string | null;
  details: string | null;
  status: string | null;
  /** The zip code the event was imported around (provenance). */
  importZip: string;
  fetchedAt: string;
}

/** A LocalEvent plus its great-circle distance (miles) from the search center. */
export interface LocalEventWithDistance extends LocalEvent {
  distanceMiles: number;
}

/** The last import's center + coverage, as reported by GET /api/locals. */
export interface LocalsCoverage {
  zip: string;
  lat: number;
  lng: number;
  radiusMiles: number;
  eventCount: number;
  fetchedAt: string;
}

/** Status of the Locals importer (Settings > Data > Locals). */
export interface LocalsStatus {
  running: { startedAt: string; zip: string; miles: number } | null;
  lastRun:
    | {
        startedAt: string;
        finishedAt: string | null;
        ok: boolean;
        eventCount: number;
        error: string | null;
      }
    | null;
  coverage: LocalsCoverage | null;
  /** Total events currently in the local database (all imports, all zips). */
  events: number;
}

/**
 * GET /api/locals?zip=&miles= — the search result for the Locals page.
 * `events` is the full set we have stored (unfiltered by miles) so the client can apply
 * its miles slider without re-fetching; `center` is the geocoded search zip.
 */
export interface LocalsQueryResult {
  events: LocalEvent[];
  center: { zip: string; lat: number; lng: number };
  coverage: LocalsCoverage | null;
}