// @vitest-environment happy-dom
import { Suspense, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellui, type OpenModalOptions, type Settings } from '@shellui/sdk';
import type { ShellUIConfig } from '../config/types';
import { ConfigContext } from '../config/ConfigProvider';
import { AuthContext, type AuthContextValue } from '../auth/hooks/useAuth';
import { SettingsContext } from '../settings/SettingsContext';
import { createRoutes } from '../../routes/routes';
import { filterNavigationForAuthState, flattenNavigationItems } from '../layouts/utils';
import { mergeNavigationOverlay } from './mergeNavigation';
import { reservedShellPaths } from './validationContext';
import { emptyNavigationOverlay, type InstalledAppRecord } from './overlay';
import { clearInstalledAppRecords, replaceInstalledAppRecords } from './installedAppRegistry';
import en from '../../i18n/translations/en/common.json';

/**
 * Guard for the whole shell: signed in, with a navigation overlay and an installed app, open
 * every navigation item and every built-in route and expect nothing to throw. The playground
 * crashed on 0.9.0 when Settings opened from the sidebar, a path no unit test walked.
 */
vi.mock('@shellui/config', () => ({ default: {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

void i18n
  .use(initReactI18next)
  .init({ lng: 'en', defaultNS: 'common', resources: { en: { common: en } } });

const installed: InstalledAppRecord = {
  id: 'notes',
  name: 'Notes',
  origin: 'https://notes.example',
  url: 'https://notes.example/',
  path: 'notes',
  thirdParty: true,
  capabilities: ['theme'],
  installedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const base: ShellUIConfig = {
  title: 'Playground',
  layout: 'sidebar',
  navigation: [
    { label: 'Home', path: '', url: 'https://home.example/#/' },
    {
      title: 'Apps',
      items: [
        { label: 'Docs', path: 'docs', url: 'https://docs.example/' },
        { label: 'Files', path: 'files', url: 'https://files.example/', hideWhenLoggedOut: true },
      ],
    },
    { label: 'Account', path: 'account', url: 'https://home.example/#/account' },
    {
      label: 'Settings',
      path: 'settings',
      url: '/__settings',
      openIn: 'modal',
      position: 'end',
      locked: true,
    },
    {
      label: 'Login',
      path: 'login',
      url: '/login',
      openIn: 'modal',
      position: 'end',
      locked: true,
    },
  ],
} as unknown as ShellUIConfig;

const signedIn = {
  session: { accessToken: 't', refreshToken: 'r', tokenType: 'Bearer', expiresAt: 4e12 },
  user: { id: '1', email: 'a@b.c', name: 'A', isStaff: false, groups: [] },
  isAuthenticated: true,
  isLoading: false,
  error: null,
  errorCode: null,
  authEvent: null,
  clearAuthEvent: () => {},
  logout: async () => {},
  supportsAccountDeletion: false,
  supportsProfileUpdate: false,
} as unknown as AuthContextValue;
const signedOut = {
  ...signedIn,
  session: null,
  user: null,
  isAuthenticated: false,
} as unknown as AuthContextValue;

const settings = {
  settings: {
    developerFeatures: { enabled: false },
    errorReporting: { enabled: false },
    logging: { namespaces: { shellsdk: false, shellcore: false } },
    appearance: { theme: 'light' },
    language: { code: 'en' },
    region: { timezone: 'UTC' },
  } as unknown as Settings,
  updateSettings: () => {},
  updateSetting: () => {},
  resetAllData: () => {},
};

const overlay = {
  ...emptyNavigationOverlay(),
  installedApps: [installed],
  order: ['notes', 'docs'],
  hiddenPaths: ['account'],
};

let root: Root;
let container: HTMLElement;
let errors: unknown[][];

beforeAll(async () => {
  await shellui.init();
});

/** happy-dom reports `event.source` as a plain EventTarget, which the SDK rightly distrusts. */
function deliverModalToShell(urlOrOptions?: string | OpenModalOptions) {
  const options = typeof urlOrOptions === 'string' ? { url: urlOrOptions } : urlOrOptions;
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { type: 'SHELLUI_OPEN_MODAL', payload: { ...options, url: options?.url ?? null } },
      origin: window.location.origin,
      source: window,
    }),
  );
}

beforeEach(() => {
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => {
    errors.push(args);
  });
  vi.spyOn(shellui, 'openModal').mockImplementation(deliverModalToShell);
  shellui.configureMessageSecurity({ allowedOrigins: [window.location.origin] });
  replaceInstalledAppRecords([installed]);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearInstalledAppRecords();
  vi.restoreAllMocks();
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

/** Lazy layouts and routes resolve a few ticks after the first render. */
async function until(ready: () => unknown, what = 'the shell') {
  const deadline = Date.now() + 10_000;
  while (!ready() && Date.now() < deadline) await settle();
  expect(ready(), `waiting for ${what}`).toBeTruthy();
}

const sidebarEntries = () => [
  ...container.querySelectorAll<HTMLElement>('[data-sidebar="menu-button"]'),
];

async function mount(path: string, config: ShellUIConfig, auth: AuthContextValue) {
  const router = createMemoryRouter(createRoutes(config), { initialEntries: [path] });
  await act(async () => {
    root.render(
      <ConfigContext.Provider value={{ config }}>
        <AuthContext.Provider value={auth}>
          <SettingsContext.Provider value={settings}>
            <Suspense fallback={null}>
              <RouterProvider router={router} />
            </Suspense>
          </SettingsContext.Provider>
        </AuthContext.Provider>
      </ConfigContext.Provider>,
    );
  });
  await until(() => !container.querySelector('[aria-hidden="true"].min-h-full'));
  return router;
}

const crashed = () =>
  container.querySelector('[data-testid="route-error"]') ??
  (container.textContent?.includes('Something went wrong') ? container : null);

// Lazy chunks load slowly when the whole suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

describe.each([
  ['signed in', signedIn],
  ['signed out', signedOut],
])('shell navigation with an overlay and an installed app, %s', (_state, auth) => {
  const merged = mergeNavigationOverlay(base.navigation, overlay, null, reservedShellPaths(base));
  const config = { ...base, navigation: merged } as ShellUIConfig;
  const visible = flattenNavigationItems(
    filterNavigationForAuthState(merged, auth.isAuthenticated),
  ).filter((item) => !item.hidden);

  it('lists the installed app and the built-ins', () => {
    const paths = visible.map((item) => item.path);
    expect(paths).toEqual(expect.arrayContaining(['notes', 'settings']));
    expect(paths).not.toContain('account');
  });

  it.each(['/', '/docs', '/notes', '/__settings', '/login', '/__settings/appearance'])(
    'renders %s without throwing',
    async (path) => {
      await mount(path, config, auth);
      expect(errors).toEqual([]);
      expect(crashed()).toBeNull();
    },
  );

  // Login leaves the sidebar when signed in, but its modal can still open (account menu, deep link).
  it.each([
    ['/__settings', 'Settings'],
    ['/login', 'Login'],
  ])('opens the %s modal and names it after its navigation item', async (url, label) => {
    await mount('/', config, auth);
    await act(async () => shellui.openModal(url));
    await until(() => document.querySelector('[role="dialog"] iframe'), `${label} modal`);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(label);
    expect(errors).toEqual([]);
    expect(crashed()).toBeNull();
  });

  it('opens every sidebar item from the sidebar without throwing', async () => {
    await mount('/', config, auth);
    for (const item of visible) {
      const label = typeof item.label === 'string' ? item.label : item.label.en;
      const entry = sidebarEntries().find((el) => el.textContent?.includes(label));
      if (!entry) throw new Error(`sidebar entry ${label} is missing`);
      await act(async () => entry.click());
      await settle();
      // A navigation clears modal state 200ms later (ModalContext), which would hit the next modal.
      await act(async () => void (await new Promise((r) => setTimeout(r, 250))));
      expect(errors, label).toEqual([]);
      expect(crashed(), label).toBeNull();
      if (item.openIn === 'modal') {
        await until(() => document.querySelector('[role="dialog"] iframe'), `${label} modal`);
      }
    }
  });
});
