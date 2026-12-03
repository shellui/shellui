import { describe, expect, it } from 'vitest';
import type { NavigationGroup, NavigationItem } from '../config/types';
import {
  createMarketplaceNavigationItem,
  mergeNavigationOverlay,
  type NavigationEntry,
} from './mergeNavigation';
import { layoutFromNavigation, layoutToFields, moveItem, addSection } from './navigationLayout';
import { emptyNavigationOverlay, type InstalledAppRecord, type NavigationOverlay } from './overlay';

const item = (path: string, extra: Partial<NavigationItem> = {}): NavigationItem => ({
  label: path,
  path,
  url: `https://app.example/${path}`,
  ...extra,
});
const group = (title: string, paths: string[], extra: Partial<NavigationGroup> = {}) => ({
  title,
  items: paths.map((path) => item(path)),
  ...extra,
});

const NAV: NavigationEntry[] = [
  item('home', { locked: true }),
  group('Main', ['a', 'b']),
  group('Tools', ['x']),
  group('Footer', ['docs'], { position: 'end' }),
];
const MARKET = createMarketplaceNavigationItem('https://marketplace.example');

const overlay = (extra: Partial<NavigationOverlay>): NavigationOverlay => ({
  ...emptyNavigationOverlay('2026-01-01T00:00:00.000Z'),
  ...extra,
});
const merge = (extra: Partial<NavigationOverlay>) =>
  mergeNavigationOverlay(NAV, overlay(extra), MARKET);
const pathsOf = (entries: NavigationEntry[]) =>
  entries.flatMap((entry) => ('items' in entry ? entry.items.map((i) => i.path) : [entry.path]));
const find = (entries: NavigationEntry[], key: string) =>
  entries.find((entry) => 'key' in entry && entry.key === key) as NavigationGroup | undefined;

describe('a saved group section that matches no config section', () => {
  it('keeps its items visible, as a section of its own', () => {
    const merged = merge({
      sections: [{ id: 'group:renamed', title: 'Mine', paths: ['a', 'b'] }],
    });
    const mine = find(merged, 'group:renamed');
    expect(mine?.title).toBe('Mine');
    expect(mine?.items.map((i) => i.path)).toEqual(['a', 'b']);
    expect(pathsOf(merged).filter((path) => path === 'a')).toHaveLength(1);
    expect(find(merged, 'group:main')).toBeUndefined();
  });
});

describe('writing only what the person changed', () => {
  const baseline = () => layoutFromNavigation(mergeNavigationOverlay(NAV, null, MARKET));
  const current = (extra: Partial<NavigationOverlay> = {}) =>
    layoutFromNavigation(mergeNavigationOverlay(NAV, overlay(extra), MARKET));

  it('writes no section for an untouched layout', () => {
    expect(layoutToFields(current(), baseline()).sections).toEqual([]);
  });

  it('writes the sections an edit changed or created, and not the others', () => {
    const moved = moveItem(current(), 'a', { section: 'group:tools', index: 0 });
    const ids = layoutToFields(moved, baseline()).sections.map((s) => s.id);
    expect(ids.sort()).toEqual(['group:main', 'group:tools']);
    const created = addSection(current(), 'work', 'Work');
    expect(layoutToFields(created, baseline()).sections.map((s) => s.id)).toEqual(['custom:work']);
  });

  it('lets a later config change reach a section the person never touched', () => {
    const edited = layoutToFields(addSection(current(), 'work', 'Work'), baseline());
    const grown: NavigationEntry[] = [
      item('home', { locked: true }),
      group('Main', ['a', 'b']),
      group('Tools', ['x', 'y']),
    ];
    const merged = mergeNavigationOverlay(grown, overlay(edited), MARKET);
    expect(find(merged, 'group:tools')?.items.map((i) => i.path)).toEqual(['x', 'y']);
  });
});

describe('a path belongs to at most one section', () => {
  it('shows it once, in the first section that lists it', () => {
    const merged = merge({
      sections: [
        { id: 'custom:one', title: 'One', paths: ['a'] },
        { id: 'custom:two', title: 'Two', paths: ['a', 'b'] },
      ],
    });
    expect(pathsOf(merged).filter((path) => path === 'a')).toHaveLength(1);
    expect(find(merged, 'custom:one')?.items.map((i) => i.path)).toEqual(['a']);
    expect(find(merged, 'custom:two')?.items.map((i) => i.path)).toEqual(['b']);
  });

  it('is written once by the editor, even from a layout that lists it twice', () => {
    const bad = {
      blocks: [
        { kind: 'section' as const, key: 'custom:one', title: 'One', items: ['a'] },
        { kind: 'section' as const, key: 'custom:two', title: 'Two', items: ['a', 'b'] },
      ],
      titles: {},
      deleted: [],
    };
    const paths = layoutToFields(bad).sections.flatMap((section) => section.paths);
    expect(paths).toEqual(['a', 'b']);
  });
});

describe('a crafted layout cannot move fixed entries', () => {
  const crafted = () =>
    merge({
      order: ['marketplace', 'group:footer', 'home', 'a'],
      sections: [
        { id: 'custom:x', title: 'X', paths: ['home', 'docs', 'marketplace', 'a'] },
        { id: 'group:footer', title: 'Pwned', paths: [] },
      ],
      deletedSectionIds: ['group:footer'],
    });

  it('keeps locked items out of sections', () => {
    const merged = crafted();
    expect(find(merged, 'custom:x')?.items.map((i) => i.path)).toEqual(['a']);
    for (const path of ['home', 'marketplace']) {
      expect(merged.some((entry) => 'path' in entry && entry.path === path)).toBe(true);
    }
  });

  it('leaves the end section as the config gave it', () => {
    const footer = find(crafted(), 'group:footer');
    expect(footer?.title).toBe('Footer');
    expect(footer?.position).toBe('end');
    expect(footer?.items.map((i) => i.path)).toEqual(['docs']);
  });

  it('ignores `order` for locked items', () => {
    const merged = crafted();
    const plain = merge({});
    const place = (entries: NavigationEntry[], path: string) =>
      entries.findIndex((entry) => 'path' in entry && entry.path === path);
    expect(place(merged, 'home')).toBe(place(plain, 'home'));
  });
});

describe('a locked item inside a normal config group', () => {
  const nav: NavigationEntry[] = [
    { title: 'Main', items: [item('a'), item('lock', { locked: true }), item('b')] },
    group('Footer', ['docs'], { position: 'end' }),
  ];
  const mergeNav = (extra: Partial<NavigationOverlay>) =>
    mergeNavigationOverlay(nav, overlay(extra), MARKET);

  it('stays in the group when that group is listed with a subset of its items', () => {
    const merged = mergeNav({
      sections: [{ id: 'group:main', title: 'Main', paths: ['a'] }],
    });
    const main = find(merged, 'group:main');
    expect(main?.items.map((i) => i.path)).toEqual(['a', 'lock']);
    expect(merged.some((entry) => 'path' in entry && entry.path === 'lock')).toBe(false);
  });

  it('stays in a remnant of the group when that group is deleted', () => {
    const merged = mergeNav({ deletedSectionIds: ['group:main'] });
    const main = find(merged, 'group:main');
    expect(main?.items.map((i) => i.path)).toEqual(['lock']);
    expect(merged.some((entry) => 'path' in entry && entry.path === 'lock')).toBe(false);
    expect(merged.some((entry) => 'path' in entry && entry.path === 'a')).toBe(true);
  });
});

describe('custom sections stay above the bottom of the sidebar', () => {
  it('keeps the end group and the Marketplace item after a new custom section', () => {
    const merged = merge({
      sections: [{ id: 'custom:work', title: 'Work', paths: ['a'] }],
    });
    const keys = merged.map((entry) =>
      'key' in entry ? entry.key : 'path' in entry ? entry.path : '',
    );
    expect(keys.indexOf('custom:work')).toBeGreaterThan(-1);
    expect(keys.indexOf('custom:work')).toBeLessThan(keys.indexOf('group:footer'));
    expect(keys.indexOf('group:footer')).toBeLessThan(keys.indexOf('marketplace'));
    expect(keys[keys.length - 2]).toBe('group:footer');
    expect(keys[keys.length - 1]).toBe('marketplace');
  });

  it('keeps a trailing Marketplace item last when there is no end group', () => {
    const nav: NavigationEntry[] = [item('home'), group('Main', ['a', 'b'])];
    const merged = mergeNavigationOverlay(
      nav,
      overlay({ sections: [{ id: 'custom:work', title: 'Work', paths: ['a'] }] }),
      MARKET,
    );
    const keys = merged.map((entry) =>
      'key' in entry ? entry.key : 'path' in entry ? entry.path : '',
    );
    expect(keys.indexOf('custom:work')).toBeLessThan(keys.indexOf('marketplace'));
    expect(keys[keys.length - 1]).toBe('marketplace');
  });
});

describe('an installed app after the end group', () => {
  const installed: InstalledAppRecord = {
    id: 'notes',
    name: 'Notes',
    origin: 'https://notes.example',
    url: 'https://notes.example/app/',
    path: 'app/notes',
    thirdParty: true as const,
    capabilities: ['theme', 'locale'] as InstalledAppRecord['capabilities'],
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const withApp = (extra: Partial<NavigationOverlay> = {}) =>
    merge({ installedApps: [installed], ...extra });
  const keysOf = (entries: NavigationEntry[]) =>
    entries.map((entry) => ('key' in entry ? entry.key : 'path' in entry ? entry.path : ''));

  it('stays sortable and can sit above the end group', () => {
    const merged = withApp({ order: ['app/notes', 'group:main'] });
    const keys = keysOf(merged);
    expect(keys.indexOf('app/notes')).toBeLessThan(keys.indexOf('group:main'));
    expect(keys.indexOf('group:main')).toBeLessThan(keys.indexOf('group:footer'));
    expect(keys.indexOf('group:footer')).toBeLessThan(keys.indexOf('marketplace'));
    expect(keys[keys.length - 2]).toBe('group:footer');
    expect(keys[keys.length - 1]).toBe('marketplace');
  });

  it('can join a section, while the end group and Marketplace keep their place', () => {
    const merged = withApp({
      sections: [{ id: 'custom:work', title: 'Work', paths: ['app/notes'] }],
    });
    expect(find(merged, 'custom:work')?.items.map((i) => i.path)).toEqual(['app/notes']);
    const keys = keysOf(merged);
    expect(keys.indexOf('custom:work')).toBeLessThan(keys.indexOf('group:footer'));
    expect(keys.indexOf('group:footer')).toBeLessThan(keys.indexOf('marketplace'));
    expect(keys[keys.length - 2]).toBe('group:footer');
    expect(keys[keys.length - 1]).toBe('marketplace');
  });
});
