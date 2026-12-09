import { decodeJwtPayload } from './decodeJwtPayload';

/** cyrb53: a fast, non-cryptographic 53-bit hash. Enough to tell two sessions apart. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * An opaque marker for the person, company and session behind a session token. It changes on
 * sign-in, sign-out and a company switch, and stays the same when the token is refreshed.
 * Frames that never receive the token key their app token cache on it. It is a hash, so the
 * session id itself is not sent to the frame. `null` when there is no readable session.
 */
export function sessionMarker(token: string | null | undefined): string | null {
  const claims = token ? decodeJwtPayload(token) : null;
  if (!claims) return null;
  const key = [claims.sub ?? claims.user_id, claims.company_id, claims.sid]
    .map((value) => `${value ?? ''}`)
    .join('|');
  return key === '||' ? null : hash53(key);
}
