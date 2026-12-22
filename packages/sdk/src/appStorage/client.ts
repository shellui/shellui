import type { Settings } from '../types.js';
import { cacheKey, createAppStorageCache, type AppStorageCache } from './cache.js';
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
  throw new AppStorageError('File data is not valid', 400, 'invalid_path');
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
    if (
      (this.sessionMarker && nextMarker !== this.sessionMarker) ||
      (this.scopeId && nextScope !== this.scopeId) ||
      loggedOut
    ) {
      void this.clearCache('cleared');
    }
    this.scopeId = nextScope;
    this.sessionMarker = nextMarker;
  }

  private openChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      this.channel = new BroadcastChannel('shellui-app-storage');
      this.channel.onmessage = (event: MessageEvent<AppStorageChange>) => {
        const change = event.data;
        if (!change || change.reason === 'local') return;
        void this.cache.clear().then(() => this.emit({ ...change, reason: 'remote' }));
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

  private async clearCache(reason: AppStorageChange['reason']): Promise<void> {
    await this.cache.clear();
    this.emit({ reason });
  }

  private scopedKey(kind: string, scope: AppStorageScope, name: string): string | null {
    if (!this.scopeId) return null;
    return cacheKey(this.scopeId, kind, scope, name);
  }

  private async jsonGet<T>(
    key: string,
    options?: AppStorageJsonOptions,
  ): Promise<AppStorageJsonDocument<T>> {
    const scope = scopeOf(options);
    const cachedKey = this.scopedKey('json', scope, key);
    if (cachedKey) {
      const hit = (await this.cache.get(cachedKey)) as AppStorageJsonDocument<T> | undefined;
      if (hit) return hit;
    }
    const document = await this.transport.request<AppStorageJsonDocument<T>>({
      op: 'json.get',
      key,
      scope,
    });
    if (cachedKey) await this.cache.set(cachedKey, document);
    return document;
  }

  private async jsonSet(
    key: string,
    value: unknown,
    options?: AppStorageJsonSetOptions,
  ): Promise<AppStorageJsonWriteResult> {
    const scope = scopeOf(options);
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
      await this.cache.set(cachedKey, { ...result, value });
      const keysKey = this.scopedKey('json-keys', scope, '');
      if (keysKey) await this.cache.delete(keysKey);
    }
    this.emit({ reason: 'local', op: 'json.set', key, scope }, true);
    return result;
  }

  private async jsonRemove(key: string, options?: AppStorageJsonRemoveOptions): Promise<void> {
    const scope = scopeOf(options);
    await this.transport.request({ op: 'json.remove', key, scope, ifMatch: options?.ifMatch });
    const cachedKey = this.scopedKey('json', scope, key);
    if (cachedKey) await this.cache.delete(cachedKey);
    const keysKey = this.scopedKey('json-keys', scope, '');
    if (keysKey) await this.cache.delete(keysKey);
    this.emit({ reason: 'local', op: 'json.remove', key, scope }, true);
  }

  private async jsonKeys(options?: AppStorageJsonOptions): Promise<AppStorageJsonKey[]> {
    const scope = scopeOf(options);
    const cachedKey = this.scopedKey('json-keys', scope, '');
    if (cachedKey) {
      const hit = (await this.cache.get(cachedKey)) as AppStorageJsonKey[] | undefined;
      if (hit) return hit;
    }
    const keys = await this.transport.request<AppStorageJsonKey[]>({ op: 'json.keys', scope });
    if (cachedKey) await this.cache.set(cachedKey, keys);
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
