/**
 * The navigation overlay contract shared by the shell and identity-service.
 *
 * `packages/sdk/schemas/navigation-overlay.v1.json` is the same file as
 * `apps/authapi/schemas/navigation-overlay.v1.json` in identity-service, and a contract test
 * in each repo validates the same example against its own validator. One validator here serves
 * runtime installs, layouts read from localStorage, and layouts read from identity.
 */

import {
  APP_CAPABILITIES,
  GRANTABLE_EXTRA_CAPABILITIES,
  type AppCapability,
} from './capabilities.js';
import { isValidAppId } from '../auth/appToken.js';

export const NAVIGATION_OVERLAY_VERSION = 1 as const;

export const OVERLAY_LIMITS = {
  maxApps: 100,
  maxOrder: 200,
  maxHiddenPaths: 200,
  maxPinnedPaths: 100,
  maxTitles: 100,
  maxTitleLength: 40,
  maxSections: 12,
  maxSectionTitleLength: 32,
  maxSectionPaths: 100,
  maxDeletedSections: 50,
  maxIdLength: 64,
  maxNameLength: 120,
  maxUrlLength: 2048,
  maxPathLength: 200,
  maxTimestampLength: 40,
  /** Serialized overlay size. identity-service answers 413 above this. */
  maxBytes: 64 * 1024,
} as const;

/** Capabilities a stored third-party app may carry. Never `auth`. */
export const THIRD_PARTY_CAPABILITIES: readonly AppCapability[] = [
  'theme',
  'locale',
  ...GRANTABLE_EXTRA_CAPABILITIES,
];

/**
 * Every installed app lives under this first path segment (`app/docs`), so it can never take a
 * route of the shell or of its config.
 */
export const INSTALLED_APP_SEGMENT = 'app';

/**
 * First path segments the shell keeps for itself, compared case-insensitively. Config navigation
 * and `shellui add` never take them. `app` holds installed apps. Identity-service checks the
 * first segment of an installed path against its own list, which must not hold `app`.
 */
export const RESERVED_PATH_SEGMENTS: readonly string[] = [
  'admin',
  INSTALLED_APP_SEGMENT,
  '__settings',
  'legal',
  'files',
  'login',
  'marketplace',
  'settings',
];

export interface InstalledAppRecordShape {
  id: string;
  name: string;
  origin: string;
  url: string;
  path: string;
  icon?: string;
  /** Catalog slug. The app's tokens carry `aud: app:<appId>`. */
  appId?: string;
  thirdParty: true;
  capabilities: AppCapability[];
  installedAt: string;
  updatedAt: string;
}

/**
 * Section ids. A section of the shell config is `group:<slug>` (slug of its English title). A
 * section the person creates is `custom:<id>`. Ids may also appear in `order`, next to item paths.
 */
export const GROUP_KEY_PREFIX = 'group:';
export const CUSTOM_KEY_PREFIX = 'custom:';

/**
 * A section the person arranged. It is the whole truth for its members: items are the listed
 * `paths` in that order. A config section with no entry keeps what the config says.
 */
export interface OverlaySectionShape {
  id: string;
  title: string;
  paths: string[];
}

type PathKeyedOverlay = Pick<
  NavigationOverlayShape,
  'order' | 'hiddenPaths' | 'pinnedPaths' | 'titles' | 'sections'
>;

export interface NavigationOverlayShape<App = InstalledAppRecordShape> {
  version: 1;
  installedApps: App[];
  order: string[];
  hiddenPaths: string[];
  /**
   * Installed apps shown in the sidebar. Missing means every installed app is shown, which is
   * how a layout saved before pins existed reads. Company apps are shown unless hidden.
   */
  pinnedPaths?: string[];
  /** Custom item titles by path. Absent when none. */
  titles?: Record<string, string>;
  /** Sections the person arranged or created. Absent when none. */
  sections?: OverlaySectionShape[];
  /** Config sections the person removed. Their items move out of any section. */
  deletedSectionIds?: string[];
  updatedAt: string;
}

export interface OverlayValidationContext {
  /** Fallback for a missing `installedAt` or `updatedAt` when sanitizing a stored layout. */
  now: string;
  /** `window.location.origin`. No app may share it. */
  shellOrigin?: string | null;
  /** Origins of static navigation items and the marketplace. No app may share them. */
  staticOrigins?: ReadonlySet<string>;
  /** Development builds only: accept `http://localhost`. Production builds never do. */
  allowLocalhost?: boolean;
}

export type OverlayRejection =
  | 'invalid_request'
  | 'origin_in_use'
  | 'auth_not_allowed'
  | 'localhost_not_allowed'
  | 'too_many_apps'
  | 'too_large';

export type AppValidation =
  { ok: true; app: InstalledAppRecordShape } | { ok: false; error: OverlayRejection };

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PATH_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/;
const APP_KEYS = new Set([
  'id',
  'name',
  'origin',
  'url',
  'path',
  'icon',
  'appId',
  'thirdParty',
  'capabilities',
  'installedAt',
  'updatedAt',
]);
const DOCUMENT_KEYS = new Set([
  'version',
  'installedApps',
  'order',
  'hiddenPaths',
  'pinnedPaths',
  'titles',
  'sections',
  'deletedSectionIds',
  'updatedAt',
]);
const SECTION_ID_PATTERN = /^(group|custom):[a-z0-9][a-z0-9._-]{0,62}$/;
const SECTION_KEYS = new Set(['id', 'title', 'paths']);
const KNOWN_CAPABILITIES = new Set<string>(APP_CAPABILITIES);
const STORED_CAPABILITIES = new Set<string>(THIRD_PARTY_CAPABILITIES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Lowercase, without IPv6 brackets or the one trailing dot of a fully qualified name. */
function normalizeHost(hostname: string): string {
  return hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
}

export function isLoopbackHost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/**
 * Loopback, private, link-local, and internal-only hosts. An installed app is never one of these.
 * This reads the host string only. A public name can still resolve to a loopback or private
 * address, and DNS can change later. There is no DNS lookup here.
 */
export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  if (!host) return true;
  if (isLoopbackHost(host) || host === '0.0.0.0') return true;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (host.includes(':')) {
    return (
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80') ||
      host.startsWith('::ffff:')
    );
  }
  return false;
}

/** True for `..`, `.`, backslashes, and encoded dots or slashes anywhere in a path. */
export function hasPathTraversal(value: string): boolean {
  if (value.includes('\\') || /%2e|%2f|%5c/i.test(value)) return true;
  return value.split('/').some((segment) => segment === '.' || segment === '..');
}

/** A path reduced to the segments the shell routes on, or null when it is empty or unsafe. */
export function normalizeInstalledAppPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || hasPathTraversal(raw)) return null;
  const path = raw.replace(/^\/+|\/+$/g, '');
  if (!path || path.length > OVERLAY_LIMITS.maxPathLength) return null;
  const segments = path.split('/');
  if (segments.some((segment) => segment === '')) return null;
  if (!PATH_PATTERN.test(path)) return null;
  return path;
}

/**
 * The route of an installed app: `app/<path>`. A path saved before installed apps moved under
 * `app/` (such as `docs`) is moved there.
 */
export function installedAppPath(path: string): string {
  const prefix = `${INSTALLED_APP_SEGMENT}/`;
  return path.toLowerCase().startsWith(prefix) ? path : `${prefix}${path}`;
}

/** Turn an arbitrary string (an app id, a suggested path) into a candidate path. */
export function slugifyPath(value: string): string {
  return value
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9/_-]+/g, '-')
    .replace(/-+/g, '-');
}

export function reservedSegmentSet(extra?: Iterable<string>): Set<string> {
  const segments = new Set(RESERVED_PATH_SEGMENTS.map((segment) => segment.toLowerCase()));
  for (const entry of extra ?? []) {
    const first = entry.replace(/^\/+/, '').split('/')[0]?.toLowerCase();
    if (first) segments.add(first);
  }
  return segments;
}

/** True when the first path segment is reserved, or starts with `__` (shell-internal routes). */
export function isReservedAppPath(path: string, extra?: Iterable<string>): boolean {
  const first = path.replace(/^\/+/, '').split('/')[0]?.toLowerCase() ?? '';
  if (!first || first.startsWith('__')) return true;
  return reservedSegmentSet(extra).has(first);
}

function httpsOrigin(
  value: unknown,
  allowLocalhost: boolean,
): { url: string; origin: string; localhost: boolean } | OverlayRejection {
  if (typeof value !== 'string') return 'invalid_request';
  const url = value.trim();
  if (!url || url.length > OVERLAY_LIMITS.maxUrlLength) return 'invalid_request';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'invalid_request';
  }
  if (parsed.username || parsed.password) return 'invalid_request';
  // `https://shell.example./` is a different origin to the browser. Never store one.
  if (parsed.hostname.endsWith('.')) return 'invalid_request';
  const localhost = isLoopbackHost(parsed.hostname);
  if (parsed.protocol === 'https:') {
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return allowLocalhost && localhost
        ? { url, origin: parsed.origin, localhost }
        : 'localhost_not_allowed';
    }
    return { url, origin: parsed.origin, localhost: false };
  }
  if (parsed.protocol === 'http:' && localhost) {
    return allowLocalhost
      ? { url, origin: parsed.origin, localhost: true }
      : 'localhost_not_allowed';
  }
  return 'invalid_request';
}

function timestamp(value: unknown, fallback: string): string | null {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value || value.length > OVERLAY_LIMITS.maxTimestampLength) {
    return null;
  }
  return Number.isNaN(Date.parse(value)) ? null : value;
}

/**
 * Validate one installed app record. This is the single check behind a runtime install,
 * a layout loaded from localStorage, and a layout loaded from identity.
 *
 * It rejects `auth`, any non-third-party record, the shell origin, a static origin, a traversing
 * path, and loopback or private hosts (unless `allowLocalhost`, development only). The path is
 * always under `app/`, so it never takes a route of the shell.
 */
export function validateInstalledApp(
  value: unknown,
  context: OverlayValidationContext,
  options: { strict?: boolean } = {},
): AppValidation {
  if (!isRecord(value)) return { ok: false, error: 'invalid_request' };
  // The schema has `additionalProperties: false`. A stored layout may carry stray keys, which are
  // never copied. A strict check (what identity-service does on write) refuses them.
  if (options.strict && Object.keys(value).some((key) => !APP_KEYS.has(key))) {
    return { ok: false, error: 'invalid_request' };
  }
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!ID_PATTERN.test(id)) return { ok: false, error: 'invalid_request' };
  if (!name || name.length > OVERLAY_LIMITS.maxNameLength) {
    return { ok: false, error: 'invalid_request' };
  }
  if (value.thirdParty !== true) return { ok: false, error: 'invalid_request' };

  const target = httpsOrigin(value.url, context.allowLocalhost === true);
  if (typeof target === 'string') return { ok: false, error: target };
  if (typeof value.origin === 'string' && value.origin !== target.origin) {
    return { ok: false, error: 'invalid_request' };
  }
  if (context.shellOrigin && target.origin === context.shellOrigin) {
    return { ok: false, error: 'origin_in_use' };
  }
  if (context.staticOrigins?.has(target.origin)) return { ok: false, error: 'origin_in_use' };

  const stored = normalizeInstalledAppPath(value.path);
  const path = stored && installedAppPath(stored);
  if (!path || path.length > OVERLAY_LIMITS.maxPathLength) {
    return { ok: false, error: 'invalid_request' };
  }

  if (!Array.isArray(value.capabilities) || value.capabilities.length > APP_CAPABILITIES.length) {
    return { ok: false, error: 'invalid_request' };
  }
  const capabilities = new Set<string>();
  for (const entry of value.capabilities) {
    if (entry === 'auth') return { ok: false, error: 'auth_not_allowed' };
    if (typeof entry !== 'string' || !KNOWN_CAPABILITIES.has(entry)) {
      return { ok: false, error: 'invalid_request' };
    }
    if (!STORED_CAPABILITIES.has(entry) || capabilities.has(entry)) {
      return { ok: false, error: 'invalid_request' };
    }
    capabilities.add(entry);
  }
  capabilities.add('theme');
  capabilities.add('locale');

  let icon: string | undefined;
  if (value.icon !== undefined) {
    const iconTarget = httpsOrigin(value.icon, context.allowLocalhost === true);
    if (typeof iconTarget === 'string') return { ok: false, error: 'invalid_request' };
    icon = iconTarget.url;
  }
  if (value.appId !== undefined && !isValidAppId(value.appId)) {
    return { ok: false, error: 'invalid_request' };
  }
  const appId = value.appId as string | undefined;
  const installedAt = timestamp(value.installedAt, context.now);
  const updatedAt = timestamp(value.updatedAt, context.now);
  if (!installedAt || !updatedAt) return { ok: false, error: 'invalid_request' };

  return {
    ok: true,
    app: {
      id,
      name,
      origin: target.origin,
      url: target.url,
      path,
      ...(icon ? { icon } : {}),
      ...(appId ? { appId } : {}),
      thirdParty: true,
      capabilities: APP_CAPABILITIES.filter((capability) => capabilities.has(capability)),
      installedAt,
      updatedAt,
    },
  };
}

function boundedStrings(value: unknown, limit: number): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit) return null;
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry.trim() || entry.length > OVERLAY_LIMITS.maxPathLength) {
      return null;
    }
    seen.add(entry);
  }
  return seen.size === value.length ? [...seen] : null;
}

function isTitle(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= max &&
    value === value.trim() &&
    // Control, format and line separator characters can disguise a title.
    !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(value)
  );
}

/** Custom item titles. A bad entry is dropped, or refuses the document when strict. */
function readTitles(value: unknown, strict: boolean): Record<string, string> | null {
  if (value === undefined) return {};
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > OVERLAY_LIMITS.maxTitles) return null;
  const out: Record<string, string> = {};
  for (const [path, title] of entries) {
    if (
      path &&
      path.length <= OVERLAY_LIMITS.maxPathLength &&
      isTitle(title, OVERLAY_LIMITS.maxTitleLength)
    ) {
      out[path] = title;
    } else if (strict) return null;
  }
  return out;
}

/** Sections as arranged by the person. A bad section is dropped, or refuses the document when strict. */
function readSections(value: unknown, strict: boolean): OverlaySectionShape[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > OVERLAY_LIMITS.maxSections) return null;
  const out: OverlaySectionShape[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    const paths = isRecord(entry)
      ? boundedStrings(entry.paths, OVERLAY_LIMITS.maxSectionPaths)
      : null;
    const ok =
      isRecord(entry) &&
      (!strict || Object.keys(entry).every((key) => SECTION_KEYS.has(key))) &&
      typeof entry.id === 'string' &&
      SECTION_ID_PATTERN.test(entry.id) &&
      !ids.has(entry.id) &&
      isTitle(entry.title, OVERLAY_LIMITS.maxSectionTitleLength) &&
      paths;
    if (!ok) {
      if (strict) return null;
      continue;
    }
    ids.add(entry.id as string);
    out.push({ id: entry.id as string, title: entry.title as string, paths: paths as string[] });
  }
  return out;
}

function readDeleted(value: unknown, strict: boolean): string[] | null {
  const ids = boundedStrings(value, OVERLAY_LIMITS.maxDeletedSections);
  if (!ids) return null;
  const valid = ids.filter((id) => id.startsWith(GROUP_KEY_PREFIX) && SECTION_ID_PATTERN.test(id));
  return strict && valid.length !== ids.length ? null : valid;
}

/**
 * Re-key an overlay after apps changed path: `order`, `hiddenPaths`, `pinnedPaths`, custom titles
 * and section members follow `moved` (old path to new path). A path that is already listed under
 * its new name keeps that entry. Returns the same object when nothing moves.
 */
export function renameOverlayPaths<T extends PathKeyedOverlay>(
  overlay: T,
  moved: ReadonlyMap<string, string>,
): T {
  const lists = [
    overlay.order,
    overlay.hiddenPaths,
    overlay.pinnedPaths ?? [],
    Object.keys(overlay.titles ?? {}),
    ...(overlay.sections ?? []).map((section) => section.paths),
  ];
  if (moved.size === 0 || !lists.some((paths) => paths.some((path) => moved.has(path)))) {
    return overlay;
  }
  const rename = (paths: readonly string[]) => [
    ...new Set(paths.map((path) => moved.get(path) ?? path)),
  ];
  const { titles, sections, pinnedPaths } = overlay;
  return {
    ...overlay,
    order: rename(overlay.order),
    hiddenPaths: rename(overlay.hiddenPaths),
    ...(pinnedPaths ? { pinnedPaths: rename(pinnedPaths) } : {}),
    ...(titles
      ? {
          // Titles under an old path go first, so a title already kept under the new path wins.
          titles: Object.fromEntries([
            ...Object.entries(titles)
              .filter(([path]) => moved.has(path))
              .map(([path, title]) => [moved.get(path), title]),
            ...Object.entries(titles).filter(([path]) => !moved.has(path)),
          ]),
        }
      : {}),
    ...(sections
      ? { sections: sections.map((section) => ({ ...section, paths: rename(section.paths) })) }
      : {}),
  };
}

export type OverlayValidation =
  | { ok: true; overlay: NavigationOverlayShape; dropped: number }
  | { ok: false; error: OverlayRejection };

/**
 * Validate a whole overlay document.
 *
 * `strict` refuses the document on the first bad app, which is what identity-service does.
 * Otherwise a bad app is dropped and the rest is kept, which is how a stored layout is read.
 * Both refuse a document over 100 apps or over 64 KB.
 */
export function validateNavigationOverlay(
  raw: unknown,
  context: OverlayValidationContext,
  options: { strict?: boolean } = {},
): OverlayValidation {
  const payload = isRecord(raw) && isRecord(raw.overlay) ? raw.overlay : raw;
  if (!isRecord(payload) || payload.version !== NAVIGATION_OVERLAY_VERSION) {
    return { ok: false, error: 'invalid_request' };
  }
  if (options.strict && Object.keys(payload).some((key) => !DOCUMENT_KEYS.has(key))) {
    return { ok: false, error: 'invalid_request' };
  }
  try {
    if (JSON.stringify(payload).length > OVERLAY_LIMITS.maxBytes) {
      return { ok: false, error: 'too_large' };
    }
  } catch {
    return { ok: false, error: 'invalid_request' };
  }
  const apps = payload.installedApps ?? [];
  if (!Array.isArray(apps)) return { ok: false, error: 'invalid_request' };
  if (apps.length > OVERLAY_LIMITS.maxApps) return { ok: false, error: 'too_many_apps' };

  const order = boundedStrings(payload.order, OVERLAY_LIMITS.maxOrder);
  const hiddenPaths = boundedStrings(payload.hiddenPaths, OVERLAY_LIMITS.maxHiddenPaths);
  const pinnedPaths =
    payload.pinnedPaths === undefined
      ? undefined
      : boundedStrings(payload.pinnedPaths, OVERLAY_LIMITS.maxPinnedPaths);
  if (options.strict && (!order || !hiddenPaths || pinnedPaths === null)) {
    return { ok: false, error: 'invalid_request' };
  }

  const strict = Boolean(options.strict);
  const titles = readTitles(payload.titles, strict);
  const sections = readSections(payload.sections, strict);
  const deletedSectionIds = readDeleted(payload.deletedSectionIds, strict);
  if (strict && (!titles || !sections || !deletedSectionIds)) {
    return { ok: false, error: 'invalid_request' };
  }

  const installedApps: InstalledAppRecordShape[] = [];
  const ids = new Set<string>();
  const paths = new Set<string>();
  // Paths saved before installed apps moved under `app/`, and where they live now.
  const moved = new Map<string, string>();
  let dropped = 0;
  for (const entry of apps) {
    const result = validateInstalledApp(entry, context, options);
    const duplicate = result.ok && (ids.has(result.app.id) || paths.has(result.app.path));
    if (!result.ok || duplicate) {
      if (options.strict) return { ok: false, error: result.ok ? 'invalid_request' : result.error };
      dropped += 1;
      continue;
    }
    ids.add(result.app.id);
    paths.add(result.app.path);
    installedApps.push(result.app);
    const before = normalizeInstalledAppPath((entry as { path?: unknown }).path);
    if (before && before !== result.app.path) moved.set(before, result.app.path);
  }
  const updatedAt = timestamp(payload.updatedAt, context.now) ?? context.now;
  return {
    ok: true,
    dropped,
    overlay: renameOverlayPaths(
      {
        version: NAVIGATION_OVERLAY_VERSION,
        installedApps,
        order: order ?? [],
        hiddenPaths: hiddenPaths ?? [],
        // A bad list reads as no pins at all, so nothing shows that the person did not pin.
        ...(pinnedPaths === undefined ? {} : { pinnedPaths: pinnedPaths ?? [] }),
        ...(titles && Object.keys(titles).length ? { titles } : {}),
        ...(sections?.length ? { sections } : {}),
        ...(deletedSectionIds?.length ? { deletedSectionIds } : {}),
        updatedAt,
      },
      moved,
    ),
  };
}
