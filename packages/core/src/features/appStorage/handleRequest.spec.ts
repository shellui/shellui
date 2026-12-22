import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearInstalledAppRecords,
  replaceInstalledAppRecords,
} from '../marketplace/installedAppRegistry';
import type { InstalledAppRecord } from '../marketplace/overlay';
import { handleAppStorageRequest } from './handleRequest';

const frames = {
  getAllIframes: () =>
    [['notes', { src: 'https://notes.example/' } as HTMLIFrameElement]] as Array<
      [string, HTMLIFrameElement]
    >,
};

const record = (): InstalledAppRecord => ({
  id: 'notes',
  name: 'Notes',
  origin: 'https://notes.example',
  url: 'https://notes.example/',
  path: 'app/notes',
  thirdParty: true,
  capabilities: ['theme', 'locale', 'app-storage'],
  appId: 'notes',
  installedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('handleAppStorageRequest', () => {
  afterEach(() => {
    clearInstalledAppRecords();
    vi.unstubAllGlobals();
  });

  it('forwards a JSON get with the host token and never trusts a child app id', async () => {
    replaceInstalledAppRecords([record()]);
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          key: 'prefs',
          value: { theme: 'dark' },
          etag: 'abc',
          size: 16,
          updated_at: '2026-01-01T00:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const response = await handleAppStorageRequest({
      storageUrl: 'https://storage.example',
      accessToken: 'shell-token',
      from: ['notes'],
      eventOrigin: 'https://notes.example',
      frameRegistry: frames,
      payload: { id: 'r1', op: 'json.get', key: 'prefs', scope: 'me' },
      fetchImpl,
    });
    expect(response).toEqual({
      id: 'r1',
      data: {
        key: 'prefs',
        value: { theme: 'dark' },
        etag: 'abc',
        size: 16,
        updatedAt: '2026-01-01T00:00:00Z',
      },
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://storage.example/storage/v1/apps/notes/data/me/prefs',
      expect.objectContaining({
        headers: expect.any(Headers),
      }),
    );
    const headers = (fetchImpl.mock.calls[0]?.[1]?.headers ?? new Headers()) as Headers;
    expect(headers.get('Authorization')).toBe('Bearer shell-token');
  });

  it('sends X-Shellui-App-Name on writes and maps backend error codes', async () => {
    replaceInstalledAppRecords([record()]);
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(JSON.stringify({ error: 'precondition_failed', message: 'conflict' }), {
        status: 412,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const response = await handleAppStorageRequest({
      storageUrl: 'https://storage.example',
      accessToken: 'shell-token',
      from: ['notes'],
      eventOrigin: 'https://notes.example',
      frameRegistry: frames,
      payload: {
        id: 'r2',
        op: 'json.set',
        key: 'prefs',
        value: { n: 1 },
        ifNoneMatch: '*',
      },
      fetchImpl,
    });
    expect(response.error).toMatchObject({ status: 412, code: 'precondition_failed' });
    const headers = (fetchImpl.mock.calls[0]?.[1]?.headers ?? new Headers()) as Headers;
    expect(headers.get('X-Shellui-App-Name')).toBe('Notes');
    expect(headers.get('If-None-Match')).toBe('*');
  });

  it('returns a structured error when the capability is missing', async () => {
    replaceInstalledAppRecords([{ ...record(), capabilities: ['theme', 'locale'] }]);
    const fetchImpl = vi.fn();
    const response = await handleAppStorageRequest({
      storageUrl: 'https://storage.example',
      accessToken: 'shell-token',
      from: ['notes'],
      eventOrigin: 'https://notes.example',
      frameRegistry: frames,
      payload: { id: 'r3', op: 'usage' },
      fetchImpl,
    });
    expect(response.error).toMatchObject({ status: 403, code: 'missing_capability' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sanitizes a Unicode app name on writes and uses PUT for a file named delete', async () => {
    replaceInstalledAppRecords([{ ...record(), name: 'Notes 📝\u0007' }]);
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          path: 'delete',
          etag: 'f1',
          size: 2,
          mime_type: 'text/plain',
          updated_at: '2026-01-01T00:00:00Z',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const response = await handleAppStorageRequest({
      storageUrl: 'https://storage.example',
      accessToken: 'shell-token',
      from: ['notes'],
      eventOrigin: 'https://notes.example',
      frameRegistry: frames,
      payload: {
        id: 'r4',
        op: 'files.upload',
        path: 'delete',
        data: new Blob(['ok'], { type: 'text/plain' }),
      },
      fetchImpl,
    });
    expect(response.error).toBeUndefined();
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      'https://storage.example/storage/v1/apps/notes/files/me/delete?upsert=false',
    );
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('PUT');
    const headers = (fetchImpl.mock.calls[0]?.[1]?.headers ?? new Headers()) as Headers;
    expect(headers.get('X-Shellui-App-Name')).toBe('Notes');
  });

  it('returns a fixed message when the storage call throws unexpectedly', async () => {
    replaceInstalledAppRecords([record()]);
    const fetchImpl = vi.fn(async () => {
      throw new Error('socket hang up');
    });
    const response = await handleAppStorageRequest({
      storageUrl: 'https://storage.example',
      accessToken: 'shell-token',
      from: ['notes'],
      eventOrigin: 'https://notes.example',
      frameRegistry: frames,
      payload: { id: 'r5', op: 'usage' },
      fetchImpl,
    });
    expect(response.error).toEqual({ message: 'Request failed', status: 500 });
  });
});
