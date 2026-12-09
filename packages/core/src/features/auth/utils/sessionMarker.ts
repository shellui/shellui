import { decodeJwtPayload } from './decodeJwtPayload';

type Entry = { session: string; marker: string };

// In memory only, never persisted. One entry per frame origin.
const markers = new Map<string, Entry>();

function randomMarker(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A random marker for the person, company and session behind a session token, per frame
 * origin. A frame that never receives the token keys its app token cache on it. The value is
 * made fresh when the person, company or session changes (sign-in, sign-out, company switch)
 * and stays the same on a token refresh. It is not derived from the token, so it says nothing
 * about the session, and an origin cannot compare its marker with another origin's.
 * `null` when there is no readable session, which also forgets the origin's marker.
 */
export function sessionMarker(
  token: string | null | undefined,
  frameOrigin: string,
): string | null {
  const claims = token ? decodeJwtPayload(token) : null;
  const session = claims
    ? [claims.sub ?? claims.user_id, claims.company_id, claims.sid]
        .map((v) => `${v ?? ''}`)
        .join('|')
    : '';
  if (!session || session === '||') {
    markers.delete(frameOrigin);
    return null;
  }
  const known = markers.get(frameOrigin);
  if (known?.session === session) return known.marker;
  const entry = { session, marker: randomMarker() };
  markers.set(frameOrigin, entry);
  return entry.marker;
}

/** Forget every marker. For tests. */
export function resetSessionMarkers(): void {
  markers.clear();
}
