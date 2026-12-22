---
title: Store per-app JSON and files
sidebar_label: App storage
description: 'Use shellui.appStorage for JSON documents and files scoped to an installed Marketplace app.'
---

`shellui.appStorage` keeps JSON documents and files for one installed Shellui Marketplace app. The data lives in storage-service under `/storage/v1/apps/{app_id}`. The iframe never sends `app_id` or `user_id`. The shell reads the catalog slug from the installed app record, and storage-service maps `me` from the JWT `user_id`.

This is separate from [`shellui.storage`](/features/storage), which opens company buckets the person can pick. App storage is private to the app. Generic object routes, WebDAV, share links, and MCP tools do not list it.

App storage needs `storage.url` in `shellui.config.json` and a storage-service release that serves `/storage/v1/apps`.

## Capability

The app must be installed from Shellui Marketplace, carry the catalog slug as `appId`, and hold the `app-storage` capability. A config navigation item cannot use this API. The install dialog asks before the grant. The person can turn `app-storage` off under **Permissions**. See [Marketplace capabilities](/features/marketplace#capabilities).

The shell accepts `SHELLUI_APP_STORAGE_REQUEST` only from a top-level frame whose origin matches the installed app. Nested frames and a sender from another origin get a structured error.

## SDK

Call `init`, then use `shellui.appStorage`. Methods throw `AppStorageError` with `status` and `code` (the storage-service machine code, or a host code such as `missing_capability`).

```typescript
import { shellui, AppStorageError } from '@shellui/sdk';

await shellui.init();

try {
  const prefs = await shellui.appStorage.json.get<{ theme: string }>('prefs');
  await shellui.appStorage.json.set('prefs', { theme: 'dark' }, { ifMatch: prefs.etag });
} catch (error) {
  if (error instanceof AppStorageError && error.code === 'precondition_failed') {
    const latest = await shellui.appStorage.json.get('prefs');
    await shellui.appStorage.json.set('prefs', { theme: 'dark' }, { ifMatch: latest.etag });
  }
}
```

`json.get` returns `{ key, value, etag, size, updatedAt }`. Pass `ifMatch` to update only that version. Pass `ifNoneMatch: true` to create only when the key is missing. A conflict is HTTP 412 with `code: 'precondition_failed'`.

Default `scope` is `me`. Pass `{ scope: 'company' }` for data every member of the company can read and write.

| Call                                 | Purpose                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| `json.get(key, options?)`            | Read one JSON document. `{ bypassCache: true }` skips the cache                     |
| `json.set(key, value, options?)`     | Create or update a document                                                         |
| `json.remove(key, options?)`         | Delete a document                                                                   |
| `json.keys(options?)`                | List keys with `size`, `etag`, `updatedAt`. `{ bypassCache: true }` skips the cache |
| `files.upload(path, data, options?)` | Create a file. `{ upsert: true }` replaces                                          |
| `files.download(path, options?)`     | Download a `Blob`                                                                   |
| `files.list(options?)`               | List files. Optional `prefix`                                                       |
| `files.remove(path, options?)`       | Delete one file                                                                     |
| `usage()`                            | `{ userBytes, companyBytes, totalBytes, limitBytes }`                               |
| `onChange(listener)`                 | Local writes, host clears, and other tabs of the same app                           |

```typescript
const stop = shellui.appStorage.onChange((change) => {
  console.log(change.reason, change.op, change.key ?? change.path);
});
stop();
```

## Static app example

A static page still uses the same SDK. Host it, install it from Marketplace with `app-storage`, and open it in the shell:

```html
<script type="module">
  import { shellui } from 'https://cdn.jsdelivr.net/npm/@shellui/sdk/+esm';

  await shellui.init();
  await shellui.appStorage.json.set('visit', { at: Date.now() });
  const keys = await shellui.appStorage.json.keys();
  document.body.textContent = keys.map((row) => row.key).join(', ');
</script>
```

Outside the shell, or without the grant, the call fails with `AppStorageError`.

## Cache

The SDK may cache `me` JSON reads and `me` key lists in IndexedDB. It does not cache `company` reads or file listings. The cache key is `settings.appStorageScope`, an opaque value from the shell. It is not a user id or company id. The cache is dropped when `sessionMarker` or `appStorageScope` changes, on sign-out, on a company switch, and when the shell sends `SHELLUI_APP_STORAGE_CLEARED`. A 412 or 404 also drops the matching `me` cache entries so a retry can read the current ETag. If IndexedDB is missing or blocked, the SDK skips the cache and talks to the shell every time.

## Limits and errors

Defaults from storage-service: a JSON document is at most 256 KB, a file at most 25 MB, and each scope holds at most 100 keys. Reads and writes are rate limited (defaults 120 reads and 60 writes per 60s). Company and user quotas still apply.

| Code                                                                                                                                          | HTTP |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `invalid_key`, `invalid_json`, `invalid_path`, `invalid_scope`                                                                                | 400  |
| `missing_capability`, `not_marketplace`, `not_allowed`, `forbidden`                                                                           | 403  |
| `not_found`                                                                                                                                   | 404  |
| `precondition_failed`                                                                                                                         | 412  |
| `app_document_too_large`, `app_file_too_large`, `app_key_limit`, `app_bucket_quota_exceeded`, `company_quota_exceeded`, `user_quota_exceeded` | 413  |
| `rate_limited`                                                                                                                                | 429  |

## Related pages

- [Storage](/features/storage)
- [Shellui Marketplace](/features/marketplace)
- [SDK](/sdk)
