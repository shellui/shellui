import { afterEach, describe, expect, it } from 'vitest';
import {
  clearInstalledAppRecords,
  replaceInstalledAppRecords,
} from '../marketplace/installedAppRegistry';
import type { InstalledAppRecord } from '../marketplace/overlay';
import { resolveAppStorageTarget } from './resolveAppStorageTarget';

function registry(frames: Record<string, string>) {
  return {
    getAllIframes: () =>
      Object.entries(frames).map(
        ([uuid, src]) => [uuid, { src } as HTMLIFrameElement] as [string, HTMLIFrameElement],
      ),
  };
}

function record(extra: Partial<InstalledAppRecord> = {}): InstalledAppRecord {
  return {
    id: 'notes',
    name: 'Notes',
    origin: 'https://notes.example',
    url: 'https://notes.example/',
    path: 'app/notes',
    thirdParty: true,
    capabilities: ['theme', 'locale', 'app-storage'],
    appId: 'acme/notes',
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

const frames = registry({
  notes: 'https://notes.example/',
  kanban: 'https://kanban.example/',
});

describe('resolveAppStorageTarget', () => {
  afterEach(() => clearInstalledAppRecords());

  const resolve = (from: string[], eventOrigin: string) =>
    resolveAppStorageTarget({ from, eventOrigin, frameRegistry: frames });

  it('uses the installed Marketplace slug and name', () => {
    replaceInstalledAppRecords([record()]);
    expect(resolve(['notes'], 'https://notes.example')).toEqual({
      ok: true,
      appId: 'acme/notes',
      appName: 'Notes',
    });
  });

  it('refuses a config frame that is not a Marketplace app', () => {
    expect(resolve(['kanban'], 'https://kanban.example')).toEqual({
      ok: false,
      error: 'not_marketplace',
    });
  });

  it('refuses a Marketplace app without the app-storage capability', () => {
    replaceInstalledAppRecords([record({ capabilities: ['theme', 'locale'] })]);
    expect(resolve(['notes'], 'https://notes.example')).toMatchObject({
      error: 'missing_capability',
    });
  });

  it('refuses a Marketplace app without an app id', () => {
    replaceInstalledAppRecords([record({ appId: undefined })]);
    expect(resolve(['notes'], 'https://notes.example')).toMatchObject({ error: 'no_app_id' });
  });

  it('refuses nested frames, unknown senders, and a mismatched origin', () => {
    replaceInstalledAppRecords([record()]);
    expect(resolve(['notes', 'child'], 'https://notes.example')).toMatchObject({
      error: 'not_allowed',
    });
    expect(resolve(['missing'], 'https://notes.example')).toMatchObject({ error: 'not_allowed' });
    expect(resolve(['notes'], 'https://evil.example')).toMatchObject({ error: 'not_allowed' });
  });
});
