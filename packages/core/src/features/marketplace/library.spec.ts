import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MARKETPLACE_API_URL } from './normalizeMarketplaceConfig';
import {
  LIBRARY_CACHE_MS,
  clearLibraryCache,
  clearLibraryMemoryCache,
  companyPathMoves,
  fetchLibrary,
  marketplaceApiAllowsAuthorization,
  readLibraryCache,
  reportInstall,
} from './library';
import type { InstalledAppRecord } from './overlay';

const app = (path: string) => ({ path }) as InstalledAppRecord;

describe('companyPathMoves', () => {
  it('maps the path a company app had before `app/` to its path now', () => {
    const moves = companyPathMoves([app('app/crm'), app('app/legal/terms')], new Set());
    expect([...moves]).toEqual([
      ['crm', 'app/crm'],
      ['legal/terms', 'app/legal/terms'],
    ]);
  });

  it('leaves a path that a static item holds with that item', () => {
    const moves = companyPathMoves([app('app/about'), app('app/crm')], new Set(['about']));
    expect([...moves]).toEqual([['crm', 'app/crm']]);
  });

  it('does not map a -2 suffix from an old path collision', () => {
    // `app/crm` would have been `crm-2` when the config already had `crm`. Those keys stay put.
    expect(companyPathMoves([app('app/crm')], new Set(['crm'])).size).toBe(0);
  });

  it('skips a record outside `app/`', () => {
    expect(companyPathMoves([app('crm'), app('app/')], new Set()).size).toBe(0);
  });
});

const API = 'https://api.marketplace.example';
const ALLOWED = [API];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('marketplace API allowlist', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('allows the official API and an operator origin', () => {
    expect(marketplaceApiAllowsAuthorization(DEFAULT_MARKETPLACE_API_URL)).toBe(true);
    expect(marketplaceApiAllowsAuthorization(`${DEFAULT_MARKETPLACE_API_URL}/api/library`)).toBe(
      true,
    );
    expect(marketplaceApiAllowsAuthorization(API)).toBe(false);
    expect(marketplaceApiAllowsAuthorization(API, ALLOWED)).toBe(true);
  });

  it('refuses http outside development and allows localhost http in development', () => {
    expect(marketplaceApiAllowsAuthorization('http://evil.example', ['http://evil.example'])).toBe(
      false,
    );
    expect(
      marketplaceApiAllowsAuthorization('http://localhost:8080', ['http://localhost:8080']),
    ).toBe(false);
    vi.stubEnv('NODE_ENV', 'development');
    expect(
      marketplaceApiAllowsAuthorization('http://localhost:8080', ['http://localhost:8080']),
    ).toBe(true);
    expect(marketplaceApiAllowsAuthorization('http://evil.example', ['http://evil.example'])).toBe(
      false,
    );
  });
});

describe('fetchLibrary and reportInstall', () => {
  const session = new Map<string, string>();

  beforeEach(() => {
    clearLibraryCache();
    session.clear();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => {
        session.set(key, value);
      },
      removeItem: (key: string) => {
        session.delete(key);
      },
    });
  });

  afterEach(() => {
    clearLibraryCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('treats a missing enabled field as off and caches that answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ admin: false, companyApps: [] })),
    );
    const answer = await fetchLibrary(API, 'token', { scope: 'u', allowedOrigins: ALLOWED });
    expect(answer).toEqual({ enabled: false, admin: false, companyApps: [] });
    expect(readLibraryCache(API, 'u')?.enabled).toBe(false);
  });

  it('returns null on reject and 500, and enabled false on 403 marketplace_disabled', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await fetchLibrary(API, 'token', { scope: 'u', allowedOrigins: ALLOWED })).toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'nope' }, 500));
    expect(await fetchLibrary(API, 'token', { scope: 'u', allowedOrigins: ALLOWED })).toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'marketplace_disabled' }, 403));
    expect(await fetchLibrary(API, 'token', { scope: 'u', allowedOrigins: ALLOWED })).toEqual({
      enabled: false,
      admin: false,
      companyApps: [],
    });
  });

  it('keeps a successful answer for a few minutes, including the session copy', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ enabled: true, admin: false, companyApps: [{ slug: 'crm' }] }),
      ),
    );
    const answer = await fetchLibrary(API, 'token', { scope: 'u', allowedOrigins: ALLOWED });
    expect(answer?.enabled).toBe(true);
    clearLibraryMemoryCache();
    expect(readLibraryCache(API, 'u')?.companyApps).toEqual([{ slug: 'crm' }]);
    vi.spyOn(Date, 'now').mockReturnValue(1_000 + LIBRARY_CACHE_MS + 1);
    expect(readLibraryCache(API, 'u')).toBeNull();
  });

  it('refuses redirects when it reads the library', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      return jsonResponse({ enabled: true, admin: false, companyApps: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    await fetchLibrary(API, 'token', { scope: 'u', allowedOrigins: ALLOWED });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('does not send Authorization to an origin outside the allowlist', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ enabled: true }));
    vi.stubGlobal('fetch', fetchMock);
    expect(
      await fetchLibrary('https://evil.example', 'secret', { allowedOrigins: ALLOWED }),
    ).toBeNull();
    expect(
      await fetchLibrary('http://evil.example', 'secret', {
        allowedOrigins: ['http://evil.example'],
      }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    const reported = await reportInstall(
      'https://evil.example',
      'secret',
      'notes',
      'install',
      ALLOWED,
    );
    expect(reported).toEqual({ ok: false, error: 'marketplace_disabled' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails closed when the install report is not a success', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await reportInstall(API, 'token', 'notes', 'install', ALLOWED)).toEqual({
      ok: false,
      error: 'install_failed',
    });
    fetchMock.mockResolvedValueOnce(jsonResponse(null, 500));
    expect(await reportInstall(API, 'token', 'notes', 'install', ALLOWED)).toEqual({
      ok: false,
      error: 'install_failed',
    });
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'marketplace_disabled' }, 403));
    expect(await reportInstall(API, 'token', 'notes', 'install', ALLOWED)).toEqual({
      ok: false,
      error: 'marketplace_disabled',
    });
    const headers: Array<Record<string, string>> = [];
    fetchMock.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      headers.push({ ...(init?.headers as Record<string, string>) });
      return jsonResponse({ ok: true });
    });
    expect(await reportInstall(API, 'token', 'notes', 'install', ALLOWED)).toEqual({ ok: true });
    expect(headers[0]?.Authorization).toBe('Bearer token');
  });
});
