/**
 * Per-app JSON and file storage (`shellui.appStorage`).
 * The host resolves the app id. The app never sends `app_id` or `user_id`.
 */

export const APP_STORAGE_REQUEST = 'SHELLUI_APP_STORAGE_REQUEST';
export const APP_STORAGE_RESPONSE = 'SHELLUI_APP_STORAGE_RESPONSE';
export const APP_STORAGE_CLEARED = 'SHELLUI_APP_STORAGE_CLEARED';

export const APP_STORAGE_REQUEST_TIMEOUT_MS = 120_000;

export type AppStorageScope = 'me' | 'company';

export type AppStorageHostErrorCode =
  | 'not_allowed'
  | 'not_marketplace'
  | 'missing_capability'
  | 'no_app_id'
  | 'not_authenticated'
  | 'storage_unconfigured'
  | 'invalid_request';

export type AppStorageBackendErrorCode =
  | 'invalid_app_id'
  | 'invalid_key'
  | 'invalid_json'
  | 'invalid_path'
  | 'invalid_scope'
  | 'forbidden'
  | 'not_found'
  | 'precondition_failed'
  | 'app_document_too_large'
  | 'app_file_too_large'
  | 'app_key_limit'
  | 'app_bucket_quota_exceeded'
  | 'company_quota_exceeded'
  | 'user_quota_exceeded'
  | 'rate_limited';

export type AppStorageErrorCode = AppStorageHostErrorCode | AppStorageBackendErrorCode | string;

export class AppStorageError extends Error {
  status: number;
  code?: AppStorageErrorCode;

  constructor(message: string, status = 400, code?: AppStorageErrorCode) {
    super(message);
    this.name = 'AppStorageError';
    this.status = status;
    this.code = code;
  }
}

export type AppStorageJsonOptions = {
  scope?: AppStorageScope;
  /** Skip the IndexedDB cache for this read. */
  bypassCache?: boolean;
};

export type AppStorageJsonSetOptions = AppStorageJsonOptions & {
  ifMatch?: string;
  /** When true or `*`, create only if the key is missing (`If-None-Match: *`). */
  ifNoneMatch?: boolean | '*';
};

export type AppStorageJsonRemoveOptions = AppStorageJsonOptions & {
  ifMatch?: string;
};

export type AppStorageJsonDocument<T = unknown> = {
  key: string;
  value: T;
  etag: string;
  size: number;
  updatedAt: string;
};

export type AppStorageJsonKey = {
  key: string;
  size: number;
  etag: string;
  updatedAt: string;
};

export type AppStorageJsonWriteResult = {
  key: string;
  etag: string;
  size: number;
  updatedAt: string;
};

export type AppStorageFileListOptions = AppStorageJsonOptions & {
  prefix?: string;
};

export type AppStorageFileUploadOptions = AppStorageJsonOptions & {
  upsert?: boolean;
  contentType?: string;
};

export type AppStorageFileObject = {
  path: string;
  size: number;
  etag: string;
  mimeType: string | null;
  updatedAt: string;
};

export type AppStorageFileWriteResult = {
  path: string;
  etag: string;
  size: number;
  mimeType: string | null;
  updatedAt: string;
};

export type AppStorageUsage = {
  userBytes: number;
  companyBytes: number;
  totalBytes: number;
  limitBytes: number | null;
};

export type AppStorageChangeReason = 'local' | 'cleared' | 'remote';

export type AppStorageChange = {
  reason: AppStorageChangeReason;
  op?: string;
  key?: string;
  path?: string;
  scope?: AppStorageScope;
};

export type AppStorageChangeListener = (change: AppStorageChange) => void;

export type AppStorageOp =
  | 'json.get'
  | 'json.set'
  | 'json.remove'
  | 'json.keys'
  | 'files.upload'
  | 'files.download'
  | 'files.list'
  | 'files.remove'
  | 'usage';

export type AppStorageRequestPayload =
  | { id: string; op: 'json.get'; key: string; scope?: AppStorageScope }
  | {
      id: string;
      op: 'json.set';
      key: string;
      value: unknown;
      scope?: AppStorageScope;
      ifMatch?: string;
      ifNoneMatch?: boolean | '*';
    }
  | {
      id: string;
      op: 'json.remove';
      key: string;
      scope?: AppStorageScope;
      ifMatch?: string;
    }
  | { id: string; op: 'json.keys'; scope?: AppStorageScope }
  | {
      id: string;
      op: 'files.upload';
      path: string;
      data: Blob;
      scope?: AppStorageScope;
      upsert?: boolean;
      contentType?: string;
    }
  | { id: string; op: 'files.download'; path: string; scope?: AppStorageScope }
  | { id: string; op: 'files.list'; prefix?: string; scope?: AppStorageScope }
  | { id: string; op: 'files.remove'; path: string; scope?: AppStorageScope }
  | { id: string; op: 'usage' };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type AppStorageRequestInput = DistributiveOmit<AppStorageRequestPayload, 'id'>;

export type AppStorageErrorPayload = {
  message: string;
  status: number;
  code?: string;
};

export type AppStorageResponsePayload = {
  id: string;
  data?: unknown;
  error?: AppStorageErrorPayload;
};
