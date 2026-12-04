// @vitest-environment happy-dom
import { StrictMode, act, createElement, startTransition, useContext, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  explainCapabilityDenial,
  MARKETPLACE_INSTALL,
  MARKETPLACE_INSTALL_RESULT,
  shellui,
  type ShellUIMessage,
} from '@shellui/sdk';
import type { ShellUIConfig } from '../config/types';
import { ConfigContext } from '../config/ConfigProvider';
import {
  LAYOUT_READ_TIMEOUT_MS,
  NavigationProvider,
  useNavigation,
  type NavigationContextValue,
} from './NavigationProvider';
import { clearInstalledAppRecords, getInstalledAppRecords } from './installedAppRegistry';
import { clearLibraryCache } from './library';
import { navigationLayoutStorageKey } from './storage';
import en from '../../i18n/translations/en/common.json';
import fr from '../../i18n/translations/fr/common.json';

const MARKETPLACE = 'https://marketplace.example';
const APP_ORIGIN = 'https://notes.example';

const page = vi.hoisted(() => ({
  config: {} as unknown as ShellUIConfig,
  session: null as null | { accessToken: string; userId: string },
}));
const dialog = vi.hoisted(() => ({
  props: null as null | { summary: unknown; onConfirm: () => void; onCancel: () => void },
}));

vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ loading: false, config: page.config }),
}));
vi.mock('../auth/hooks/useAuth', () => ({ useAuth: () => ({ session: page.session }) }));
/** When `save` is set, the provider's storage adapter saves through it instead. */
const standIn = vi.hoisted(() => ({
  save: null as null | ((overlay: unknown) => Promise<void>),
}));
vi.mock('./storage', async (importOriginal) => {
  const real = await importOriginal<typeof import('./storage')>();
  return {
    ...real,
    createNavigationStorageAdapter: (
      options: Parameters<typeof real.createNavigationStorageAdapter>[0],
    ) => {
      const adapter = real.createNavigationStorageAdapter(options);
      return {
        ...adapter,
        save: (overlay: Parameters<typeof adapter.save>[0]) =>
          standIn.save ? standIn.save(overlay) : adapter.save(overlay),
      };
    },
  };
});
vi.mock('./InstallConfirmDialog', () => ({
  InstallConfirmDialog: (props: NonNullable<typeof dialog.props>) => {
    dialog.props = props;
    return null;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

void i18n.init({ lng: 'en', defaultNS: 'common', resources: { en: { common: en } } });

function makeConfig(storage: 'localStorage' | 'api'): ShellUIConfig {
  return {
    title: 'Shell',
    navigation: [
      { label: 'Home', path: '', url: 'https://home.example/' },
      { label: 'About', path: 'about', url: 'https://about.example/' },
    ],
    backend: { type: 'shellui', url: 'https://id.example', companyId: 1 },
    marketplace: {
      url: MARKETPLACE,
      apiUrl: 'https://api.marketplace.example',
      allowedApiOrigins: ['https://api.marketplace.example'],
      allowThirdParty: true,
      navigationCustomization: { enabled: true, storage },
    },
  } as unknown as ShellUIConfig;
}

type Snapshot = { overlay: string[]; grants: string[]; records: string[] };
type Result = { ok: boolean; error?: string };

const handlers = new Map<string, (message: ShellUIMessage, event: MessageEvent) => void>();
const replies: Array<{ type: string; payload: Record<string, unknown> }> = [];
const snapshots: Snapshot[] = [];
const toasts: string[] = [];
const renderWrites: string[] = [];
let api: NavigationContextValue;
let hiddenPaths: string[] = [];
let shownNavigation: ShellUIConfig['navigation'] = [];
let root: Root;
let container: HTMLElement;

/**
 * What identity-service would hold for this person. A write must send the current ETag in
 * If-Match once a document exists, or it gets a 412 without an ETag.
 */
const server = {
  overlay: null as null | Record<string, unknown>,
  version: 0,
  gate: null as null | Promise<void>,
  /** Refuse every write with 412, as if another device keeps saving first. */
  alwaysConflict: false,
  /** Every GET fails, as if identity were down. */
  getFails: false,
  /** Every write fails with 503, as if identity were down. */
  writeFails: false,
  /** Status for each next write, in order (412, 503, or 0 for a network error), first. */
  writeScript: [] as number[],
  /** While set, a GET sends its headers (with the ETag) at once and its body only later. */
  bodyGate: null as null | Promise<void>,
  /** One entry per next GET: when set, that GET waits for it before it answers at all. */
  getGates: [] as Array<Promise<void> | null>,
  /** While set, a write waits for it before it answers. */
  writeGate: null as null | Promise<void>,
  calls: [] as string[],
  /** The If-Match each write sent, in order. */
  ifMatch: [] as Array<string | undefined>,
};

function resetServer() {
  Object.assign(server, {
    overlay: null,
    version: 0,
    gate: null,
    alwaysConflict: false,
    getFails: false,
    writeFails: false,
    writeScript: [],
    bodyGate: null,
    getGates: [],
    writeGate: null,
    calls: [],
    ifMatch: [],
  });
}

/** What marketplace-service answers: the company library and the install check. */
const service = {
  library: { enabled: true, admin: false, companyApps: [] as unknown[] },
  installStatus: 200,
  /** Status for `GET /api/library`. 403 sends `marketplace_disabled`. */
  libraryStatus: 200,
  /** The library request rejects, as if the network dropped it. */
  libraryThrows: false,
  /** While set, the library answers only after it. */
  libraryGate: null as null | Promise<void>,
  calls: [] as string[],
  /** Every request that sent an Authorization header. */
  authorizations: [] as Array<{ url: string; authorization: string }>,
};

function resetService() {
  Object.assign(service, {
    library: { enabled: true, admin: false, companyApps: [] },
    installStatus: 200,
    libraryStatus: 200,
    libraryThrows: false,
    libraryGate: null,
    calls: [],
    authorizations: [],
  });
}

function marketplaceService(url: string, init?: RequestInit): Response {
  const path = url.replace('https://api.marketplace.example', '');
  service.calls.push(`${init?.method ?? 'GET'} ${path}`);
  if (path === '/api/library') {
    if (service.libraryThrows) throw new TypeError('Failed to fetch');
    if (service.libraryStatus === 403) {
      return new Response(JSON.stringify({ detail: 'marketplace_disabled' }), { status: 403 });
    }
    if (service.libraryStatus !== 200) {
      return new Response(null, { status: service.libraryStatus });
    }
    return new Response(JSON.stringify(service.library), { status: 200 });
  }
  if (path.endsWith('/install') || path.endsWith('/uninstall')) {
    if (service.installStatus === 403) {
      return new Response(JSON.stringify({ detail: 'marketplace_disabled' }), { status: 403 });
    }
    if (service.installStatus !== 200) {
      return new Response(null, { status: service.installStatus });
    }
  }
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
}

function installFakeServer() {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const authorization = new Headers(init?.headers).get('authorization');
    if (authorization) service.authorizations.push({ url: String(url), authorization });
    if (String(url).startsWith('https://api.marketplace.example')) {
      if (String(url).endsWith('/api/library') && service.libraryGate) await service.libraryGate;
      return marketplaceService(String(url), init);
    }
    const method = init?.method ?? 'GET';
    server.calls.push(method);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const etag = () => ({ ETag: `"v${server.version}"` });
    if (method === 'GET') {
      const held = server.getGates.shift();
      if (held) await held;
      if (server.gate) await server.gate;
      if (server.getFails) return new Response(null, { status: 503 });
      if (!server.overlay) return new Response(null, { status: 404 });
      const body = structuredClone(server.overlay);
      const bodyGate = server.bodyGate;
      return {
        status: 200,
        ok: true,
        headers: new Headers(etag()),
        json: async () => {
          if (bodyGate) await bodyGate;
          return body;
        },
      } as unknown as Response;
    }
    server.ifMatch.push(headers['If-Match']);
    const writeGate = server.writeGate;
    if (writeGate) await writeGate;
    // Like identity-service: a 412 carries the current ETag (none when there is no document).
    const conflict = () =>
      new Response(null, { status: 412, headers: server.overlay ? etag() : {} });
    const scripted = server.writeScript.shift();
    if (scripted === 0) throw new TypeError('Failed to fetch');
    if (scripted === 412) return conflict();
    if (scripted !== undefined || server.writeFails) return new Response(null, { status: 503 });
    const stale = server.overlay !== null && headers['If-Match'] !== `"v${server.version}"`;
    if (server.alwaysConflict || stale) return conflict();
    server.version += 1;
    server.overlay = method === 'PUT' ? JSON.parse(String(init?.body)) : null;
    return new Response(null, { status: 204, headers: etag() });
  });
}

/** Another device saves a change to the app's capabilities that this device has not seen. */
function otherDeviceSets(capabilities: string[]) {
  const overlay = structuredClone(server.overlay) as {
    installedApps: Array<Record<string, unknown>>;
  };
  overlay.installedApps[0].capabilities = capabilities;
  server.overlay = overlay;
  server.version += 1;
}

const serverCapabilities = () =>
  [
    ...((server.overlay as { installedApps: Array<{ capabilities: string[] }> } | null)
      ?.installedApps[0]?.capabilities ?? []),
  ].sort();

/** Records, at every commit that changes the overlay, what the overlay and the policy say. */
function Probe() {
  const navigation = useNavigation();
  const shellConfig = useContext(ConfigContext);
  api = navigation;
  shownNavigation = shellConfig?.config.navigation;
  hiddenPaths = (shellConfig?.config.navigation ?? [])
    .filter((item) => 'hidden' in item && item.hidden === true)
    .map((item) => ('path' in item ? item.path : ''));
  // A passive effect runs after every layout effect of the same commit, the provider's included.
  useEffect(() => {
    const app = navigation.installedApps[0];
    const grant = shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN);
    snapshots.push({
      overlay: app ? [...app.capabilities].sort() : [],
      grants: grant ? [...grant.capabilities].sort() : [],
      records: getInstalledAppRecords().flatMap((record) => [...record.capabilities].sort()),
    });
  }, [navigation.installedApps]);
  return null;
}

function mount(strict = false) {
  const tree = createElement(NavigationProvider, null, createElement(Probe));
  act(() => root.render(strict ? createElement(StrictMode, null, tree) : tree));
}

const flush = () => act(async () => {});

async function requestInstall(id: string, capabilities: string[]) {
  const message = {
    type: MARKETPLACE_INSTALL,
    payload: {
      id: `req-${id}`,
      request: { id, name: `App ${id}`, url: `${APP_ORIGIN}/`, path: id, capabilities },
    },
  } as unknown as ShellUIMessage;
  await act(async () => {
    handlers.get(MARKETPLACE_INSTALL)?.(message, { origin: MARKETPLACE } as MessageEvent);
  });
}

async function confirmInstall() {
  await act(async () => dialog.props?.onConfirm());
  await flush();
}

async function run<T>(fn: () => Promise<T>): Promise<T> {
  let result!: T;
  await act(async () => {
    result = await fn();
  });
  return result;
}

const installResults = () => replies.filter((entry) => entry.type === MARKETPLACE_INSTALL_RESULT);

function currentGrant() {
  return [...(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)?.capabilities ?? [])].sort();
}

/** Signed in, layout stored in identity, one installed app with `ui` and `storage`. */
async function mountSignedInWithApp() {
  page.config = makeConfig('api');
  page.session = { accessToken: 'token', userId: 'u1' };
  installFakeServer();
  mount();
  await flush();
  await requestInstall('notes', ['ui', 'storage']);
  await confirmInstall();
  expect(currentGrant()).toEqual(['locale', 'storage', 'theme', 'ui']);
  expect(serverCapabilities()).toEqual(['locale', 'storage', 'theme', 'ui']);
}

/** Fails a test if the registry or the message policy is written while React renders. */
function watchRenderWrites() {
  const guard = (original: (...args: never[]) => unknown, name: string) =>
    function (this: unknown, ...args: never[]) {
      if (/renderWithHooks|performUnitOfWork|beginWork/.test(new Error().stack ?? '')) {
        renderWrites.push(name);
      }
      return original.apply(this, args);
    };
  const registry = shellui.frameRegistry;
  const grants = registry.setCapabilityGrants.bind(registry);
  vi.spyOn(registry, 'setCapabilityGrants').mockImplementation(
    guard(grants as never, 'setCapabilityGrants') as never,
  );
  const security = shellui.configureMessageSecurity.bind(shellui);
  vi.spyOn(shellui, 'configureMessageSecurity').mockImplementation(
    guard(security as never, 'configureMessageSecurity') as never,
  );
}

beforeEach(() => {
  handlers.clear();
  replies.length = 0;
  snapshots.length = 0;
  toasts.length = 0;
  renderWrites.length = 0;
  dialog.props = null;
  standIn.save = null;
  page.config = makeConfig('localStorage');
  page.session = null;
  resetServer();
  resetService();
  localStorage.clear();
  sessionStorage.clear();
  clearLibraryCache();
  vi.spyOn(shellui, 'addMessageListener').mockImplementation(((type: string, handler: never) => {
    handlers.set(type, handler);
    return () => handlers.delete(type);
  }) as never);
  vi.spyOn(shellui, 'sendMessage').mockImplementation(((message: {
    type: string;
    payload: Record<string, unknown>;
  }) => {
    replies.push({ type: message.type, payload: message.payload });
  }) as never);
  vi.spyOn(shellui, 'toast').mockImplementation(((options?: { title?: string; type?: string }) => {
    // Warnings only. The install confirmation toast is checked in its own test.
    if (options?.type !== 'success') toasts.push(String(options?.title ?? ''));
  }) as never);
  watchRenderWrites();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearInstalledAppRecords();
  shellui.frameRegistry.setCapabilityGrants([]);
  shellui.configureMessageSecurity({ allowedOrigins: [], marketplaceOrigin: null });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // Nothing in a test may write the registry or the policy while React renders.
  expect(renderWrites).toEqual([]);
});

describe('NavigationProvider', () => {
  it('updates grants, registry and message policy in the same commit as a revoke', async () => {
    mount();
    await flush();
    await requestInstall('notes', ['ui', 'storage']);
    await confirmInstall();
    expect(currentGrant()).toEqual(['locale', 'storage', 'theme', 'ui']);
    expect(shellui.messageSecurity.isOriginAllowed(APP_ORIGIN)).toBe(true);

    await run(() => api.setAppCapabilities('notes', ['ui']));

    expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);
    expect(snapshots[snapshots.length - 1]).toEqual({
      overlay: ['locale', 'theme', 'ui'],
      grants: ['locale', 'theme', 'ui'],
      records: ['locale', 'theme', 'ui'],
    });

    await run(() => api.uninstallApp('notes'));
    expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();
    expect(getInstalledAppRecords()).toHaveLength(0);
    expect(shellui.messageSecurity.isOriginAllowed(APP_ORIGIN)).toBe(false);
  });

  it('keeps one consistent registry under StrictMode', async () => {
    mount(true);
    await flush();
    await requestInstall('notes', ['ui']);
    await confirmInstall();
    await run(() => api.setAppCapabilities('notes', []));
    expect(getInstalledAppRecords()).toHaveLength(1);
    expect(currentGrant()).toEqual(['locale', 'theme']);
    expect(api.installedApps).toHaveLength(1);
    for (const snapshot of snapshots) {
      expect(
        snapshot.grants.length === 0 || snapshot.grants.join() === snapshot.overlay.join(),
      ).toBe(true);
    }
  });

  it('refuses a second install while the confirmation is open', async () => {
    mount();
    await flush();
    await requestInstall('notes', ['ui']);
    const pending = dialog.props?.summary;
    expect(pending).toMatchObject({ origin: APP_ORIGIN });

    await requestInstall('other', ['storage']);
    expect(installResults()).toEqual([
      {
        type: MARKETPLACE_INSTALL_RESULT,
        payload: { id: 'req-other', ok: false, error: 'install_in_progress' },
      },
    ]);
    expect(dialog.props?.summary).toBe(pending);
    expect(getInstalledAppRecords()).toHaveLength(0);

    await confirmInstall();
    expect(installResults()[1].payload).toMatchObject({ id: 'req-notes', ok: true });
    expect(api.installedApps.map((app) => app.id)).toEqual(['notes']);
  });

  it('applies the message policy at mount, before the saved layout has loaded', async () => {
    page.config = makeConfig('api');
    page.session = { accessToken: 'token', userId: 'u1' };
    installFakeServer();
    server.gate = new Promise(() => {});
    mount();
    // The layout request never answers. Only the layout effect can have applied the policy.
    expect(shellui.messageSecurity.isOriginAllowed(MARKETPLACE)).toBe(true);
  });

  it('pulls the policy back to the committed layout when a pending transition wrote ahead', async () => {
    mount();
    await flush();
    await requestInstall('notes', ['ui', 'storage']);
    await confirmInstall();

    await act(async () => {
      // An urgent revoke commits first. The widening update is still pending in a transition
      // and has already written its grants. The commit must bring them back to the revoke.
      void api.setAppCapabilities('notes', ['ui']);
      startTransition(() => {
        void api.setAppCapabilities('notes', ['ui', 'storage', 'ai']);
      });
    });
    await flush();

    const allowed = new Set(['theme', 'locale']);
    expect(snapshots.length).toBeGreaterThan(2);
    for (const snapshot of snapshots) {
      for (const capability of [...snapshot.grants, ...snapshot.records]) {
        expect(snapshot.overlay.includes(capability) || allowed.has(capability)).toBe(true);
      }
    }
    expect(currentGrant()).toEqual([...(api.installedApps[0]?.capabilities ?? [])].sort());
  });
});

describe('conflict messages', () => {
  it('exist in English and French', () => {
    for (const messages of [en, fr]) {
      expect(messages.marketplace.layoutConflict).toBeTruthy();
      expect(messages.marketplace.layoutNotSaved).toBeTruthy();
    }
    expect(fr.marketplace.layoutNotSaved).not.toBe(en.marketplace.layoutNotSaved);
  });
});

const OTHER = ['theme', 'locale', 'ui', 'storage', 'ai'];

/** Start edits together, so each is still waiting on its save when the next one starts. */
async function together(...edits: Array<() => Promise<Result>>): Promise<Result[]> {
  let pending!: Promise<Result[]>;
  await act(async () => {
    pending = Promise.all(edits.map((edit) => edit()));
  });
  await flush();
  return pending;
}

const serverApps = () =>
  ((server.overlay as { installedApps: Array<{ id: string }> } | null)?.installedApps ?? []).map(
    (app) => app.id,
  );

describe('NavigationProvider on a save conflict (412)', () => {
  it('keeps a revoke and the other device additions, and saves once more', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);

    const before = snapshots.length;
    const result = await run(() => api.setAppCapabilities('notes', ['ui']));

    expect(result.ok).toBe(true);
    expect(currentGrant()).toEqual(['ai', 'locale', 'theme', 'ui']);
    expect(serverCapabilities()).toEqual(['ai', 'locale', 'theme', 'ui']);
    expect(server.calls.slice(-3)).toEqual(['PUT', 'GET', 'PUT']);
    expect(toasts).toEqual([]);
    expect(snapshots.length).toBeGreaterThan(before);
    for (const snapshot of snapshots.slice(before))
      expect(snapshot.grants).not.toContain('storage');
  });

  it('keeps the removal in force and says so when the second save fails too', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);
    server.alwaysConflict = true;

    const result = await run(() => api.setAppCapabilities('notes', ['ui']));

    expect(result).toEqual({ ok: false, error: 'not_saved' });
    expect(currentGrant()).not.toContain('storage');
    expect(toasts).toEqual([en.marketplace.layoutNotSaved]);
  });

  it('keeps an uninstall applied on top of the newer layout', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);

    const result = await run(() => api.uninstallApp('notes'));

    expect(result.ok).toBe(true);
    expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();
    expect(getInstalledAppRecords()).toHaveLength(0);
    expect(serverApps()).toEqual([]);
  });

  it('shows the newer layout for a change that is not a removal', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);

    const result = await run(() => api.setNavigationItemHidden('about', true));

    expect(result).toEqual({ ok: false, error: 'layout_conflict' });
    expect(hiddenPaths).not.toContain('about');
    expect(currentGrant()).toEqual(['ai', 'locale', 'storage', 'theme', 'ui']);
    expect(toasts).toEqual([en.marketplace.layoutConflict]);
  });

  it.each([
    ['hide', () => api.setNavigationItemHidden('about', true)],
    ['move', () => api.moveNavigationItem('about', 'up')],
    ['widen', () => api.setAppCapabilities('notes', ['ui', 'ai'])],
  ])('keeps a revoke when a %s edit is in flight with it', async (_name, second) => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);

    const [revoke] = await together(() => api.setAppCapabilities('notes', ['ui']), second);

    expect(revoke).toEqual({ ok: false, error: 'superseded' });
    expect(currentGrant()).toEqual(['ai', 'locale', 'theme', 'ui']);
    expect(serverCapabilities()).toEqual(['ai', 'locale', 'theme', 'ui']);
    for (const snapshot of snapshots) {
      if (snapshot.overlay.length)
        expect(snapshot.overlay.includes('storage')).toBe(snapshot.grants.includes('storage'));
    }
  });

  it('keeps a revoke when a widen starts while the newer layout is still loading', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);
    let release!: () => void;
    server.gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    let widen!: Promise<Result>;
    await act(async () => {
      widen = api.setAppCapabilities('notes', ['ui', 'ai']);
    });
    expect(currentGrant()).not.toContain('storage');
    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'superseded' });
    await widen;
    expect(currentGrant()).toEqual(['ai', 'locale', 'theme', 'ui']);
    expect(serverCapabilities()).toEqual(['ai', 'locale', 'theme', 'ui']);
  });

  it('keeps an uninstall when a hide is in flight with it', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);

    await together(
      () => api.uninstallApp('notes'),
      () => api.setNavigationItemHidden('about', true),
    );

    expect(api.installedApps).toEqual([]);
    expect(getInstalledAppRecords()).toHaveLength(0);
    expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();
    expect(serverApps()).toEqual([]);
  });

  it('does not overwrite a newer local edit while the newer layout is loading', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);
    let release!: () => void;
    server.gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    // The hide is a stale write too, so it also gets a 412 and waits for the newer layout.
    let hide!: Promise<Result>;
    await act(async () => {
      hide = api.setNavigationItemHidden('about', true);
    });
    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'superseded' });
    expect(await hide).toEqual({ ok: false, error: 'layout_conflict' });
    expect(server.calls.filter((call) => call === 'PUT')).toHaveLength(4);
    expect(currentGrant()).toEqual(['ai', 'locale', 'theme', 'ui']);
  });

  it('never falls back to the device copy when identity cannot be read after a conflict', async () => {
    await mountSignedInWithApp();
    const stale = structuredClone(server.overlay) as {
      installedApps: Array<Record<string, unknown>>;
    };
    stale.installedApps.push({
      ...stale.installedApps[0],
      id: 'old',
      name: 'App old',
      origin: 'https://old.example',
      url: 'https://old.example/',
      path: 'old',
      capabilities: ['theme', 'locale', 'ui', 'storage'],
    });
    localStorage.setItem(
      navigationLayoutStorageKey({ userId: 'u1', companyId: '1' }),
      JSON.stringify(stale),
    );
    otherDeviceSets(OTHER);
    server.getFails = true;

    const result = await run(() => api.setAppCapabilities('notes', ['ui']));

    expect(result).toEqual({ ok: false, error: 'not_saved' });
    expect(api.installedApps.map((app) => app.id)).toEqual(['notes']);
    expect(shellui.frameRegistry.getCapabilityGrant('https://old.example')).toBeUndefined();
    expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);
    expect(toasts).toEqual([en.marketplace.layoutNotSaved]);
  });

  it('does not report a reset as done when the conflict persists', async () => {
    await mountSignedInWithApp();
    const key = navigationLayoutStorageKey({ userId: 'u1', companyId: '1' });
    localStorage.setItem(key, JSON.stringify({ kept: true }));
    otherDeviceSets(OTHER);
    server.alwaysConflict = true;

    const result = await run(() => api.resetNavigation());

    expect(result).toEqual({ ok: false, error: 'not_saved' });
    expect(localStorage.getItem(key)).not.toBeNull();
    expect(toasts).toEqual([en.marketplace.layoutNotSaved]);
    expect(server.overlay).not.toBeNull();
    expect(getInstalledAppRecords()).toHaveLength(0);
  });

  it('applies a reset again on the newer layout', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);

    const result = await run(() => api.resetNavigation());

    expect(result.ok).toBe(true);
    expect(server.overlay).toBeNull();
    expect(getInstalledAppRecords()).toHaveLength(0);
    expect(toasts).toEqual([]);
  });
});

/** Unmount and mount again, as a page reload in the same tab does. */
async function reload() {
  act(() => root.unmount());
  root = createRoot(container);
  mount();
  await flush();
}

describe('NavigationProvider when identity cannot save', () => {
  it('keeps a revoke pending and says NOT saved when only the device copy was written', async () => {
    await mountSignedInWithApp();
    server.writeFails = true;

    const result = await run(() => api.setAppCapabilities('notes', ['ui']));

    expect(result).toEqual({ ok: false, error: 'not_saved' });
    expect(toasts).toEqual([en.marketplace.layoutNotSaved]);
    expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);
    expect(serverCapabilities()).toContain('storage');

    // Identity still has storage. A reload in this tab must not hand it back.
    await reload();
    expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);

    // The next save that reaches identity carries the revoke.
    server.writeFails = false;
    expect((await run(() => api.setNavigationItemHidden('about', true))).ok).toBe(true);
    expect(serverCapabilities()).toEqual(['locale', 'theme', 'ui']);
  });

  it('keeps a revoke refused twice in a row, across a reload, until a save reaches identity', async () => {
    await mountSignedInWithApp();
    server.writeFails = true;

    expect(await run(() => api.setAppCapabilities('notes', ['ui']))).toEqual({
      ok: false,
      error: 'not_saved',
    });
    expect(api.unsavedRemovals).toBe(true);
    expect(await run(() => api.setNavigationItemHidden('about', true))).toEqual({
      ok: false,
      error: 'not_saved',
    });
    expect(api.unsavedRemovals).toBe(true);
    expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);

    await reload();
    expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);
    expect(api.unsavedRemovals).toBe(true);

    server.writeFails = false;
    expect((await run(() => api.moveNavigationItem('about', 'up'))).ok).toBe(true);
    expect(serverCapabilities()).toEqual(['locale', 'theme', 'ui']);
    expect(api.unsavedRemovals).toBe(false);
  });

  it.each([
    ['412 then 412', [412, 412]],
    ['412 then 503', [412, 503]],
  ])(
    'keeps a revoke refused %s, across a reload, until a save reaches identity',
    async (_name, statuses) => {
      await mountSignedInWithApp();
      server.writeScript = [...statuses];

      expect(await run(() => api.setAppCapabilities('notes', ['ui']))).toEqual({
        ok: false,
        error: 'not_saved',
      });
      expect(server.calls.slice(-3)).toEqual(['PUT', 'GET', 'PUT']);
      expect(server.writeScript).toEqual([]);
      expect(api.unsavedRemovals).toBe(true);
      expect(serverCapabilities()).toContain('storage');

      await reload();
      expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);
      expect(api.unsavedRemovals).toBe(true);

      expect((await run(() => api.moveNavigationItem('about', 'up'))).ok).toBe(true);
      expect(serverCapabilities()).toEqual(['locale', 'theme', 'ui']);
      expect(api.unsavedRemovals).toBe(false);
    },
  );

  it('clears every pending removal once a reset succeeds', async () => {
    await mountSignedInWithApp();
    const withNotes = structuredClone(server.overlay);
    server.writeFails = true;
    await run(() => api.uninstallApp('notes'));
    expect((await run(() => api.resetNavigation())).ok).toBe(false);
    expect(api.unsavedRemovals).toBe(true);

    server.writeFails = false;
    expect((await run(() => api.resetNavigation())).ok).toBe(true);
    expect(api.unsavedRemovals).toBe(false);
    expect(
      Object.keys(sessionStorage).filter((key) => key !== 'shellui.marketplace.library'),
    ).toEqual([]);

    // Notes installed again elsewhere is not removed by a leftover entry in this tab.
    server.overlay = withNotes;
    server.version += 1;
    await reload();
    expect(currentGrant()).toEqual(['locale', 'storage', 'theme', 'ui']);
  });

  it('says NOT saved when identity cannot reset', async () => {
    await mountSignedInWithApp();
    server.writeFails = true;

    const result = await run(() => api.resetNavigation());

    expect(result).toEqual({ ok: false, error: 'not_saved' });
    expect(toasts).toEqual([en.marketplace.layoutNotSaved]);
    await reload();
    expect(api.installedApps).toEqual([]);
    expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();
  });

  it('grants again after an unsaved revoke', async () => {
    await mountSignedInWithApp();
    server.writeFails = true;
    await run(() => api.setAppCapabilities('notes', ['ui']));
    server.writeFails = false;

    const result = await run(() => api.setAppCapabilities('notes', ['ui', 'storage']));

    expect(result.ok).toBe(true);
    expect(currentGrant()).toEqual(['locale', 'storage', 'theme', 'ui']);
    expect(serverCapabilities()).toEqual(['locale', 'storage', 'theme', 'ui']);
  });

  it('installs again after an unsaved uninstall', async () => {
    await mountSignedInWithApp();
    server.writeFails = true;
    await run(() => api.uninstallApp('notes'));
    server.writeFails = false;

    await requestInstall('notes', ['ui', 'storage']);
    await confirmInstall();

    expect(currentGrant()).toEqual(['locale', 'storage', 'theme', 'ui']);
    expect(serverApps()).toEqual(['notes']);
  });

  it('never applies one account pending removals to another account', async () => {
    await mountSignedInWithApp();
    const otherAccountLayout = structuredClone(server.overlay);
    server.writeFails = true;
    await run(() => api.setAppCapabilities('notes', ['ui']));

    // u2 signs in on the same tab. Its own layout has notes with storage.
    server.writeFails = false;
    server.overlay = otherAccountLayout;
    server.version += 1;
    page.session = { accessToken: 'token-u2', userId: 'u2' };
    mount();
    await flush();
    expect(currentGrant()).toEqual(['locale', 'storage', 'theme', 'ui']);

    expect((await run(() => api.setNavigationItemHidden('about', true))).ok).toBe(true);
    expect(serverCapabilities()).toEqual(['locale', 'storage', 'theme', 'ui']);
  });
});

describe('NavigationProvider reset racing another edit', () => {
  it('keeps every app the reset removed', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);

    await together(
      () => api.resetNavigation(),
      () => api.setNavigationItemHidden('about', true),
    );

    expect(api.installedApps).toEqual([]);
    expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();
    expect(serverApps()).toEqual([]);
  });
});

/** Another device saves a layout this device has not seen. */
type ServerLayout = {
  installedApps: Array<Record<string, unknown>>;
  hiddenPaths: string[];
  order: string[];
};

function otherDeviceSaves(change: (layout: ServerLayout) => void) {
  const layout = structuredClone(server.overlay) as ServerLayout;
  layout.installedApps[0].capabilities = OTHER;
  change(layout);
  server.overlay = layout;
  server.version += 1;
}

function holdBodies() {
  let release!: () => void;
  server.bodyGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return release;
}

const serverHidden = () => (server.overlay as { hiddenPaths?: string[] } | null)?.hiddenPaths ?? [];

describe('NavigationProvider when a read body arrives after its headers', () => {
  it('a hide during the conflict read does not save over the other device', async () => {
    await mountSignedInWithApp();
    otherDeviceSaves(() => {});
    const release = holdBodies();
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    server.bodyGate = null;
    let hide!: Promise<Result>;
    await act(async () => {
      hide = api.setNavigationItemHidden('about', true);
    });
    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'superseded' });
    expect(await hide).toEqual({ ok: false, error: 'layout_conflict' });
    expect(serverCapabilities()).toEqual(['ai', 'locale', 'theme', 'ui']);
    expect(currentGrant()).toEqual(['ai', 'locale', 'theme', 'ui']);
  });

  it('refuses every change until the first read is committed, and writes nothing', async () => {
    await mountSignedInWithApp();
    otherDeviceSaves((layout) => {
      layout.hiddenPaths = ['about'];
    });
    const release = holdBodies();
    act(() => root.unmount());
    root = createRoot(container);
    mount();
    await flush();
    server.bodyGate = null;
    const calls = server.calls.length;

    expect(api.layoutReady).toBe(false);
    expect(await run(() => api.moveNavigationItem('about', 'up'))).toEqual({
      ok: false,
      error: 'layout_loading',
    });
    expect(await run(() => api.resetNavigation())).toEqual({ ok: false, error: 'layout_loading' });
    expect(server.calls.length).toBe(calls);

    await act(async () => release());
    await flush();
    expect(api.layoutReady).toBe(true);
    expect(serverCapabilities()).toEqual(['ai', 'locale', 'storage', 'theme', 'ui']);
    expect(serverHidden()).toEqual(['about']);
    expect(currentGrant()).toEqual(['ai', 'locale', 'storage', 'theme', 'ui']);
  });

  it('a read dropped as stale adopts no version, so a later edit cannot overwrite', async () => {
    await mountSignedInWithApp();
    otherDeviceSaves(() => {});
    // The revoke's conflict read answers at once and is dropped (the hide is newer). The
    // hide's conflict read is held while a move is made.
    let release!: () => void;
    server.getGates = [
      null,
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    ];
    const results: Array<Promise<Result>> = [];
    await act(async () => {
      results.push(api.setAppCapabilities('notes', ['ui']));
      results.push(api.setNavigationItemHidden('about', true));
    });
    await flush();
    await act(async () => {
      results.push(api.moveNavigationItem('about', 'up'));
    });
    await act(async () => release());
    await flush();

    const settled = await Promise.all(results);
    expect(settled.some((result) => result.ok)).toBe(false);
    expect(serverCapabilities()).toEqual(['ai', 'locale', 'theme', 'ui']);
    expect(currentGrant()).toEqual(['ai', 'locale', 'theme', 'ui']);
  });
});

const serverOrder = () => (server.overlay as { order?: string[] } | null)?.order ?? [];

/** Another device installed a second app and moved it to the top. */
function otherDeviceAddsExtra() {
  otherDeviceSaves((layout) => {
    layout.installedApps.push({
      ...layout.installedApps[0],
      id: 'extra',
      name: 'App extra',
      path: 'app/extra',
      url: 'https://extra.example/',
      origin: 'https://extra.example',
    });
    layout.order = ['app/extra'];
  });
}

describe('NavigationProvider versions it never showed', () => {
  it('a reset retry that fails does not leave the newer version for the next edit', async () => {
    await mountSignedInWithApp();
    otherDeviceAddsExtra();
    // reset: DELETE 412, GET, DELETE again refused with 503.
    server.writeScript = [412, 503];

    expect(await run(() => api.resetNavigation())).toEqual({ ok: false, error: 'not_saved' });
    expect(server.calls.slice(-3)).toEqual(['DELETE', 'GET', 'DELETE']);

    const hide = await run(() => api.setNavigationItemHidden('about', true));

    expect(hide.ok).toBe(false);
    expect(serverApps()).toEqual(['extra']);
    expect(serverOrder()).toEqual(['app/extra']);
  });

  it('a first read made stale by a change in flight adopts no version', async () => {
    await mountSignedInWithApp();
    otherDeviceSaves(() => {});
    // The hide is refused (412), and its conflict read (v2) is held at the body.
    const releaseConflictRead = holdBodies();
    let hide!: Promise<Result>;
    await act(async () => {
      hide = api.setNavigationItemHidden('about', true);
    });
    await flush();
    // Another device saves v3, then the layout is read again (a retry), also held.
    otherDeviceSaves((layout) => {
      layout.order = ['about'];
    });
    const releaseReload = holdBodies();
    await act(async () => api.retryLayoutLoad());
    await flush();
    server.bodyGate = null;

    // The hide commits v2 first, so the v3 read is stale when it lands.
    await act(async () => releaseConflictRead());
    await flush();
    expect(await hide).toEqual({ ok: false, error: 'layout_conflict' });
    await act(async () => releaseReload());
    await flush();
    expect(api.layoutReady).toBe(true);

    const move = await run(() => api.moveNavigationItem('about', 'down'));

    expect(move.ok).toBe(false);
    expect(serverOrder()).toEqual(['about']);
  });

  it('refuses a marketplace install before the layout has loaded, without the dialog', async () => {
    await mountSignedInWithApp();
    const release = holdBodies();
    act(() => root.unmount());
    root = createRoot(container);
    dialog.props = null;
    mount();
    await flush();
    server.bodyGate = null;

    await requestInstall('other', ['ui']);

    const shown = dialog as { props: { summary: unknown } | null };
    expect(shown.props?.summary ?? null).toBeNull();
    expect(installResults().slice(-1)[0]?.payload).toMatchObject({
      ok: false,
      error: 'layout_loading',
    });
    await act(async () => release());
    await flush();
  });

  it('stops waiting for a first read that never answers, and can retry', async () => {
    await mountSignedInWithApp();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let answerLate!: () => void;
      server.gate = new Promise<void>((resolve) => (answerLate = resolve));
      act(() => root.unmount());
      root = createRoot(container);
      mount();
      await flush();
      expect(api.layoutLoadFailed).toBe(false);
      await act(async () => {
        vi.advanceTimersByTime(LAYOUT_READ_TIMEOUT_MS);
      });
      expect(api.layoutLoadFailed).toBe(true);
      expect(api.layoutReady).toBe(false);
      expect(await run(() => api.moveNavigationItem('about', 'up'))).toEqual({
        ok: false,
        error: 'layout_loading',
      });
      // A read that answers after the timeout is ignored; only a retry loads.
      server.gate = null;
      await act(async () => answerLate());
      await flush();
      expect(api.layoutReady).toBe(false);

      await act(async () => api.retryLayoutLoad());
      await flush();
      expect(api.layoutLoadFailed).toBe(false);
      expect(api.layoutReady).toBe(true);
      expect(currentGrant()).toEqual(['locale', 'storage', 'theme', 'ui']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('NavigationProvider scope changes', () => {
  const switchTo = async (userId: string) => {
    page.session = { accessToken: `token-${userId}`, userId };
    mount();
    await flush();
  };

  it('drops the previous account layout at once on a direct switch, also after a timeout', async () => {
    await mountSignedInWithApp();
    expect(currentGrant()).toEqual(['locale', 'storage', 'theme', 'ui']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      server.gate = new Promise(() => {});
      await switchTo('u2');

      expect(api.layoutReady).toBe(false);
      expect(api.installedApps).toEqual([]);
      expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();

      await act(async () => {
        vi.advanceTimersByTime(LAYOUT_READ_TIMEOUT_MS);
      });
      expect(api.layoutLoadFailed).toBe(true);
      expect(api.installedApps).toEqual([]);
      expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();
      expect(await run(() => api.setNavigationItemHidden('about', true))).toEqual({
        ok: false,
        error: 'layout_loading',
      });
    } finally {
      server.gate = null;
      vi.useRealTimers();
    }
  });

  it('starts the new account from its own device copy, narrowed by its pending removals', async () => {
    await mountSignedInWithApp();
    const scope = JSON.stringify(['u2', '1']);
    localStorage.setItem(
      navigationLayoutStorageKey({ userId: 'u2', companyId: '1' }),
      JSON.stringify(server.overlay),
    );
    sessionStorage.setItem(
      `shellui.navigation.pendingRemovals:${scope}`,
      JSON.stringify([{ kind: 'revoke', appId: 'notes', capabilities: ['storage'] }]),
    );
    server.gate = new Promise(() => {});
    await switchTo('u2');
    server.gate = null;

    expect(api.layoutReady).toBe(false);
    expect(api.unsavedRemovals).toBe(true);
    expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);
  });

  it('a token refresh for the same account does not read again or drop to loading', async () => {
    await mountSignedInWithApp();
    const calls = server.calls.length;
    server.gate = new Promise(() => {});
    page.session = { accessToken: 'token-refreshed', userId: 'u1' };
    mount();
    await flush();
    server.gate = null;

    expect(server.calls.length).toBe(calls);
    expect(api.layoutReady).toBe(true);
    expect((await run(() => api.setNavigationItemHidden('about', true))).ok).toBe(true);
  });
});

describe('NavigationProvider changes in flight during an account switch', () => {
  const u2Key = navigationLayoutStorageKey({ userId: 'u2', companyId: '1' });
  const holdWrites = () => {
    let release!: () => void;
    server.writeGate = new Promise<void>((resolve) => (release = resolve));
    return release;
  };
  const switchToU2 = async () => {
    page.session = { accessToken: 'token-u2', userId: 'u2' };
    mount();
    await flush();
  };

  it('a u1 save that fails after the switch writes no device copy for u2', async () => {
    await mountSignedInWithApp();
    const release = holdWrites();
    let grant!: Promise<Result>;
    await act(async () => {
      grant = api.setAppCapabilities('notes', ['ui', 'storage', 'ai']);
    });
    server.writeGate = null;
    server.writeScript = [503];
    server.overlay = null;
    await switchToU2();

    await act(async () => release());
    await flush();

    expect(await grant).toEqual({ ok: false, error: 'scope_changed', stored: false });
    expect(toasts).toEqual([]);
    expect(localStorage.getItem(u2Key)).toBeNull();
    expect(
      sessionStorage.getItem(`shellui.navigation.pendingRemovals:${JSON.stringify(['u2', '1'])}`),
    ).toBeNull();
    expect(api.installedApps).toEqual([]);
    expect(currentGrant()).toEqual([]);
  });

  it('a u1 reset that fails after the switch leaves the u2 device copy alone', async () => {
    await mountSignedInWithApp();
    const u2Copy = JSON.stringify(server.overlay);
    localStorage.setItem(u2Key, u2Copy);
    const release = holdWrites();
    let reset!: Promise<Result>;
    await act(async () => {
      reset = api.resetNavigation();
    });
    server.writeGate = null;
    server.writeScript = [503];
    await switchToU2();

    await act(async () => release());
    await flush();

    expect(await reset).toEqual({ ok: false, error: 'scope_changed', stored: false });
    expect(toasts).toEqual([]);
    expect(localStorage.getItem(u2Key)).toBe(u2Copy);
  });

  it('a u1 save that succeeds after the switch does not give u2 its version', async () => {
    await mountSignedInWithApp();
    const release = holdWrites();
    let hide!: Promise<Result>;
    await act(async () => {
      hide = api.setNavigationItemHidden('about', true);
    });
    server.writeGate = null;
    // u2 reads the layout at v1 while the u1 write is still in flight.
    await switchToU2();
    expect(api.layoutReady).toBe(true);

    await act(async () => release());
    await flush();
    expect(await hide).toEqual({ ok: false, error: 'scope_changed', stored: true });
    expect(toasts).toEqual([]);

    await run(() => api.moveNavigationItem('about', 'up'));
    expect(server.ifMatch.slice(-1)).toEqual(['"v1"']);
  });

  const pendingKey = (userId: string) =>
    `shellui.navigation.pendingRemovals:${JSON.stringify([userId, '1'])}`;
  const storageRevoke = JSON.stringify([
    { kind: 'revoke', appId: 'notes', capabilities: ['storage'] },
  ]);

  it('a u1 revoke stored after the switch is settled for u1 only, without a toast', async () => {
    await mountSignedInWithApp();
    const release = holdWrites();
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    expect(sessionStorage.getItem(pendingKey('u1'))).toBe(storageRevoke);
    server.writeGate = null;
    await switchToU2();

    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'scope_changed', stored: true });
    expect(toasts).toEqual([]);
    expect(sessionStorage.getItem(pendingKey('u1'))).toBeNull();
  });

  it('settles a late save in the scope it started in, leaving u2 pending removals alone', async () => {
    await mountSignedInWithApp();
    // u2 has its own unsaved revoke, equal to the one u1 is about to make.
    sessionStorage.setItem(pendingKey('u2'), storageRevoke);
    let release!: () => void;
    standIn.save = () => new Promise<void>((resolve) => (release = resolve));
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    standIn.save = null;
    await switchToU2();
    expect(api.unsavedRemovals).toBe(true);

    // The save resolves after the switch without raising.
    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'scope_changed', stored: true });
    expect(sessionStorage.getItem(pendingKey('u2'))).toBe(storageRevoke);
    expect(api.unsavedRemovals).toBe(true);
    expect(sessionStorage.getItem(pendingKey('u1'))).toBeNull();
  });

  it('closes an open install dialog on the switch, and confirming it installs nothing', async () => {
    await mountSignedInWithApp();
    await requestInstall('other', ['ui']);
    const opened = dialog.props as { summary: unknown; onConfirm: () => void } | null;
    expect(opened?.summary).toBeTruthy();
    server.overlay = null;
    await switchToU2();

    const shown = dialog as { props: { summary: unknown } | null };
    expect(shown.props?.summary ?? null).toBeNull();
    await act(async () => opened?.onConfirm());
    await flush();

    expect(api.installedApps).toEqual([]);
    expect(server.overlay).toBeNull();
    expect(installResults().slice(-1)[0]?.payload).toMatchObject({
      ok: false,
      error: 'scope_changed',
    });
  });
});

describe('NavigationProvider device copy after a stored write', () => {
  const u1Key = navigationLayoutStorageKey({ userId: 'u1', companyId: '1' });
  const pendingKey = (userId: string) =>
    `shellui.navigation.pendingRemovals:${JSON.stringify([userId, '1'])}`;
  const storageRevoke = JSON.stringify([
    { kind: 'revoke', appId: 'notes', capabilities: ['storage'] },
  ]);
  const switchTo = async (userId: string) => {
    page.session = { accessToken: `token-${userId}`, userId };
    mount();
    await flush();
  };
  const holdWrites = () => {
    let release!: () => void;
    server.writeGate = new Promise<void>((resolve) => (release = resolve));
    return release;
  };
  /** A save that identity refuses with 503 leaves a u1 device copy with notes on storage. */
  const leaveDeviceCopy = async () => {
    server.writeFails = true;
    expect(await run(() => api.setNavigationItemHidden('about', true))).toEqual({
      ok: false,
      error: 'not_saved',
    });
    server.writeFails = false;
    expect(localStorage.getItem(u1Key)).toContain('storage');
    toasts.length = 0;
  };

  it('X17: a saved revoke removes the device copy, so a reload with identity down keeps it', async () => {
    await mountSignedInWithApp();
    await leaveDeviceCopy();

    expect((await run(() => api.setAppCapabilities('notes', ['ui']))).ok).toBe(true);
    expect(localStorage.getItem(u1Key)).toBeNull();

    server.getFails = true;
    await reload();
    expect(currentGrant()).not.toContain('storage');
  });

  it('X17x: a revoke stored after a switch removes the u1 device copy too', async () => {
    await mountSignedInWithApp();
    await leaveDeviceCopy();
    const release = holdWrites();
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    server.writeGate = null;
    await switchTo('u2');
    await act(async () => release());
    await flush();
    expect(await revoke).toEqual({ ok: false, error: 'scope_changed', stored: true });

    server.getFails = true;
    await switchTo('u1');
    expect(currentGrant()).not.toContain('storage');
  });

  it('X16: a reset stored after a switch removes the u1 device copy', async () => {
    await mountSignedInWithApp();
    await leaveDeviceCopy();
    const release = holdWrites();
    let reset!: Promise<Result>;
    await act(async () => {
      reset = api.resetNavigation();
    });
    server.writeGate = null;
    await switchTo('u2');
    await act(async () => release());
    await flush();
    expect(await reset).toEqual({ ok: false, error: 'scope_changed', stored: true });
    expect(sessionStorage.getItem(pendingKey('u1'))).toBeNull();

    server.getFails = true;
    await switchTo('u1');
    expect(api.installedApps).toEqual([]);
    expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();
  });

  it.each([
    ['503', 503],
    ['a network error', 0],
  ])(
    'X21: an older hide that fails with %s after a stored revoke writes no wider copy',
    async (_name, status) => {
      await mountSignedInWithApp();
      const release = holdWrites();
      let hide!: Promise<Result>;
      await act(async () => {
        hide = api.setNavigationItemHidden('about', true);
      });
      server.writeGate = null;
      expect((await run(() => api.setAppCapabilities('notes', ['ui']))).ok).toBe(true);
      expect(serverCapabilities()).toEqual(['locale', 'theme', 'ui']);
      server.writeScript = [status];
      await act(async () => release());
      await flush();
      expect(await hide).toEqual({ ok: false, error: 'not_saved' });
      expect(localStorage.getItem(u1Key) ?? '').not.toContain('storage');

      server.getFails = true;
      await reload();
      expect(currentGrant()).not.toContain('storage');
    },
  );

  it('Y4: an older save that fails after a stored reset writes no copy', async () => {
    await mountSignedInWithApp();
    const release = holdWrites();
    let hide!: Promise<Result>;
    await act(async () => {
      hide = api.setNavigationItemHidden('about', true);
    });
    server.writeGate = null;
    expect((await run(() => api.resetNavigation())).ok).toBe(true);
    server.writeScript = [503];
    await act(async () => release());
    await flush();
    expect(await hide).toEqual({ ok: false, error: 'not_saved' });
    expect(localStorage.getItem(u1Key)).toBeNull();

    server.getFails = true;
    await reload();
    expect(api.installedApps).toEqual([]);
    expect(shellui.frameRegistry.getCapabilityGrant(APP_ORIGIN)).toBeUndefined();
  });

  it('Y7: a revoke stored during A to B to A keeps an older failed u1 save from writing a copy', async () => {
    await mountSignedInWithApp();
    const releaseHide = holdWrites();
    let hide!: Promise<Result>;
    await act(async () => {
      hide = api.setNavigationItemHidden('about', true);
    });
    const releaseRevoke = holdWrites();
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    server.writeGate = null;
    await switchTo('u2');
    await act(async () => releaseRevoke());
    await flush();
    expect(await revoke).toEqual({ ok: false, error: 'scope_changed', stored: true });
    await switchTo('u1');
    server.writeScript = [503];
    await act(async () => releaseHide());
    await flush();
    expect(await hide).toEqual({ ok: false, error: 'not_saved' });
    expect(localStorage.getItem(u1Key)).toBeNull();

    server.getFails = true;
    await reload();
    expect(currentGrant()).not.toContain('storage');
  });

  it('a write stored for u2 never skips the device copy of a failed u1 save', async () => {
    await mountSignedInWithApp();
    const release = holdWrites();
    let hide!: Promise<Result>;
    await act(async () => {
      hide = api.setNavigationItemHidden('about', true);
    });
    server.writeGate = null;
    await switchTo('u2');
    expect((await run(() => api.moveNavigationItem('about', 'up'))).ok).toBe(true);
    await switchTo('u1');
    server.writeScript = [503];
    await act(async () => release());
    await flush();

    expect(await hide).toEqual({ ok: false, error: 'not_saved' });
    expect(localStorage.getItem(u1Key)).toContain('about');
  });

  it('a write not stored across a switch leaves the u1 device copy in place', async () => {
    await mountSignedInWithApp();
    await leaveDeviceCopy();
    const copy = localStorage.getItem(u1Key);
    const release = holdWrites();
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    server.writeGate = null;
    server.writeScript = [503];
    await switchTo('u2');
    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'scope_changed', stored: false });
    expect(localStorage.getItem(u1Key)).toBe(copy);
  });

  it('a late 412 after a switch keeps the u1 revoke pending and in force', async () => {
    await mountSignedInWithApp();
    const release = holdWrites();
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    server.writeGate = null;
    server.writeScript = [412];
    await switchTo('u2');
    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'scope_changed', stored: false });
    expect(toasts).toEqual([]);
    expect(sessionStorage.getItem(pendingKey('u1'))).toBe(storageRevoke);
    expect(serverCapabilities()).toContain('storage');

    await switchTo('u1');
    expect(currentGrant()).toEqual(['locale', 'theme', 'ui']);
  });

  it.each([
    ['412', 412],
    ['503', 503],
  ])('a late %s reset after a switch keeps the u1 removals pending', async (_name, status) => {
    await mountSignedInWithApp();
    const release = holdWrites();
    let reset!: Promise<Result>;
    await act(async () => {
      reset = api.resetNavigation();
    });
    server.writeGate = null;
    server.writeScript = [status];
    await switchTo('u2');
    await act(async () => release());
    await flush();

    expect(await reset).toEqual({ ok: false, error: 'scope_changed', stored: false });
    expect(JSON.parse(sessionStorage.getItem(pendingKey('u1')) ?? '[]')).toEqual([
      { kind: 'uninstall', appId: 'notes' },
    ]);
  });

  it('X20: a late u1 reset clears the u1 list only, and u2 keeps its own pending revoke', async () => {
    await mountSignedInWithApp();
    sessionStorage.setItem(pendingKey('u2'), storageRevoke);
    const release = holdWrites();
    let reset!: Promise<Result>;
    await act(async () => {
      reset = api.resetNavigation();
    });
    server.writeGate = null;
    await switchTo('u2');
    expect(api.unsavedRemovals).toBe(true);
    await act(async () => release());
    await flush();

    expect(await reset).toEqual({ ok: false, error: 'scope_changed', stored: true });
    expect(sessionStorage.getItem(pendingKey('u1'))).toBeNull();
    expect(sessionStorage.getItem(pendingKey('u2'))).toBe(storageRevoke);
    expect(api.unsavedRemovals).toBe(true);
  });

  it('a conflict read that crosses a switch reports scope_changed without a toast', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    server.getGates = [held, held, held, held];
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    await switchTo('u2');
    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'scope_changed', stored: false });
    expect(toasts).toEqual([]);
    expect(sessionStorage.getItem(pendingKey('u1'))).toBe(storageRevoke);
  });

  it('a conflict retry stored after a switch is settled for u1, without a toast', async () => {
    await mountSignedInWithApp();
    otherDeviceSets(OTHER);
    let releaseRead!: () => void;
    server.getGates = [new Promise<void>((resolve) => (releaseRead = resolve))];
    let revoke!: Promise<Result>;
    await act(async () => {
      revoke = api.setAppCapabilities('notes', ['ui']);
    });
    const release = holdWrites();
    await act(async () => releaseRead());
    server.writeGate = null;
    await switchTo('u2');
    await act(async () => release());
    await flush();

    expect(await revoke).toEqual({ ok: false, error: 'scope_changed', stored: true });
    expect(toasts).toEqual([]);
    expect(sessionStorage.getItem(pendingKey('u1'))).toBeNull();
    expect(serverCapabilities()).not.toContain('storage');
  });
});

describe('NavigationProvider install confirmation', () => {
  it('ignores an answer meant for an earlier dialog', async () => {
    await mountSignedInWithApp();
    await requestInstall('first', ['ui']);
    const first = dialog.props as NonNullable<typeof dialog.props>;
    await act(async () => first.onCancel());
    await flush();
    await requestInstall('second', ['ui']);
    expect(dialog.props?.summary).toBeTruthy();

    await act(async () => first.onConfirm());
    await flush();

    expect(dialog.props?.summary).toBeTruthy();
    expect(serverApps()).toEqual(['notes']);
    await confirmInstall();
    expect(serverApps()).toEqual(['notes', 'second']);
  });
});

describe('NavigationProvider loading state on an account switch', () => {
  /** Edits from a passive effect of a child, which runs before the provider reads the layout. */
  function EditOnSwitch({ results }: { results: Array<Promise<Result>> }) {
    const navigation = useNavigation();
    const userId = page.session?.userId;
    useEffect(() => {
      if (userId === 'u2') results.push(navigation.setNavigationItemHidden('about', true));
    }, [userId]);
    return null;
  }

  it('refuses an edit made before the new account read has started', async () => {
    const results: Array<Promise<Result>> = [];
    const render = () =>
      act(() =>
        root.render(
          createElement(
            NavigationProvider,
            null,
            createElement(Probe),
            createElement(EditOnSwitch, { results }),
          ),
        ),
      );
    page.config = makeConfig('api');
    page.session = { accessToken: 'token', userId: 'u1' };
    installFakeServer();
    render();
    await flush();
    expect(api.layoutReady).toBe(true);

    page.session = { accessToken: 'token-u2', userId: 'u2' };
    render();
    await flush();

    expect(results).toHaveLength(1);
    expect(await results[0]).toEqual({ ok: false, error: 'layout_loading' });
  });
});

describe('NavigationProvider library: pins and company apps', () => {
  const companyApp = {
    slug: 'crm',
    name: 'Team CRM',
    capabilities: ['ui'],
    navigation: { label: 'Team CRM', path: 'crm', url: 'https://crm.example/' },
  };

  async function mountSignedIn() {
    page.config = makeConfig('api');
    page.session = { accessToken: 'token', userId: 'u1' };
    installFakeServer();
    mount();
    await flush();
    await flush();
  }

  it('pins a new install, says so, and keeps an unpinned app routable', async () => {
    const titles: string[] = [];
    await mountSignedIn();
    vi.mocked(shellui.toast).mockImplementation(((options?: { title?: string }) => {
      titles.push(String(options?.title ?? ''));
    }) as never);
    await requestInstall('notes', ['ui']);
    await confirmInstall();
    expect(service.calls).toContain('POST /api/apps/notes/install');
    expect(titles).toEqual(['App notes installed. Pinned to your sidebar.']);
    expect(api.libraryApps).toMatchObject([{ id: 'notes', source: 'user', pinned: true }]);

    expect(await run(() => api.setAppPinned('notes', false))).toEqual({ ok: true });
    expect(server.overlay).toMatchObject({ pinnedPaths: [] });
    expect(hiddenPaths).toContain('app/notes');
    expect(api.libraryApps[0].pinned).toBe(false);

    await run(() => api.setAppPinned('notes', true));
    expect(server.overlay).toMatchObject({ pinnedPaths: ['app/notes'] });
    expect(hiddenPaths).not.toContain('app/notes');
  });

  it('shows every app from a layout saved before pins', async () => {
    await mountSignedIn();
    await requestInstall('notes', ['ui']);
    await confirmInstall();
    expect(server.overlay).not.toHaveProperty('pinnedPaths');
    expect(api.libraryApps[0].pinned).toBe(true);
  });

  it('refuses an install when the company turned member installs off, and logs why', async () => {
    service.library = { enabled: false, admin: false, companyApps: [] };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mountSignedIn();
    await requestInstall('notes', ['ui']);
    expect(installResults()[0].payload).toMatchObject({ ok: false, error: 'marketplace_disabled' });
    expect(dialog.props?.summary ?? null).toBeNull();
    expect(logged).toHaveBeenCalledWith(
      '[Shellui] Install of "notes" failed at company: marketplace_disabled',
      '',
    );
    logged.mockRestore();
  });

  it('answers install_failed, logs the step, and takes the next install after an unexpected error', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mountSignedIn();
    const failure = new Error('disk full');
    standIn.save = async () => {
      throw failure;
    };
    await requestInstall('notes', ['ui']);
    await confirmInstall();
    expect(installResults()[0].payload).toMatchObject({ ok: false, error: 'install_failed' });
    expect(logged).toHaveBeenCalledWith(
      '[Shellui] Install of "notes" failed at save: install_failed',
      failure,
    );

    // The install lock is released, so a second request is not refused as in progress.
    standIn.save = null;
    await requestInstall('notes', ['ui']);
    await confirmInstall();
    expect(installResults()[1].payload).toMatchObject({ ok: true });
    logged.mockRestore();
  });

  it('logs the validate step with the origin and path only, and a short id', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mountSignedIn();
    const id = 'x'.repeat(100);
    await act(async () => {
      handlers.get(MARKETPLACE_INSTALL)?.(
        {
          type: MARKETPLACE_INSTALL,
          payload: {
            id: 'req-bad',
            request: {
              id,
              name: 'Bad',
              url: 'http://evil.example/p?token=secret#frag',
              path: 'bad',
            },
          },
        } as unknown as ShellUIMessage,
        { origin: MARKETPLACE } as MessageEvent,
      );
    });
    expect(installResults()[0].payload).toMatchObject({ ok: false, error: 'invalid_request' });
    expect(logged).toHaveBeenCalledWith(
      `[Shellui] Install of "${'x'.repeat(64)}" failed at validate: invalid_request`,
      { origin: 'http://evil.example', path: 'bad' },
    );
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret');
    logged.mockRestore();
  });

  it('saves nothing when the service refuses the install', async () => {
    await mountSignedIn();
    service.installStatus = 403;
    await requestInstall('notes', ['ui']);
    await confirmInstall();
    expect(installResults()[0].payload).toMatchObject({ ok: false, error: 'marketplace_disabled' });
    expect(api.installedApps).toEqual([]);
    expect(server.overlay).toBeNull();
  });

  it('runs company apps as third-party, lets people unpin them, never uninstall them', async () => {
    service.library = { enabled: true, admin: false, companyApps: [companyApp] };
    await mountSignedIn();
    expect(api.libraryApps).toMatchObject([
      { id: 'crm', source: 'company', pinned: true, thirdParty: true },
    ]);
    expect(api.libraryApps[0].capabilities.sort()).toEqual(['locale', 'theme']);
    expect(shellui.frameRegistry.getCapabilityGrant('https://crm.example')?.thirdParty).toBe(true);

    expect(await run(() => api.uninstallApp('crm'))).toEqual({ ok: false, error: 'company_app' });

    await run(() => api.setAppPinned('crm', false));
    expect(server.overlay).toMatchObject({ hiddenPaths: ['app/crm'] });
    expect(hiddenPaths).toContain('app/crm');
    expect(api.libraryApps[0].pinned).toBe(false);
  });

  describe('company apps saved before the app/ route', () => {
    // The layout a person saved when the company app still lived at `crm`.
    const legacyLayout = () => ({
      version: 1,
      installedApps: [],
      order: ['crm'],
      hiddenPaths: ['crm'],
      titles: { crm: 'Sales' },
      sections: [{ id: 'custom:work', title: 'Work', paths: ['crm'] }],
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const crmEntry = () =>
      (shownNavigation ?? [])
        .flatMap((entry) => ('items' in entry ? entry.items : [entry]))
        .find((item) => item.path === 'app/crm');
    const section = () =>
      (shownNavigation ?? []).find(
        (entry) => 'items' in entry && entry.items.some((item) => item.path === 'app/crm'),
      );

    async function expectMigrated() {
      expect(api.libraryApps).toMatchObject([{ id: 'crm', source: 'company', pinned: false }]);
      expect(api.navigationTitles).toEqual({ 'app/crm': 'Sales' });
      expect(crmEntry()).toMatchObject({ label: { en: 'Sales (third-party)' }, hidden: true });
      expect(section()).toMatchObject({ title: 'Work' });
      expect((shownNavigation ?? []).some((entry) => 'path' in entry && entry.path === 'crm')).toBe(
        false,
      );
      // The next save keeps the new keys only, so unhiding the app really shows it.
      expect(await run(() => api.setAppPinned('crm', true))).toEqual({ ok: true });
      expect(server.overlay).toMatchObject({
        order: ['app/crm'],
        hiddenPaths: [],
        titles: { 'app/crm': 'Sales' },
        sections: [{ id: 'custom:work', paths: ['app/crm'] }],
      });
      expect(crmEntry()).toMatchObject({ label: { en: 'Sales (third-party)' } });
      expect(crmEntry()).not.toHaveProperty('hidden');
    }

    it('keeps the hidden state, title and section when the layout arrives after the library', async () => {
      service.library = { enabled: true, admin: false, companyApps: [companyApp] };
      server.overlay = legacyLayout();
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      server.getGates = [held, held, held, held];
      page.config = makeConfig('api');
      page.session = { accessToken: 'token', userId: 'u1' };
      installFakeServer();
      mount();
      await flush();
      expect(api.libraryApps).toMatchObject([{ id: 'crm', pinned: true }]);
      release();
      await flush();
      await flush();
      await expectMigrated();
    });

    it('keeps them when the library arrives after the layout', async () => {
      service.library = { enabled: true, admin: false, companyApps: [companyApp] };
      server.overlay = legacyLayout();
      let release!: () => void;
      service.libraryGate = new Promise<void>((resolve) => (release = resolve));
      page.config = makeConfig('api');
      page.session = { accessToken: 'token', userId: 'u1' };
      installFakeServer();
      mount();
      await flush();
      await flush();
      expect(api.navigationTitles).toEqual({ crm: 'Sales' });
      release();
      await flush();
      await flush();
      await expectMigrated();
    });

    it('does not carry over a company app that was saved under a -2 suffix after a path collision', async () => {
      // Before `app/`, a company CRM whose catalog path was `crm` became `crm-2` when the config
      // already had a CRM item. It now lives at `app/crm`. The keys under `crm-2` stay put.
      service.library = { enabled: true, admin: false, companyApps: [companyApp] };
      server.overlay = {
        version: 1,
        installedApps: [],
        order: ['crm-2'],
        hiddenPaths: ['crm-2'],
        titles: { 'crm-2': 'Sales' },
        sections: [{ id: 'custom:work', title: 'Work', paths: ['crm-2'] }],
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      page.config = makeConfig('api');
      page.config.navigation = [
        ...(page.config.navigation ?? []),
        { label: 'CRM', path: 'crm', url: 'https://intranet.example/crm' },
      ];
      page.session = { accessToken: 'token', userId: 'u1' };
      installFakeServer();
      mount();
      await flush();
      await flush();
      expect(api.libraryApps).toMatchObject([
        { id: 'crm', source: 'company', path: 'app/crm', pinned: true },
      ]);
      expect(api.navigationTitles).toEqual({ 'crm-2': 'Sales' });
      const company = crmEntry();
      expect(company).toBeDefined();
      expect(company).not.toHaveProperty('hidden');
      expect(company?.label).not.toMatchObject({ en: 'Sales (third-party)' });
      expect(section()).toBeUndefined();
      expect((shownNavigation ?? []).some((entry) => 'path' in entry && entry.path === 'crm')).toBe(
        true,
      );
    });

    it('leaves a path that a static item holds with that item', async () => {
      service.library = { enabled: true, admin: false, companyApps: [companyApp] };
      server.overlay = { ...legacyLayout(), hiddenPaths: ['about'], titles: { about: 'Us' } };
      page.config = makeConfig('api');
      page.session = { accessToken: 'token', userId: 'u1' };
      installFakeServer();
      mount();
      await flush();
      await flush();
      expect(api.navigationTitles).toMatchObject({ about: 'Us' });
      expect(hiddenPaths).toContain('about');
    });
  });

  it('lists source and pin state to the marketplace frame', async () => {
    service.library = { enabled: true, admin: false, companyApps: [companyApp] };
    await mountSignedIn();
    await act(async () => {
      handlers.get('SHELLUI_MARKETPLACE_LIST')?.(
        { type: 'SHELLUI_MARKETPLACE_LIST', payload: { id: 'l1' } } as ShellUIMessage,
        { origin: MARKETPLACE } as MessageEvent,
      );
      handlers.get('SHELLUI_MARKETPLACE_PIN')?.(
        {
          type: 'SHELLUI_MARKETPLACE_PIN',
          payload: { id: 'p1', appId: 'crm', pinned: false },
        } as ShellUIMessage,
        { origin: 'https://evil.example' } as MessageEvent,
      );
    });
    await flush();
    const list = replies.find((entry) => entry.type === 'SHELLUI_MARKETPLACE_LIST_RESULT');
    expect(list?.payload.apps).toMatchObject([{ id: 'crm', source: 'company', pinned: true }]);
    // A pin from any other origin is ignored.
    expect(replies.some((entry) => entry.type === 'SHELLUI_MARKETPLACE_PIN_RESULT')).toBe(false);
    expect(api.libraryApps[0].pinned).toBe(true);
  });

  async function expectInstallWritesNothing() {
    await mountSignedIn();
    await requestInstall('notes', ['ui']);
    expect(dialog.props?.summary ?? null).toBeNull();
    expect(installResults()[0].payload).toMatchObject({ ok: false, error: 'marketplace_disabled' });
    expect(server.overlay).toBeNull();
    expect(api.installedApps).toEqual([]);
  }

  it('hides company apps when a visibility re-read fails', async () => {
    service.library = { enabled: true, admin: false, companyApps: [companyApp] };
    await mountSignedIn();
    expect(api.libraryApps).toMatchObject([{ id: 'crm', source: 'company' }]);
    expect(shellui.frameRegistry.getCapabilityGrant('https://crm.example')).toBeTruthy();

    service.libraryThrows = true;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush();
    expect(api.libraryApps).toEqual([]);
    expect(shellui.frameRegistry.getCapabilityGrant('https://crm.example')).toBeUndefined();
  });

  it('turns member installs off when a focus re-read answers with an error', async () => {
    await mountSignedIn();
    await requestInstall('notes', ['ui']);
    expect(dialog.props?.summary).toBeTruthy();
    await act(async () => dialog.props?.onCancel());

    service.libraryStatus = 500;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush();
    await requestInstall('notes', ['ui']);
    const results = installResults();
    expect(results[results.length - 1]?.payload).toMatchObject({
      ok: false,
      error: 'marketplace_disabled',
    });
  });

  it('reads the company switch again when the tab becomes visible', async () => {
    await mountSignedIn();
    await requestInstall('notes', ['ui']);
    expect(dialog.props?.summary).toBeTruthy();
    await act(async () => dialog.props?.onCancel());
    service.library = { enabled: false, admin: false, companyApps: [] };
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush();
    await requestInstall('notes', ['ui']);
    const results = installResults();
    expect(results[results.length - 1]?.payload).toMatchObject({
      ok: false,
      error: 'marketplace_disabled',
    });
  });

  it('writes no overlay when the library request rejects', async () => {
    service.libraryThrows = true;
    await expectInstallWritesNothing();
  });

  it('writes no overlay when the library answers 500', async () => {
    service.libraryStatus = 500;
    await expectInstallWritesNothing();
  });

  it('writes no overlay when the library answers 403 marketplace_disabled', async () => {
    service.libraryStatus = 403;
    await expectInstallWritesNothing();
  });

  it('writes no overlay when the install report is not a success', async () => {
    await mountSignedIn();
    service.installStatus = 500;
    await requestInstall('notes', ['ui']);
    await confirmInstall();
    expect(installResults()[0].payload).toMatchObject({ ok: false, error: 'install_failed' });
    expect(server.overlay).toBeNull();
    expect(api.installedApps).toEqual([]);
  });

  it('still asks for confirmation when the library says installs are enabled', async () => {
    service.library = { enabled: true, admin: false, companyApps: [] };
    await mountSignedIn();
    await requestInstall('notes', ['ui']);
    expect(dialog.props?.summary).toBeTruthy();
    expect(server.overlay).toBeNull();
    await confirmInstall();
    expect(installResults()[0].payload).toMatchObject({ ok: true });
    expect(server.overlay).toBeTruthy();
  });

  it('keeps installs open for a few minutes after a library blip when the last answer allowed them', async () => {
    await mountSignedIn();
    expect(service.calls).toContain('GET /api/library');
    service.libraryThrows = true;
    service.calls = [];
    await reload();
    await flush();
    await requestInstall('notes', ['ui']);
    expect(dialog.props?.summary).toBeTruthy();
    expect(installResults()).toEqual([]);
  });

  it('sends no Authorization header to an apiUrl outside the allowlist', async () => {
    page.config = makeConfig('api');
    (page.config.marketplace as { apiUrl: string; allowedApiOrigins?: string[] }).apiUrl =
      'https://evil.example';
    delete (page.config.marketplace as { allowedApiOrigins?: string[] }).allowedApiOrigins;
    page.session = { accessToken: 'token', userId: 'u1' };
    installFakeServer();
    mount();
    await flush();
    await flush();
    await requestInstall('notes', ['ui']);
    expect(service.authorizations.some((entry) => entry.url.includes('evil.example'))).toBe(false);
    expect(server.overlay).toBeNull();
  });

  it('sends no Authorization header to an http marketplace API', async () => {
    page.config = makeConfig('api');
    (page.config.marketplace as { apiUrl: string; allowedApiOrigins?: string[] }).apiUrl =
      'http://evil.example';
    (page.config.marketplace as { allowedApiOrigins?: string[] }).allowedApiOrigins = [
      'http://evil.example',
    ];
    page.session = { accessToken: 'token', userId: 'u1' };
    installFakeServer();
    mount();
    await flush();
    await flush();
    expect(service.authorizations.some((entry) => entry.url.startsWith('http://'))).toBe(false);
  });

  it('mounts a company app with theme and locale until that member confirms', async () => {
    service.library = {
      enabled: true,
      admin: false,
      companyApps: [
        {
          slug: 'crm',
          name: 'Team CRM',
          capabilities: ['ui', 'navigate', 'storage', 'ai', 'auth'],
          navigation: { label: 'Team CRM', path: 'crm', url: 'https://crm.example/' },
        },
      ],
    };
    await mountSignedIn();
    const grant = () => shellui.frameRegistry.getCapabilityGrant('https://crm.example');
    const names = () => [...(grant()?.capabilities ?? [])].sort();
    expect(api.libraryApps[0].capabilities.sort()).toEqual(['locale', 'theme']);
    expect(names()).toEqual(['locale', 'theme']);
    const view = () => ({ thirdParty: true, capabilities: grant()?.capabilities ?? new Set() });
    expect(explainCapabilityDenial('SHELLUI_OPEN_MODAL', view())).toBeTruthy();
    expect(explainCapabilityDenial('SHELLUI_NAVIGATE', view())).toBeTruthy();
    expect(dialog.props?.summary).toMatchObject({
      capabilities: ['theme', 'locale', 'ui', 'navigate', 'storage', 'ai'],
    });

    await act(async () => dialog.props?.onCancel());
    await flush();
    expect(names()).toEqual(['locale', 'theme']);
    expect(explainCapabilityDenial('SHELLUI_OPEN_MODAL', view())).toBeTruthy();
    expect(explainCapabilityDenial('SHELLUI_NAVIGATE', view())).toBeTruthy();

    dialog.props = null;
    await reload();
    await flush();
    expect((dialog.props as { summary?: unknown } | null)?.summary ?? null).toBeNull();
    expect(names()).toEqual(['locale', 'theme']);
  });

  it('grants confirmed company capabilities and never auth', async () => {
    service.library = {
      enabled: true,
      admin: false,
      companyApps: [
        {
          slug: 'crm',
          name: 'Team CRM',
          capabilities: ['ui', 'navigate', 'storage', 'ai', 'auth'],
          safeForAuthToken: true,
          navigation: { label: 'Team CRM', path: 'crm', url: 'https://crm.example/' },
        },
      ],
    };
    await mountSignedIn();
    await confirmInstall();
    const grant = shellui.frameRegistry.getCapabilityGrant('https://crm.example');
    expect([...(grant?.capabilities ?? [])].sort()).toEqual([
      'ai',
      'locale',
      'navigate',
      'storage',
      'theme',
      'ui',
    ]);
    expect(grant?.capabilities.has('auth')).toBe(false);
    expect(
      explainCapabilityDenial('SHELLUI_OPEN_MODAL', {
        thirdParty: true,
        capabilities: grant?.capabilities ?? new Set(),
      }),
    ).toBeNull();
    expect(
      explainCapabilityDenial('SHELLUI_LOGIN', {
        thirdParty: true,
        capabilities: grant?.capabilities ?? new Set(),
      }),
    ).toBeTruthy();
    expect(server.overlay).toBeNull();
  });
});
