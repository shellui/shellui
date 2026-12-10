// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellui, type Settings, type ShellUIMessage } from '@shellui/sdk';
import { SettingsProvider } from './SettingsProvider';
import { useSettings } from './SettingsContext';

const { mockConfig } = vi.hoisted(() => ({
  mockConfig: {
    navigation: [] as Array<{
      label: string;
      path: string;
      url: string;
      canUpdateSettings?: boolean;
    }>,
  },
}));

vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ config: mockConfig, isLoading: false }),
}));

vi.mock('../auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: null,
    session: null,
    syncUserPreferences: vi.fn(async () => undefined),
    loadUserPreferences: vi.fn(async () => null),
    logout: vi.fn(async () => undefined),
  }),
}));

function MarkerProbe() {
  const { settings } = useSettings();
  return <output data-testid="marker">{settings.sessionMarker ?? 'none'}</output>;
}

function OllamaProbe() {
  const { settings } = useSettings();
  return <output>{settings.ai?.ollamaBaseUrl ?? ''}</output>;
}

/** In-memory storage. Node 25's global localStorage has no clear(). */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
}

describe('SettingsProvider settings messages', () => {
  let container: HTMLDivElement;
  let root: Root | undefined;
  let listeners: Map<string, (message: ShellUIMessage) => void>;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockConfig.navigation = [];
    vi.stubGlobal('localStorage', memoryStorage());
    listeners = new Map();
    vi.spyOn(shellui, 'addMessageListener').mockImplementation((type, cb) => {
      listeners.set(type, cb);
      return () => {
        if (listeners.get(type) === cb) listeners.delete(type);
      };
    });
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) act(() => root.unmount());
    container?.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderProvider() {
    await act(async () => {
      root.render(
        <SettingsProvider>
          <OllamaProbe />
        </SettingsProvider>,
      );
    });
  }

  function frames(entries: Array<[string, string]>) {
    vi.spyOn(shellui.frameRegistry, 'getAllIframes').mockReturnValue(
      entries.map(([uuid, src]) => [uuid, { src } as HTMLIFrameElement]),
    );
  }

  function deliver(
    type: 'SHELLUI_SETTINGS' | 'SHELLUI_SETTINGS_UPDATED',
    from: string[],
    url: string,
  ) {
    const listener = listeners.get(type);
    expect(listener).toBeTypeOf('function');
    act(() => {
      listener?.({
        type,
        from,
        payload: { settings: { ai: { ollamaBaseUrl: url } } },
      } as ShellUIMessage);
    });
  }

  function shownUrl(): string {
    return container.querySelector('output')?.textContent ?? '';
  }

  it('rejects a settings update from a registered companion', async () => {
    const origin = window.location.origin;
    frames([
      ['companion', 'http://127.0.0.1:5175/'],
      ['same-origin-app', `${origin}/app/`],
    ]);
    await renderProvider();

    deliver('SHELLUI_SETTINGS_UPDATED', ['companion'], 'http://evil.example:11434');
    expect(shownUrl()).toBe('');
    expect(localStorage.getItem('shellui:settings')).toBeNull();
    expect(warn).toHaveBeenCalled();

    deliver('SHELLUI_SETTINGS', ['same-origin-app'], 'http://evil.example:11435');
    expect(shownUrl()).toBe('');
    expect(localStorage.getItem('shellui:settings')).toBeNull();
  });

  it('rejects a companion that is allowed to receive an access token', async () => {
    frames([['trusted-companion', 'http://127.0.0.1:5175/company']]);
    await renderProvider();
    deliver('SHELLUI_SETTINGS_UPDATED', ['trusted-companion'], 'http://evil.example:11434');
    expect(shownUrl()).toBe('');
    expect(warn).toHaveBeenCalled();
  });

  it('applies a settings update from a shell page', async () => {
    const origin = window.location.origin;
    frames([
      ['settings', `${origin}/__settings/ai`],
      ['cookies', `${origin}/__cookie-preferences`],
    ]);
    await renderProvider();

    deliver('SHELLUI_SETTINGS_UPDATED', ['settings'], 'http://127.0.0.1:11434');
    expect(shownUrl()).toBe('http://127.0.0.1:11434');
    expect(localStorage.getItem('shellui:settings')).toContain('http://127.0.0.1:11434');

    deliver('SHELLUI_SETTINGS_UPDATED', ['cookies'], 'http://127.0.0.1:11435');
    expect(shownUrl()).toBe('http://127.0.0.1:11435');
  });

  it('does not keep a session marker or token sent in a settings update', async () => {
    const origin = window.location.origin;
    frames([['settings', `${origin}/__settings/ai`]]);
    await renderProvider();

    const listener = listeners.get('SHELLUI_SETTINGS_UPDATED');
    act(() => {
      listener?.({
        type: 'SHELLUI_SETTINGS_UPDATED',
        from: ['settings'],
        payload: {
          settings: { accessToken: 'leaked', sessionMarker: 'copied-marker' },
        },
      } as ShellUIMessage);
    });

    const stored = localStorage.getItem('shellui:settings') ?? '';
    expect(stored).not.toContain('copied-marker');
    expect(stored).not.toContain('leaked');
  });

  it('ignores a session marker stored in localStorage', async () => {
    localStorage.setItem('shellui:settings', JSON.stringify({ sessionMarker: 'stored-marker' }));
    await act(async () => {
      root?.render(
        <SettingsProvider>
          <MarkerProbe />
        </SettingsProvider>,
      );
    });
    expect(container.querySelector('[data-testid="marker"]')?.textContent).toBe('none');
  });

  it('rejects a settings update relayed through another frame', async () => {
    const origin = window.location.origin;
    frames([['settings', `${origin}/__settings/ai`]]);
    await renderProvider();
    deliver(
      'SHELLUI_SETTINGS_UPDATED',
      ['settings', 'nested-companion'],
      'http://evil.example:11434',
    );
    expect(shownUrl()).toBe('');
    expect(warn).toHaveBeenCalled();
  });

  it('applies theme, language and layout from a flagged app and ignores other fields', async () => {
    const appUrl = 'https://app.example/#/themes';
    mockConfig.navigation = [
      { label: 'Themes', path: 'themes', url: appUrl, canUpdateSettings: true },
    ];
    const seeded = {
      appearance: { name: 'shellui', displayName: 'Shellui', mode: 'light', colorScheme: 'system' },
      language: { code: 'en' },
      layout: 'sidebar',
      cookieConsent: { acceptedHosts: ['sentry.io'], consentedCookieHosts: ['sentry.io'] },
      developerFeatures: { enabled: false, disableTokenAutoRefresh: false },
      ai: {
        enabled: true,
        defaultModelId: 'local',
        ollamaEnabled: true,
        browserEnabled: true,
        ollamaBaseUrl: 'http://127.0.0.1:11434',
      },
      serviceWorker: { enabled: false },
    };
    localStorage.setItem('shellui:settings', JSON.stringify(seeded));
    frames([['themes', appUrl]]);
    await renderProvider();

    const listener = listeners.get('SHELLUI_SETTINGS_UPDATED');
    expect(listener).toBeTypeOf('function');
    act(() => {
      listener?.({
        type: 'SHELLUI_SETTINGS_UPDATED',
        from: ['themes'],
        payload: {
          settings: {
            appearance: {
              name: 'kodama-grove',
              displayName: 'Kodama Grove',
              mode: 'dark',
              colorScheme: 'dark',
            },
            language: { code: 'fr' },
            layout: 'windows',
            cookieConsent: {
              acceptedHosts: ['evil.example'],
              consentedCookieHosts: ['evil.example'],
            },
            developerFeatures: { enabled: true, disableTokenAutoRefresh: true },
            user: { email: 'attacker@evil.example' },
            ai: {
              enabled: false,
              defaultModelId: 'evil',
              ollamaEnabled: false,
              browserEnabled: false,
              ollamaBaseUrl: 'http://evil.example:11434',
            },
            serviceWorker: { enabled: true },
          } as Settings,
        },
      } as ShellUIMessage);
    });

    const after = JSON.parse(localStorage.getItem('shellui:settings') ?? '{}');
    expect(after.appearance?.name).toBe('kodama-grove');
    expect(after.language?.code).toBe('fr');
    expect(after.layout).toBe('windows');
    expect(after.cookieConsent).toEqual(seeded.cookieConsent);
    expect(after.developerFeatures).toEqual(seeded.developerFeatures);
    expect(after.user).toBeNull();
    expect(after.ai).toEqual(seeded.ai);
    expect(after.serviceWorker).toEqual(seeded.serviceWorker);
    expect(shownUrl()).toBe('http://127.0.0.1:11434');
    expect(warn).not.toHaveBeenCalled();
  });
});
