---
title: Shellui Marketplace
sidebar_label: Marketplace
description: 'Opt in to Shellui Marketplace, runtime navigation, and third-party app capabilities.'
---

## Opt in

The shortest config turns the marketplace on with public defaults:

```json
{
  "marketplace": true
}
```

That resolves to:

| Field                     | Default                                  |
| ------------------------- | ---------------------------------------- |
| `url`                     | `https://marketplace.shellui.com`        |
| `apiUrl`                  | `https://api.marketplace.shellui.com`    |
| `allowedApiOrigins`       | none                                     |
| `allowThirdParty`         | `true`                                   |
| `navigationCustomization` | `{ "enabled": true, "storage": "auto" }` |

An object overrides only the fields you set. Omitted fields keep the defaults above.

The shell sends the access token only to `https://api.marketplace.shellui.com`, or to a regional marketplace API origin when the shell lists one, or to an origin in `allowedApiOrigins`. Use `allowedApiOrigins` for a marketplace you host yourself. `http:` is refused, except `localhost` while a development build is running. A URL outside that list gets no `Authorization` header.

```json
{
  "marketplace": {
    "allowThirdParty": false,
    "navigationCustomization": { "storage": "localStorage" }
  }
}
```

`storage: "auto"` syncs the navigation overlay with Shellui Identity when the person is signed in and `backend` is a Shellui identity server. Otherwise the overlay stays in `localStorage`. `storage: "api"` always uses Identity. The Identity routes are `GET`, `PUT`, and `DELETE` `{backend.url}/api/v1/navigation-overlay` (the same style as `/api/v1/preferences`). Set `navigationCustomization.apiUrl` when that endpoint lives somewhere else.

When marketplace is on, the shell adds a locked **Shellui Marketplace** route.

## Desktop app

Shellui Marketplace is not available in the desktop (Tauri) app. A directory that installs web apps at runtime is not compatible with Mac App Store distribution, so the shell turns the marketplace off for the desktop target whatever `shellui.config.json` says. It also checks at runtime, so a desktop package built from a plain web build has it off too. It runs only in web builds.

## Navigation overlay

The overlay is version `1` and stores one layout per person and company:

- `installedApps`: apps added at runtime
- `order`: navigation paths
- `hiddenPaths`: paths hidden by the person
- `titles`: custom item titles by path, up to 40 characters (optional)
- `sections`: sections the person arranged or created, each with an `id`, a `title` of up to 32 characters, and its member `paths` in order. At most 12. A listed section is the whole truth for its members (optional)
- `deletedSectionIds`: shell config sections the person removed (optional)
- `pinnedPaths` (optional): installed apps shown in the sidebar. A layout without it shows every installed app
- `updatedAt`

A section id is `group:<slug>`, from the English title of a section in your config, or `custom:<id>` for one the person created. `order` may hold section ids next to paths, so sections and loose items sort together. An overlay without the optional fields works as before. The same schema, `packages/sdk/schemas/navigation-overlay.v1.json`, ships in identity-service. The editor writes only the sections the person created or changed, so a later change to an untouched config section still reaches them. A path belongs to at most one section: when a stored layout lists it twice, the first section wins. A section whose `group:` id matches no config section is shown as a section of its own, so its items stay visible. Locked items and sections with `position: "end"` are never moved: the merge ignores any section, `deletedSectionIds` entry or `order` that targets them. A locked item inside a normal group stays in that group when the group is listed or removed. Custom sections sit above the bottom of the sidebar, so the end group and the Marketplace item keep the place the config gave them. Unlocked items after the end group, such as installed apps, stay sortable and can join a section.

**Upgrading.** The optional fields are dropped by a shell older than this release. If someone opens the same account on an older shell and changes their navigation there, that save removes `titles`, `sections` and `deletedSectionIds`. Update every shell that shares an account before people edit their layout.

## Sidebar item and pins

The shell adds a **Marketplace** item (lucide `store` icon, bundled) to the bottom section, right before the item with path `settings`, or last in that section when there is none. It is locked. To use your own item, add one with path `marketplace` to your navigation.

Installed apps live under `app/`: the Docs app opens at `#/app/docs`. A config navigation item cannot use `app` as its first path segment (`app`, `/App/x` and `app/x` all fail), so an install never takes a shell or config route. The config check names the item and says what to rename it to:

```text
/navigation/0 (Docs): the path "app/docs" uses "app", which the shell reserves for apps installed from the marketplace. Rename it, for example to "docs".
```

Only a rebuild fails. A bundle that is already deployed keeps working. A layout saved before this moves its apps, pins, titles, order and sections to `app/<path>` when it loads. Apps your company installed move the same way, with their hidden state, custom title, order and section, as soon as the company library has loaded. If a config item already holds the old path of a company app, those saved entries stay with that item. If that collision had already given the company app a `-2` suffix (`crm-2`), the hidden state, custom title, order and section membership saved under that path are not moved to `app/crm`. A bookmark to an installed app's old route, such as `#/docs`, is not redirected.

A new install is pinned, and a toast offers to open it. Hover a pinned app in the sidebar to unpin it; the toast offers Undo. An unpinned app stays installed and keeps its route, so My applications in Shellui Marketplace still opens it. When the config has a group titled `Applications`, new apps are added to it.

## Company apps

When a person is signed in, the shell reads `GET {marketplace.apiUrl}/api/library` with their token. Member installs stay off until that read succeeds and `enabled` is true. A missing `enabled` field, `enabled: false`, a refused read, or a network error keeps installs off. The shell keeps the last successful answer for 3 minutes, in memory and in `sessionStorage`. A short outage then does not block installs when that answer allowed them. With no successful answer, the shell refuses.

Signed out, an install stays on this browser and does not ask the company switch. That path is for a local playground.

The answer also lists the apps an admin installed for the company. Those apps go through the same checks as any install and run as third-party apps. They are pinned unless the person hides them, which is stored in `hiddenPaths`. Only an admin can remove them; `uninstallApp` returns `company_app`.

A company app mounts with theme and language only. The same install dialog asks that member once before the shell grants interface, navigation, storage, or AI. The choice is stored for that member, that company, that app, and that origin. A new origin asks again. Decline leaves theme and language, so open-modal and navigate are refused. `auth` is never granted to a third-party origin.

Signed in, the shell reports each install to `POST {marketplace.apiUrl}/api/apps/<id>/install` before it saves it. Any response that is not a success, including `marketplace_disabled`, blocks the install and writes nothing.

The CLI adds the `marketplace.apiUrl` origin to the shell CSP `connect-src`.

Admin reads `settings.marketplace.apiUrl` and shows a Marketplace section where company admins choose whether this service records member installs and which company apps every member gets. The shell sends it to shell-owned and admin top-level frames. A host app that embeds admin passes `marketplace` to `ShelluiFrame` instead (see [App frames](./app-frames.md)).

## My applications

Installed apps, where each came from (installed by you, or set by your admin), pins and uninstall live in the Marketplace page, on its **My applications** tab. Settings has no separate list. Settings > Navigation still reorders, renames, hides and sets permissions.

Items with `locked: true` stay visible. People cannot hide or remove them.

## Capabilities

Static navigation items keep their current behavior, including `safeForAuthToken` and `childFrames` when you set them in config.

Every app installed at runtime is treated as third-party, whatever the catalog says. Installs start with **theme** and **language** only. **Interface**, **navigation**, **storage**, and **AI** are granted only after the person confirms in the host dialog. The dialog always appears, and it appears again when an installed app changes its origin, URL, or capabilities. The dialog names the app, its origin, and the capabilities that will be granted. Grants are stored on the install and can be changed later in Settings > Navigation, under the app's **Permissions**, without uninstalling. **Uninstall** there asks first.

**Navigation** for a third-party app opens only paths under its own `app/<id>` route, including descendants. The shell rejects `.` and `..` segments, including percent-encoded forms, before it navigates. A first-party app can still open the shell's built-in routes and the navigation you configured.

**Token for this app's backend** (`app-token`) lets the app call `shellui.getAccessToken()` for a token made for it alone (`aud` is `app:` followed by the catalog slug). Any catalog app may ask for it. When an install or an update asks for it, the dialog also says what the app receives: your account ID, name, email address, company, groups and whether you own the company. A company app that starts asking for it asks each member again. The person can turn it off in **Permissions**. See [App tokens](/features/authentication#app-tokens-for-your-apps-own-backend).

**App storage** (`app-storage`) lets the app call `shellui.appStorage` for JSON documents and files in its own storage-service bucket. The shell never lets the iframe choose `app_id` or `user_id`. A company app that starts asking for it asks each member again. The person can turn it off in **Permissions**. See [App storage](/features/app-storage).

**Sign-in** and **embedded frames** are never granted to a third-party install. A payload that asks for `auth`, `safeForAuthToken`, or `childFrames` does not receive them.

Third-party iframes use `referrerPolicy="no-referrer"`, a sandbox of `allow-same-origin allow-scripts allow-forms` (no popups, no top navigation), and an empty Permissions-Policy `allow` attribute. Their document URL must be HTTPS. `http://localhost` is allowed for local development. Remote icons render in an image element. Inline SVG is not injected.

## Security model

- **One check for every layout.** Runtime installs, a layout read from `localStorage`, and a layout read from Identity all go through the same validator. It refuses `auth`, the shell's own origin, loopback and private hosts (except `http://localhost` in development), traversing paths, more than 100 apps, and a document over 64 KB. The JSON Schema lives in `packages/sdk/schemas/navigation-overlay.v1.json` and is shared with Identity, with a contract test on each side.
- **DNS is not checked.** The host check reads the URL string. It refuses literal loopback, link-local, and private addresses, and names ending in `.localhost`, `.local`, or `.internal`. A public name can still resolve to a loopback or private address. DNS can change after install. The shell does not look up DNS. The confirm dialog shows that origin before a member install is saved.
- **Core paths stay with the shell.** Every installed app lives under `app/`, so `admin` (or your configured admin path), `__settings`, `legal`, `files`, `login`, `marketplace`, `settings`, and anything starting with `__` stay with the shell. A stored app outside `app/` is skipped, and `..` or encoded slashes are refused.
- **Third-party frames get appearance, language, region, and layout only.** They never receive the user, a token, the navigation list, admin data, or service URLs.
- **Short message allowlist.** A third-party frame can send `SHELLUI_INITIALIZED`, `SHELLUI_SETTINGS_REQUESTED`, `SHELLUI_CONTENT_SCROLL`, and the message types of the capabilities it was granted. Anything else is dropped. `SHELLUI_SETTINGS_UPDATED` is accepted only from the shell's own Settings page and cookie preferences page.
- **Honest labels.** A third-party app's navigation label ends with "(third-party)", and its toasts and dialogs are prefixed with the app name.
- **Frames only for installed origins.** The shell renders a third-party frame only when its origin matches an installed app. `http://localhost` is refused outside development. Grants, the token rule, and the settings a frame receives are all chosen by origin, so another path on an installed origin gets the same limits.
- **`frame-src` stays broad.** The shell CSP still allows `https:` in `frame-src`, so it does not limit which apps can be installed. Production builds enforce the policy, including `frame-ancestors 'self'`. `shellui start` sends the same policy as `Content-Security-Policy-Report-Only`. Set `security.csp.enforce` to false to keep report-only on a production build. The installed-origin check above is the control. A host that wants a tighter frame list narrows `frame-src` in config.
- **Layout conflicts.** If another device saved the layout first, the save is refused and the shell reads the newer layout from Identity, never from the device copy. Every removal made on this device that is not saved yet (a revoked capability, an uninstalled app, a reset) stays in force and is applied to the newer layout and to any other edit made meanwhile, until a save that includes it succeeds. Only what this device removed is taken out, so a capability or app added on the other device is kept. A change that only removes access is then saved once more. Any other change gives way to the newer layout, with a toast. If the newer layout cannot be read or the second save fails, the removals stay in force in the shell and a toast says plainly that the change was not saved. A reset that conflicts does not clear the device copy. A reset that succeeds clears every pending removal. The shell takes an `ETag` only from a successful response, and the version of a layout it reads is used for writes only once that layout is committed. A read that a newer edit made stale is dropped and changes nothing, so a later write cannot overwrite the other device's change unseen. Until the first read of the saved layout is committed, the Navigation settings are disabled and any change is refused without a request. When a reset conflicts, the version it reads is sent with the one retry only and never kept, so if that retry fails, the next edit is refused instead of overwriting a layout this device never showed. If the first read does not answer within 15 seconds, Settings says the navigation could not be loaded and offers a retry; a late answer is ignored. While the layout loads, Settings shows a short loading message. When another account or company signs in on the same tab, the previous layout is dropped at once, before the new one is read: the new account starts from its own device copy narrowed by its pending removals, or with nothing installed, also when its read times out. The layout version is kept per user and company, so another account never sends it. A token refresh for the same account does not read the layout again. Each storage call captures the user and company when it starts. If another account or company is active by the time Identity answers, nothing is stored for it: no version, no device copy written or cleared, no pending-removal change. The call returns `scope_changed`, with `stored` saying whether Identity accepted it for the account that made it, and the new account sees no toast. This holds for the conflict read and the second save after a conflict too. When it was stored, the removals it carried are cleared from that account's pending list (in `sessionStorage`), so its "not saved yet" note does not linger, and that account's device copy is removed. A refused write (a conflict, an error or no answer) counts as not stored and changes neither. An install dialog that is open when the account or company changes is closed, and confirming it afterwards installs nothing. An answer meant for an earlier install dialog does nothing. Reset asks for confirmation. Signed in to Identity, it says the reset applies on every device where the account is signed in; otherwise it says it applies on this device.
- **Identity unavailable.** If Identity cannot be reached or refuses a save for any reason other than a conflict, only the device copy is written. Identity still has the older layout, which wins on the next load, so the change counts as not saved: the removals stay in force and a toast says the change was NOT saved. The next save that reaches Identity carries them. A reset that Identity refuses is reported the same way. Once a save or reset reaches Identity, the device copy for that user and company is removed, so a copy left by an earlier failed save cannot bring back, while Identity is down, access that the stored change took away. A failed save that started before the last stored one for that user and company writes no device copy, so an older layout never replaces a newer stored one.
- **Unsaved removals.** They are kept in this tab's `sessionStorage` under the signed-in user and company, so a page reload does not hand the access back. Another account or company signing in on the same tab never gets them. Granting a capability again, or installing the app again, undoes the matching removal. While any are pending, Settings > Navigation says the change is not saved yet.
- **Layout sync.** The shell sends the access token only to an HTTPS layout API on a known origin (the Identity base URL of the shell). The copy kept on the device is not uploaded when someone signs in.

## Customize navigation

When `navigationCustomization.enabled` is true, Settings includes **Navigation**. From there a person can:

- Drag items by their handle to reorder them or move them between sections. Keyboard users press Space on the handle and use the arrow keys, or use the row menu: **Move up**, **Move down**, **Move to** a section
- Rename items and sections in place. Enter or leaving the field saves, Escape cancels, and clearing an item title restores the default. A third-party app keeps its "(third-party)" mark after a rename, and a title cannot match a shell label such as Settings
- Add, rename, reorder and delete sections. Deleting a section moves its items out of it and uninstalls nothing
- Undo the last changes (up to 10) with **Undo** or Ctrl/Cmd+Z
- Hide or show unlocked items. `locked: true` stays visible and shows a locked state
- Uninstall an app that was installed from Shellui Marketplace
- Turn `ui`, `navigate`, `storage`, `ai`, `app-token`, and `app-storage` off for a third-party app without uninstalling it. The change applies on the next message from that frame
- Reset navigation to the build-time `shellui.config.json` list

Changes save as you make them, and the sidebar updates at once with no page refresh. Settings runs in its own frame, so the shell tells its other documents (the sidebar frame and other tabs of the same origin) through a `BroadcastChannel` named `shellui:navigation-overlay`. The message carries no layout. Each receiver reads the saved layout again through its own storage and validates it.

## shellui add

```bash
shellui add notes
shellui add notes --api-url https://api.marketplace.shellui.com
shellui add notes --allow-auth
```

The CLI reads `GET {apiUrl}/api/apps/<app-id>`. The default `apiUrl` is `https://api.marketplace.shellui.com`. It appends a `NavigationItem` to `shellui.config.json` (or `shellui.navigation.config.json` when config is split). The URL must be HTTPS. The CLI decides for itself whether an app is official: its origin has to be on a short built-in list (`https://admin.shellui.com`, `https://dashboard.shellui.com`, `https://files.shellui.com`). Other `shellui.com` hosts are not official. The catalog's own flags are ignored. A non-official app that sets `safeForAuthToken` is refused unless you pass `--allow-auth`. Paths that the shell keeps for itself (`admin`, `app`, `__settings`, `legal`, `files`, `login`, `marketplace`, `settings`) are refused. An existing path is left unchanged and the command exits with an error. The command prints the name, path, URL, whether the URL is official, and whether the token will be shared.

## SDK

From the marketplace frame only:

```ts
await shellui.marketplace.listInstalledApps();
await shellui.marketplace.installApp({
  id: 'notes',
  name: 'Notes',
  url: 'https://notes.example.com/',
  thirdParty: true,
  capabilities: ['ui', 'storage'],
});
await shellui.marketplace.uninstallApp('notes');
await shellui.marketplace.pinApp('notes', false);
```

Listed apps carry `source` (`user` or `company`) and `pinned`. To open an app, call `shellui.navigate('/' + app.path)`. The host rejects `shellui.marketplace.*` messages from every other origin.

`installApp` rejects with an error whose message is a key: `confirmation_declined`, `third_party_disabled`, `marketplace_disabled`, `origin_in_use` (a config item already uses that origin, so the app is part of this shell), `invalid_request`, `too_many_apps`, `not_saved`, `install_failed`, or `timeout`. The shell logs the app id, the step and the reason in the console. Older shells may also answer `path_reserved`.
