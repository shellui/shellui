import type { Settings } from '@shellui/sdk';
import type {
  AiServiceConfig,
  EmailConfig,
  HostingConfig,
  NavigationItem,
  ShellUIConfig,
  StorageConfig,
} from '../../config/types';
import {
  findThirdPartyAppForFrameSrc,
  originHasThirdPartyInstall,
} from '../../marketplace/installedAppRegistry';
import { isAdminFrame } from '../../admin/utils';
import { isFrameForAppUrl } from '../../layouts/utils';
import {
  isShellOwnedFrameSrc,
  isShellSettingsFrameSrc,
  isTrustedFrameForAuthToken,
} from '../../security/trustedFrames';
import urls from '../../../constants/urls';
import type { AuthSession } from '../types';
import { sessionMarker } from '../utils/sessionMarker';
import { resolveAppTokenGrant } from './appTokenGrant';
import {
  resolveFrameAppBackend,
  resolveFrameNavigationItem,
  type FrameAppBackend,
  type ResolvedAppBackend,
} from './identity';

/** Present keys replace the shell service. `null` sends no URL for that service. */
export type FrameServiceOverrides = {
  storage?: StorageConfig | null;
  email?: EmailConfig | null;
  hosting?: HostingConfig | null;
  aiService?: AiServiceConfig | null;
};

export type FrameAuthDelivery = {
  includeAuthAccessToken: boolean;
  /** Never the shell token when the frame's backend differs. */
  accessToken: string | null;
  overrideAuthBackend: boolean;
  authBackendBaseUrl: string | null;
  overrideUser: boolean;
  settingsUser: Settings['user'];
  services: FrameServiceOverrides;
};

const settingsUserFromSession = (session: AuthSession | null): Settings['user'] => {
  if (!session) return null;
  return {
    id: session.userId,
    email: session.userEmail,
    name: session.userName,
    profilePicture: session.userAvatarUrl,
    authProvider: session.provider,
    groups: session.userGroups?.length ? [...session.userGroups] : null,
    isStaff: session.userIsStaff,
    isCompanyOwner: session.userIsCompanyOwner,
  };
};

function currentShellOrigin(explicit?: string | null): string | null {
  if (explicit) return explicit;
  const origin = globalThis.window?.location?.origin;
  return typeof origin === 'string' && origin.length > 0 ? origin : null;
}

function shellDelivery(
  frameSrc: string,
  config: ShellUIConfig | undefined,
  shellAccessToken: string | null,
): FrameAuthDelivery {
  return {
    includeAuthAccessToken: isTrustedFrameForAuthToken(frameSrc, config),
    accessToken: shellAccessToken,
    overrideAuthBackend: false,
    authBackendBaseUrl: null,
    overrideUser: false,
    settingsUser: null,
    services: {},
  };
}

function foreignDelivery(
  frameSrc: string,
  config: ShellUIConfig | undefined,
  identity: ResolvedAppBackend | null,
  session: AuthSession | null,
  services: FrameServiceOverrides,
): FrameAuthDelivery {
  const trusted = isTrustedFrameForAuthToken(frameSrc, config);
  const foreignToken = session?.accessToken ?? null;
  return {
    includeAuthAccessToken: trusted,
    accessToken: trusted ? foreignToken : null,
    overrideAuthBackend: true,
    authBackendBaseUrl: identity?.type === 'shellui' ? identity.url : null,
    overrideUser: true,
    settingsUser: settingsUserFromSession(session),
    services,
  };
}

/**
 * A service field on the item replaces the shell value.
 * When the item's identity server differs and the field is absent, send none.
 */
function serviceOverrides(item: NavigationItem | null, failClosed: boolean): FrameServiceOverrides {
  const overrides: FrameServiceOverrides = {};
  if (item?.storage !== undefined) overrides.storage = item.storage;
  else if (failClosed) overrides.storage = null;
  if (item?.email !== undefined) overrides.email = item.email;
  else if (failClosed) overrides.email = null;
  if (item?.hosting !== undefined) overrides.hosting = item.hosting;
  else if (failClosed) overrides.hosting = null;
  if (item?.aiService !== undefined) overrides.aiService = item.aiService;
  else if (failClosed) overrides.aiService = null;
  return overrides;
}

/**
 * Per-frame auth fields for `SHELLUI_SETTINGS`.
 * No app `backend` (or the same server as the shell) keeps today's token and URL.
 */
export function resolveFrameAuthDelivery(input: {
  frameSrc: string;
  config?: ShellUIConfig;
  shellAccessToken: string | null;
  getAppSession: (key: string) => AuthSession | null;
  shellOrigin?: string | null;
}): FrameAuthDelivery {
  const { frameSrc, config, shellAccessToken, getAppSession } = input;
  const shellOrigin = currentShellOrigin(input.shellOrigin);
  if (shellOrigin && isShellSettingsFrameSrc(frameSrc, shellOrigin, urls.settings)) {
    return shellDelivery(frameSrc, config, shellAccessToken);
  }

  const resolved = resolveFrameAppBackend(frameSrc, config);
  const item = resolveFrameNavigationItem(frameSrc, config);
  const failClosed = resolved.kind !== 'shell';
  const services = serviceOverrides(item, failClosed);
  if (resolved.kind === 'shell') {
    return { ...shellDelivery(frameSrc, config, shellAccessToken), services };
  }
  if (resolved.kind === 'withhold') {
    return foreignDelivery(frameSrc, config, null, null, services);
  }
  return foreignDelivery(
    frameSrc,
    config,
    resolved.identity,
    getAppSession(resolved.identity.key),
    services,
  );
}

export type FrameAuthPropagationOptions = {
  includeAuthAccessToken: boolean;
  accessToken: string | null;
  authBackendBaseUrl?: string | null;
  settingsUser?: Settings['user'];
  storage?: StorageConfig | null;
  email?: EmailConfig | null;
  hosting?: HostingConfig | null;
  aiService?: AiServiceConfig | null;
  /** Set for an installed third-party app. `buildSettingsForPropagation` then sends the short list only. */
  thirdParty?: { ai: boolean };
  /** Marketplace URLs, only for shell-owned or admin top-level frames. */
  includeMarketplace?: boolean;
  /** marketplace-service URL the host passed and `serviceOrigins` allowed, for a child frame. */
  marketplaceApiUrl?: string | null;
  /** Random marker for this frame's origin and session, only for a frame with the app token grant. */
  sessionMarker?: string | null;
  /** Opaque app-storage cache key, only for a frame with the `app-storage` grant. */
  appStorageScope?: string | null;
};

function toPropagationOptions(delivery: FrameAuthDelivery): FrameAuthPropagationOptions {
  return {
    includeAuthAccessToken: delivery.includeAuthAccessToken,
    accessToken: delivery.accessToken,
    ...(delivery.overrideAuthBackend ? { authBackendBaseUrl: delivery.authBackendBaseUrl } : {}),
    ...(delivery.overrideUser ? { settingsUser: delivery.settingsUser } : {}),
    ...delivery.services,
  };
}

function frameOrigin(frameSrc: string, shellOrigin?: string | null): string | null {
  try {
    const origin = new URL(frameSrc, shellOrigin ?? undefined).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

function frameOriginHasThirdPartyInstall(frameSrc: string, shellOrigin?: string | null): boolean {
  try {
    return originHasThirdPartyInstall(new URL(frameSrc, shellOrigin ?? undefined).origin);
  } catch {
    return false;
  }
}

function includeMarketplaceForFrame(
  frameSrc: string,
  config: ShellUIConfig | undefined,
  shellOrigin?: string | null,
): boolean {
  const origin = currentShellOrigin(shellOrigin);
  if (
    origin &&
    (isShellOwnedFrameSrc(frameSrc, origin) || isShellSettingsFrameSrc(frameSrc, origin))
  ) {
    return true;
  }
  if (isAdminFrame(frameSrc, config)) return true;
  return (config?.administration?.navigation ?? []).some(
    (item) =>
      item.openIn !== 'external' &&
      Boolean(item.url?.trim()) &&
      isFrameForAppUrl(frameSrc, item.url),
  );
}

/** Options for `buildSettingsForPropagation`. Shell frames omit the override keys. */
export function frameAuthPropagationOptions(input: {
  frameSrc: string;
  config?: ShellUIConfig;
  shellAccessToken: string | null;
  getAppSession: (key: string) => AuthSession | null;
  shellOrigin?: string | null;
}): FrameAuthPropagationOptions {
  // Chosen by origin, like the capability grants, so a frame on an installed origin but outside
  // the app's path still gets the third-party projection. AI needs the path-matched app.
  const installed = findThirdPartyAppForFrameSrc(input.frameSrc);
  // The marker goes only to a frame that holds the app token grant. Everything else gets none.
  const origin = frameOrigin(input.frameSrc, currentShellOrigin(input.shellOrigin));
  const grantedOrigin =
    origin && resolveAppTokenGrant(input.frameSrc, origin, input.config).ok ? origin : null;
  const storageGranted =
    Boolean(installed?.capabilities.includes('app-storage') && installed.appId) && Boolean(origin);
  const markerFor = (backend: FrameAppBackend): string | null => {
    if ((!grantedOrigin && !storageGranted) || backend.kind === 'withhold') return null;
    const token =
      backend.kind === 'shell'
        ? input.shellAccessToken
        : (input.getAppSession(backend.identity.key)?.accessToken ?? null);
    // Two frames on one origin with different identity backends keep separate markers.
    const source = backend.kind === 'foreign' ? backend.identity.key : 'shell';
    const markerOrigin = grantedOrigin ?? origin;
    if (!markerOrigin) return null;
    return sessionMarker(token, markerOrigin, source);
  };
  const storageScopeFor = (backend: FrameAppBackend): string | null => {
    if (!storageGranted || !origin || backend.kind === 'withhold') return null;
    const token =
      backend.kind === 'shell'
        ? input.shellAccessToken
        : (input.getAppSession(backend.identity.key)?.accessToken ?? null);
    const source = backend.kind === 'foreign' ? backend.identity.key : 'shell';
    return sessionMarker(token, origin, `app-storage:${source}`);
  };
  if (installed || frameOriginHasThirdPartyInstall(input.frameSrc, input.shellOrigin)) {
    return {
      includeAuthAccessToken: false,
      accessToken: null,
      thirdParty: { ai: Boolean(installed?.capabilities.includes('ai')) },
      includeMarketplace: false,
      sessionMarker: markerFor({ kind: 'shell' }),
      appStorageScope: storageScopeFor({ kind: 'shell' }),
    };
  }
  return {
    ...toPropagationOptions(resolveFrameAuthDelivery(input)),
    includeMarketplace: includeMarketplaceForFrame(input.frameSrc, input.config, input.shellOrigin),
    sessionMarker: markerFor(resolveFrameAppBackend(input.frameSrc, input.config)),
  };
}

/**
 * Auth fields for a child app hosted inside an embedded app (`createAppFrame`).
 * The shell token is never sent. With no allowed identity server the child gets
 * no token and no user. Service URLs are the ones the host passed and the shell
 * allowed (`childFrames.serviceOrigins`); any other service is `null`.
 */
export function childFrameAuthPropagationOptions(input: {
  identity: ResolvedAppBackend | null;
  getAppSession: (key: string) => AuthSession | null;
  services?: Partial<
    Record<'email' | 'storage' | 'files' | 'hosting' | 'aiService' | 'marketplace', string | null>
  > | null;
}): FrameAuthPropagationOptions {
  const { identity, getAppSession } = input;
  const allowed = input.services ?? {};
  const session = identity ? getAppSession(identity.key) : null;
  return {
    ...toPropagationOptions({
      includeAuthAccessToken: Boolean(identity),
      accessToken: session?.accessToken ?? null,
      overrideAuthBackend: true,
      authBackendBaseUrl: identity?.type === 'shellui' ? identity.url : null,
      overrideUser: true,
      settingsUser: settingsUserFromSession(session),
      services: {
        email: allowed.email ? { url: allowed.email } : null,
        // The files app URL rides on storage and is dropped when storage is not allowed.
        storage: allowed.storage
          ? { url: allowed.storage, ...(allowed.files ? { filesUrl: allowed.files } : {}) }
          : null,
        hosting: allowed.hosting ? { url: allowed.hosting } : null,
        aiService: allowed.aiService ? { url: allowed.aiService } : null,
      },
    }),
    includeMarketplace: false,
    marketplaceApiUrl: allowed.marketplace ?? null,
  };
}
