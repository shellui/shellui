import { describe, expect, it } from 'vitest';
import type { NavigationItem } from '../config/types';
import { createMarketplaceNavigationItem, mergeNavigationOverlay } from './mergeNavigation';
import { emptyNavigationOverlay, parseNavigationOverlay, type InstalledAppRecord } from './overlay';

const context = {
  now: '2026-01-01T00:00:00.000Z',
  shellOrigin: 'https://shell.example',
};

const home: NavigationItem = {
  label: 'Home',
  path: 'home',
  url: 'https://home.example/',
  locked: true,
};

const docs: NavigationItem = {
  label: 'Docs',
  path: 'docs',
  url: 'https://docs.example/',
};

function app(partial: Partial<InstalledAppRecord> = {}): InstalledAppRecord {
  return {
    id: 'notes',
    name: 'Notes',
    origin: 'https://notes.example',
    url: 'https://notes.example/app/',
    path: 'app/notes',
    thirdParty: true,
    capabilities: ['theme', 'locale'],
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

describe('mergeNavigationOverlay', () => {
  it('adds the marketplace route and installed apps, and keeps locked items visible', () => {
    const overlay = {
      ...emptyNavigationOverlay('2026-01-02T00:00:00.000Z'),
      installedApps: [app()],
      order: ['app/notes', 'home', 'docs', 'marketplace'],
      hiddenPaths: ['home', 'docs'],
    };
    const merged = mergeNavigationOverlay(
      [docs, home],
      overlay,
      createMarketplaceNavigationItem('https://marketplace.shellui.com'),
    );
    const paths = merged.map((entry) => ('path' in entry ? entry.path : ''));
    // Locked items ignore `order` and keep the place the config gave them.
    expect(paths).toEqual(['app/notes', 'home', 'marketplace', 'docs']);
    const homeItem = merged.find(
      (entry) => 'path' in entry && entry.path === 'home',
    ) as NavigationItem;
    const docsItem = merged.find(
      (entry) => 'path' in entry && entry.path === 'docs',
    ) as NavigationItem;
    const notesItem = merged.find(
      (entry) => 'path' in entry && entry.path === 'app/notes',
    ) as NavigationItem;
    expect(homeItem.hidden).toBeUndefined();
    expect(homeItem.locked).toBe(true);
    expect(docsItem.hidden).toBe(true);
    expect(notesItem.safeForAuthToken).toBeUndefined();
    expect(notesItem.childFrames).toBeUndefined();
    expect(notesItem.url).toBe('https://notes.example/app/');
    expect(notesItem.label).toEqual({ en: 'Notes (third-party)', fr: 'Notes (tiers)' });
  });

  it('drops inline SVG icons from installed apps', () => {
    const overlay = {
      ...emptyNavigationOverlay(),
      installedApps: [app({ icon: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' })],
    };
    const merged = mergeNavigationOverlay([], overlay, null);
    const notes = merged[0] as NavigationItem;
    expect(notes.icon).toBeUndefined();
  });
});

describe('mergeNavigationOverlay: Marketplace item, pins and company apps', () => {
  const settings: NavigationItem = {
    label: 'Settings',
    path: 'settings',
    url: '/__settings',
    position: 'end',
  };
  const marketplace = createMarketplaceNavigationItem('https://marketplace.shellui.com');
  const pathsOf = (entries: ReturnType<typeof mergeNavigationOverlay>) =>
    entries.map((entry) => ('path' in entry ? entry.path : `group:${String(entry.title)}`));

  it('labels the item Marketplace with the store icon, in the bottom section before Settings', () => {
    expect(marketplace).toMatchObject({
      label: { en: 'Marketplace', fr: 'Marketplace' },
      icon: '/icons/store.svg',
      position: 'end',
      locked: true,
    });
    expect(pathsOf(mergeNavigationOverlay([home, settings, docs], null, marketplace))).toEqual([
      'home',
      'marketplace',
      'settings',
      'docs',
    ]);
    expect(pathsOf(mergeNavigationOverlay([home], null, marketplace))).toEqual([
      'home',
      'marketplace',
    ]);
  });

  it('hides an unpinned app but keeps its route, and adds new apps to the Applications group', () => {
    const group = { title: 'Applications', items: [docs] };
    const overlay = {
      ...emptyNavigationOverlay(),
      installedApps: [app(), app({ id: 'todo', path: 'app/todo', name: 'Todo' })],
      pinnedPaths: ['app/todo'],
    };
    const merged = mergeNavigationOverlay([home, group], overlay, null);
    const apps = (merged[1] as { items: NavigationItem[] }).items;
    expect(apps.map((item) => [item.path, item.hidden === true])).toEqual([
      ['docs', false],
      ['app/notes', true],
      ['app/todo', false],
    ]);
  });

  it('shows company apps unless hidden, and never twice', () => {
    const company = [app({ id: 'crm', path: 'app/crm', name: 'CRM' }), app()];
    const overlay = {
      ...emptyNavigationOverlay(),
      installedApps: [app()],
      hiddenPaths: ['app/crm'],
    };
    const merged = mergeNavigationOverlay([home], overlay, null, company);
    expect(pathsOf(merged)).toEqual(['home', 'app/notes', 'app/crm']);
    expect((merged[2] as NavigationItem).hidden).toBe(true);
    expect((merged[2] as NavigationItem).label).toEqual({
      en: 'CRM (third-party)',
      fr: 'CRM (tiers)',
    });
  });
});

describe('parseNavigationOverlay', () => {
  const doc = (installedApps: unknown[]) => ({
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    order: [],
    hiddenPaths: [],
    installedApps,
  });

  it('drops a stored app that asks for auth instead of silently trimming it', () => {
    const parsed = parseNavigationOverlay(
      doc([{ ...app(), capabilities: ['theme', 'locale', 'auth'] }, app({ id: 'ok', path: 'ok' })]),
      context,
    );
    expect(parsed?.installedApps.map((entry) => entry.id)).toEqual(['ok']);
  });

  it('never carries unknown fields such as safeForAuthToken or childFrames', () => {
    const parsed = parseNavigationOverlay(
      doc([
        { ...app(), safeForAuthToken: true, childFrames: { origins: ['https://evil.example'] } },
      ]),
      context,
    );
    expect(parsed?.installedApps[0]).not.toHaveProperty('safeForAuthToken');
    expect(parsed?.installedApps[0]).not.toHaveProperty('childFrames');
  });

  it('rejects a non-https remote app url, a first-party record, and the shell origin', () => {
    const parsed = parseNavigationOverlay(
      doc([
        app({ url: 'http://notes.example/app', origin: 'http://notes.example' }),
        { ...app({ id: 'first', path: 'first' }), thirdParty: false },
        app({
          id: 'self',
          path: 'self',
          url: 'https://shell.example/x',
          origin: 'https://shell.example',
        }),
      ]),
      context,
    );
    expect(parsed?.installedApps).toEqual([]);
  });

  it('refuses a layout over 100 apps', () => {
    const many = Array.from({ length: 101 }, (_, n) =>
      app({
        id: `app-${n}`,
        path: `app-${n}`,
        url: `https://a${n}.example/`,
        origin: `https://a${n}.example`,
      }),
    );
    expect(parseNavigationOverlay(doc(many), context)).toBeNull();
  });
});
