import type {
  MarketplaceConfig,
  NavigationStorageMode,
  ResolvedMarketplaceConfig,
} from '../config/types';
import { isTauri } from '../../service-worker/register';

export const DEFAULT_MARKETPLACE_URL = 'https://marketplace.shellui.com';
export const DEFAULT_MARKETPLACE_API_URL = 'https://api.marketplace.shellui.com';

/**
 * Official marketplace API origins. The shell may send the access token to these.
 * Add a regional API origin here when Shellui publishes one.
 */
export const OFFICIAL_MARKETPLACE_API_ORIGINS = [DEFAULT_MARKETPLACE_API_URL] as const;

export const MARKETPLACE_NAV_PATH = 'marketplace';
/** Sidebar label. The page and dialogs still say Shellui Marketplace. */
export const MARKETPLACE_NAV_LABEL = { en: 'Marketplace', fr: 'Marketplace' };
/** Lucide `store`. Ship it as `static/icons/store.svg`, or set your own item on this path. */
export const MARKETPLACE_NAV_ICON = '/icons/store.svg';

export const NAVIGATION_OVERLAY_STORAGE_KEY = 'shellui.navigation.overlay';
export const NAVIGATION_OVERLAY_ENDPOINT = '/api/v1/navigation-overlay';

function cleanHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

function storageMode(value: unknown): NavigationStorageMode {
  if (value === 'localStorage' || value === 'api' || value === 'auto') return value;
  return 'auto';
}

/** Origins from `marketplace.allowedApiOrigins`. Invalid entries are dropped. */
function allowedApiOrigins(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const origins: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    try {
      const url = new URL(entry.trim());
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      origins.push(url.origin);
    } catch {
      // Skip a value that is not an absolute URL.
    }
  }
  return [...new Set(origins)];
}

/** The desktop build target, or a desktop package running a plain web build. */
function isDesktopTarget(): boolean {
  if (typeof __SHELLUI_TARGET__ !== 'undefined' && __SHELLUI_TARGET__ === 'tauri') return true;
  return isTauri();
}

/**
 * `true` selects every default. An object overrides only the fields that are set.
 * `false`, `null`, and omission leave Shellui Marketplace off. It is always off in the
 * desktop (Tauri) app.
 */
export function normalizeMarketplaceConfig(
  value: boolean | MarketplaceConfig | null | undefined,
): ResolvedMarketplaceConfig | null {
  // Shellui Marketplace is not available in the desktop app, whatever the config says.
  if (isDesktopTarget()) return null;
  if (value === null || value === undefined || value === false) return null;
  if (value !== true && (typeof value !== 'object' || Array.isArray(value))) return null;
  const input: MarketplaceConfig = value === true ? {} : value;
  const nav = input.navigationCustomization ?? {};
  const apiUrl = cleanHttpUrl(nav.apiUrl);
  const origins = allowedApiOrigins(input.allowedApiOrigins);
  return {
    url: cleanHttpUrl(input.url) ?? DEFAULT_MARKETPLACE_URL,
    apiUrl: cleanHttpUrl(input.apiUrl) ?? DEFAULT_MARKETPLACE_API_URL,
    allowThirdParty: input.allowThirdParty ?? true,
    ...(origins.length ? { allowedApiOrigins: origins } : {}),
    navigationCustomization: {
      enabled: nav.enabled ?? true,
      storage: storageMode(nav.storage),
      ...(apiUrl ? { apiUrl } : {}),
    },
  };
}

export function marketplaceOrigin(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
