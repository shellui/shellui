import type { AppStorageRequestPayload, AppStorageScope } from '@shellui/sdk';

export class AppStorageHttpError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'AppStorageHttpError';
    this.status = status;
    this.code = code;
  }
}

export function encodeAppId(appId: string): string {
  return appId
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

export function encodeFilePath(path: string): string {
  return path
    .split('/')
    .filter((part) => part.length > 0)
    .map((part) => encodeURIComponent(part))
    .join('/');
}

function scopeOf(scope: unknown): AppStorageScope {
  if (scope === undefined || scope === 'me') return 'me';
  if (scope === 'company') return 'company';
  throw new AppStorageHttpError('Scope is not valid.', 400, 'invalid_scope');
}

function requireKey(key: unknown): string {
  if (typeof key !== 'string' || !key) {
    throw new AppStorageHttpError('JSON key is not valid.', 400, 'invalid_key');
  }
  return key;
}

function requirePath(path: unknown): string {
  if (typeof path !== 'string' || !path || path.includes('..') || path.startsWith('/')) {
    throw new AppStorageHttpError('File path is not valid.', 400, 'invalid_path');
  }
  return path.replace(/^\/+|\/+$/g, '');
}

function appsRoot(storageUrl: string, appId: string): string {
  return `${storageUrl.replace(/\/+$/, '')}/storage/v1/apps/${encodeAppId(appId)}`;
}

async function parseError(response: Response): Promise<AppStorageHttpError> {
  let message = response.statusText || 'Request failed';
  let code: string | undefined;
  try {
    const body = (await response.json()) as { message?: string; error?: string };
    message = body.message || body.error || message;
    code = typeof body.error === 'string' ? body.error : undefined;
  } catch {
    /* ignore */
  }
  return new AppStorageHttpError(message, response.status, code);
}

/** Keep `X-Shellui-App-Name` inside ISO-8859-1 so `Headers.set` never throws. */
export function sanitizeAppNameHeader(name: string): string {
  let out = '';
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f || code > 0xff) continue;
    out += char;
  }
  return out.trim().slice(0, 120);
}

function writeHeaders(accessToken: string, appName: string, extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set('Authorization', `Bearer ${accessToken}`);
  const safeName = sanitizeAppNameHeader(appName);
  if (safeName) headers.set('X-Shellui-App-Name', safeName);
  return headers;
}

function readHeaders(accessToken: string): Headers {
  const headers = new Headers();
  headers.set('Authorization', `Bearer ${accessToken}`);
  headers.set('Accept', 'application/json');
  return headers;
}

function mapJsonDocument(body: Record<string, unknown>) {
  return {
    key: body.key,
    value: body.value,
    etag: body.etag,
    size: body.size,
    updatedAt: body.updated_at,
  };
}

function mapJsonKey(body: Record<string, unknown>) {
  return {
    key: body.key,
    size: body.size,
    etag: body.etag,
    updatedAt: body.updated_at,
  };
}

function mapFile(body: Record<string, unknown>) {
  return {
    path: body.path,
    size: body.size,
    etag: body.etag,
    mimeType: body.mime_type ?? null,
    updatedAt: body.updated_at,
  };
}

function mapUsage(body: Record<string, unknown>) {
  return {
    userBytes: body.user_bytes,
    companyBytes: body.company_bytes,
    totalBytes: body.total_bytes,
    limitBytes: body.limit_bytes ?? null,
  };
}

export async function executeAppStorageOp(input: {
  storageUrl: string;
  accessToken: string;
  appId: string;
  appName: string;
  payload: AppStorageRequestPayload;
  fetchImpl?: typeof fetch;
}): Promise<unknown> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const root = appsRoot(input.storageUrl, input.appId);
  const { payload } = input;

  if (payload.op === 'usage') {
    const response = await fetchImpl(`${root}/usage`, { headers: readHeaders(input.accessToken) });
    if (!response.ok) throw await parseError(response);
    return mapUsage((await response.json()) as Record<string, unknown>);
  }

  if (payload.op === 'json.keys') {
    const scope = scopeOf(payload.scope);
    const response = await fetchImpl(`${root}/data/${scope}`, {
      headers: readHeaders(input.accessToken),
    });
    if (!response.ok) throw await parseError(response);
    const rows = (await response.json()) as Record<string, unknown>[];
    return rows.map(mapJsonKey);
  }

  if (payload.op === 'json.get') {
    const scope = scopeOf(payload.scope);
    const key = requireKey(payload.key);
    const response = await fetchImpl(`${root}/data/${scope}/${encodeURIComponent(key)}`, {
      headers: readHeaders(input.accessToken),
    });
    if (!response.ok) throw await parseError(response);
    return mapJsonDocument((await response.json()) as Record<string, unknown>);
  }

  if (payload.op === 'json.set') {
    const scope = scopeOf(payload.scope);
    const key = requireKey(payload.key);
    const headers = writeHeaders(input.accessToken, input.appName, {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    });
    if (payload.ifMatch) headers.set('If-Match', payload.ifMatch);
    if (payload.ifNoneMatch === true || payload.ifNoneMatch === '*') {
      headers.set('If-None-Match', '*');
    }
    const response = await fetchImpl(`${root}/data/${scope}/${encodeURIComponent(key)}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload.value),
    });
    if (!response.ok) throw await parseError(response);
    const body = (await response.json()) as Record<string, unknown>;
    return {
      key: body.key,
      etag: body.etag,
      size: body.size,
      updatedAt: body.updated_at,
    };
  }

  if (payload.op === 'json.remove') {
    const scope = scopeOf(payload.scope);
    const key = requireKey(payload.key);
    const headers = writeHeaders(input.accessToken, input.appName);
    if (payload.ifMatch) headers.set('If-Match', payload.ifMatch);
    const response = await fetchImpl(`${root}/data/${scope}/${encodeURIComponent(key)}`, {
      method: 'DELETE',
      headers,
    });
    if (!response.ok) throw await parseError(response);
    return { deleted: true, key };
  }

  if (payload.op === 'files.list') {
    const scope = scopeOf(payload.scope);
    const prefix = typeof payload.prefix === 'string' ? payload.prefix : '';
    const query = prefix ? `?prefix=${encodeURIComponent(prefix)}` : '';
    const response = await fetchImpl(`${root}/files/${scope}${query}`, {
      headers: readHeaders(input.accessToken),
    });
    if (!response.ok) throw await parseError(response);
    const rows = (await response.json()) as Record<string, unknown>[];
    return rows.map(mapFile);
  }

  if (payload.op === 'files.upload') {
    const scope = scopeOf(payload.scope);
    const path = requirePath(payload.path);
    const upsert = payload.upsert === true;
    const headers = writeHeaders(input.accessToken, input.appName);
    const contentType =
      payload.contentType ||
      (payload.data instanceof Blob && payload.data.type) ||
      'application/octet-stream';
    headers.set('Content-Type', contentType);
    const url = `${root}/files/${scope}/${encodeFilePath(path)}?upsert=${upsert ? 'true' : 'false'}`;
    const response = await fetchImpl(url, {
      method: 'PUT',
      headers,
      body: payload.data,
    });
    if (!response.ok) throw await parseError(response);
    return mapFile((await response.json()) as Record<string, unknown>);
  }

  if (payload.op === 'files.download') {
    const scope = scopeOf(payload.scope);
    const path = requirePath(payload.path);
    const headers = new Headers();
    headers.set('Authorization', `Bearer ${input.accessToken}`);
    const response = await fetchImpl(`${root}/files/${scope}/${encodeFilePath(path)}`, { headers });
    if (!response.ok) throw await parseError(response);
    return await response.blob();
  }

  if (payload.op === 'files.remove') {
    const scope = scopeOf(payload.scope);
    const path = requirePath(payload.path);
    const response = await fetchImpl(`${root}/files/${scope}/${encodeFilePath(path)}`, {
      method: 'DELETE',
      headers: writeHeaders(input.accessToken, input.appName),
    });
    if (!response.ok) throw await parseError(response);
    return { deleted: true, path };
  }

  throw new AppStorageHttpError('Invalid app storage request', 400, 'invalid_request');
}
