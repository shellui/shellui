import { describe, expect, it, vi } from 'vitest';
import {
  NavigationOverlayConflictError,
  createNavigationStorageAdapter,
  navigationLayoutStorageKey,
  resolveNavigationOverlayUrl,
  resolveTrustedNavigationOverlayUrl,
} from './storage';
import {
  emptyNavigationOverlay,
  type NavigationOverlay,
  type NavigationStorageAdapter,
} from './overlay';

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => data.delete(key),
    setItem: (key, value) => data.set(key, value),
  };
}

const sample = (): NavigationOverlay => ({
  ...emptyNavigationOverlay('2026-01-01T00:00:00.000Z'),
  installedApps: [
    {
      id: 'notes',
      name: 'Notes',
      origin: 'https://notes.example',
      url: 'https://notes.example/',
      path: 'notes',
      thirdParty: true,
      capabilities: ['theme', 'locale'],
      installedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
});

describe('navigation storage adapters', () => {
  it('resolves the identity navigation overlay endpoint', () => {
    expect(resolveNavigationOverlayUrl({ identityBaseUrl: 'https://id.example.com/' })).toBe(
      'https://id.example.com/api/v1/navigation-overlay',
    );
    expect(
      resolveNavigationOverlayUrl({
        apiUrl: 'https://id.example.com/api/v1/navigation-overlay',
      }),
    ).toBe('https://id.example.com/api/v1/navigation-overlay');
  });

  it('round-trips localStorage and resets it', async () => {
    const storage = memory();
    const adapter = createNavigationStorageAdapter({
      mode: 'localStorage',
      identityConfigured: true,
      isSignedIn: () => true,
      getAccessToken: () => 'token',
      storage,
    });
    await adapter.save(sample());
    await expect(adapter.load().then((read) => read.overlay)).resolves.toMatchObject({
      installedApps: [expect.objectContaining({ id: 'notes' })],
    });
    await adapter.reset?.();
    await expect(adapter.load().then((read) => read.overlay)).resolves.toBeNull();
  });

  it('uses identity when auto mode is signed in, and localStorage otherwise', async () => {
    const storage = memory();
    let signedIn = false;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return new Response('null', { status: 404 });
      if (method === 'PUT') {
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer token' });
        expect(String(input)).toBe('https://id.example/api/v1/navigation-overlay');
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 204 });
    });
    const adapter = createNavigationStorageAdapter({
      mode: 'auto',
      identityConfigured: true,
      isSignedIn: () => signedIn,
      getAccessToken: () => (signedIn ? 'token' : null),
      identityBaseUrl: 'https://id.example',
      storage,
      fetchImpl: fetchImpl as typeof fetch,
    });

    await adapter.save(sample());
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(adapter.load().then((read) => read.overlay)).resolves.toMatchObject({
      installedApps: [expect.objectContaining({ id: 'notes' })],
    });

    signedIn = true;
    fetchImpl.mockImplementation(async (_input, init) => {
      if ((init?.method ?? 'GET') === 'PUT') {
        expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer token');
      }
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify(sample()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });
    await adapter.save(sample());
    await expect(adapter.load().then((read) => read.overlay)).resolves.toMatchObject({
      installedApps: [expect.objectContaining({ id: 'notes' })],
    });
    expect(fetchImpl).toHaveBeenCalled();
  });

  it('falls back to localStorage when the identity request fails', async () => {
    const storage = memory();
    await createNavigationStorageAdapter({
      mode: 'localStorage',
      identityConfigured: false,
      isSignedIn: () => false,
      getAccessToken: () => null,
      storage,
    }).save(sample());

    const adapter = createNavigationStorageAdapter({
      mode: 'auto',
      identityConfigured: true,
      isSignedIn: () => true,
      getAccessToken: () => 'token',
      identityBaseUrl: 'https://id.example',
      storage,
      fetchImpl: vi.fn(async () => {
        throw new Error('offline');
      }) as typeof fetch,
    });
    await expect(adapter.load().then((read) => read.overlay)).resolves.toMatchObject({
      installedApps: [expect.objectContaining({ id: 'notes' })],
    });
  });
});

describe('one layout per user and company', () => {
  it('keeps a separate localStorage layout for each user and company', async () => {
    const storage = memory();
    let scope = { userId: 'u1', companyId: '10' };
    const adapter = createNavigationStorageAdapter({
      mode: 'localStorage',
      identityConfigured: false,
      isSignedIn: () => true,
      getAccessToken: () => null,
      storage,
      scope: () => scope,
    });
    await adapter.save(sample());
    scope = { userId: 'u1', companyId: '11' };
    await expect(adapter.load().then((read) => read.overlay)).resolves.toBeNull();
    scope = { userId: 'u2', companyId: '10' };
    await expect(adapter.load().then((read) => read.overlay)).resolves.toBeNull();
    scope = { userId: 'u1', companyId: '10' };
    await expect(adapter.load().then((read) => read.overlay)).resolves.toMatchObject({
      installedApps: [expect.objectContaining({ id: 'notes' })],
    });
    expect(navigationLayoutStorageKey({ userId: 'u1', companyId: '10' })).not.toBe(
      navigationLayoutStorageKey({ userId: 'u1', companyId: '11' }),
    );
    expect(navigationLayoutStorageKey({ userId: null, companyId: '10' })).toBe(
      navigationLayoutStorageKey(null),
    );
  });

  it('never uploads the device layout when the person signs in', async () => {
    const storage = memory();
    await createNavigationStorageAdapter({
      mode: 'localStorage',
      identityConfigured: false,
      isSignedIn: () => false,
      getAccessToken: () => null,
      storage,
    }).save(sample());

    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      (init?.method ?? 'GET') === 'GET'
        ? new Response('null', { status: 404 })
        : new Response(null, { status: 204 }),
    );
    const adapter = createNavigationStorageAdapter({
      mode: 'auto',
      identityConfigured: true,
      isSignedIn: () => true,
      getAccessToken: () => 'token',
      identityBaseUrl: 'https://id.example',
      scope: () => ({ userId: 'u1', companyId: '10' }),
      storage,
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(adapter.load().then((read) => read.overlay)).resolves.toBeNull();
    const methods = fetchImpl.mock.calls.map(([, init]) => init?.method ?? 'GET');
    expect(methods).toEqual(['GET']);
  });

  it('never sends one account version as If-Match for another account', async () => {
    let userId = 'u1';
    const seen: Array<Record<string, string>> = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return new Response(null, { status: 204, headers: { ETag: '"u1-v2"' } });
    });
    const adapter = createNavigationStorageAdapter({
      mode: 'api',
      identityConfigured: true,
      isSignedIn: () => true,
      getAccessToken: () => 'token',
      identityBaseUrl: 'https://id.example',
      scope: () => ({ userId, companyId: '10' }),
      storage: memory(),
      fetchImpl: fetchImpl as typeof fetch,
    });
    adapter.adoptVersion?.('"u1-v1"');
    userId = 'u2';
    await adapter.save(sample());
    expect(seen[0]).not.toHaveProperty('If-Match');
    // Back on u1, the version saved under u2 is not sent either.
    userId = 'u1';
    await adapter.save(sample());
    expect(seen[1]).not.toHaveProperty('If-Match');
  });

  it('sends If-Match with the last ETag and surfaces a conflict', async () => {
    const storage = memory();
    const seen: Array<Record<string, string>> = [];
    let putStatus = 204;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ method: init?.method ?? 'GET', ...(init?.headers as Record<string, string>) });
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify({ overlay: sample() }), {
          status: 200,
          headers: { ETag: '"v1"' },
        });
      }
      return new Response(null, { status: putStatus, headers: { ETag: '"v2"' } });
    });
    const adapter = createNavigationStorageAdapter({
      mode: 'api',
      identityConfigured: true,
      isSignedIn: () => true,
      getAccessToken: () => 'token',
      identityBaseUrl: 'https://id.example',
      scope: () => ({ userId: 'u1', companyId: '10' }),
      storage,
      fetchImpl: fetchImpl as typeof fetch,
    });
    const read = await adapter.load();
    expect(read.etag).toBe('"v1"');
    // A read does not move the version until the caller commits that layout.
    await adapter.save(sample()).catch(() => undefined);
    expect(seen[1]).not.toHaveProperty('If-Match');
    adapter.adoptVersion?.(read.etag);
    await adapter.save(sample());
    expect(seen[2]).toMatchObject({ method: 'PUT', 'If-Match': '"v1"' });
    await adapter.save(sample());
    expect(seen[3]).toMatchObject({ 'If-Match': '"v2"' });
    putStatus = 412;
    // A conflict is surfaced, not hidden behind the device copy.
    await expect(adapter.save(sample())).rejects.toBeInstanceOf(NavigationOverlayConflictError);
    const key = navigationLayoutStorageKey({ userId: 'u1', companyId: '10' });
    expect(storage.getItem(key)).toBeNull();
  });
});

describe('two tabs on one device copy', () => {
  const scope = { userId: 'u1', companyId: '10' };
  const key = navigationLayoutStorageKey(scope);
  const wide = (): NavigationOverlay => {
    const overlay = sample();
    overlay.installedApps[0].capabilities = ['theme', 'locale', 'storage'];
    return overlay;
  };
  const capabilities = (overlay: NavigationOverlay | null) =>
    overlay?.installedApps[0]?.capabilities;

  /** One device (shared storage) and identity: one layout, a version per stored write, an outage switch. */
  function device(initial: NavigationOverlay | null = wide()) {
    const storage = memory();
    const server = {
      down: false,
      version: 1,
      saved: initial,
      /** While set, a GET answers at once but is delivered only when this resolves. */
      hold: null as Promise<void> | null,
    };
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (server.down) return new Response(null, { status: 503 });
      if ((init?.method ?? 'GET') === 'GET') {
        const answer = server.saved
          ? new Response(JSON.stringify(server.saved), {
              status: 200,
              headers: { ETag: `"v${server.version}"` },
            })
          : new Response(null, { status: 404 });
        if (server.hold) await server.hold;
        return answer;
      }
      server.saved = JSON.parse(String(init?.body)) as NavigationOverlay;
      server.version += 1;
      return new Response(null, { status: 204, headers: { ETag: `"v${server.version}"` } });
    });
    const tab = () =>
      createNavigationStorageAdapter({
        mode: 'api',
        identityConfigured: true,
        isSignedIn: () => true,
        getAccessToken: () => 'token',
        identityBaseUrl: 'https://id.example',
        scope: () => scope,
        storage,
        fetchImpl: fetchImpl as typeof fetch,
      });
    const open = async () => {
      const each = tab();
      each.adoptVersion?.((await each.load()).etag);
      return each;
    };
    return { storage, server, tab, open };
  }
  const deviceOnly = 'navigation_overlay_device_only';
  const versionKey = `${key}#version`;
  const readWith = (each: NavigationStorageAdapter, method: 'load' | 'loadRemote') => {
    if (method === 'load') return each.load();
    if (!each.loadRemote) throw new Error('loadRemote is missing');
    return each.loadRemote();
  };

  it('keeps a tab on an older layout from writing back what another tab stored away', async () => {
    const { storage, server, open } = device();
    const tab1 = await open();
    const tab2 = await open();

    // Tab 1 revokes storage, and identity stores it.
    await tab1.save(sample());
    expect(storage.getItem(key)).toBeNull();

    // Tab 2, still on the wide layout, saves a hide while identity is down.
    server.down = true;
    await expect(tab2.save({ ...wide(), hiddenPaths: ['notes'] })).rejects.toThrow(deviceOnly);
    expect(storage.getItem(key)).toBeNull();

    // Tab 1 reloads offline and does not get storage back.
    await expect(tab1.load().then((read) => read.overlay)).resolves.toBeNull();

    // Tab 1 is on the stored layout, so its own failed save still keeps a device copy.
    await expect(tab1.save(sample())).rejects.toThrow(deviceOnly);
    await expect(tab1.load().then((read) => capabilities(read.overlay))).resolves.toEqual([
      'theme',
      'locale',
    ]);
  });

  it.each(['load', 'loadRemote'] as const)(
    'a late %s commit never moves the shared version back',
    async (method) => {
      const { storage, server, open } = device();
      const tab1 = await open();
      const tab2 = await open();

      // Tab 2 reads v1, but the answer arrives only after tab 1 stored v2.
      let deliver!: () => void;
      server.hold = new Promise((resolve) => (deliver = resolve));
      const late = readWith(tab2, method);
      await Promise.resolve();
      server.hold = null;
      await tab1.save(sample());
      deliver();
      tab2.adoptVersion?.((await late).etag);

      server.down = true;
      await expect(tab2.save({ ...wide(), hiddenPaths: ['notes'] })).rejects.toThrow(deviceOnly);
      expect(storage.getItem(key)).toBeNull();
      await expect(tab1.load().then((read) => read.overlay)).resolves.toBeNull();
    },
  );

  it.each(['load', 'loadRemote'] as const)(
    'a %s of a version another device stored advances the shared version',
    async (method) => {
      const { storage, server, open } = device();
      const tab1 = await open();
      expect(storage.getItem(versionKey)).toBe('"v1"');

      // Another device stores v2, and this tab reads it with nothing in between.
      server.saved = sample();
      server.version += 1;
      tab1.adoptVersion?.((await readWith(tab1, method)).etag);
      expect(storage.getItem(versionKey)).toBe('"v2"');

      server.down = true;
      await expect(tab1.save(sample())).rejects.toThrow(deviceOnly);
      expect(storage.getItem(key)).not.toBeNull();
    },
  );

  it('an adoption with no matching read leaves the shared version unchanged', async () => {
    const { storage, open } = device();
    const tab1 = await open();
    tab1.adoptVersion?.('"forged"');
    expect(storage.getItem(versionKey)).toBe('"v1"');
  });

  it('stores the version before it removes the device copy', async () => {
    const { storage, open } = device();
    const tab1 = await open();
    storage.setItem(key, JSON.stringify(wide()));
    const seen: Array<string | null> = [];
    const remove = storage.removeItem.bind(storage);
    storage.removeItem = (name: string) => {
      if (name === key) seen.push(storage.getItem(versionKey));
      remove(name);
    };
    await tab1.save(sample());
    expect(seen).toEqual(['"v2"']);
  });

  it('a read without a version never clears the shared version', async () => {
    const { storage, server, tab, open } = device();
    // An earlier outage left a wide device copy, and tab B started offline on it.
    storage.setItem(key, JSON.stringify(wide()));
    server.down = true;
    const tabB = tab();
    tabB.adoptVersion?.((await tabB.load()).etag);
    expect(capabilities((await tabB.load()).overlay)).toContain('storage');

    // A tab with identity up stores the revoke.
    server.down = false;
    const tab1 = await open();
    await tab1.save(sample());
    expect(storage.getItem(key)).toBeNull();

    // Tab C starts offline: its read has no version and must not reset the shared one.
    server.down = true;
    const tabC = tab();
    tabC.adoptVersion?.((await tabC.load()).etag);

    await expect(tabB.save({ ...wide(), hiddenPaths: ['notes'] })).rejects.toThrow(deviceOnly);
    expect(storage.getItem(key)).toBeNull();
    // The tab that holds the stored version keeps its fallback copy.
    await expect(tab1.save(sample())).rejects.toThrow(deviceOnly);
    expect(capabilities((await tabC.load()).overlay)).toEqual(['theme', 'locale']);
  });

  it('a device with no shared version yet keeps the fallback copy', async () => {
    // Identity has no layout (404, no ETag), so nothing records a version.
    const { storage, server, open } = device(null);
    const tab1 = await open();
    server.down = true;
    await expect(tab1.save(sample())).rejects.toThrow(deviceOnly);
    expect(storage.getItem(key)).not.toBeNull();
  });
});

describe('layout API URL', () => {
  it('is https on a known origin before it gets a token', () => {
    const identityBaseUrl = 'https://id.example';
    expect(resolveTrustedNavigationOverlayUrl({ identityBaseUrl })).toBe(
      'https://id.example/api/v1/navigation-overlay',
    );
    expect(
      resolveTrustedNavigationOverlayUrl({ identityBaseUrl, apiUrl: 'https://evil.example/' }),
    ).toBeNull();
    expect(resolveTrustedNavigationOverlayUrl({ identityBaseUrl: 'http://id.example' })).toBeNull();
    expect(
      resolveTrustedNavigationOverlayUrl({ identityBaseUrl: 'http://localhost:8000' }),
    ).toBeNull();
    expect(
      resolveTrustedNavigationOverlayUrl({
        identityBaseUrl: 'http://localhost:8000',
        allowLocalhost: true,
      }),
    ).toBe('http://localhost:8000/api/v1/navigation-overlay');
    expect(
      resolveTrustedNavigationOverlayUrl({
        identityBaseUrl,
        apiUrl: 'https://api.id.example/api/v1/navigation-overlay',
        knownApiOrigins: ['https://api.id.example'],
      }),
    ).toBe('https://api.id.example/api/v1/navigation-overlay');
  });

  it('never sends the token to an unknown origin', async () => {
    const fetchImpl = vi.fn(async () => new Response('null', { status: 404 }));
    const adapter = createNavigationStorageAdapter({
      mode: 'api',
      identityConfigured: true,
      isSignedIn: () => true,
      getAccessToken: () => 'token',
      identityBaseUrl: 'https://id.example',
      apiUrl: 'https://evil.example',
      storage: memory(),
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(adapter.load().then((read) => read.overlay)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('stored layouts use the shared validator', () => {
  it('moves saved apps under app/ and drops the shell origin when it loads', async () => {
    const storage = memory();
    const base = sample().installedApps[0];
    storage.setItem(
      navigationLayoutStorageKey(null),
      JSON.stringify({
        ...sample(),
        installedApps: [
          base,
          { ...base, id: 'admin-app', path: 'admin' },
          { ...base, id: 'files-app', path: 'files/x' },
          {
            ...base,
            id: 'self',
            path: 'self',
            url: 'https://shell.example/x',
            origin: 'https://shell.example',
          },
        ],
      }),
    );
    const adapter = createNavigationStorageAdapter({
      mode: 'localStorage',
      identityConfigured: false,
      isSignedIn: () => false,
      getAccessToken: () => null,
      storage,
      validation: () => ({ now: '2026-01-01T00:00:00.000Z', shellOrigin: 'https://shell.example' }),
    });
    const loaded = (await adapter.load()).overlay;
    expect(loaded?.installedApps.map((app) => [app.id, app.path])).toEqual([
      ['notes', 'app/notes'],
      ['admin-app', 'app/admin'],
      ['files-app', 'app/files/x'],
    ]);
  });

  it('ignores a stored layout over the size limit', async () => {
    const storage = memory();
    storage.setItem(
      navigationLayoutStorageKey(null),
      JSON.stringify({ ...sample(), pad: 'x'.repeat(70000) }),
    );
    const adapter = createNavigationStorageAdapter({
      mode: 'localStorage',
      identityConfigured: false,
      isSignedIn: () => false,
      getAccessToken: () => null,
      storage,
    });
    await expect(adapter.load().then((read) => read.overlay)).resolves.toBeNull();
  });
});
