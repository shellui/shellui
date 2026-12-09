---
title: Build the docs site
sidebar_label: Docs site
description: 'How docs.shellui.com pulls in the identity, storage, hosting, email, and AI service docs at build time, and how to build it locally.'
---

The site at [docs.shellui.com](https://docs.shellui.com) is the Docusaurus site in `tools/docusaurus`. It renders the Shellui docs from `docs/` and the docs of each Shellui service, fetched at build time from the service repositories.

| Service  | Repository                                                              | URL                                                                          |
| -------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Identity | [shellui/identity-service](https://github.com/shellui/identity-service) | [docs.shellui.com/identity](https://docs.shellui.com/identity)               |
| Storage  | [shellui/storage-service](https://github.com/shellui/storage-service)   | [docs.shellui.com/storage](https://docs.shellui.com/storage)                 |
| Hosting  | [shellui/hosting-service](https://github.com/shellui/hosting-service)   | [docs.shellui.com/hosting/actions](https://docs.shellui.com/hosting/actions) |
| Email    | [shellui/email-service](https://github.com/shellui/email-service)       | [docs.shellui.com/email](https://docs.shellui.com/email)                     |
| AI       | [shellui/ai-service](https://github.com/shellui/ai-service)             | [docs.shellui.com/ai](https://docs.shellui.com/ai)                           |

ai-service uses the same fetch. Its sidebar file is `docs/sidebars.js` (sidebar id `aiSidebar`). That sidebar lists the gateway handbook (`/ai/mcp`), device login, and configuration.

`AI_DOCS_REF` defaults to `main`. When that ref has no `docs/` folder, the fetch skips ai-service and the build continues. The build fails when identity, storage, hosting, or email has no docs folder.

Each service shows up under **Services** in the navbar, with its own sidebar. The **Shellui** navbar item links to the main docs. The navbar shows which docs you are reading: **Shellui** is highlighted on main docs pages, and on a service page the dropdown takes that service's name, for example **Identity**, and highlights it. Page paths match the old per-service sites, so `identity.docs.shellui.com/scim` becomes `docs.shellui.com/identity/scim`.

## Build locally

From the repository root:

```bash
pnpm install
pnpm docs:start   # dev server on http://localhost:3000 with live reload
pnpm docs:build   # production build in tools/docusaurus/build
pnpm docs:serve   # serve that build
```

`docs:start` and `docs:build` run `pnpm docs:fetch` first. Search only works on a built site, so use `pnpm docs:build` then `pnpm docs:serve` to try it ([Search](#search)). Run the fetch on its own to refresh the service docs without building:

```bash
pnpm docs:fetch
```

### Edit service docs with live reload

Clone the services next to this repository:

```text
workspace/
├── shellui/
├── identity-service/
├── storage-service/
├── hosting-service/
├── email-service/
└── ai-service/
```

With the default `DOCS_SOURCE=auto`, `docs:fetch` uses `../<service>/docs` in place when it exists, so `pnpm docs:start` reloads as you edit files in the service checkout. Services that are not cloned next to this repository are fetched from GitHub.

### Build from GitHub only

To build exactly what CI builds, ignoring sibling checkouts:

```bash
DOCS_SOURCE=remote pnpm docs:build
```

## Search

The search button in the navbar, or **Ctrl+K** (**Cmd+K** on a Mac), opens a search over every page of the main docs and of each service. Results link to the page and to the matching section.

Search is [Pagefind](https://pagefind.app). It runs in the browser from static files, with no search server and no third party service.

### How indexing works

1. `pnpm docs:build` runs `docusaurus build`, then `pagefind`, which reads the built HTML in `tools/docusaurus/build`.
2. The settings are in `tools/docusaurus/pagefind.yml`. Pagefind indexes the `<article>` of each page, so the navbar, sidebars, and footer stay out. Breadcrumbs, the mobile table of contents, the page footer, and heading anchors are excluded.
3. Pagefind writes the index and its interface to `build/pagefind/`. It is part of the published artifact, and the browser fetches only the index chunks that match a query.
4. The navbar item `{type: 'search', position: 'right'}` in `docusaurus.config.js` places the button. `src/theme/NavbarItem/SearchNavbarItem.js` renders the swizzled `tools/docusaurus/src/theme/SearchBar/` on desktop and on mobile. The first hover, focus, click, or shortcut loads the Pagefind interface. Nothing from Pagefind loads before that.

Every docs instance is indexed because Pagefind reads the HTML, not the Docusaurus plugins. A service added to `tools/docusaurus/services.js` is searchable after the next build, with no search settings to change.

### What to expect

- **Built site only.** `pnpm docs:start` has no index. The button then shows "Search is unavailable right now", plus the build commands in a development build. Run `pnpm docs:build`, then `pnpm docs:serve`.
- **Whole words and word starts.** `device` finds `device login`. A typo such as `supabse` finds nothing, because Pagefind does not correct spelling.
- **Same origin files.** Search loads `/pagefind/` scripts, a worker, and a WebAssembly file from the docs origin. A Content Security Policy for the docs site must allow `worker-src 'self'` and `'wasm-unsafe-eval'` in `script-src`. GitHub Pages sends no CSP today.
- **Exclude content.** Add a selector to `exclude_selectors` in `pagefind.yml`.

## Configuration

`docs:fetch` reads these environment variables. `<ID>` is `IDENTITY`, `STORAGE`, `HOSTING`, `EMAIL`, or `AI`.

| Variable             | Default                | Effect                                                                                          |
| -------------------- | ---------------------- | ----------------------------------------------------------------------------------------------- |
| `DOCS_SOURCE`        | `auto`                 | `auto` tries a sibling checkout, then GitHub. `local` requires a sibling. `remote` uses GitHub. |
| `DOCS_SERVICES_DIR`  | parent of this repo    | Folder that holds the sibling checkouts                                                         |
| `DOCS_SERVICES`      | all                    | Comma separated ids to include, for example `identity,email`                                    |
| `DOCS_ALLOW_MISSING` | unset                  | Set to `1` to build without a service that cannot be fetched (for example offline)              |
| `DOCS_GITHUB_TOKEN`  | unset                  | Token for remote clones, only needed if a service repository becomes private                    |
| `<ID>_DOCS_REF`      | `main`                 | Branch, tag, or commit to fetch, for example `IDENTITY_DOCS_REF=v0.6.0`                         |
| `<ID>_DOCS_REPO`     | `shellui/<id>-service` | GitHub repository, for example a fork                                                           |
| `<ID>_DOCS_PATH`     | unset                  | Path to a local `docs/` folder. Forces local mode for that service                              |
| `<ID>_DOCS_SOURCE`   | `DOCS_SOURCE`          | `auto`, `local`, or `remote` for one service                                                    |

The list of services lives in `tools/docusaurus/services.js`. Adding a service there adds its docs instance, its folder, and its navbar entry.

## How it works

1. `tools/docusaurus/scripts/fetch-service-docs.js` resolves each service:
   - **Local:** the sibling `docs/` folder is used where it is, no copy.
   - **Remote:** a shallow, sparse clone that only checks out `docs/` and the sidebar file, copied to `tools/docusaurus/.services/<id>/`. That folder is gitignored.
2. It writes `tools/docusaurus/.services/manifest.json` with the path, mode, ref, and commit of each service.
3. `docusaurus.config.js` reads the manifest and adds one `@docusaurus/plugin-content-docs` instance per service, with its own `id`, `routeBasePath`, and sidebar. If the manifest is missing, the config runs the fetch itself.

### Sidebars

A service sidebar is read as data. The fetch script does not run the file from the service repository.

The first file found is used:

1. `docs/sidebars.json`
2. `docs/sidebars.js`
3. `tools/docusaurus/sidebars.json`
4. `tools/docusaurus/sidebars.js`

JSON is used as written. A JavaScript file is accepted when it is data, or when it only defines local helpers that return objects (the `category` and `doc` helpers in the service handbooks). A file that calls `require`, `eval`, or `Function` is ignored.

When no sidebar file is found, or the file is not that data, the site writes a sidebar that lists every doc in the service `docs/` folder.

The result is written to `tools/docusaurus/.services/<id>/sidebars.js` as a `module.exports` assignment of JSON. Docusaurus loads that generated file. The navbar entry opens the first sidebar id in it.

### Compatibility with the main site

Service docs were written for their own Docusaurus site. The main site adjusts them at build time with `tools/docusaurus/plugins/remark-service-links.js`:

- Relative links that leave `docs/`, such as `[PUBLISH.md](../PUBLISH.md)`, become links to the file on GitHub at the fetched ref. Images that leave `docs/` use `raw.githubusercontent.com`.
- Links to the old hosts, such as `https://identity.docs.shellui.com/scim`, become internal links such as `/identity/scim`.
- Images and files inside `docs/`, such as `docs/examples/verify-shellui-webhook.mjs`, are bundled by Docusaurus like any other doc asset. Keep service images inside `docs/` and link them with a relative path. Absolute paths such as `/img/…` resolve against the main site's `static/` folder, not the service's.

Other safeguards:

- Each service is a separate docs instance, so doc ids such as `index` or `configuration` never collide across services.
- `onBrokenLinks: 'throw'` covers links inside service docs and links between services. A broken link in a service fails the docs build here.
- `onDuplicateRoutes: 'throw'` stops the build if a page in `docs/` claims a service path such as `/identity`.
- All repositories use Docusaurus 3 with the default MDX parser and no extra plugins, so service docs that build in their own repository build here.

## CI and deploys

`.github/workflows/deploy-docs.yml` has two jobs.

The build job checks out this repository with `persist-credentials: false` and `contents: read`. It runs `pnpm run docs:fetch` with `DOCS_SOURCE=remote`, then builds the site. It runs on:

- pushes to `main`, `develop`, and `master` that touch the docs
- pull requests that touch the docs (build only)
- `workflow_dispatch`, from the Actions tab or from a service repository
- `repository_dispatch` with the type `service-docs-updated` (older service repositories)
- a daily schedule at 05:17 UTC, so service docs changes are published, and indexed for search, within a day without a token in each service repository

The deploy job runs for `main` and `master`, and not for a pull request. It publishes the built site with GitHub Pages permissions (`pages: write` and `id-token: write`). It does not check out the repository and it does not run Node.

Set the GitHub Pages source to GitHub Actions before the first deploy from this workflow. The site artifact includes `CNAME`, so the custom domain stays `docs.shellui.com`.

Set the repository variables `IDENTITY_DOCS_REF`, `STORAGE_DOCS_REF`, `HOSTING_DOCS_REF`, `EMAIL_DOCS_REF`, or `AI_DOCS_REF` to publish a tag instead of `main`.

## Service repository setup

Each service repository needs two changes, made in that repository.

### 1. Ask for a rebuild when docs change

This step is optional. Without it, the daily schedule publishes the change within a day. With it, the site rebuilds right after the push.

Create a fine-grained token with **Actions: Read and write** on `shellui/shellui`. That token does not need Contents write. Save it as the secret `DOCS_DISPATCH_TOKEN` in the service repository. Then add `.github/workflows/docs-dispatch.yml`:

```yaml
name: Request docs rebuild

on:
  push:
    branches:
      - main
    paths:
      - 'docs/**'
      - 'docs/sidebars.js'
      - 'docs/sidebars.json'
      - 'tools/docusaurus/sidebars.js'
  workflow_dispatch:

permissions:
  contents: read

jobs:
  dispatch:
    runs-on: ubuntu-latest
    steps:
      - name: Ask shellui/shellui to rebuild docs.shellui.com
        env:
          GH_TOKEN: ${{ secrets.DOCS_DISPATCH_TOKEN }}
          SERVICE: ${{ github.event.repository.name }}
          SHA: ${{ github.sha }}
        run: |
          gh api --method POST \
            repos/shellui/shellui/actions/workflows/deploy-docs.yml/dispatches \
            -f ref=main \
            -f "inputs[service]=$SERVICE" \
            -f "inputs[sha]=$SHA"
```

Older repositories can still send `repository_dispatch` with type `service-docs-updated`. Prefer the workflow dispatch above.

### 2. Stop deploying docs from the service

Once docs.shellui.com serves the service docs:

- Delete `.github/workflows/deploy-docs.yml`, `tools/generate-docs.sh`, and the `tools/docusaurus/` site. Move `tools/docusaurus/sidebars.js` to `docs/sidebars.js` first so the sidebar is kept.
- Keep the old host working by publishing a redirect to its `gh-pages` branch. GitHub Pages serves `404.html` for every unknown path, so one file covers deep links:

```html
<!doctype html>
<meta charset="utf-8" />
<title>Moved to docs.shellui.com</title>
<script>
  location.replace(
    'https://docs.shellui.com/identity' + location.pathname + location.search + location.hash,
  );
</script>
<meta
  http-equiv="refresh"
  content="0; url=https://docs.shellui.com/identity"
/>
```

Save it as both `index.html` and `404.html`, with the matching service path, next to the existing `CNAME` file.
