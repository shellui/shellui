import { GROUP_KEY_PREFIX, isReservedAppPath } from '@shellui/sdk';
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

/** Entries the person cannot move: locked items and sections pinned to the end of the sidebar. */
export function isFixedEntry(entry: NavigationEntry): boolean {
  return isGroup(entry) ? entry.position === 'end' : entry.locked === true;
}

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

/** The key of a section of the shell config, from its title. Stable while the title stays. */
export function groupKeyOf(group: NavigationGroup, taken: ReadonlySet<string>): string {
  const title = group.title;
  const text = typeof title === 'string' ? title : (title.en ?? Object.values(title)[0] ?? '');
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = `${GROUP_KEY_PREFIX}${slug || 'section'}`;
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}-${n}`;
  return key;
}

function rankOf(entry: NavigationEntry, order: ReadonlyMap<string, number>): number {
  const own = isGroup(entry) && entry.key ? order.get(entry.key) : undefined;
  if (own !== undefined) return own;
  const ranks = itemPaths(entry)
    .map((path) => order.get(path))
    .filter((rank): rank is number => rank !== undefined);
  if (ranks.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(...ranks);
}

/** Sort by `order`. Fixed entries ignore it and keep the place the config gave them. */
function sortEntries(entries: NavigationEntry[], order: readonly string[]): NavigationEntry[] {
  const index = new Map(order.map((path, position) => [path, position]));
  const sorted = entries
    .filter((entry) => !isFixedEntry(entry))
    .map((entry, original) => ({ entry, original, rank: rankOf(entry, index) }))
    .sort((a, b) => a.rank - b.rank || a.original - b.original)
    .map((row) => row.entry);
  entries.forEach((entry, position) => {
    if (isFixedEntry(entry)) sorted.splice(position, 0, entry);
  });
  return sorted;
}

/** The nav label of an installed app always says it is third-party, so a name cannot pass as the shell. */
export function thirdPartyLabel(name: string): { en: string; fr: string } {
  return { en: `${name} (third-party)`, fr: `${name} (tiers)` };
}

/**
 * Apply the person's sections. A listed section is the whole truth for its members, in the
 * listed order: it takes its items from wherever they are, and a config section it names gives
 * up every item it does not list (they become top-level). A removed config section is dropped
 * with its items moved to the top level. Unlisted config sections stay as the config says.
 */
function applySections(
  entries: NavigationEntry[],
  overlay: NavigationOverlay | null | undefined,
): void {
  if (!overlay?.sections?.length && !overlay?.deletedSectionIds?.length) return;
  const byPath = new Map<string, NavigationItem>();
  const fixedPaths = new Set<string>();
  const fixedKeys = new Set<string>();
  for (const entry of entries) {
    if (isGroup(entry)) {
      if (isFixedEntry(entry)) fixedKeys.add(entry.key as string);
      for (const item of entry.items) {
        byPath.set(item.path, item);
        if (isFixedEntry(entry) || item.locked) fixedPaths.add(item.path);
      }
    } else {
      byPath.set(entry.path, entry);
      if (entry.locked) fixedPaths.add(entry.path);
    }
  }
  // A crafted layout cannot touch fixed entries. A path belongs to the first section that lists it.
  const seen = new Set<string>();
  const sections = (overlay.sections ?? [])
    .filter((section) => !fixedKeys.has(section.id))
    .map((section) => ({
      ...section,
      paths: section.paths.filter((path) => {
        if (fixedPaths.has(path) || seen.has(path)) return false;
        seen.add(path);
        return true;
      }),
    }));
  const deleted = new Set((overlay.deletedSectionIds ?? []).filter((id) => !fixedKeys.has(id)));
  const listedIds = new Set(sections.map((section) => section.id));
  const result: NavigationEntry[] = [];
  for (const entry of entries) {
    if (isFixedEntry(entry)) continue;
    if (!isGroup(entry)) {
      if (!seen.has(entry.path)) result.push(entry);
      continue;
    }
    const leftovers = entry.items.filter((item) => !seen.has(item.path));
    // A listed or removed section gives up its items to the top level.
    if (listedIds.has(entry.key as string) || deleted.has(entry.key as string)) {
      result.push(...leftovers);
    } else if (leftovers.length > 0) {
      result.push({ ...entry, items: leftovers });
    }
  }
  for (const section of sections) {
    // A group:* id that matches no config section is shown as a section of its own, so its items
    // never vanish.
    const source = entries.find((entry) => isGroup(entry) && entry.key === section.id);
    result.push({
      ...(source as NavigationGroup | undefined),
      key: section.id,
      title: section.title,
      items: section.paths.flatMap((path) => byPath.get(path) ?? []),
    });
  }
  // Fixed entries keep the place the config gave them.
  entries.forEach((entry, position) => {
    if (isFixedEntry(entry)) result.splice(position, 0, entry);
  });
  entries.splice(0, entries.length, ...result);
}

export function installedAppNavigationItem(
  app: InstalledAppRecord,
  title?: string,
): NavigationItem {
  const icon = app.icon && !isUnsafeNavIconSrc(app.icon) ? app.icon : undefined;
  return {
    // A custom title keeps the third-party mark, so a title cannot pass an app off as the shell.
    label: thirdPartyLabel(title ?? app.name),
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
  const titles = overlay?.titles ?? {};
  const staticPaths = new Set<string>();
  const groupKeys = new Set<string>();

  const decorate = (item: NavigationItem): NavigationItem => {
    const shown = applyHidden(item, hidden);
    const title = titles[item.path];
    return title && !item.locked ? { ...shown, label: title } : shown;
  };

  const entries: NavigationEntry[] = base.map((entry) => {
    if (isGroup(entry)) {
      const key = groupKeyOf(entry, groupKeys);
      groupKeys.add(key);
      const items = entry.items.map((item) => {
        staticPaths.add(item.path);
        return decorate(item);
      });
      return { ...entry, key, items };
    }
    staticPaths.add(entry.path);
    return decorate(entry);
  });

  if (marketplaceItem && !staticPaths.has(marketplaceItem.path)) {
    // Bottom section, right before Settings (or last when there is no Settings item).
    const settings = entries.findIndex((entry) => !isGroup(entry) && entry.path === 'settings');
    const item = { ...marketplaceItem, locked: true };
    if (settings === -1) entries.push(item);
    else entries.splice(settings, 0, item);
    staticPaths.add(marketplaceItem.path);
  }

  // New installs land in the `Applications` group when the config has one.
  const applications = entries.find(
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
    const item = installedAppNavigationItem(app, titles[app.path]);
    const entry = shown ? item : { ...item, hidden: true };
    if (applications) applications.items.push(entry);
    else entries.push(entry);
    staticPaths.add(app.path);
  }

  applySections(entries, overlay);

  const order = overlay?.order ?? [];
  const withGroupOrder = entries.map((entry) =>
    isGroup(entry)
      ? { ...entry, items: sortEntries(entry.items, order) as NavigationItem[] }
      : entry,
  );
  return sortEntries(withGroupOrder, order);
}
