import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellUIConfig } from '../../config/types';
import {
  clearInstalledAppRecords,
  replaceInstalledAppRecords,
} from '../../marketplace/installedAppRegistry';
import type { InstalledAppRecord } from '../../marketplace/overlay';
import { answerAppTokenRequest, clearAppTokenCache, resolveAppTokenTarget } from './appTokens';

const NOW = 1_800_000_000;

function jwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part(payload)}.sig`;
}

const SHELL_TOKEN = jwt({ sub: '42', user_id: '42', company_id: 1, exp: NOW + 600 });

const config = (navigation: ShellUIConfig['navigation'] = []): ShellUIConfig => ({
  backend: { type: 'shellui', url: 'https://id.example.com/', companyId: 1 },
  navigation,
});

const kanbanItem = {
  label: 'Kanban',
  path: 'kanban',
  url: 'https://kanban.example/',
  appId: 'kanban',
};

function registry(frames: Record<string, string>) {
  return {
    getAllIframes: () =>
      Object.entries(frames).map(
        ([uuid, src]) => [uuid, { src } as HTMLIFrameElement] as [string, HTMLIFrameElement],
      ),
  };
}

function record(extra: Partial<InstalledAppRecord> = {}): InstalledAppRecord {
  return {
    id: 'notes',
    name: 'Notes',
    origin: 'https://notes.example',
    url: 'https://notes.example/',
    path: 'app/notes',
    thirdParty: true,
    capabilities: ['theme', 'locale', 'app-token'],
    appId: 'acme/notes',
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

function okFetch(token = 'app-jwt', expiresIn = 300) {
  return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const { app_id: appId } = JSON.parse(String(init?.body)) as { app_id: string };
    return new Response(
      JSON.stringify({
        access_token: token,
        token_type: 'Bearer',
        audience: `app:${appId}`,
        expires_in: expiresIn,
        expires_at: Math.floor(Date.now() / 1000) + expiresIn,
      }),
      { status: 200 },
    );
  });
}

const frames = registry({
  kanban: 'https://kanban.example/board',
  notes: 'https://notes.example/',
  other: 'https://other.example/',
});

function ask(extra: Partial<Parameters<typeof answerAppTokenRequest>[0]> = {}) {
  return answerAppTokenRequest({
    from: ['kanban'],
    eventOrigin: 'https://kanban.example',
    frameRegistry: frames,
    config: config([kanbanItem]),
    shellToken: SHELL_TOKEN,
    ...extra,
  });
}

describe('resolveAppTokenTarget', () => {
  afterEach(() => clearInstalledAppRecords());

  const resolve = (from: string[], eventOrigin: string, cfg = config([kanbanItem])) =>
    resolveAppTokenTarget({ from, eventOrigin, frameRegistry: frames, config: cfg });

  it('uses appId of the config item that owns the frame', () => {
    expect(resolve(['kanban'], 'https://kanban.example')).toEqual({
      ok: true,
      appId: 'kanban',
      backend: { kind: 'shell' },
    });
  });

  it('answers no_app_id for a frame with no app id', () => {
    expect(resolve(['other'], 'https://other.example')).toEqual({ ok: false, error: 'no_app_id' });
    const upper = config([{ ...kanbanItem, appId: 'Kanban' }]);
    expect(resolve(['kanban'], 'https://kanban.example', upper)).toMatchObject({
      error: 'no_app_id',
    });
  });

  it('refuses unknown and nested frames, and a sender from another origin', () => {
    expect(resolve(['missing'], 'https://kanban.example')).toMatchObject({ error: 'not_allowed' });
    expect(resolve([], 'https://kanban.example')).toMatchObject({ error: 'not_allowed' });
    expect(resolve(['kanban', 'child'], 'https://kanban.example')).toMatchObject({
      error: 'not_allowed',
    });
    expect(resolve(['kanban'], 'https://evil.example')).toMatchObject({ error: 'not_allowed' });
  });

  it('uses the installed record of a third-party app that holds app-token', () => {
    replaceInstalledAppRecords([record()]);
    expect(resolve(['notes'], 'https://notes.example')).toEqual({
      ok: true,
      appId: 'acme/notes',
      backend: { kind: 'shell' },
    });
  });

  it('refuses a third-party app without the capability, and answers no_app_id without an id', () => {
    replaceInstalledAppRecords([record({ capabilities: ['theme', 'locale'] })]);
    expect(resolve(['notes'], 'https://notes.example')).toMatchObject({ error: 'not_allowed' });
    replaceInstalledAppRecords([record({ appId: undefined })]);
    expect(resolve(['notes'], 'https://notes.example')).toMatchObject({ error: 'no_app_id' });
  });

  it('ignores a config appId on an origin that hosts a third-party app', () => {
    replaceInstalledAppRecords([record({ capabilities: ['theme', 'locale'] })]);
    const cfg = config([{ label: 'N', path: 'n', url: 'https://notes.example/', appId: 'files' }]);
    expect(resolve(['notes'], 'https://notes.example', cfg)).toMatchObject({
      error: 'not_allowed',
    });
  });

  it('refuses when two installed apps on one origin have different app ids', () => {
    replaceInstalledAppRecords([
      record(),
      record({ id: 'b', url: 'https://notes.example/b/', path: 'app/b', appId: 'acme/b' }),
    ]);
    expect(resolve(['notes'], 'https://notes.example')).toMatchObject({ error: 'not_allowed' });
  });
});

describe('answerAppTokenRequest', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW * 1000);
    clearAppTokenCache();
  });
  afterEach(() => {
    vi.useRealTimers();
    clearInstalledAppRecords();
  });

  it('mints from the shell server with the shell session and caches the token', async () => {
    const fetchImpl = okFetch();
    const answer = await ask({ fetchImpl });
    expect(answer).toEqual({ token: 'app-jwt', expiresAt: NOW + 300, audience: 'app:kanban' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://id.example.com/api/v1/app-token');
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${SHELL_TOKEN}`);
    expect(JSON.parse(String(init?.body))).toEqual({ app_id: 'kanban' });
    expect(init?.credentials).toBe('omit');

    await ask({ fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('mints again 60 seconds before expiry, for another person, and after a clear', async () => {
    const fetchImpl = okFetch();
    await ask({ fetchImpl });
    vi.setSystemTime((NOW + 241) * 1000);
    await ask({ fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const other = jwt({ sub: '43', user_id: '43', company_id: 1, exp: NOW + 900 });
    await ask({ fetchImpl, shellToken: other });
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    clearAppTokenCache();
    await ask({ fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('never reuses a token across sessions, even for the same person and company', async () => {
    const fetchImpl = okFetch();
    const session = (sid: string) =>
      jwt({ sub: '42', user_id: '42', company_id: 1, sid, exp: NOW + 900 });
    await ask({ fetchImpl, shellToken: session('a') });
    await ask({ fetchImpl, shellToken: session('a') });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await ask({ fetchImpl, shellToken: session('b') });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not cache a mint that was in flight when the cache was cleared', async () => {
    let release: (value: Response) => void = () => undefined;
    const slow = vi.fn(() => new Promise<Response>((resolve) => (release = resolve)));
    const pending = ask({ fetchImpl: slow });
    await Promise.resolve();
    clearAppTokenCache();
    release(await okFetch()('', { body: JSON.stringify({ app_id: 'kanban' }) }));
    await expect(pending).resolves.toEqual({ error: 'mint_failed' });
  });

  it('answers mint_failed for an error or a token for another audience', async () => {
    const failing = vi.fn(async () => new Response('{}', { status: 429 }));
    await expect(ask({ fetchImpl: failing })).resolves.toEqual({ error: 'mint_failed' });
    const wrong = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ access_token: 't', audience: 'app:other', expires_at: NOW + 300 }),
        ),
    );
    await expect(ask({ fetchImpl: wrong })).resolves.toEqual({ error: 'mint_failed' });
  });

  it('refuses when nobody is signed in or the shell backend is not Shellui', async () => {
    const fetchImpl = okFetch();
    await expect(ask({ fetchImpl, shellToken: null })).resolves.toEqual({ error: 'not_allowed' });
    const supa: ShellUIConfig = {
      backend: { type: 'supabase', url: 'https://x.supabase.co' },
      navigation: [kanbanItem],
    };
    await expect(ask({ fetchImpl, config: supa })).resolves.toEqual({ error: 'not_allowed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('mints from the app backend session when the item names another server', async () => {
    const fetchImpl = okFetch('regional-app-jwt');
    const regional = jwt({ sub: '42', company_id: 9, exp: NOW + 600 });
    const ensureSession = vi.fn(async () => regional);
    const cfg = config([
      { ...kanbanItem, backend: { url: 'https://eu.id.example.com', companyId: 9 } },
    ]);
    const answer = await ask({ fetchImpl, ensureSession, config: cfg });
    expect(answer).toMatchObject({ token: 'regional-app-jwt' });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://eu.id.example.com/api/v1/app-token');
    expect((fetchImpl.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${regional}`,
    );
  });

  it('refuses a withheld or Supabase app backend, and a missing app session', async () => {
    const fetchImpl = okFetch();
    const withheld = config([{ ...kanbanItem, backend: { url: 'not a url' } }]);
    await expect(ask({ fetchImpl, config: withheld })).resolves.toEqual({ error: 'not_allowed' });
    const supa = config([
      { ...kanbanItem, backend: { type: 'supabase', url: 'https://x.supabase.co' } },
    ]);
    await expect(ask({ fetchImpl, config: supa })).resolves.toEqual({ error: 'not_allowed' });
    const foreign = config([{ ...kanbanItem, backend: { url: 'https://eu.id.example.com' } }]);
    await expect(
      ask({ fetchImpl, config: foreign, ensureSession: vi.fn(async () => null) }),
    ).resolves.toEqual({ error: 'not_allowed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('gives an installed app a token from the shell session', async () => {
    replaceInstalledAppRecords([record()]);
    const fetchImpl = okFetch();
    const answer = await ask({
      fetchImpl,
      from: ['notes'],
      eventOrigin: 'https://notes.example',
      config: config(),
    });
    expect(answer).toMatchObject({ audience: 'app:acme/notes' });
  });
});
