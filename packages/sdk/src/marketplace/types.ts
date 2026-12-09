import type { AppCapability } from './capabilities.js';

/** App record returned by `shellui.marketplace.listInstalledApps`. */
export interface MarketplaceAppInfo {
  id: string;
  name: string;
  origin: string;
  url: string;
  path: string;
  icon?: string;
  /** Catalog slug. The audience of this app's tokens is `app:<appId>`. */
  appId?: string;
  thirdParty: boolean;
  capabilities: AppCapability[];
  installedAt: string;
  updatedAt: string;
  /** `company` when an admin installed it for everyone. Members cannot uninstall those. */
  source?: 'user' | 'company';
  /** Shown in the sidebar. */
  pinned?: boolean;
}

/**
 * Install request from the Shellui Marketplace frame.
 * `auth`, `safeForAuthToken`, and `childFrames` are ignored for third-party apps.
 */
export interface MarketplaceInstallRequest {
  id: string;
  name: string;
  url: string;
  path?: string;
  icon?: string;
  /** Catalog slug, used for the app's token audience (`app:<appId>`). */
  appId?: string;
  thirdParty?: boolean;
  capabilities?: string[];
  childFrames?: unknown;
  safeForAuthToken?: boolean;
}

export type MarketplaceResult<T> = ({ ok: true } & T) | { ok: false; error: string };
