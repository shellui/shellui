// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { cacheKey, createAppStorageCache } from './cache.js';

describe('app storage cache', () => {
  it('keys entries by the opaque host scope id', () => {
    expect(cacheKey('scope-a', 'json', 'me', 'prefs')).toBe('scope-a\njson\nme\nprefs');
  });

  it('falls back to a no-op cache when IndexedDB is unavailable', async () => {
    const original = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined });
    const cache = createAppStorageCache();
    await cache.set('k', { n: 1 });
    await expect(cache.get('k')).resolves.toBeUndefined();
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: original });
  });
});
