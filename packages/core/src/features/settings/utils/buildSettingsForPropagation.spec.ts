import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppCapability, Settings } from '@shellui/sdk';
import type { AuthSession } from '../../auth/types';
import {
  childFrameAuthPropagationOptions,
  frameAuthPropagationOptions,
} from '../../auth/appBackend/frameAuth';
import type { ShellUIConfig } from '../../config/types';
import { replaceInstalledAppRecords } from '../../marketplace/installedAppRegistry';
import { resetSessionMarkers } from '../../auth/utils/sessionMarker';
import { buildSettingsForPropagation } from './buildSettingsForPropagation';

const baseSettings: Settings = {
  developerFeatures: { enabled: false },
  errorReporting: { enabled: true },
  logging: { namespaces: { shellsdk: false, shellcore: false } },
  appearance: {
    name: 'default',
    displayName: 'Default',
    mode: 'light',
    colorScheme: 'light',
    colors: {
      light: {
        background: '#fff',
        foreground: '#000',
        card: '#fff',
        cardForeground: '#000',
        popover: '#fff',
        popoverForeground: '#000',
        primary: '#000',
        primaryForeground: '#fff',
        secondary: '#eee',
        secondaryForeground: '#000',
        muted: '#eee',
        mutedForeground: '#333',
        accent: '#eee',
        accentForeground: '#000',
        destructive: '#f00',
        destructiveForeground: '#fff',
        border: '#ccc',
        input: '#ccc',
        ring: '#000',
        radius: '0.5rem',
        sidebarBackground: '#fff',
        sidebarForeground: '#000',
        sidebarPrimary: '#000',
        sidebarPrimaryForeground: '#fff',
        sidebarAccent: '#eee',
        sidebarAccentForeground: '#000',
        sidebarBorder: '#ccc',
        sidebarRing: '#000',
      },
      dark: {
        background: '#000',
        foreground: '#fff',
        card: '#000',
        cardForeground: '#fff',
        popover: '#000',
        popoverForeground: '#fff',
        primary: '#fff',
        primaryForeground: '#000',
        secondary: '#111',
        secondaryForeground: '#fff',
        muted: '#111',
        mutedForeground: '#ddd',
        accent: '#111',
        accentForeground: '#fff',
        destructive: '#900',
        destructiveForeground: '#fff',
        border: '#333',
        input: '#333',
        ring: '#fff',
        radius: '0.5rem',
        sidebarBackground: '#000',
        sidebarForeground: '#fff',
        sidebarPrimary: '#fff',
        sidebarPrimaryForeground: '#000',
        sidebarAccent: '#111',
        sidebarAccentForeground: '#fff',
        sidebarBorder: '#333',
        sidebarRing: '#fff',
      },
    },
  },
  language: { code: 'en' },
  region: { timezone: 'UTC' },
  cookieConsent: { acceptedHosts: [], consentedCookieHosts: [] },
  serviceWorker: { enabled: false },
  ai: {
    enabled: true,
    defaultModelId: null,
    ollamaEnabled: true,
    browserEnabled: true,
  },
  user: null,
};

describe('buildSettingsForPropagation', () => {
  it('adds localized navigation items and available themes', () => {
    vi.stubGlobal('window', {
      location: { origin: 'https://shellui.dev' },
      matchMedia: () => ({ matches: false }),
    });

    const config = {
      navigation: [
        {
          title: 'Main',
          items: [
            {
              label: { en: 'Docs', fr: 'Docs FR' },
              path: '/docs',
              url: '/docs',
            },
          ],
        },
      ],
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'fr');

    expect(result.navigation?.items).toEqual([
      {
        path: '/docs',
        url: '/docs',
        label: 'Docs FR',
      },
    ]);
    expect(result.appearance?.availableThemes?.length).toBeGreaterThan(0);
  });

  it('never propagates refresh tokens to iframe settings', () => {
    const settingsWithRefresh = {
      ...baseSettings,
      refreshToken: 'secret-refresh-token',
    } as Settings & { refreshToken: string };

    const result = buildSettingsForPropagation(settingsWithRefresh, undefined, 'en', {
      includeAuthAccessToken: true,
      accessToken: 'access-jwt',
    });

    expect(result.accessToken).toBe('access-jwt');
    expect(result).not.toHaveProperty('refreshToken');
  });

  it('defaults access token to null when includeAuthAccessToken is omitted', () => {
    const result = buildSettingsForPropagation(baseSettings, undefined, 'en', {
      accessToken: 'jwt.should.not.be.exposed',
    });
    expect(result.accessToken).toBeNull();
  });

  it('injects access token into settings only when explicitly allowed', () => {
    const settingsWithUser: Settings = {
      ...baseSettings,
      user: {
        id: 'u1',
        email: 'dev@shellui.dev',
        name: 'Dev User',
        profilePicture: null,
        authProvider: 'github',
      },
    };

    const safeResult = buildSettingsForPropagation(settingsWithUser, undefined, 'en', {
      includeAuthAccessToken: true,
      accessToken: 'jwt.safe.token',
    });
    expect(safeResult.accessToken).toBe('jwt.safe.token');

    const unsafeResult = buildSettingsForPropagation(settingsWithUser, undefined, 'en', {
      includeAuthAccessToken: false,
      accessToken: 'jwt.should.not.be.exposed',
    });
    expect(unsafeResult.accessToken).toBeNull();
  });

  it('injects authBackendBaseUrl when backend type is shellui', () => {
    const config = {
      backend: {
        type: 'shellui' as const,
        url: 'https://id.example.com/',
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.authBackendBaseUrl).toBe('https://id.example.com');
  });

  it('sets authBackendBaseUrl to null when backend is not shellui', () => {
    const config = {
      backend: {
        type: 'supabase' as const,
        url: 'https://xyz.supabase.co',
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.authBackendBaseUrl).toBeNull();
  });

  it('injects localized administration navigation from config', () => {
    const config = {
      storage: { url: 'http://localhost:8001/', filesUrl: 'http://localhost:5175/' },
      administration: {
        title: { en: 'Applications', fr: 'Applications FR' },
        navigation: [
          {
            label: { en: 'Billing', fr: 'Facturation' },
            path: 'billing',
            url: 'https://app.example.com/billing',
            icon: '/icons/billing.svg',
          },
          {
            label: { en: 'Django admin', fr: 'Admin Django' },
            path: 'django-admin',
            url: '/admin/',
            requiresStaff: true,
            openIn: 'external',
          },
        ],
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'fr');
    expect(result.administration).toEqual({
      title: 'Applications FR',
      navigation: [
        {
          path: 'billing',
          url: 'https://app.example.com/billing',
          label: 'Facturation',
          icon: '/icons/billing.svg',
        },
        {
          path: 'django-admin',
          url: '/admin/',
          label: 'Admin Django',
          requiresStaff: true,
          openIn: 'external',
        },
      ],
    });
    expect(result.storage).toEqual({
      url: 'http://localhost:8001',
      filesUrl: 'http://localhost:5175/',
    });
  });

  it('sets administration, storage, email, and aiService to null when not configured', () => {
    const result = buildSettingsForPropagation(baseSettings, undefined, 'en');
    expect(result.administration).toBeNull();
    expect(result.storage).toBeNull();
    expect(result.email).toBeNull();
    expect(result.aiService).toBeNull();
  });

  it('propagates showInAdmin false when hosting admin is disabled', () => {
    const config = {
      hosting: {
        url: 'http://localhost:8002/',
        showInAdmin: false,
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.hosting).toEqual({
      url: 'http://localhost:8002',
      showInAdmin: false,
    });
  });

  it('omits showInAdmin from propagated hosting by default', () => {
    const config = {
      hosting: {
        url: 'http://localhost:8002',
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.hosting).toEqual({ url: 'http://localhost:8002' });
  });

  it('propagates email url and strips a trailing slash', () => {
    const config = {
      email: {
        url: 'http://localhost:8003/',
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.email).toEqual({ url: 'http://localhost:8003' });
  });

  it('sends no email when email is set without url (no built-in default)', () => {
    const config = {
      email: {},
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.email).toBeNull();
  });

  it('propagates showInAdmin false for email', () => {
    const config = {
      email: {
        url: 'http://localhost:8003',
        showInAdmin: false,
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.email).toEqual({
      url: 'http://localhost:8003',
      showInAdmin: false,
    });
  });

  it('omits showInAdmin from propagated email by default', () => {
    const config = {
      email: {
        url: 'https://email.shellui.com',
        showInAdmin: true,
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.email).toEqual({ url: 'https://email.shellui.com' });
  });

  it('propagates aiService url and strips a trailing slash', () => {
    const config = {
      aiService: {
        url: 'http://localhost:8006/',
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.aiService).toEqual({ url: 'http://localhost:8006' });
  });

  it('sends no aiService when aiService is set without url (no built-in default)', () => {
    const config = {
      aiService: {},
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.aiService).toBeNull();
  });

  it('propagates showInAdmin false for aiService', () => {
    const config = {
      aiService: {
        url: 'http://localhost:8006',
        showInAdmin: false,
      },
    } as ShellUIConfig;

    const result = buildSettingsForPropagation(baseSettings, config, 'en');
    expect(result.aiService).toEqual({
      url: 'http://localhost:8006',
      showInAdmin: false,
    });
  });

  const shellToken = 'shell-access-token';
  const foreignToken = 'foreign-access-token';
  const shellUser = {
    id: 'shell-user',
    email: 'shell@example.com',
    name: 'Shell User',
    profilePicture: null,
    authProvider: 'google',
    isStaff: true,
  };

  const appConfig = {
    backend: {
      type: 'shellui' as const,
      url: 'https://id.example.com/',
      companyId: 1,
      adminUrl: 'https://admin.example/',
      login: { oauthProviders: ['google'] },
    },
    storage: { url: 'https://files-api.example', filesUrl: 'https://files.example/' },
    email: { url: 'https://email.example' },
    hosting: { url: 'https://hosting.example/', app: 'shell-app' },
    aiService: { url: 'https://ai.example' },
    navigation: [
      {
        label: 'Billing',
        path: 'billing',
        url: 'https://billing.example/',
        safeForAuthToken: true,
      },
      {
        label: 'Directory',
        path: 'directory',
        url: 'https://directory.example/',
        safeForAuthToken: true,
        backend: {
          url: 'https://id.directory.example/',
          companyId: 4,
          provider: 'google',
        },
      },
      {
        label: 'Public directory',
        path: 'public-directory',
        url: 'https://public.example/',
        backend: { url: 'https://id.public.example' },
      },
    ],
  } as ShellUIConfig;

  const foreignSession = {
    accessToken: foreignToken,
    refreshToken: 'foreign-refresh',
    tokenType: 'bearer',
    expiresAt: 4_000_000_000,
    provider: 'google',
    userId: 'foreign-user',
    userEmail: 'foreign@example.com',
    userName: 'Foreign User',
    userAvatarUrl: null,
    userIsStaff: false,
    userIsCompanyOwner: true,
    userGroups: ['directory'],
  } satisfies AuthSession;

  const propagate = (frameSrc: string, session: AuthSession | null = foreignSession) => {
    const options = frameAuthPropagationOptions({
      frameSrc,
      config: appConfig,
      shellAccessToken: shellToken,
      getAppSession: () => session,
      shellOrigin: 'https://shell.example',
    });
    return buildSettingsForPropagation(
      { ...baseSettings, user: shellUser },
      appConfig,
      'en',
      options,
    );
  };

  const shellServices = {
    storage: { url: 'https://files-api.example', filesUrl: 'https://files.example/' },
    email: { url: 'https://email.example' },
    hosting: { url: 'https://hosting.example', app: 'shell-app' },
    aiService: { url: 'https://ai.example' },
  };

  const expectNoShellServices = (result: ReturnType<typeof propagate>) => {
    expect(result.storage).toBeNull();
    expect(result.email).toBeNull();
    expect(result.hosting).toBeNull();
    expect(result.aiService).toBeNull();
    const json = JSON.stringify(result);
    expect(json).not.toContain('https://files-api.example');
    expect(json).not.toContain('https://files.example');
    expect(json).not.toContain('https://email.example');
    expect(json).not.toContain('https://hosting.example');
    expect(json).not.toContain('https://ai.example');
    expect(json).not.toContain('https://email.shellui.com');
  };

  it('falls back to the shell backend and token when the app has no override', () => {
    const result = propagate('https://billing.example/');
    expect(result.accessToken).toBe(shellToken);
    expect(result.authBackendBaseUrl).toBe('https://id.example.com');
    expect(result.user?.email).toBe('shell@example.com');
    expect(result.storage).toEqual(shellServices.storage);
    expect(result.email).toEqual(shellServices.email);
    expect(result.hosting).toEqual(shellServices.hosting);
    expect(result.aiService).toEqual(shellServices.aiService);
  });

  it('sends each foreign app its own backend URL and token', () => {
    const result = propagate('https://directory.example/people');
    expect(result.accessToken).toBe(foreignToken);
    expect(result.authBackendBaseUrl).toBe('https://id.directory.example');
    expect(result.user).toMatchObject({
      id: 'foreign-user',
      email: 'foreign@example.com',
      groups: ['directory'],
    });
    expect(JSON.stringify(result)).not.toContain(shellToken);
    expect(JSON.stringify(result)).not.toContain('shell@example.com');
    expect(result).not.toHaveProperty('refreshToken');
    expectNoShellServices(result);
  });

  it('sends a null token, not the shell token, when the foreign session is missing', () => {
    const result = propagate('https://directory.example/', null);
    expect(result.accessToken).toBeNull();
    expect(result.authBackendBaseUrl).toBe('https://id.directory.example');
    expect(result.user).toBeNull();
    expect(JSON.stringify(result)).not.toContain(shellToken);
    expectNoShellServices(result);
  });

  it('does not send either token to an untrusted app on another identity server', () => {
    const result = propagate('https://public.example/');
    expect(result.accessToken).toBeNull();
    expect(result.authBackendBaseUrl).toBe('https://id.public.example');
    expect(JSON.stringify(result)).not.toContain(shellToken);
    expect(JSON.stringify(result)).not.toContain(foreignToken);
    expectNoShellServices(result);
  });

  it('keeps the shell token for the built-in admin and storage frames', () => {
    const admin = propagate('https://admin.example/#/users');
    const files = propagate('https://files.example/company/docs');
    expect(admin.accessToken).toBe(shellToken);
    expect(admin.authBackendBaseUrl).toBe('https://id.example.com');
    expect(files.accessToken).toBe(shellToken);
    expect(files.authBackendBaseUrl).toBe('https://id.example.com');
    expect(admin.storage).toEqual(shellServices.storage);
    expect(admin.email).toEqual(shellServices.email);
    expect(admin.aiService).toEqual(shellServices.aiService);
    expect(files.hosting).toEqual(shellServices.hosting);
  });

  it('keeps the shell token for shell settings even if a root item names another server', () => {
    vi.stubGlobal('window', {
      location: { origin: 'https://shell.example' },
      matchMedia: () => ({ matches: false }),
    });
    const withRoot = {
      ...appConfig,
      navigation: [
        ...(appConfig.navigation ?? []),
        {
          label: 'Home',
          path: 'home',
          url: 'https://shell.example/',
          safeForAuthToken: true,
          backend: { url: 'https://id.other.example' },
        },
      ],
    } as ShellUIConfig;
    const options = frameAuthPropagationOptions({
      frameSrc: 'https://shell.example/__settings/storage',
      config: withRoot,
      shellAccessToken: shellToken,
      getAppSession: () => foreignSession,
      shellOrigin: 'https://shell.example',
    });
    const result = buildSettingsForPropagation(
      { ...baseSettings, user: shellUser },
      withRoot,
      'en',
      options,
    );
    expect(result.accessToken).toBe(shellToken);
    expect(result.authBackendBaseUrl).toBe('https://id.example.com');
    expect(result.user?.email).toBe('shell@example.com');
    expect(result.storage).toEqual(shellServices.storage);
    expect(result.email).toEqual(shellServices.email);
    expect(result.hosting).toEqual(shellServices.hosting);
    expect(result.aiService).toEqual(shellServices.aiService);
  });

  it('sends a foreign app its own service URLs and not the shell URLs', () => {
    const withServices = {
      ...appConfig,
      navigation: (appConfig.navigation ?? []).map((item) =>
        item.path === 'directory'
          ? {
              ...item,
              email: { url: 'https://email.directory.example/' },
              storage: {
                url: 'https://files-api.directory.example',
                filesUrl: 'https://files.directory.example/',
              },
              hosting: { url: 'https://hosting.directory.example', showInAdmin: false },
            }
          : item,
      ),
    } as ShellUIConfig;
    const options = frameAuthPropagationOptions({
      frameSrc: 'https://directory.example/people',
      config: withServices,
      shellAccessToken: shellToken,
      getAppSession: () => foreignSession,
      shellOrigin: 'https://shell.example',
    });
    const result = buildSettingsForPropagation(
      { ...baseSettings, user: shellUser },
      withServices,
      'en',
      options,
    );
    expect(result.storage).toEqual({
      url: 'https://files-api.directory.example',
      filesUrl: 'https://files.directory.example/',
    });
    expect(result.email).toEqual({ url: 'https://email.directory.example' });
    expect(result.hosting).toEqual({
      url: 'https://hosting.directory.example',
      showInAdmin: false,
    });
    const json = JSON.stringify(result);
    expect(json).not.toContain('https://files-api.example');
    expect(json).not.toContain('https://email.example');
    expect(json).not.toContain('https://hosting.example');
    expect(json).not.toContain('https://email.shellui.com');
  });

  it('sends no email when a foreign app sets an empty email object', () => {
    const withEmptyEmail = {
      ...appConfig,
      navigation: (appConfig.navigation ?? []).map((item) =>
        item.path === 'directory' ? { ...item, email: {} } : item,
      ),
    } as ShellUIConfig;
    const options = frameAuthPropagationOptions({
      frameSrc: 'https://directory.example/',
      config: withEmptyEmail,
      shellAccessToken: shellToken,
      getAppSession: () => foreignSession,
      shellOrigin: 'https://shell.example',
    });
    const result = buildSettingsForPropagation(
      { ...baseSettings, user: shellUser },
      withEmptyEmail,
      'en',
      options,
    );
    expect(result.email).toBeNull();
    expect(result.storage).toBeNull();
    expect(result.hosting).toBeNull();
    const json = JSON.stringify(result);
    expect(json).not.toContain('https://files-api.example');
    expect(json).not.toContain('https://email.example');
    expect(json).not.toContain('https://hosting.example');
  });

  it('replaces only the service an app sets when it keeps the shell backend', () => {
    const withEmail = {
      ...appConfig,
      navigation: [
        ...(appConfig.navigation ?? []),
        {
          label: 'Mail',
          path: 'mail',
          url: 'https://mail.example/',
          safeForAuthToken: true,
          email: {},
        },
      ],
    } as ShellUIConfig;
    const options = frameAuthPropagationOptions({
      frameSrc: 'https://mail.example/',
      config: withEmail,
      shellAccessToken: shellToken,
      getAppSession: () => foreignSession,
      shellOrigin: 'https://shell.example',
    });
    const result = buildSettingsForPropagation(
      { ...baseSettings, user: shellUser },
      withEmail,
      'en',
      options,
    );
    expect(result.accessToken).toBe(shellToken);
    expect(result.authBackendBaseUrl).toBe('https://id.example.com');
    expect(result.email).toBeNull();
    expect(result.storage).toEqual(shellServices.storage);
    expect(result.hosting).toEqual(shellServices.hosting);
  });

  it('keeps shell services when the item backend is the same server', () => {
    const sameServer = {
      ...appConfig,
      navigation: [
        ...(appConfig.navigation ?? []),
        {
          label: 'Same',
          path: 'same',
          url: 'https://same.example/',
          safeForAuthToken: true,
          backend: { url: 'https://id.example.com/', companyId: 1 },
        },
      ],
    } as ShellUIConfig;
    const options = frameAuthPropagationOptions({
      frameSrc: 'https://same.example/',
      config: sameServer,
      shellAccessToken: shellToken,
      getAppSession: () => foreignSession,
      shellOrigin: 'https://shell.example',
    });
    const result = buildSettingsForPropagation(
      { ...baseSettings, user: shellUser },
      sameServer,
      'en',
      options,
    );
    expect(result.accessToken).toBe(shellToken);
    expect(result.storage).toEqual(shellServices.storage);
    expect(result.email).toEqual(shellServices.email);
    expect(result.hosting).toEqual(shellServices.hosting);
  });

  it('sends no service URLs when the named backend cannot be used', () => {
    const invalid = {
      ...appConfig,
      navigation: [
        ...(appConfig.navigation ?? []),
        {
          label: 'Broken',
          path: 'broken',
          url: 'https://broken.example/',
          safeForAuthToken: true,
          backend: { url: 'not-a-url' },
          email: { url: 'https://email.broken.example' },
        },
      ],
    } as ShellUIConfig;
    const options = frameAuthPropagationOptions({
      frameSrc: 'https://broken.example/',
      config: invalid,
      shellAccessToken: shellToken,
      getAppSession: () => foreignSession,
      shellOrigin: 'https://shell.example',
    });
    const result = buildSettingsForPropagation(
      { ...baseSettings, user: shellUser },
      invalid,
      'en',
      options,
    );
    expect(result.accessToken).toBeNull();
    expect(result.email).toEqual({ url: 'https://email.broken.example' });
    expect(result.storage).toBeNull();
    expect(result.hosting).toBeNull();
    const json = JSON.stringify(result);
    expect(json).not.toContain('https://files-api.example');
    expect(json).not.toContain('https://hosting.example');
    expect(json).not.toContain(shellToken);
  });
});

describe('settings for an installed third-party app', () => {
  const secretUser = {
    id: 'u1',
    email: 'person@example.com',
    name: 'Person',
  } as unknown as Settings['user'];
  const config = {
    navigation: [{ label: 'Admin tools', path: 'tools', url: 'https://tools.example/' }],
    backend: { adminPathname: '/admin' },
    storage: { filesUrl: 'https://files-api.example' },
    aiService: { url: 'https://ai.example' },
  } as unknown as ShellUIConfig;

  const build = (
    ai: boolean,
    frameSrc = 'https://notes.example/',
    appUrl = 'https://notes.example/',
  ) => {
    replaceInstalledAppRecords([
      {
        id: 'notes',
        name: 'Notes',
        origin: 'https://notes.example',
        url: appUrl,
        path: 'notes',
        thirdParty: true,
        capabilities: ai ? ['theme', 'ai'] : ['theme'],
        installedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    vi.stubGlobal('window', {
      location: { origin: 'https://shell.example' },
      matchMedia: () => ({ matches: false }),
    });
    return buildSettingsForPropagation(
      {
        ...baseSettings,
        user: secretUser,
        developerFeatures: { enabled: true },
        cookieConsent: { acceptedHosts: ['tracker.example'], consentedCookieHosts: [] },
      } as Settings,
      config,
      'en',
      frameAuthPropagationOptions({
        frameSrc,
        config,
        shellAccessToken: 'shell-token',
        getAppSession: () => null,
        shellOrigin: 'https://shell.example',
      }),
    );
  };

  it('carries appearance, language, region, and layout, and nothing else', () => {
    const result = build(false);
    expect(result.appearance?.availableThemes?.length).toBeGreaterThan(0);
    expect(result.language).toEqual({ code: 'en' });
    expect(result.region).toEqual({ timezone: 'UTC' });
    expect(result.user).toBeNull();
    expect(result.accessToken).toBeNull();
    expect(result.navigation?.items).toEqual([]);
    expect(result.administration).toBeNull();
    expect(result.storage).toBeNull();
    expect(result.aiService).toBeNull();
    expect(result.authBackendBaseUrl).toBeNull();
    expect(result.developerFeatures).toEqual({ enabled: false });
    expect(result.cookieConsent).toBeUndefined();
    const json = JSON.stringify(result);
    for (const leaked of [
      'person@example.com',
      'tracker.example',
      'files-api.example',
      'ai.example',
      'Admin tools',
    ]) {
      expect(json).not.toContain(leaked);
    }
  });

  it('gives a frame on an installed origin, outside the app path, the same projection', () => {
    const result = build(true, 'https://notes.example/other/deep', 'https://notes.example/app/');
    expect(result.user).toBeNull();
    expect(result.storage).toBeNull();
    expect(result.authBackendBaseUrl).toBeNull();
    expect(result.navigation?.items).toEqual([]);
    expect(result.ai?.enabled).toBe(false);
  });

  it('reports AI as enabled only for an app that was granted it', () => {
    expect(build(false).ai?.enabled).toBe(false);
    expect(build(true).ai?.enabled).toBe(true);
    expect(build(true).ai?.ollamaEnabled).toBe(false);
  });
});

describe('buildSettingsForPropagation marketplace', () => {
  const marketplace = { url: 'https://mkt.example/', apiUrl: 'https://api.mkt.example/' };
  const urls = { url: 'https://mkt.example', apiUrl: 'https://api.mkt.example' };
  const config = {
    title: 'Shell',
    navigation: [{ label: 'Notes', path: 'notes', url: 'https://notes.example/' }],
    backend: {
      type: 'shellui',
      url: 'https://id.example',
      adminUrl: 'https://admin.example/',
    },
    marketplace,
  } as unknown as ShellUIConfig;

  const forFrame = (frameSrc: string) =>
    buildSettingsForPropagation(
      baseSettings,
      config,
      'en',
      frameAuthPropagationOptions({
        frameSrc,
        config,
        shellAccessToken: null,
        getAppSession: () => null,
        shellOrigin: 'https://shell.example',
      }),
    );

  it('sends the marketplace URLs to shell-owned and admin frames only', () => {
    expect(forFrame('https://shell.example/admin').marketplace).toEqual(urls);
    expect(forFrame('https://admin.example/#/marketplace').marketplace).toEqual(urls);
    expect(forFrame('https://shell.example/__settings/marketplace').marketplace).toEqual(urls);
    expect(
      buildSettingsForPropagation(baseSettings, { title: 'Shell' } as ShellUIConfig, 'en', {
        includeMarketplace: true,
      }).marketplace,
    ).toBeNull();
  });

  it('does not send them to a configured foreign-origin nav app', () => {
    expect(forFrame('https://notes.example/').marketplace).toBeNull();
  });

  it('does not send them to a child frame', () => {
    const settings = buildSettingsForPropagation(baseSettings, config, 'en', {
      ...childFrameAuthPropagationOptions({
        identity: null,
        getAppSession: () => null,
      }),
    });
    expect(settings.marketplace).toBeNull();
  });

  it('sends a child frame only the API URL its host passed', () => {
    const settings = buildSettingsForPropagation(baseSettings, config, 'en', {
      ...childFrameAuthPropagationOptions({
        identity: null,
        getAppSession: () => null,
        services: { marketplace: 'https://api.market.example.com' },
      }),
    });
    expect(settings.marketplace).toEqual({ apiUrl: 'https://api.market.example.com' });
  });

  it('never sends them to a third-party app', () => {
    const settings = buildSettingsForPropagation(baseSettings, config, 'en', {
      thirdParty: { ai: false },
      includeMarketplace: true,
    });
    expect(settings.marketplace).toBeNull();
  });
});

describe('session marker for frames that get no token', () => {
  const jwt = (claims: Record<string, unknown>) =>
    `${btoa('{}')}.${btoa(JSON.stringify({ sub: '7', company_id: 1, sid: 'sid-secret', ...claims }))}.sig`;
  const config = {
    navigation: [
      { label: 'Kanban', path: 'kanban', url: 'https://kanban.example/', appId: 'kanban' },
      { label: 'Wiki', path: 'wiki', url: 'https://wiki.example/' },
    ],
  } as unknown as ShellUIConfig;
  const record = (id: string, capabilities: AppCapability[], appId?: string) => ({
    id,
    name: id,
    origin: `https://${id}.example`,
    url: `https://${id}.example/`,
    path: id,
    thirdParty: true as const,
    capabilities,
    ...(appId ? { appId } : {}),
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });

  beforeEach(() => {
    resetSessionMarkers();
    replaceInstalledAppRecords([
      record('notes', ['theme', 'app-token'], 'notes'),
      record('chat', ['theme', 'app-token'], 'chat'),
      record('plain', ['theme']),
      record('docs', ['theme'], 'docs'),
    ]);
    vi.stubGlobal('window', {
      location: { origin: 'https://shell.example' },
      matchMedia: () => ({ matches: false }),
    });
  });

  const settingsFor = (frameSrc: string, shellToken: string | null) =>
    buildSettingsForPropagation(
      baseSettings,
      config,
      'en',
      frameAuthPropagationOptions({
        frameSrc,
        config,
        shellAccessToken: shellToken,
        getAppSession: () => null,
        shellOrigin: 'https://shell.example',
      }),
    );
  const markerFor = (frameSrc: string, token: string | null) =>
    settingsFor(frameSrc, token).sessionMarker;

  it('gives a third-party frame with the grant a random marker, and no token or user', () => {
    const first = settingsFor('https://notes.example/', jwt({}));
    expect(first.accessToken).toBeNull();
    expect(first.user).toBeNull();
    expect(first.sessionMarker).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(first)).not.toContain('sid-secret');
  });

  it('keeps the marker on a refresh and changes it with the person, company or session', () => {
    const first = markerFor('https://notes.example/', jwt({}));
    expect(markerFor('https://notes.example/', jwt({ iat: 9 }))).toBe(first);
    const changed = [{ company_id: 2 }, { sid: 'next' }, { sub: '8' }].map((change) =>
      markerFor('https://notes.example/', jwt(change)),
    );
    expect(new Set([first, ...changed]).size).toBe(4);
  });

  it('gives each origin its own marker', () => {
    const token = jwt({});
    expect(markerFor('https://notes.example/', token)).not.toBe(
      markerFor('https://chat.example/', token),
    );
  });

  it('sends none to an installed app without the grant, or to a config frame without an app id', () => {
    expect(markerFor('https://plain.example/', jwt({}))).toBeUndefined();
    expect(markerFor('https://wiki.example/', jwt({}))).toBeUndefined();
  });

  it('sends none to an installed app that has an app id but not the app-token capability', () => {
    expect(markerFor('https://docs.example/', jwt({}))).toBeUndefined();
  });

  it('sends an opaque appStorageScope only to an app with app-storage and an app id', () => {
    replaceInstalledAppRecords([
      record('notes', ['theme', 'app-storage'], 'notes'),
      record('plain', ['theme']),
    ]);
    const stored = settingsFor('https://notes.example/', jwt({}));
    expect(stored.appStorageScope).toMatch(/^[0-9a-f]{32}$/);
    expect(stored.sessionMarker).toMatch(/^[0-9a-f]{32}$/);
    expect(stored.appStorageScope).not.toBe(stored.sessionMarker);
    expect(settingsFor('https://plain.example/', jwt({})).appStorageScope).toBeUndefined();
  });

  it('gives a config frame with an app id a marker too', () => {
    const first = markerFor('https://kanban.example/', jwt({}));
    expect(first).toBeTruthy();
    expect(markerFor('https://kanban.example/', jwt({ company_id: 2 }))).not.toBe(first);
  });

  it('sends none after sign-out, and a new sign-in gets a new marker', () => {
    const first = markerFor('https://notes.example/', jwt({}));
    expect(markerFor('https://notes.example/', null)).toBeUndefined();
    expect(markerFor('https://notes.example/', jwt({}))).not.toBe(first);
  });
});

describe('session marker and the backend of a frame', () => {
  const jwt = (claims: Record<string, unknown>) =>
    `${btoa('{}')}.${btoa(JSON.stringify({ sub: '7', company_id: 1, sid: 'a', ...claims }))}.sig`;
  const config = {
    backend: { type: 'shellui', url: 'https://id.example.com/', companyId: 1 },
    navigation: [
      { label: 'One', path: 'one', url: 'https://apps.example/one/', appId: 'one' },
      {
        label: 'Two',
        path: 'two',
        url: 'https://apps.example/two/',
        appId: 'two',
        backend: { url: 'https://id.directory.example/', companyId: 4 },
      },
    ],
  } as unknown as ShellUIConfig;

  beforeEach(() => {
    resetSessionMarkers();
    replaceInstalledAppRecords([]);
    vi.stubGlobal('window', {
      location: { origin: 'https://shell.example' },
      matchMedia: () => ({ matches: false }),
    });
  });

  const markerFor = (frameSrc: string) =>
    buildSettingsForPropagation(
      baseSettings,
      config,
      'en',
      frameAuthPropagationOptions({
        frameSrc,
        config,
        shellAccessToken: jwt({}),
        getAppSession: () => ({ accessToken: jwt({ sid: 'backend-session' }) }) as AuthSession,
        shellOrigin: 'https://shell.example',
      }),
    ).sessionMarker;

  it('gives two frames on one origin with different backends their own markers', () => {
    const one = markerFor('https://apps.example/one/');
    const two = markerFor('https://apps.example/two/');
    expect(one).toBeTruthy();
    expect(two).toBeTruthy();
    expect(two).not.toBe(one);
    expect(markerFor('https://apps.example/one/')).toBe(one);
    expect(markerFor('https://apps.example/two/')).toBe(two);
  });
});
