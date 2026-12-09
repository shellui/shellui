import { describe, expect, it } from 'vitest';
import { sessionMarker } from './sessionMarker';

const jwt = (claims: Record<string, unknown>) =>
  `${btoa('{}')}.${btoa(JSON.stringify(claims))}.sig`;
const base = { sub: '7', company_id: 1, sid: '0b2f6c1e-session-id' };

describe('sessionMarker', () => {
  it('stays the same across a refresh and changes with the person, company or session', () => {
    const marker = sessionMarker(jwt({ ...base, iat: 1, exp: 2 }));
    expect(marker).toBeTruthy();
    expect(sessionMarker(jwt({ ...base, iat: 5, exp: 6 }))).toBe(marker);
    expect(sessionMarker(jwt({ ...base, sub: '8' }))).not.toBe(marker);
    expect(sessionMarker(jwt({ ...base, company_id: 2 }))).not.toBe(marker);
    expect(sessionMarker(jwt({ ...base, sid: 'another-session' }))).not.toBe(marker);
  });

  it('does not contain the session id, and is null without a readable session', () => {
    expect(sessionMarker(jwt(base))).not.toContain('session');
    expect(sessionMarker(null)).toBeNull();
    expect(sessionMarker('opaque')).toBeNull();
    expect(sessionMarker(jwt({ exp: 2 }))).toBeNull();
  });
});
