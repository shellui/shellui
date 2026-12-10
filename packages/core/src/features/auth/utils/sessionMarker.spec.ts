import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSessionMarkers, sessionMarker } from './sessionMarker';

const jwt = (claims: Record<string, unknown>) =>
  `${btoa('{}')}.${btoa(JSON.stringify(claims))}.sig`;
const base = { sub: '7', company_id: 1, sid: '0b2f6c1e-session-id' };
const A = 'https://a.example';
const B = 'https://b.example';

beforeEach(resetSessionMarkers);

describe('sessionMarker', () => {
  it('stays the same across a refresh and changes with the person, company or session', () => {
    const marker = sessionMarker(jwt({ ...base, iat: 1, exp: 2 }), A);
    expect(marker).toMatch(/^[0-9a-f]{32}$/);
    expect(sessionMarker(jwt({ ...base, iat: 5, exp: 6 }), A)).toBe(marker);
    for (const change of [{ sub: '8' }, { company_id: 2 }, { sid: 'another-session' }]) {
      const next = sessionMarker(jwt({ ...base, ...change }), A);
      expect(next).not.toBe(marker);
      expect(sessionMarker(jwt({ ...base, ...change, exp: 9 }), A)).toBe(next);
      sessionMarker(jwt(base), A);
    }
  });

  it('is random: not derived from the token, and different on every fresh start', () => {
    const first = sessionMarker(jwt(base), A);
    resetSessionMarkers();
    expect(sessionMarker(jwt(base), A)).not.toBe(first);
    expect(first).not.toContain('session');
  });

  it('draws from crypto.getRandomValues and writes nothing to storage', () => {
    const random = vi.spyOn(globalThis.crypto, 'getRandomValues');
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    vi.stubGlobal('sessionStorage', { setItem });
    sessionMarker(jwt(base), A);
    expect(random).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalled();
    random.mockRestore();
    vi.unstubAllGlobals();
  });

  it('gives each frame origin its own marker', () => {
    const token = jwt(base);
    expect(sessionMarker(token, A)).not.toBe(sessionMarker(token, B));
    expect(sessionMarker(token, A)).toBe(sessionMarker(token, A));
  });

  it('keeps separate markers for two session sources on one origin', () => {
    const shell = jwt(base);
    const other = jwt({ ...base, company_id: 2 });
    const fromShell = sessionMarker(shell, A, 'shell');
    const fromOther = sessionMarker(other, A, 'https://id.other.example|4');
    expect(fromShell).not.toBe(fromOther);
    // Asking for the other source does not overwrite the first one.
    expect(sessionMarker(shell, A, 'shell')).toBe(fromShell);
    expect(sessionMarker(other, A, 'https://id.other.example|4')).toBe(fromOther);
  });

  it('returns null instead of throwing when there is no Web Crypto', () => {
    const cryptoObject = globalThis.crypto;
    vi.stubGlobal('crypto', undefined);
    expect(sessionMarker(jwt(base), A)).toBeNull();
    vi.stubGlobal('crypto', {
      getRandomValues: () => {
        throw new Error('blocked');
      },
    });
    expect(sessionMarker(jwt(base), A)).toBeNull();
    vi.stubGlobal('crypto', cryptoObject);
    expect(sessionMarker(jwt(base), A)).toBeTruthy();
  });

  it('is null without a readable session, and a new sign-in gets a new marker', () => {
    const first = sessionMarker(jwt(base), A);
    expect(sessionMarker(null, A)).toBeNull();
    expect(sessionMarker('opaque', A)).toBeNull();
    expect(sessionMarker(jwt({ exp: 2 }), A)).toBeNull();
    expect(sessionMarker(jwt(base), A)).not.toBe(first);
  });
});
