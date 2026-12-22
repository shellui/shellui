import type { Settings } from '../types.js';
import {
  APP_STORAGE_ACTIVE_SCOPE_KEY,
  cacheKey,
  createAppStorageCache,
  type AppStorageCache,
} from './cache.js';
import type { AppStorageTransport } from './transport.js';
import {
  APP_STORAGE_CLEARED,
  AppStorageError,
  type AppStorageChange,
  type AppStorageChangeListener,
  type AppStorageFileListOptions,
  type AppStorageFileObject,
  type AppStorageFileUploadOptions,
  type AppStorageFileWriteResult,
  type AppStorageJsonDocument,
  type AppStorageJsonKey,
  type AppStorageJsonOptions,
  type AppStorageJsonRemoveOptions,
  type AppStorageJsonSetOptions,
  type AppStorageJsonWriteResult,
  type AppStorageScope,
  type AppStorageUsage,
} from './types.js';

type AppStorageSdk = {
  addMessageListener: (
    messageType: string,
    listener: (message: { type: string; payload?: unknown }, event: MessageEvent) => void,
  ) => () => void;
  initialSettings: Settings | null;
};

function scopeOf(options?: { scope?: AppStorageScope }): AppStorageScope {
  return options?.scope === 'company' ? 'company' : 'me';
}

function asBlob(data: Blob | File | ArrayBuffer | ArrayBufferView | string): Blob {
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data;
  if (typeof data === 'string') return new Blob([data]);
  if (data instanceof ArrayBuffer) return new Blob([data]);
  if (ArrayBuffer.isView(data)) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return new Blob([copy]);
  }
  throw new AppStorageError('File data is not valid', 400, 'invalid_request');
}

function isStaleCacheError(error: unknown): boolean {
  return error instanceof AppStorageError && (error.status === 412 || error.status === 404);
}

export class AppStorageClient {
  readonly json: {
    get: <T = unknown>(
      key: string,
      options?: AppStorageJsonOptions,
    ) => Promise<AppStorageJsonDocument<T>>;
    set: (
      key: string,
      value: unknown,
      options?: AppStorageJsonSetOptions,
    ) => Promise<AppStorageJsonWriteResult>;
    remove: (key: string, options?: AppStorageJsonRemoveOptions) => Promise<void>;
    keys: (options?: AppStorageJsonOptions) => Promise<AppStorageJsonKey[]>;
  };
  readonly files: {
    upload: (
      path: string,
      data: Blob | File | ArrayBuffer | ArrayBufferView | string,
      options?: AppStorageFileUploadOptions,
    ) => Promise<AppStorageFileWriteResult>;
    download: (path: string, options?: AppStorageJsonOptions) => Promise<Blob>;
    list: (options?: AppStorageFileListOptions) => Promise<AppStorageFileObject[]>;
    remove: (path: string, options?: AppStorageJsonOptions) => Promise<void>;
  };

  private readonly listeners = new Set<AppStorageChangeListener>();
  private cache: AppStorageCache;
  private scopeId: string | null = null;
  private sessionMarker: string | null = null;
  private channel: BroadcastChannel | null = null;
  private clearGeneration = 0;
  private cacheReady: Promise<void> = Promise.resolve();

  constructor(
    private readonly transport: AppStorageTransport,
    private readonly sdk: AppStorageSdk,
    cache: AppStorageCache = createAppStorageCache(),
  ) {
    this.cache = cache;
    this.json = {
      get: (key, options) => this.jsonGet(key, options),
      set: (key, value, options) => this.jsonSet(key, value, options),
      remove: (key, options) => this.jsonRemove(key, options),
      keys: (options) => this.jsonKeys(options),
    };
    this.files = {
      upload: (path, data, options) => this.fileUpload(path, data, options),
      download: (path, options) => this.fileDownload(path, options),
      list: (options) => this.fileList(options),
      remove: (path, options) => this.fileRemove(path, options),
    };
  }

  usage(): Promise<AppStorageUsage> {
    return this.transport.request<AppStorageUsage>({ op: 'usage' });
  }

  onChange(listener: AppStorageChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Bind host session fields and listen for clears. Called from SDK init. */
  start(): void {
    this.applySettings(this.sdk.initialSettings);
    this.sdk.addMessageListener('SHELLUI_SETTINGS', (message) => {
      const settings = (message.payload as { settings?: Settings } | undefined)?.settings;
      this.applySettings(settings ?? this.sdk.initialSettings);
    });
    this.sdk.addMessageListener('SHELLUI_SETTINGS_UPDATED', (message) => {
      const settings = (message.payload as { settings?: Settings } | undefined)?.settings;
      this.applySettings(settings ?? this.sdk.initialSettings);
    });
    this.sdk.addMessageListener(APP_STORAGE_CLEARED, (_message, event) => {
      if (event?.source && typeof window !== 'undefined' && event.source !== window.parent) return;
      void this.clearCache('cleared');
    });
    this.openChannel();
  }

  applySettings(settings: Settings | null | undefined): void {
    const nextScope = settings?.appStorageScope ?? null;
    const nextMarker = settings?.sessionMarker ?? null;
    const loggedOut = !nextMarker && !nextScope && settings?.user === null;
    const markerChanged = Boolean(this.sessionMarker && nextMarker !== this.sessionMarker);
    const scopeChanged = Boolean(this.scopeId && nextScope !== this.scopeId);
    this.scopeId = nextScope;
    this.sessionMarker = nextMarker;
    this.cacheReady = this.reconcileCache(nextScope, markerChanged || scopeChanged || loggedOut);
  }

  private async reconcileCache(nextScope: string | null, forceClear: boolean): Promise<void> {
    const persisted = await this.cache.get(APP_STORAGE_ACTIVE_SCOPE_KEY);
    const persistedScope = typeof persisted === 'string' ? persisted : null;
    if (forceClear || persistedScope !== nextScope) {
      await this.clearCache('cleared', nextScope);
      return;
    }
    if (nextScope) await this.cache.set(APP_STORAGE_ACTIVE_SCOPE_KEY, nextScope);
  }

  private openChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      this.channel = new BroadcastChannel('shellui-app-storage');
      this.channel.onmessage = (event: MessageEvent<AppStorageChange>) => {
        const change = event.data;
        if (!change) return;
        void this.invalidateFromRemote(change);
      };
    } catch {
      this.channel = null;
    }
  }

  private emit(change: AppStorageChange, broadcast = false): void {
    for (const listener of this.listeners) listener(change);
    if (broadcast && this.channel) {
      try {
        this.channel.postMessage(change);
      } catch {
        /* ignore */
      }
    }
  }

  private async invalidateFromRemote(change: AppStorageChange): Promise<void> {
    this.clearGeneration += 1;
    await this.cache.clear();
    if (this.scopeId) await this.cache.set(APP_STORAGE_ACTIVE_SCOPE_KEY, this.scopeId);
    this.emit({ ...change, reason: 'remote' });
  }

  private async clearCache(
    reason: AppStorageChange['reason'],
    nextScope: string | null = this.scopeId,
  ): Promise<void> {
    this.clearGeneration += 1;
    await this.cache.clear();
    if (nextScope) await this.cache.set(APP_STORAGE_ACTIVE_SCOPE_KEY, nextScope);
    this.emit({ reason });
  }

  private canCache(scope: AppStorageScope, bypassCache?: boolean): boolean {
    return Boolean(this.scopeId) && scope === 'me' && bypassCache !== true;
  }

  private scopedKey(kind: string, scope: AppStorageScope, name: string): string | null {
    if (!this.scopeId || scope !== 'me') return null;
    return cacheKey(this.scopeId, kind, scope, name);
  }

  private async cacheSetIfCurrent(
    key: string,
    value: unknown,
    generation: number,
    scopeId: string | null,
  ): Promise<void> {
    if (generation !== this.clearGeneration || scopeId !== this.scopeId) return;
    await this.cache.set(key, value);
  }

  private async evictJson(key: string, scope: AppStorageScope): Promise<void> {
    const cachedKey = this.scopedKey('json', scope, key);
    if (cachedKey) await this.cache.delete(cachedKey);
    const keysKey = this.scopedKey('json-keys', scope, '');
    if (keysKey) await this.cache.delete(keysKey);
  }

  private async jsonGet<T>(
    key: string,
    options?: AppStorageJsonOptions,
  ): Promise<AppStorageJsonDocument<T>> {
    await this.cacheReady;
    const scope = scopeOf(options);
    const cachedKey = this.canCache(scope, options?.bypassCache)
      ? this.scopedKey('json', scope, key)
      : null;
    if (cachedKey) {
      const hit = (await this.cache.get(cachedKey)) as AppStorageJsonDocument<T> | undefined;
      if (hit) return hit;
    }
    const generation = this.clearGeneration;
    const scopeId = this.scopeId;
    try {
      const document = await this.transport.request<AppStorageJsonDocument<T>>({
        op: 'json.get',
        key,
        scope,
      });
      if (cachedKey) await this.cacheSetIfCurrent(cachedKey, document, generation, scopeId);
      return document;
    } catch (error) {
      if (isStaleCacheError(error)) await this.evictJson(key, scope);
      throw error;
    }
  }

  private async jsonSet(
    key: string,
    value: unknown,
    options?: AppStorageJsonSetOptions,
  ): Promise<AppStorageJsonWriteResult> {
    await this.cacheReady;
    const scope = scopeOf(options);
    const generation = this.clearGeneration;
    const scopeId = this.scopeId;
    try {
      const result = await this.transport.request<AppStorageJsonWriteResult>({
        op: 'json.set',
        key,
        value,
        scope,
        ifMatch: options?.ifMatch,
        ifNoneMatch: options?.ifNoneMatch,
      });
      const cachedKey = this.scopedKey('json', scope, key);
      if (cachedKey) {
        await this.cacheSetIfCurrent(cachedKey, { ...result, value }, generation, scopeId);
        const keysKey = this.scopedKey('json-keys', scope, '');
        if (keysKey) await this.cache.delete(keysKey);
      }
      this.emit({ reason: 'local', op: 'json.set', key, scope }, true);
      return result;
    } catch (error) {
      if (isStaleCacheError(error)) await this.evictJson(key, scope);
      throw error;
    }
  }

  private async jsonRemove(key: string, options?: AppStorageJsonRemoveOptions): Promise<void> {
    await this.cacheReady;
    const scope = scopeOf(options);
    try {
      await this.transport.request({ op: 'json.remove', key, scope, ifMatch: options?.ifMatch });
      await this.evictJson(key, scope);
      this.emit({ reason: 'local', op: 'json.remove', key, scope }, true);
    } catch (error) {
      if (isStaleCacheError(error)) await this.evictJson(key, scope);
      throw error;
    }
  }

  private async jsonKeys(options?: AppStorageJsonOptions): Promise<AppStorageJsonKey[]> {
    await this.cacheReady;
    const scope = scopeOf(options);
    const cachedKey = this.canCache(scope, options?.bypassCache)
      ? this.scopedKey('json-keys', scope, '')
      : null;
    if (cachedKey) {
      const hit = (await this.cache.get(cachedKey)) as AppStorageJsonKey[] | undefined;
      if (hit) return hit;
    }
    const generation = this.clearGeneration;
    const scopeId = this.scopeId;
    const keys = await this.transport.request<AppStorageJsonKey[]>({ op: 'json.keys', scope });
    if (cachedKey) await this.cacheSetIfCurrent(cachedKey, keys, generation, scopeId);
    return keys;
  }

  private async fileUpload(
    path: string,
    data: Blob | File | ArrayBuffer | ArrayBufferView | string,
    options?: AppStorageFileUploadOptions,
  ): Promise<AppStorageFileWriteResult> {
    const scope = scopeOf(options);
    const blob = asBlob(data);
    const result = await this.transport.request<AppStorageFileWriteResult>({
      op: 'files.upload',
      path,
      data: blob,
      scope,
      upsert: options?.upsert,
      contentType: options?.contentType || blob.type || undefined,
    });
    this.emit({ reason: 'local', op: 'files.upload', path, scope }, true);
    return result;
  }

  private fileDownload(path: string, options?: AppStorageJsonOptions): Promise<Blob> {
    return this.transport.request<Blob>({ op: 'files.download', path, scope: scopeOf(options) });
  }

  private async fileList(options?: AppStorageFileListOptions): Promise<AppStorageFileObject[]> {
    const scope = scopeOf(options);
    return this.transport.request<AppStorageFileObject[]>({
      op: 'files.list',
      prefix: options?.prefix ?? '',
      scope,
    });
  }

  private async fileRemove(path: string, options?: AppStorageJsonOptions): Promise<void> {
    const scope = scopeOf(options);
    await this.transport.request({ op: 'files.remove', path, scope });
    this.emit({ reason: 'local', op: 'files.remove', path, scope }, true);
  }
}

export function createAppStorageClient(
  sdk: AppStorageSdk,
  transport: AppStorageTransport,
  cache?: AppStorageCache,
): AppStorageClient {
  return new AppStorageClient(transport, sdk, cache);
}
