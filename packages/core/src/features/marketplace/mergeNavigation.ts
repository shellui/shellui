import { isReservedAppPath } from '@shellui/sdk';
import type { NavigationGroup, NavigationItem } from '../config/types';
import {
  MARKETPLACE_NAV_ICON,
  MARKETPLACE_NAV_LABEL,
  MARKETPLACE_NAV_PATH,
} from './normalizeMarketplaceConfig';
import type { InstalledAppRecord, NavigationOverlay } from './overlay';
import { isUnsafeNavIconSrc } from './icons';

export function createMarketplaceNavigationItem(url: string): NavigationItem {
  return {
    label: MARKETPLACE_NAV_LABEL,
    path: MARKETPLACE_NAV_PATH,
    url,
    icon: MARKETPLACE_NAV_ICON,
    position: 'end',
    locked: true,
  };
}

export type NavigationEntry = NavigationItem | NavigationGroup;

function isGroup(entry: NavigationEntry): entry is NavigationGroup {
  return 'items' in entry && Array.isArray(entry.items);
}

function cloneNavigation(navigation: readonly NavigationEntry[]): NavigationEntry[] {
  return JSON.parse(JSON.stringify(navigation)) as NavigationEntry[];
}

function itemPaths(entry: NavigationEntry): string[] {
  if (isGroup(entry)) return entry.items.map((item) => item.path);
  return [entry.path];
}

function applyHidden(item: NavigationItem, hiddenPaths: ReadonlySet<string>): NavigationItem {
  if (item.locked) {
    if (item.hidden && hiddenPaths.has(item.path)) {
      const next = { ...item };
      delete next.hidden;
      return next;
    }
    return item;
  }
  if (!hiddenPaths.has(item.path)) return item;
  return { ...item, hidden: true };
}

function rankOf(entry: NavigationEntry, order: ReadonlyMap<string, number>): number {
  const ranks = itemPaths(entry)
    .map((path) => order.get(path))
    .filter((rank): rank is number => rank !== undefined);
  if (ranks.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(...ranks);
}

function sortEntries(entries: NavigationEntry[], order: readonly string[]): NavigationEntry[] {
  const index = new Map(order.map((path, position) => [path, position]));
  return entries
    .map((entry, original) => ({ entry, original, rank: rankOf(entry, index) }))
    .sort((a, b) => a.rank - b.rank || a.original - b.original)
    .map((row) => row.entry);
}

/** The nav label of an installed app always says it is third-party, so a name cannot pass as the shell. */
export function thirdPartyLabel(name: string): { en: string; fr: string } {
  return { en: `${name} (third-party)`, fr: `${name} (tiers)` };
}

export function installedAppNavigationItem(app: InstalledAppRecord): NavigationItem {
  const icon = app.icon && !isUnsafeNavIconSrc(app.icon) ? app.icon : undefined;
  return {
    label: thirdPartyLabel(app.name),
    path: app.path,
    url: app.url,
    ...(icon ? { icon } : {}),
  };
}

/**
 * Merge build-time navigation with a runtime overlay.
 * Locked items stay visible. Installed apps never receive `safeForAuthToken`, `canUpdateSettings` or `childFrames`.
 * The marketplace route goes before Settings in the bottom section when that path is unused.
 * Installed apps show when pinned (every one, for a layout saved before pins). Company apps
 * show unless the person hid them.
 * An installed app on a reserved core path is skipped, so `/admin`, `/__settings` and the
 * other core routes always stay with the shell, whatever a stored layout says.
 */
export function mergeNavigationOverlay(
  navigation: readonly NavigationEntry[] | undefined,
  overlay: NavigationOverlay | null | undefined,
  marketplaceItem?: NavigationItem | null,
  reservedPaths?: Iterable<string>,
  companyApps?: readonly InstalledAppRecord[],
): NavigationEntry[] {
  const base = cloneNavigation(navigation ?? []);
  const hidden = new Set(overlay?.hiddenPaths ?? []);
  const staticPaths = new Set<string>();

  const withHidden = base.map((entry) => {
    if (isGroup(entry)) {
      const items = entry.items.map((item) => {
        staticPaths.add(item.path);
        return applyHidden(item, hidden);
      });
      return { ...entry, items };
    }
    staticPaths.add(entry.path);
    return applyHidden(entry, hidden);
  });

  if (marketplaceItem && !staticPaths.has(marketplaceItem.path)) {
    // Bottom section, right before Settings (or last when there is no Settings item).
    const settings = withHidden.findIndex((entry) => !isGroup(entry) && entry.path === 'settings');
    const item = { ...marketplaceItem, locked: true };
    if (settings === -1) withHidden.push(item);
    else withHidden.splice(settings, 0, item);
    staticPaths.add(marketplaceItem.path);
  }

  // New installs land in the `Applications` group when the config has one.
  const applications = withHidden.find(
    (entry): entry is NavigationGroup =>
      isGroup(entry) &&
      (typeof entry.title === 'string' ? entry.title : entry.title.en) === 'Applications',
  );
  const pinned = overlay?.pinnedPaths ? new Set(overlay.pinnedPaths) : null;
  const reserved = [...(reservedPaths ?? [])];
  const userIds = new Set((overlay?.installedApps ?? []).map((app) => app.id));
  const apps = [
    ...(overlay?.installedApps ?? []).map((app) => ({
      app,
      shown: !pinned || pinned.has(app.path),
    })),
    // Company apps are pinned unless the person unpinned them (hidden paths).
    ...(companyApps ?? [])
      .filter((app) => !userIds.has(app.id))
      .map((app) => ({ app, shown: !hidden.has(app.path) })),
  ];
  for (const { app, shown } of apps) {
    if (!app.path || staticPaths.has(app.path) || isReservedAppPath(app.path, reserved)) continue;
    // An unpinned app keeps its route (My applications opens it) but leaves the sidebar.
    const item = installedAppNavigationItem(app);
    const entry = shown ? item : { ...item, hidden: true };
    if (applications) applications.items.push(entry);
    else withHidden.push(entry);
    staticPaths.add(app.path);
  }

  const order = overlay?.order ?? [];
  const withGroupOrder = withHidden.map((entry) =>
    isGroup(entry)
      ? { ...entry, items: sortEntries(entry.items, order) as NavigationItem[] }
      : entry,
  );
  return sortEntries(withGroupOrder, order);
}
