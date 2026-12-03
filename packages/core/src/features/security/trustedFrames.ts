import type { ShellUIConfig } from '../config/types';
import {
  isThirdPartyFrameSrc,
  originHasThirdPartyInstall,
} from '../marketplace/installedAppRegistry';
import urls from '../../constants/urls';
import { isAdminFrame } from '../admin/utils';
import { isShellOwnedPath } from '../layouts/floating/isShellOwnedPath';
import { flattenNavigationItems, isFrameForAppUrl } from '../layouts/utils';

function currentShellOrigin(): string | null {
  const origin = globalThis.window?.location?.origin;
  return typeof origin === 'string' && origin.length > 0 ? origin : null;
}

/** Same-origin shell settings document, including routes under `/__settings/`. */
export function isShellSettingsFrameSrc(
  frameSrc: string,
  shellOrigin: string,
  settingsPath: string = urls.settings,
): boolean {
  try {
    const url = new URL(frameSrc, shellOrigin);
    const base = `/${settingsPath.replace(/^\/+|\/+$/g, '')}`;
    return (
      url.origin === shellOrigin && (url.pathname === base || url.pathname.startsWith(`${base}/`))
    );
  } catch {
    return false;
  }
}

/** Minimal frame registry surface for trust checks (shared with #60 message gating). */
export type FrameRegistryLike = {
  getAllIframes(): Array<[string, HTMLIFrameElement]>;
};

/**
 * Whether an iframe `src` is trusted for privileged shell features (JWT sharing,
 * StorageBridge). Navigation companions require `safeForAuthToken: true` (opt-in).
 * First-party admin URLs and `storage.filesUrl` remain trusted by default.
 */
export function isTrustedFrameForAuthToken(frameSrc: string, config?: ShellUIConfig): boolean {
  // Settings opened as a modal or drawer is a shell iframe. It is not a companion
  // app, so it has no `safeForAuthToken` flag, but pages such as Storage need the JWT.
  const shellOrigin = currentShellOrigin();
  if (shellOrigin && isShellSettingsFrameSrc(frameSrc, shellOrigin)) {
    return true;
  }

  // Marketplace installs cannot receive the shell access token, even if a
  // payload or nav item sets safeForAuthToken. The whole origin is closed:
  // navigating to another path on that host does not restore the token.
  if (isThirdPartyFrameSrc(frameSrc)) {
    return false;
  }
  try {
    const origin = new URL(frameSrc, globalThis.window?.location?.href).origin;
    if (originHasThirdPartyInstall(origin)) return false;
  } catch {
    // Unparseable frame URLs stay on the checks below.
  }

  if (isAdminFrame(frameSrc, config)) {
    return true;
  }

  const adminNavItems = config?.administration?.navigation ?? [];
  if (
    adminNavItems.some(
      (item) =>
        item.openIn !== 'external' &&
        Boolean(item.url?.trim()) &&
        isFrameForAppUrl(frameSrc, item.url),
    )
  ) {
    return true;
  }

  const filesUrl = config?.storage?.filesUrl?.trim();
  if (filesUrl && isFrameForAppUrl(frameSrc, filesUrl)) {
    return true;
  }

  const navigationItems = flattenNavigationItems(config?.navigation ?? []);
  return navigationItems.some(
    (item) => item.safeForAuthToken === true && isFrameForAppUrl(frameSrc, item.url),
  );
}

/** Resolve the registered immediate sender iframe `src` from a postMessage `from` chain. */
export function resolveRegisteredFrameSrc(
  from: string[] | undefined,
  frameRegistry: FrameRegistryLike,
): string | null {
  const iframeUuid = from?.find(Boolean);
  if (!iframeUuid) {
    return null;
  }

  const frame = frameRegistry.getAllIframes().find(([uuid]) => uuid === iframeUuid)?.[1];
  const frameSrc = frame?.src?.trim();
  return frameSrc || null;
}

/** Whether a registered frame `src` passes the trusted-frame policy. */
export function isRegisteredTrustedFrame(frameSrc: string | null, config?: ShellUIConfig): boolean {
  return Boolean(frameSrc && isTrustedFrameForAuthToken(frameSrc, config));
}

/**
 * Whether a message came from the shell window itself or directly from a shell-owned
 * frame under `settingsPath` (e.g. the user settings modal). Messages relayed through
 * a nested frame (more than one hop) are rejected, so embedded apps cannot trigger
 * account-level actions.
 */
export function isShellSettingsFrameMessage(
  from: string[] | undefined,
  frameRegistry: FrameRegistryLike,
  settingsPath: string,
  shellOrigin: string,
): boolean {
  const hops = (from ?? []).filter(Boolean);
  if (hops.length === 0) {
    return true;
  }
  if (hops.length !== 1) {
    return false;
  }
  const frameSrc = resolveRegisteredFrameSrc(hops, frameRegistry);
  if (!frameSrc) {
    return false;
  }
  return isShellSettingsFrameSrc(frameSrc, shellOrigin, settingsPath);
}

/** Same-origin shell page (settings, cookie preferences, login, admin, legal, demos). */
export function isShellOwnedFrameSrc(frameSrc: string, shellOrigin: string): boolean {
  try {
    const url = new URL(frameSrc, shellOrigin);
    return url.origin === shellOrigin && isShellOwnedPath(url.pathname);
  } catch {
    return false;
  }
}

/**
 * Whether a message came from the shell window itself or directly from a shell
 * page. Companion frames are rejected, including ones opted in for an access
 * token. Messages relayed through a nested frame (more than one hop) are rejected.
 */
export function isShellOwnedFrameMessage(
  from: string[] | undefined,
  frameRegistry: FrameRegistryLike,
  shellOrigin: string,
): boolean {
  const hops = (from ?? []).filter(Boolean);
  if (hops.length === 0) {
    return true;
  }
  if (hops.length !== 1) {
    return false;
  }
  const frameSrc = resolveRegisteredFrameSrc(hops, frameRegistry);
  if (!frameSrc) {
    return false;
  }
  return isShellOwnedFrameSrc(frameSrc, shellOrigin);
}

/**
 * Who may change shell settings: the shell itself and its Settings or cookie
 * preferences pages (`shell`), or a configured nav app with `canUpdateSettings`
 * (`app`). Any other frame is refused, including installed third-party apps
 * and relayed messages. `app` sources may change only appearance, language
 * and layout; `shell` sources may replace the full object.
 */
export type SettingsUpdateSourceKind = 'shell' | 'app';

export function getSettingsUpdateSource(
  from: string[] | undefined,
  frameRegistry: FrameRegistryLike,
  shellOrigin: string,
  config?: ShellUIConfig,
): SettingsUpdateSourceKind | null {
  const hops = (from ?? []).filter(Boolean);
  if (hops.length === 0) return 'shell';
  if (hops.length !== 1) return null;
  const frameSrc = resolveRegisteredFrameSrc(hops, frameRegistry);
  if (!frameSrc) return null;
  if (
    isShellSettingsFrameSrc(frameSrc, shellOrigin, urls.settings) ||
    isShellSettingsFrameSrc(frameSrc, shellOrigin, urls.cookiePreferences)
  ) {
    return 'shell';
  }
  if (isThirdPartyFrameSrc(frameSrc)) return null;
  const allowed = flattenNavigationItems(config?.navigation ?? []).some(
    (item) => item.canUpdateSettings === true && isFrameForAppUrl(frameSrc, item.url),
  );
  return allowed ? 'app' : null;
}

export function isShellSettingsUpdateSource(
  from: string[] | undefined,
  frameRegistry: FrameRegistryLike,
  shellOrigin: string,
  config?: ShellUIConfig,
): boolean {
  return getSettingsUpdateSource(from, frameRegistry, shellOrigin, config) !== null;
}

export type StorageTrustDenial = { message: string; status: 403 };

/**
 * Returns a storage error when the request sender is missing from the frame
 * registry or fails the trusted-frame policy. Call before any storage I/O.
 */
export function getStorageRequestTrustDenial(
  from: string[] | undefined,
  frameRegistry: FrameRegistryLike,
  config?: ShellUIConfig,
): StorageTrustDenial | null {
  const frameSrc = resolveRegisteredFrameSrc(from, frameRegistry);
  if (!isRegisteredTrustedFrame(frameSrc, config)) {
    return { message: 'Storage request rejected: untrusted frame', status: 403 };
  }
  return null;
}

export type AiTrustDenial = { message: string; code: 'untrusted_frame' };

/**
 * Returns an AI error when the request sender is missing from the frame
 * registry or fails the trusted-frame policy (same opt-in as JWT / storage).
 */
export function getAiRequestTrustDenial(
  from: string[] | undefined,
  frameRegistry: FrameRegistryLike,
  config?: ShellUIConfig,
): AiTrustDenial | null {
  const frameSrc = resolveRegisteredFrameSrc(from, frameRegistry);
  if (!isRegisteredTrustedFrame(frameSrc, config)) {
    return { message: 'AI request rejected: untrusted frame', code: 'untrusted_frame' };
  }
  return null;
}
