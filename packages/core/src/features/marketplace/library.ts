import type { InstalledAppRecord } from './overlay';
import { prepareInstall, type MarketplaceInstallRequest } from './installApp';
import { INSTALLED_APP_SEGMENT, type OverlayValidationContext } from '@shellui/sdk';

/** What `GET {apiUrl}/api/library` answers for a signed-in person. */
export interface MarketplaceLibrary {
  /** Members may install apps themselves. */
  enabled: boolean;
  /** Owner or staff of the company. */
  admin: boolean;
  /** Installed by an admin for everyone in the company. */
  companyApps: InstalledAppRecord[];
}

export const EMPTY_LIBRARY: MarketplaceLibrary = { enabled: true, admin: false, companyApps: [] };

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

async function call(url: string, token: string, init: RequestInit = {}): Promise<Response> {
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

/** Read the company library. `null` when the service did not answer. */
export async function fetchLibrary(
  apiUrl: string,
  token: string,
): Promise<{ enabled: boolean; admin: boolean; companyApps: unknown[] } | null> {
  try {
    const response = await call(`${apiUrl}/api/library`, token);
    if (!response.ok) return null;
    const body = (await response.json()) as unknown;
    if (!isRecord(body)) return null;
    return {
      enabled: body.enabled !== false,
      admin: body.admin === true,
      companyApps: Array.isArray(body.companyApps) ? body.companyApps : [],
    };
  } catch {
    return null;
  }
}

/**
 * Tell the service about an install before the shell saves it. The service refuses with
 * `marketplace_disabled` when the company turned member installs off. Any other failure
 * does not block the install: the count is best-effort.
 */
export async function reportInstall(
  apiUrl: string,
  token: string,
  slug: string,
  action: 'install' | 'uninstall',
): Promise<{ ok: true } | { ok: false; error: 'marketplace_disabled' }> {
  try {
    const response = await call(`${apiUrl}/api/apps/${encodeURIComponent(slug)}/${action}`, token, {
      method: 'POST',
      body: '{}',
    });
    if (response.status === 403) {
      const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
      if (body?.detail === 'marketplace_disabled')
        return { ok: false, error: 'marketplace_disabled' };
    }
  } catch {
    // Counting is best-effort.
  }
  return { ok: true };
}
