import { INSTALLED_APP_SEGMENT, type OverlayValidationContext } from '@shellui/sdk';
import { isLocalhostHostname, isShellDevelopment } from '../security/urlAllowlist';
import { prepareInstall, type MarketplaceInstallRequest } from './installApp';
import { OFFICIAL_MARKETPLACE_API_ORIGINS } from './normalizeMarketplaceConfig';
import type { InstalledAppRecord } from './overlay';

/** What `GET {apiUrl}/api/library` answers for a signed-in person. */
export interface MarketplaceLibrary {
  /** Members may install apps themselves. */
  enabled: boolean;
  /** Owner or staff of the company. */
  admin: boolean;
  /** Installed by an admin for everyone in the company. */
  companyApps: InstalledAppRecord[];
}

export const EMPTY_LIBRARY: MarketplaceLibrary = { enabled: false, admin: false, companyApps: [] };

/** How long a successful library answer may stand in for a later blip. */
export const LIBRARY_CACHE_MS = 3 * 60 * 1000;

const LIBRARY_TIMEOUT_MS = 5_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** A catalog entry (`/api/apps`, `/api/library`) as the install request the shell checks. */
export function catalogInstallRequest(app: unknown): MarketplaceInstallRequest {
  if (!isRecord(app)) return {};
  const nav = isRecord(app.navigation) ? app.navigation : {};
  return {
    id: app.slug,
    name: app.name,
    url: nav.url ?? app.url,
    path: nav.path ?? app.path,
    icon: nav.icon ?? app.icon,
    appId: app.appId,
    capabilities: app.capabilities,
  };
}

/**
 * Company apps go through the same checks as an install from the directory, so they are
 * third-party records with the same capability ceiling. An entry that fails is skipped.
 */
export function companyRecords(
  apps: readonly unknown[],
  options: {
    allowThirdParty: boolean;
    validation: OverlayValidationContext;
    takenPaths: ReadonlySet<string>;
  },
): InstalledAppRecord[] {
  const taken = new Set(options.takenPaths);
  const records: InstalledAppRecord[] = [];
  for (const app of apps) {
    const prepared = prepareInstall(catalogInstallRequest(app), { ...options, takenPaths: taken });
    if (!prepared.ok || records.some((record) => record.id === prepared.record.id)) continue;
    taken.add(prepared.record.path);
    records.push(prepared.record);
  }
  return records;
}

/**
 * Where company apps lived before installed apps moved under `app/` (`crm` is now `app/crm`).
 * Their hidden state, titles, order and sections are still saved under the old path. A path a
 * static item holds is left alone: it belongs to that item.
 */
export function companyPathMoves(
  apps: readonly InstalledAppRecord[],
  staticPaths: ReadonlySet<string>,
): Map<string, string> {
  const moves = new Map<string, string>();
  const prefix = `${INSTALLED_APP_SEGMENT}/`;
  for (const { path } of apps) {
    const before = path.toLowerCase().startsWith(prefix) ? path.slice(prefix.length) : '';
    if (before && !staticPaths.has(before)) moves.set(before, path);
  }
  return moves;
}

export interface MarketplaceLibraryAnswer {
  enabled: boolean;
  admin: boolean;
  companyApps: unknown[];
}

const LIBRARY_CACHE_KEY = 'shellui.marketplace.library';

type LibraryCacheEntry = MarketplaceLibraryAnswer & { at: number };

const memoryLibraryCache = new Map<string, LibraryCacheEntry>();

function libraryCacheKey(apiUrl: string, scope: string): string {
  try {
    return `${new URL(apiUrl).origin}\n${scope}`;
  } catch {
    return `${apiUrl}\n${scope}`;
  }
}

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function readSessionCache(): Record<string, LibraryCacheEntry> {
  try {
    const parsed = JSON.parse(sessionStore()?.getItem(LIBRARY_CACHE_KEY) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, LibraryCacheEntry>;
  } catch {
    return {};
  }
}

function writeSessionCache(all: Record<string, LibraryCacheEntry>): void {
  try {
    sessionStore()?.setItem(LIBRARY_CACHE_KEY, JSON.stringify(all));
  } catch {
    // The in-memory copy still covers this page.
  }
}

function cacheFresh(entry: LibraryCacheEntry | undefined): entry is LibraryCacheEntry {
  if (!entry || typeof entry.at !== 'number') return false;
  return Date.now() - entry.at < LIBRARY_CACHE_MS;
}

/** Drop every cached library answer, in memory and in this tab's session. */
export function clearLibraryCache(): void {
  memoryLibraryCache.clear();
  try {
    sessionStore()?.removeItem(LIBRARY_CACHE_KEY);
  } catch {
    // ignore
  }
}

/** Drop the in-memory copy. A fresh session copy is still readable. */
export function clearLibraryMemoryCache(): void {
  memoryLibraryCache.clear();
}

export function readLibraryCache(apiUrl: string, scope: string): MarketplaceLibraryAnswer | null {
  const key = libraryCacheKey(apiUrl, scope);
  const cached = memoryLibraryCache.get(key);
  if (cacheFresh(cached)) {
    return { enabled: cached.enabled, admin: cached.admin, companyApps: cached.companyApps };
  }
  const stored = readSessionCache()[key];
  if (!cacheFresh(stored)) return null;
  memoryLibraryCache.set(key, stored);
  return { enabled: stored.enabled, admin: stored.admin, companyApps: stored.companyApps };
}

function writeLibraryCache(apiUrl: string, scope: string, value: MarketplaceLibraryAnswer): void {
  const key = libraryCacheKey(apiUrl, scope);
  const entry = { ...value, at: Date.now() };
  memoryLibraryCache.set(key, entry);
  const all = readSessionCache();
  all[key] = entry;
  writeSessionCache(all);
}

function clearLibraryCacheEntry(apiUrl: string, scope: string): void {
  const key = libraryCacheKey(apiUrl, scope);
  memoryLibraryCache.delete(key);
  const all = readSessionCache();
  if (!(key in all)) return;
  delete all[key];
  writeSessionCache(all);
}

/**
 * The access token may go only to an official marketplace API origin, or to an origin
 * named in `marketplace.allowedApiOrigins`. `http:` is limited to localhost in development.
 */
export function marketplaceApiAllowsAuthorization(
  apiUrl: string,
  allowedOrigins?: readonly string[] | null,
): boolean {
  let url: URL;
  try {
    url = new URL(apiUrl);
  } catch {
    return false;
  }
  if (url.protocol === 'http:') {
    if (!isShellDevelopment() || !isLocalhostHostname(url.hostname)) return false;
  } else if (url.protocol !== 'https:') {
    return false;
  }
  if ((OFFICIAL_MARKETPLACE_API_ORIGINS as readonly string[]).includes(url.origin)) return true;
  return (allowedOrigins ?? []).some((entry) => {
    try {
      return new URL(entry).origin === url.origin;
    } catch {
      return entry === url.origin;
    }
  });
}

async function call(
  token: string,
  url: string,
  allowedOrigins: readonly string[] | null | undefined,
  init: RequestInit = {},
): Promise<Response> {
  if (!marketplaceApiAllowsAuthorization(url, allowedOrigins)) {
    return new Response(null, { status: 403 });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIBRARY_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      credentials: 'omit',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

export interface FetchLibraryOptions {
  scope?: string;
  allowedOrigins?: readonly string[] | null;
}

/**
 * Read the company library.
 * `enabled` is true only when a successful answer says so.
 * `null` when the service did not answer (the caller may use a fresh cache).
 * A 403 `marketplace_disabled` is an explicit off, and it clears the cache.
 */
export async function fetchLibrary(
  apiUrl: string,
  token: string,
  options: FetchLibraryOptions = {},
): Promise<MarketplaceLibraryAnswer | null> {
  const scope = options.scope ?? '';
  if (!marketplaceApiAllowsAuthorization(apiUrl, options.allowedOrigins)) return null;
  try {
    const response = await call(token, `${apiUrl}/api/library`, options.allowedOrigins, {
      redirect: 'error',
    });
    if (response.status === 403) {
      const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
      if (body?.detail === 'marketplace_disabled') {
        clearLibraryCacheEntry(apiUrl, scope);
        return { enabled: false, admin: false, companyApps: [] };
      }
      return null;
    }
    if (!response.ok) return null;
    const body = (await response.json()) as unknown;
    if (!isRecord(body)) return null;
    const answer: MarketplaceLibraryAnswer = {
      enabled: body.enabled === true,
      admin: body.admin === true,
      companyApps: Array.isArray(body.companyApps) ? body.companyApps : [],
    };
    writeLibraryCache(apiUrl, scope, answer);
    return answer;
  } catch {
    return null;
  }
}

/**
 * Tell the service about an install before the shell saves it.
 * Any response that is not a success blocks the install, including `marketplace_disabled`.
 */
export async function reportInstall(
  apiUrl: string,
  token: string,
  slug: string,
  action: 'install' | 'uninstall',
  allowedOrigins?: readonly string[] | null,
): Promise<{ ok: true } | { ok: false; error: 'marketplace_disabled' | 'install_failed' }> {
  if (!marketplaceApiAllowsAuthorization(apiUrl, allowedOrigins)) {
    return { ok: false, error: 'marketplace_disabled' };
  }
  try {
    const response = await call(
      token,
      `${apiUrl}/api/apps/${encodeURIComponent(slug)}/${action}`,
      allowedOrigins,
      { method: 'POST', body: '{}' },
    );
    if (response.ok) return { ok: true };
    if (response.status === 403) {
      const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
      if (body?.detail === 'marketplace_disabled') {
        return { ok: false, error: 'marketplace_disabled' };
      }
    }
    return { ok: false, error: 'install_failed' };
  } catch {
    return { ok: false, error: 'install_failed' };
  }
}
