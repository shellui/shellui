import fs from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import example from '../../schemas/shell-navigation-overlay.v1.example.json';
import schema from '../../schemas/navigation-overlay.v1.json';
import {
  OVERLAY_LIMITS,
  RESERVED_PATH_SEGMENTS,
  THIRD_PARTY_CAPABILITIES,
  hasPathTraversal,
  isPrivateOrLoopbackHost,
  isReservedAppPath,
  renameOverlayPaths,
  validateInstalledApp,
  validateNavigationOverlay,
} from './overlayContract.js';
import { APP_ID_MAX_LENGTH, APP_ID_PATTERN } from '../auth/appToken.js';

const context = { now: '2026-01-01T00:00:00.000Z', shellOrigin: 'https://shell.example' };

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * The same schema and example live in identity-service (`apps/authapi/schemas/`). Its own
 * contract test validates the example with its validator. This one does the same with the
 * shell validator, so both ends accept and refuse the same documents.
 */
describe('navigation overlay contract (shared with identity-service)', () => {
  const app = schema.$defs.installedApp;

  it('accepts the shared shell example, strictly and unchanged', () => {
    const result = validateNavigationOverlay(example, context, { strict: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.dropped).toBe(0);
    expect(result.overlay.installedApps[0]).toEqual(example.installedApps[0]);
    expect(result.overlay.order).toEqual(example.order);
    expect(result.overlay.hiddenPaths).toEqual(example.hiddenPaths);
    expect(result.overlay.titles).toEqual(example.titles);
    expect(result.overlay.sections).toEqual(example.sections);
    expect(result.overlay.deletedSectionIds).toEqual(example.deletedSectionIds);
  });

  it('matches the schema limits for titles, sections and deleted sections', () => {
    expect(schema.properties.titles.maxProperties).toBe(OVERLAY_LIMITS.maxTitles);
    expect(schema.properties.titles.additionalProperties.maxLength).toBe(
      OVERLAY_LIMITS.maxTitleLength,
    );
    expect(schema.properties.sections.maxItems).toBe(OVERLAY_LIMITS.maxSections);
    expect(schema.$defs.section.properties.title.maxLength).toBe(
      OVERLAY_LIMITS.maxSectionTitleLength,
    );
    expect(schema.$defs.section.properties.paths.maxItems).toBe(OVERLAY_LIMITS.maxSectionPaths);
    expect(schema.properties.deletedSectionIds.maxItems).toBe(OVERLAY_LIMITS.maxDeletedSections);
  });

  it('refuses bad titles, sections and deleted sections when strict, and drops them otherwise', () => {
    const section = { id: 'custom:x', title: 'X', paths: [] };
    const bad: Record<string, unknown>[] = [
      { titles: { notes: 'x'.repeat(41) } },
      { titles: { notes: ' padded ' } },
      { titles: { notes: 'a\u202eb' } },
      { sections: [{ ...section, title: 'x'.repeat(33) }] },
      { sections: [{ ...section, id: 'work' }] },
      { sections: [{ ...section, extra: 1 }] },
      { sections: [section, section] },
      { sections: Array.from({ length: 13 }, (_, i) => ({ ...section, id: `custom:s${i}` })) },
      { deletedSectionIds: ['custom:x'] },
    ];
    for (const patch of bad) {
      const doc = { ...clone(example), ...patch };
      expect(validateNavigationOverlay(doc, context, { strict: true }).ok).toBe(false);
    }
    const lenient = validateNavigationOverlay(
      { ...clone(example), titles: { notes: 'x'.repeat(41), other: 'Ok' }, sections: [section, 7] },
      context,
    );
    expect(lenient.ok && lenient.overlay.titles).toEqual({ other: 'Ok' });
    expect(lenient.ok && lenient.overlay.sections).toEqual([section]);
  });

  it('omits the optional fields when a document has none', () => {
    const plain = { ...clone(example) } as Record<string, unknown>;
    delete plain.titles;
    delete plain.sections;
    delete plain.deletedSectionIds;
    const result = validateNavigationOverlay(plain, context, { strict: true });
    expect(result.ok && Object.keys(result.overlay)).not.toContain('titles');
  });

  it('keeps pinnedPaths only when the document has them', () => {
    const legacy = validateNavigationOverlay(example, context, { strict: true });
    expect(legacy.ok && 'pinnedPaths' in legacy.overlay).toBe(false);
    const pinned = validateNavigationOverlay(
      { ...clone(example), pinnedPaths: ['app/notes'] },
      context,
      {
        strict: true,
      },
    );
    expect(pinned.ok && pinned.overlay.pinnedPaths).toEqual(['app/notes']);
    const bad = { ...clone(example), pinnedPaths: ['a', 'a'] };
    expect(validateNavigationOverlay(bad, context, { strict: true }).ok).toBe(false);
    const lenient = validateNavigationOverlay(bad, context);
    expect(lenient.ok && lenient.overlay.pinnedPaths).toEqual([]);
  });

  it('matches the schema constants', () => {
    expect(schema.properties.installedApps.maxItems).toBe(OVERLAY_LIMITS.maxApps);
    expect(schema.properties.order.maxItems).toBe(OVERLAY_LIMITS.maxOrder);
    expect(schema.properties.hiddenPaths.maxItems).toBe(OVERLAY_LIMITS.maxHiddenPaths);
    expect(schema.properties.pinnedPaths.maxItems).toBe(OVERLAY_LIMITS.maxPinnedPaths);
    expect(app.properties.id.maxLength).toBe(OVERLAY_LIMITS.maxIdLength);
    expect(app.properties.name.maxLength).toBe(OVERLAY_LIMITS.maxNameLength);
    expect(app.properties.url.maxLength).toBe(OVERLAY_LIMITS.maxUrlLength);
    expect(app.properties.path.maxLength).toBe(OVERLAY_LIMITS.maxPathLength);
    expect(app.properties.thirdParty).toEqual({ const: true });
    expect(app.additionalProperties).toBe(false);
    expect([...app.properties.capabilities.items.enum].sort()).toEqual(
      [...THIRD_PARTY_CAPABILITIES].sort(),
    );
    expect(app.properties.capabilities.items.enum).not.toContain('auth');
    for (const segment of RESERVED_PATH_SEGMENTS) {
      expect(app.properties.path.description).toContain(segment);
    }
    expect(app.required).toEqual(
      expect.arrayContaining(['id', 'name', 'origin', 'url', 'path', 'thirdParty', 'capabilities']),
    );
  });

  it('refuses what identity-service refuses', () => {
    const base = example.installedApps[0];
    const strict = (value: unknown) =>
      validateNavigationOverlay({ ...clone(example), installedApps: [value] }, context, {
        strict: true,
      });
    expect(strict({ ...base, capabilities: ['theme', 'auth'] })).toMatchObject({
      ok: false,
      error: 'auth_not_allowed',
    });
    expect(strict({ ...base, thirdParty: false }).ok).toBe(false);
    expect(strict({ ...base, firstParty: true }).ok).toBe(false);
    expect(strict({ ...base, safeForAuthToken: true }).ok).toBe(false);
    expect(
      validateNavigationOverlay({ ...clone(example), extra: 1 }, context, { strict: true }).ok,
    ).toBe(false);
    // Read leniently, a stray key is ignored and never copied.
    const lenient = validateInstalledApp({ ...base, firstParty: true }, context);
    expect(lenient.ok && 'firstParty' in lenient.app).toBe(false);
    expect(
      strict({ ...base, url: 'http://notes.example.com/app', origin: 'http://notes.example.com' })
        .ok,
    ).toBe(false);
    expect(strict({ ...base, url: 'https://127.0.0.1/app', origin: 'https://127.0.0.1' }).ok).toBe(
      false,
    );
    expect(
      strict({ ...base, url: 'https://shell.example/app', origin: 'https://shell.example' }),
    ).toMatchObject({
      ok: false,
      error: 'origin_in_use',
    });
    expect(strict({ ...base, origin: 'https://other.example.com' }).ok).toBe(false);
    for (const path of ['../x', 'a/..', '/a//b', 'app/../admin']) {
      expect(strict({ ...base, path }).ok).toBe(false);
    }
  });

  it('keeps a valid appId and the app-token capability, and refuses a bad appId', () => {
    const base = example.installedApps[0];
    expect(new RegExp(app.properties.appId.pattern).source).toBe(APP_ID_PATTERN.source);
    expect(app.properties.appId.maxLength).toBe(APP_ID_MAX_LENGTH);
    const good = validateInstalledApp(
      { ...base, appId: 'acme/notes', capabilities: ['theme', 'locale', 'app-token'] },
      context,
      { strict: true },
    );
    expect(good.ok && good.app.appId).toBe('acme/notes');
    expect(good.ok && good.app.capabilities).toContain('app-token');
    const stored = validateInstalledApp(
      { ...base, appId: 'acme/notes', capabilities: ['theme', 'locale', 'app-storage'] },
      context,
      { strict: true },
    );
    expect(stored.ok && stored.app.capabilities).toContain('app-storage');
    const without = validateInstalledApp(base, context, { strict: true });
    expect(without.ok && 'appId' in without.app).toBe(false);
    for (const appId of ['Notes', 'a/b/c', '', 'a'.repeat(81), 7]) {
      expect(validateInstalledApp({ ...base, appId }, context).ok).toBe(false);
    }
  });

  it('keeps every installed app under app/, so a shell route is never taken', () => {
    for (const [path, expected] of [
      ['admin', 'app/admin'],
      ['Admin/x', 'app/Admin/x'],
      ['legal/terms', 'app/legal/terms'],
      ['files', 'app/files'],
      ['app/files', 'app/files'],
    ]) {
      const result = validateInstalledApp({ ...example.installedApps[0], path }, context);
      expect(result.ok && result.app.path).toBe(expected);
    }
  });

  it('moves a layout saved before app/ there, with its pin, title, order and section', () => {
    const legacy = {
      ...clone(example),
      installedApps: [{ ...example.installedApps[0], path: 'notes' }],
      order: ['notes', 'group:main'],
      pinnedPaths: ['notes'],
      titles: { notes: 'Team notes' },
      sections: [{ id: 'custom:work', title: 'Work', paths: ['notes', 'docs'] }],
    };
    const result = validateNavigationOverlay(legacy, context);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.overlay.installedApps[0].path).toBe('app/notes');
    expect(result.overlay.order).toEqual(['app/notes', 'group:main']);
    expect(result.overlay.pinnedPaths).toEqual(['app/notes']);
    expect(result.overlay.titles).toEqual({ 'app/notes': 'Team notes' });
    expect(result.overlay.sections?.[0].paths).toEqual(['app/notes', 'docs']);
    expect(result.overlay.hiddenPaths).toEqual(example.hiddenPaths);
  });

  it('caps the document at 100 apps and 64 KB, whether strict or not', () => {
    const many = Array.from({ length: 101 }, (_, n) => ({
      ...example.installedApps[0],
      id: `app-${n}`,
      path: `app-${n}`,
    }));
    expect(
      validateNavigationOverlay({ ...clone(example), installedApps: many }, context),
    ).toMatchObject({
      ok: false,
      error: 'too_many_apps',
    });
    const paths = Array.from({ length: 200 }, (_, n) => `p${n}${'x'.repeat(190)}`);
    const big = { ...clone(example), order: paths, hiddenPaths: paths.map((path) => `h${path}`) };
    expect(validateNavigationOverlay(big, context)).toMatchObject({
      ok: false,
      error: 'too_large',
    });
  });

  it('keeps the good apps and counts the bad ones when not strict', () => {
    const doc = {
      ...clone(example),
      installedApps: [
        example.installedApps[0],
        { ...example.installedApps[0], id: 'evil', path: '../admin' },
      ],
    };
    const result = validateNavigationOverlay(doc, context);
    expect(result.ok && result.overlay.installedApps.map((entry) => entry.id)).toEqual(['notes']);
    expect(result.ok && result.dropped).toBe(1);
  });
});

describe('reserved paths and hosts', () => {
  it('reserves core segments in any case, plus shell extras and anything starting with __', () => {
    expect(isReservedAppPath('ADMIN/users')).toBe(true);
    expect(isReservedAppPath('app/docs')).toBe(true);
    expect(isReservedAppPath('__cookie-preferences')).toBe(true);
    expect(isReservedAppPath('notes')).toBe(false);
    expect(isReservedAppPath('console/x', ['/console'])).toBe(true);
    expect(isReservedAppPath('adminx')).toBe(false);
  });

  it('flags traversal in every encoding the shell cares about', () => {
    for (const value of ['..', 'a/../b', './a', 'a\\b', '%2e%2e/a', 'a%2Fb']) {
      expect(hasPathTraversal(value)).toBe(true);
    }
    expect(hasPathTraversal('a/b-c_d')).toBe(false);
  });

  it('treats loopback, private, and internal hosts as private', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '[::1]',
      '10.0.0.4',
      '172.20.1.1',
      '192.168.0.9',
      '169.254.1.1',
      'db.internal',
      'printer.local',
      'fd00::1',
      'localhost.',
      '10.0.0.4.',
      'printer.local.',
    ]) {
      expect(isPrivateOrLoopbackHost(host)).toBe(true);
    }
    for (const host of ['notes.example.com', '8.8.8.8', '172.32.0.1']) {
      expect(isPrivateOrLoopbackHost(host)).toBe(false);
    }
  });

  it('SH-08 rejects literal loopback and RFC1918 URLs and documents the DNS limit', () => {
    for (const url of ['https://127.0.0.1/', 'https://10.0.0.1/']) {
      const app = {
        ...clone(example.installedApps[0]),
        url,
        origin: new URL(url).origin,
      };
      expect(validateInstalledApp(app, context)).toMatchObject({
        ok: false,
        error: 'localhost_not_allowed',
      });
    }
    const docPath = nodePath.resolve(
      nodePath.dirname(fileURLToPath(import.meta.url)),
      '../../../../docs/features/marketplace.md',
    );
    const doc = fs.readFileSync(docPath, 'utf8');
    expect(doc).toContain('DNS is not checked');
    expect(doc).toContain('does not look up DNS');
    expect(doc).toContain('DNS can change after install');
    expect(doc).toContain('loopback or private address');
  });

  it('accepts localhost only when development allows it', () => {
    const local = {
      ...clone(example.installedApps[0]),
      url: 'http://localhost:5173/',
      origin: 'http://localhost:5173',
    };
    expect(validateInstalledApp(local, context)).toMatchObject({
      ok: false,
      error: 'localhost_not_allowed',
    });
    expect(validateInstalledApp(local, { ...context, allowLocalhost: true }).ok).toBe(true);
  });

  it('refuses a host with a trailing dot, so it cannot dodge the host checks', () => {
    for (const url of ['https://localhost./', 'https://notes.example./']) {
      const app = { ...clone(example.installedApps[0]), url, origin: new URL(url).origin };
      for (const allowLocalhost of [false, true]) {
        expect(validateInstalledApp(app, { ...context, allowLocalhost }).ok).toBe(false);
      }
    }
  });
});

describe('renameOverlayPaths', () => {
  const layout = () => ({
    order: ['home', 'crm'],
    hiddenPaths: ['crm'],
    pinnedPaths: ['crm', 'app/crm'],
    titles: { crm: 'Sales', home: 'Start' },
    sections: [{ id: 'custom:work', title: 'Work', paths: ['crm', 'app/crm', 'home'] }],
  });
  const moved = new Map([['crm', 'app/crm']]);

  it('re-keys every list, the titles and the section members, without repeats', () => {
    expect(renameOverlayPaths(layout(), moved)).toEqual({
      order: ['home', 'app/crm'],
      hiddenPaths: ['app/crm'],
      pinnedPaths: ['app/crm'],
      titles: { 'app/crm': 'Sales', home: 'Start' },
      sections: [{ id: 'custom:work', title: 'Work', paths: ['app/crm', 'home'] }],
    });
  });

  it('keeps a title already saved under the new path', () => {
    const next = renameOverlayPaths(
      { ...layout(), titles: { crm: 'Old', 'app/crm': 'Kept' } },
      moved,
    );
    expect(next.titles).toEqual({ 'app/crm': 'Kept' });
  });

  it('returns the same object when nothing moves', () => {
    const value = layout();
    expect(renameOverlayPaths(value, new Map())).toBe(value);
    expect(renameOverlayPaths(value, new Map([['other', 'app/other']]))).toBe(value);
  });

  it('adds no pins or titles the layout did not have', () => {
    const next = renameOverlayPaths({ order: ['crm'], hiddenPaths: [] }, moved);
    expect(next).toEqual({ order: ['app/crm'], hiddenPaths: [] });
  });
});
