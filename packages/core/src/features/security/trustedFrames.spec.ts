import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearInstalledAppRecords,
  replaceInstalledAppRecords,
} from '../marketplace/installedAppRegistry';
import type { InstalledAppRecord } from '../marketplace/overlay';
import type { ShellUIConfig } from '../config/types';
import {
  getAiRequestTrustDenial,
  getStorageRequestTrustDenial,
  isRegisteredTrustedFrame,
  isShellOwnedFrameMessage,
  isShellSettingsFrameMessage,
  isShellSettingsFrameSrc,
  isShellSettingsUpdateSource,
  isTrustedFrameForAuthToken,
  resolveRegisteredFrameSrc,
} from './trustedFrames';

describe('isShellSettingsFrameMessage', () => {
  const shellOrigin = 'http://localhost:4000';
  const registry = (entries: Array<[string, string]>) => ({
    getAllIframes: () =>
      entries.map(
        ([uuid, src]) => [uuid, { src } as HTMLIFrameElement] as [string, HTMLIFrameElement],
      ),
  });

  it('accepts messages from the shell window itself', () => {
    expect(isShellSettingsFrameMessage([], registry([]), '/__settings', shellOrigin)).toBe(true);
    expect(isShellSettingsFrameMessage(undefined, registry([]), '/__settings', shellOrigin)).toBe(
      true,
    );
  });

  it('accepts a direct same-origin settings frame', () => {
    const frames = registry([['f1', `${shellOrigin}/__settings/user`]]);
    expect(isShellSettingsFrameMessage(['f1'], frames, '/__settings', shellOrigin)).toBe(true);
  });

  it('rejects messages relayed from nested frames', () => {
    const frames = registry([['f1', `${shellOrigin}/__settings/user`]]);
    expect(isShellSettingsFrameMessage(['f1', 'nested'], frames, '/__settings', shellOrigin)).toBe(
      false,
    );
  });

  it('rejects non-settings or cross-origin frames', () => {
    const frames = registry([
      ['app', `${shellOrigin}/apps/billing`],
      ['evil', 'http://evil.test/__settings/user'],
      ['prefix', `${shellOrigin}/__settings-fake/user`],
    ]);
    expect(isShellSettingsFrameMessage(['app'], frames, '/__settings', shellOrigin)).toBe(false);
    expect(isShellSettingsFrameMessage(['evil'], frames, '/__settings', shellOrigin)).toBe(false);
    expect(isShellSettingsFrameMessage(['prefix'], frames, '/__settings', shellOrigin)).toBe(false);
    expect(isShellSettingsFrameMessage(['unknown'], frames, '/__settings', shellOrigin)).toBe(
      false,
    );
  });
});

const config = {
  navigation: [
    {
      label: 'Companion',
      path: 'companion',
      url: 'http://localhost:5175/',
      safeForAuthToken: true,
    },
    {
      label: 'Default companion',
      path: 'default',
      url: 'http://localhost:5198/',
    },
    {
      label: 'Hostile embed',
      path: 'hostile',
      url: 'http://localhost:5199/',
      safeForAuthToken: false,
    },
  ],
  storage: {
    url: 'http://localhost:8001',
    filesUrl: 'http://localhost:5176/',
  },
  administration: {
    title: 'Admin',
    navigation: [
      {
        label: 'Billing',
        path: 'billing',
        url: 'http://localhost:5180/app',
      },
    ],
  },
} as ShellUIConfig;

const trustedIframe = {
  src: 'http://localhost:5175/company/docs',
} as HTMLIFrameElement;

const defaultIframe = {
  src: 'http://localhost:5198/widget',
} as HTMLIFrameElement;

const hostileIframe = {
  src: 'http://localhost:5199/widget',
} as HTMLIFrameElement;

const registry = {
  getAllIframes: () =>
    [
      ['trusted-uuid', trustedIframe],
      ['default-uuid', defaultIframe],
      ['hostile-uuid', hostileIframe],
    ] as Array<[string, HTMLIFrameElement]>,
};

describe('isShellOwnedFrameMessage', () => {
  const shellOrigin = 'http://localhost:4000';
  const framesFor = (entries: Array<[string, string]>) => ({
    getAllIframes: () =>
      entries.map(
        ([uuid, src]) => [uuid, { src } as HTMLIFrameElement] as [string, HTMLIFrameElement],
      ),
  });

  it('accepts the shell window', () => {
    expect(isShellOwnedFrameMessage([], framesFor([]), shellOrigin)).toBe(true);
    expect(isShellOwnedFrameMessage(undefined, framesFor([]), shellOrigin)).toBe(true);
  });

  it('accepts shell pages, including settings and cookie preferences', () => {
    const frames = framesFor([
      ['settings', `${shellOrigin}/__settings/ai`],
      ['cookies', '/__cookie-preferences'],
      ['login', `${shellOrigin}/login`],
    ]);
    expect(isShellOwnedFrameMessage(['settings'], frames, shellOrigin)).toBe(true);
    expect(isShellOwnedFrameMessage(['cookies'], frames, shellOrigin)).toBe(true);
    expect(isShellOwnedFrameMessage(['login'], frames, shellOrigin)).toBe(true);
  });

  it('rejects companions, including an opted-in access-token companion and a same-origin /app/ frame', () => {
    const frames = framesFor([
      ['companion', 'http://localhost:5175/company'],
      ['app', `${shellOrigin}/app/`],
      ['relay', `${shellOrigin}/__settings/user`],
    ]);
    expect(isShellOwnedFrameMessage(['companion'], frames, shellOrigin)).toBe(false);
    expect(isShellOwnedFrameMessage(['app'], frames, shellOrigin)).toBe(false);
    expect(isShellOwnedFrameMessage(['relay', 'nested'], frames, shellOrigin)).toBe(false);
    expect(isShellOwnedFrameMessage(['missing'], frames, shellOrigin)).toBe(false);
  });

  it('rejects a shell path hosted on another origin', () => {
    const frames = framesFor([['evil', 'http://evil.test/__settings/user']]);
    expect(isShellOwnedFrameMessage(['evil'], frames, shellOrigin)).toBe(false);
  });
});

describe('isTrustedFrameForAuthToken', () => {
  it('does not trust navigation companions by default', () => {
    expect(isTrustedFrameForAuthToken('http://localhost:5198/widget', config)).toBe(false);
  });

  it('allows navigation companions with safeForAuthToken: true', () => {
    expect(isTrustedFrameForAuthToken('http://localhost:5175/company', config)).toBe(true);
  });

  it('denies navigation items marked safeForAuthToken: false', () => {
    expect(isTrustedFrameForAuthToken('http://localhost:5199/widget', config)).toBe(false);
  });

  it('allows administration navigation and storage files explorer frames', () => {
    expect(isTrustedFrameForAuthToken('http://localhost:5180/app/#/invoices', config)).toBe(true);
    expect(isTrustedFrameForAuthToken('http://localhost:5176/#/select', config)).toBe(true);
  });

  it('denies unrelated origins', () => {
    expect(isTrustedFrameForAuthToken('https://evil.example.com/payload', config)).toBe(false);
  });

  it('shares the access token with the shell settings modal', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:4000' } });
    expect(
      isShellSettingsFrameSrc('http://localhost:4000/__settings/storage', 'http://localhost:4000'),
    ).toBe(true);
    expect(isTrustedFrameForAuthToken('http://localhost:4000/__settings', config)).toBe(true);
    expect(isTrustedFrameForAuthToken('http://localhost:4000/__settings/storage', config)).toBe(
      true,
    );
    expect(isTrustedFrameForAuthToken('/__settings/storage', config)).toBe(true);
    expect(isTrustedFrameForAuthToken('http://localhost:4000/__settings-fake', config)).toBe(false);
    expect(isTrustedFrameForAuthToken('http://evil.test/__settings/storage', config)).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('resolveRegisteredFrameSrc', () => {
  it('returns the src for a registered iframe uuid', () => {
    expect(resolveRegisteredFrameSrc(['trusted-uuid'], registry)).toBe(
      'http://localhost:5175/company/docs',
    );
  });

  it('returns null when the sender is not registered', () => {
    expect(resolveRegisteredFrameSrc(['unknown-uuid'], registry)).toBeNull();
    expect(resolveRegisteredFrameSrc(undefined, registry)).toBeNull();
  });
});

describe('getStorageRequestTrustDenial', () => {
  it('allows trusted companion frames', () => {
    expect(getStorageRequestTrustDenial(['trusted-uuid'], registry, config)).toBeNull();
    expect(isRegisteredTrustedFrame('http://localhost:5175/company', config)).toBe(true);
  });

  it('denies default (non-opt-in) companion frames', () => {
    expect(getStorageRequestTrustDenial(['default-uuid'], registry, config)).toEqual({
      message: 'Storage request rejected: untrusted frame',
      status: 403,
    });
  });

  it('denies hostile iframe requests without storage I/O', () => {
    expect(getStorageRequestTrustDenial(['hostile-uuid'], registry, config)).toEqual({
      message: 'Storage request rejected: untrusted frame',
      status: 403,
    });
  });

  it('denies unregistered senders', () => {
    expect(getStorageRequestTrustDenial(['missing-uuid'], registry, config)).toEqual({
      message: 'Storage request rejected: untrusted frame',
      status: 403,
    });
  });
});

describe('getAiRequestTrustDenial', () => {
  it('allows trusted companion frames', () => {
    expect(getAiRequestTrustDenial(['trusted-uuid'], registry, config)).toBeNull();
  });

  it('denies default (non-opt-in) companion frames', () => {
    expect(getAiRequestTrustDenial(['default-uuid'], registry, config)).toEqual({
      message: 'AI request rejected: untrusted frame',
      code: 'untrusted_frame',
    });
  });

  it('denies unregistered senders', () => {
    expect(getAiRequestTrustDenial(['missing-uuid'], registry, config)).toEqual({
      message: 'AI request rejected: untrusted frame',
      code: 'untrusted_frame',
    });
  });
});

describe('isShellSettingsUpdateSource', () => {
  const shellOrigin = 'https://shell.example';
  const frames = (entries: Array<[string, string]>) => ({
    getAllIframes: () =>
      entries.map(
        ([uuid, src]) => [uuid, { src } as HTMLIFrameElement] as [string, HTMLIFrameElement],
      ),
  });
  const known = frames([
    ['settings', 'https://shell.example/__settings/appearance'],
    ['cookies', 'https://shell.example/__cookie-preferences'],
    ['app', 'https://notes.example/'],
    ['companion', 'https://docs.example/'],
  ]);

  it('accepts the shell itself, its Settings frame, and its cookie preferences frame', () => {
    expect(isShellSettingsUpdateSource(undefined, known, shellOrigin)).toBe(true);
    expect(isShellSettingsUpdateSource([], known, shellOrigin)).toBe(true);
    expect(isShellSettingsUpdateSource(['settings'], known, shellOrigin)).toBe(true);
    expect(isShellSettingsUpdateSource(['cookies'], known, shellOrigin)).toBe(true);
  });

  it('refuses every other frame, an unknown frame, and a nested frame', () => {
    expect(isShellSettingsUpdateSource(['app'], known, shellOrigin)).toBe(false);
    expect(isShellSettingsUpdateSource(['companion'], known, shellOrigin)).toBe(false);
    expect(isShellSettingsUpdateSource(['missing'], known, shellOrigin)).toBe(false);
    expect(isShellSettingsUpdateSource(['settings', 'app'], known, shellOrigin)).toBe(false);
    expect(isShellSettingsUpdateSource(['app', 'settings'], known, shellOrigin)).toBe(false);
  });

  it('does not accept a lookalike path on another origin', () => {
    const lookalike = frames([['x', 'https://evil.example/__settings']]);
    expect(isShellSettingsUpdateSource(['x'], lookalike, shellOrigin)).toBe(false);
  });
});

describe('isShellSettingsUpdateSource with canUpdateSettings', () => {
  const shellOrigin = 'https://shell.example';
  const frames = {
    getAllIframes: () =>
      (
        [
          ['layout', 'https://app.example/#/layout'],
          ['themes', 'https://app.example/#/themes'],
          ['languages', 'https://app.example/#/languages'],
          ['plain', 'https://plain.example/'],
          ['installed', 'https://store.example/app'],
        ] as Array<[string, string]>
      ).map(([uuid, src]) => [uuid, { src } as HTMLIFrameElement] as [string, HTMLIFrameElement]),
  };
  const nav = (extra: object = {}) => ({
    label: 'x',
    path: 'x',
    url: 'https://app.example/#/layout',
    ...extra,
  });
  const trustCfg = {
    navigation: [
      nav({ canUpdateSettings: true }),
      nav({ path: 'themes', url: 'https://app.example/#/themes', canUpdateSettings: true }),
      nav({ path: 'languages', url: 'https://app.example/#/languages', canUpdateSettings: true }),
      nav({ path: 'plain', url: 'https://plain.example/' }),
      nav({ path: 'installed', url: 'https://store.example/app', canUpdateSettings: true }),
    ],
  } as unknown as ShellUIConfig;

  afterEach(() => clearInstalledAppRecords());

  it('accepts layout, theme and language apps that set the flag', () => {
    for (const uuid of ['layout', 'themes', 'languages']) {
      expect(isShellSettingsUpdateSource([uuid], frames, shellOrigin, trustCfg)).toBe(true);
    }
  });

  it('refuses an app without the flag, or without trustCfg', () => {
    expect(isShellSettingsUpdateSource(['plain'], frames, shellOrigin, trustCfg)).toBe(false);
    expect(isShellSettingsUpdateSource(['layout'], frames, shellOrigin)).toBe(false);
  });

  it('refuses a nested frame under a trusted app', () => {
    expect(isShellSettingsUpdateSource(['layout', 'themes'], frames, shellOrigin, trustCfg)).toBe(
      false,
    );
  });

  it('refuses an installed third-party app even when the flag is set', () => {
    replaceInstalledAppRecords([
      {
        url: 'https://store.example/app',
        origin: 'https://store.example',
        thirdParty: true,
        capabilities: [],
      } as unknown as InstalledAppRecord,
    ]);
    expect(isShellSettingsUpdateSource(['installed'], frames, shellOrigin, trustCfg)).toBe(false);
  });

  it('refuses /#/layout-evil when the item is /#/layout', () => {
    const evil = {
      getAllIframes: () =>
        [['evil', 'https://app.example/#/layout-evil'] as [string, string]].map(
          ([uuid, src]) => [uuid, { src } as HTMLIFrameElement] as [string, HTMLIFrameElement],
        ),
    };
    expect(isShellSettingsUpdateSource(['evil'], evil, shellOrigin, trustCfg)).toBe(false);
  });
});
