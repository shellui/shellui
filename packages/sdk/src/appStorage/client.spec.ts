// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { AppStorageClient } from './client.js';
import type { AppStorageCache } from './cache.js';
import type { AppStorageTransport } from './transport.js';
import { AppStorageError } from './types.js';

function memoryCache(): AppStorageCache & { store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  return {
    store,
    get: async (key) => store.get(key),
    set: async (key, value) => {
      store.set(key, value);
    },
    delete: async (key) => {
      store.delete(key);
    },
    clear: async () => {
      store.clear();
    },
  };
}

function setup(transportImpl?: AppStorageTransport['request']) {
  const requests: unknown[] = [];
  const transport: AppStorageTransport = {
    request: vi.fn(async (payload) => {
      requests.push(payload);
      if (transportImpl) return transportImpl(payload);
      if (payload.op === 'json.get') {
        return { key: payload.key, value: { n: 1 }, etag: 'e1', size: 7, updatedAt: 't' };
      }
      if (payload.op === 'json.set') {
        return { key: payload.key, etag: 'e2', size: 7, updatedAt: 't2' };
      }
      if (payload.op === 'json.keys') {
        return [{ key: 'prefs', size: 7, etag: 'e1', updatedAt: 't' }];
      }
      if (payload.op === 'files.list') {
        return [{ path: 'a.txt', size: 1, etag: 'f1', mimeType: 'text/plain', updatedAt: 't' }];
      }
      if (payload.op === 'files.upload') {
        return { path: payload.path, etag: 'f2', size: 1, mimeType: 'text/plain', updatedAt: 't' };
      }
      if (payload.op === 'files.download') return new Blob(['hi']);
      if (payload.op === 'usage') {
        return { userBytes: 1, companyBytes: 2, totalBytes: 3, limitBytes: 10 };
      }
      return undefined;
    }) as AppStorageTransport['request'],
  };
  const listeners = new Map<
    string,
    Array<(message: { payload?: unknown }, event: MessageEvent) => void>
  >();
  const sdk = {
    initialSettings: { appStorageScope: 'scope-a', sessionMarker: 'marker-a' },
    addMessageListener: (
      type: string,
      listener: (message: { payload?: unknown }, event: MessageEvent) => void,
    ) => {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
      return () => undefined;
    },
  };
  const cache = memoryCache();
  const client = new AppStorageClient(transport, sdk, cache);
  client.start();
  return { client, requests, cache, listeners, sdk };
}

describe('AppStorageClient', () => {
  it('reads and writes JSON, files, and usage through the transport', async () => {
    const { client, requests } = setup();
    await expect(client.json.get('prefs')).resolves.toMatchObject({ value: { n: 1 }, etag: 'e1' });
    await client.json.set('prefs', { n: 2 }, { ifMatch: 'e1', scope: 'company' });
    await client.json.keys();
    await client.json.remove('prefs');
    await client.files.upload('a.txt', 'hi', { upsert: true });
    await client.files.list({ prefix: 'docs' });
    await client.files.download('a.txt');
    await client.files.remove('a.txt');
    await expect(client.usage()).resolves.toMatchObject({ totalBytes: 3 });
    expect(requests.map((row) => (row as { op: string }).op)).toEqual([
      'json.get',
      'json.set',
      'json.keys',
      'json.remove',
      'files.upload',
      'files.list',
      'files.download',
      'files.remove',
      'usage',
    ]);
    expect(requests[1]).toMatchObject({ ifMatch: 'e1', scope: 'company' });
  });

  it('serves a cached JSON get and drops the cache when the session marker changes', async () => {
    const { client, requests, cache } = setup();
    await client.json.get('prefs');
    await client.json.get('prefs');
    expect(requests.filter((row) => (row as { op: string }).op === 'json.get')).toHaveLength(1);
    expect(cache.store.size).toBeGreaterThan(0);
    client.applySettings({ appStorageScope: 'scope-b', sessionMarker: 'marker-b' });
    await vi.waitFor(() => {
      expect(cache.store.size).toBe(0);
    });
    await client.json.get('prefs');
    expect(requests.filter((row) => (row as { op: string }).op === 'json.get')).toHaveLength(2);
  });

  it('notifies onChange for local writes and host clears', async () => {
    const { client, listeners } = setup();
    const seen: string[] = [];
    client.onChange((change) => seen.push(change.reason));
    await client.json.set('prefs', { n: 1 });
    const cleared = listeners.get('SHELLUI_APP_STORAGE_CLEARED')?.[0];
    cleared?.({ payload: {} }, { source: window.parent } as MessageEvent);
    await vi.waitFor(() => {
      expect(seen).toContain('cleared');
    });
    expect(seen).toContain('local');
  });

  it('surfaces structured errors from the transport', async () => {
    const { client } = setup(async () => {
      throw new AppStorageError('conflict', 412, 'precondition_failed');
    });
    await expect(client.json.set('prefs', { n: 1 }, { ifNoneMatch: true })).rejects.toMatchObject({
      status: 412,
      code: 'precondition_failed',
    });
  });
});
