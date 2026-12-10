// Language-specific label/title
export type LocalizedString =
  | string
  | {
      en: string;
      fr: string;
      [key: string]: string; // Allow other language codes
    };

/** Drawer position when opening a link in a drawer (optional, used when openIn === 'drawer'). */
export type DrawerPosition = 'top' | 'bottom' | 'left' | 'right';

/** Layout mode: 'sidebar' (default) shows navigation sidebar; 'sidebar-inset' is sidebar with a padded, rounded main frame; 'fullscreen' shows only content area; 'windows' shows a taskbar with start menu and multi-window desktop; 'app-bar' shows a compact top bar; 'app-bar-inset' is app-bar with the same padded, rounded main frame as sidebar-inset; 'floating' is glass chrome over full-bleed content (bottom tabs on phone/tablet, floating sidebar on desktop). */
export type LayoutType =
  'sidebar' | 'sidebar-inset' | 'fullscreen' | 'windows' | 'app-bar' | 'app-bar-inset' | 'floating';

/** Map legacy layout ids (e.g. early `cupertino`) onto current LayoutType. */
export function normalizeLayoutType(layout: string | null | undefined): LayoutType | undefined {
  if (!layout) return undefined;
  if (layout === 'cupertino') return 'floating';
  return layout as LayoutType;
}

export interface NavigationItem {
  label: string | LocalizedString;
  /**
   * Route of the item (`docs`). The first segment `app` is kept for installed apps.
   * @pattern ^(?!/*[Aa][Pp][Pp](/|$))
   */
  path: string;
  url: string;
  icon?: string; // Path to SVG icon file (e.g., '/icons/book-open.svg')
  /** When true, hide this item from the sidebar and 404 page; route remains valid and item still appears in Develop settings. */
  hidden?: boolean;
  /**
   * When true, people cannot hide or remove this item.
   * The route stays in navigation even if a runtime overlay lists its path.
   */
  locked?: boolean;
  /** When true, hide this item from navigation when the user is not authenticated. */
  hideWhenLoggedOut?: boolean;
  /** When true, navigating to this route requires authentication and redirects to login with a next URL. */
  requiresAuth?: boolean;
  /** When true, this item is available only when Settings > Advanced > Developer features is enabled. */
  requiresDevMode?: boolean;
  /** When true, this item is available only to staff users (`isStaff`). */
  requiresStaff?: boolean;
  /** When true, hide this item on mobile (sidebar sheet). Has no effect if hidden is true. */
  hiddenOnMobile?: boolean;
  /** When true, hide this item on desktop (sidebar). Has no effect if hidden is true. */
  hiddenOnDesktop?: boolean;
  /** How to open this link: 'default' (navigate in main area), 'modal', 'drawer', or 'external' (target="_blank"). */
  openIn?: 'default' | 'modal' | 'drawer' | 'external';
  /** When true, the app uses hash-based routing (e.g. /#/path). If omitted, inferred from url containing /#/. */
  useHashRouter?: boolean;
  /** Optional drawer position when openIn === 'drawer'. Default is 'right' if omitted. */
  drawerPosition?: DrawerPosition;
  /** Sidebar position: 'start' (default) or 'end'. End items are rendered in the sidebar footer. */
  position?: 'start' | 'end';
  /** URL to display as a settings panel in Settings > Applications. When set, the nav item appears in the Applications group. */
  settings?: string;
  /**
   * Trust control for auth token sharing to iframe apps.
   * - undefined/false: untrusted (default), access token is not shared
   * - true: trusted, access token can be shared (opt-in)
   */
  safeForAuthToken?: boolean;
  /**
   * App id for app tokens (`shellui.getAccessToken()`), lowercase like a catalog slug
   * (`kanban`, `acme/kanban`). The app's tokens carry `aud: app:<appId>`. Omit and the
   * app gets no app token.
   * @maxLength 80
   * @pattern ^[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)?$
   */
  appId?: string;
  /**
   * Lets this app change shell settings (theme, language, layout). Off when
   * omitted. Installed marketplace apps never get it.
   */
  canUpdateSettings?: boolean;
  /**
   * Identity server for this embedded app when it is not the shell `backend`.
   * The shell keeps a separate session and sends this URL plus that session's
   * access token. Omit to use the shell backend and token.
   * The shell token is never sent when this server differs.
   */
  backend?: AppBackendConfig;
  /**
   * Lets this app host other Shellui apps in its own iframes (`createAppFrame`).
   * Off when omitted. Only exact origins listed here are accepted.
   */
  childFrames?: ChildFramesConfig;
  /**
   * Email service for this app. Omit to use the shell `email` when the app uses
   * the shell identity server. When `backend` names a different server and this
   * is omitted, the app receives no email URL.
   */
  email?: EmailConfig;
  /**
   * Storage service for this app. Same fallback as `email`.
   */
  storage?: StorageConfig;
  /**
   * Hosting service for this app. Same fallback as `email`.
   */
  hosting?: HostingConfig;
  /**
   * AI service for this app. Same fallback as `email`.
   */
  aiService?: AiServiceConfig;
}

export interface NavigationGroup {
  /** Set by the shell when it merges a navigation layout. Do not set it in the config. */
  key?: string;
  title: string | LocalizedString;
  items: NavigationItem[];
  /** Sidebar position: 'start' (default) or 'end'. End groups are rendered in the sidebar footer. */
  position?: 'start' | 'end';
}

export type {
  ThemeColors,
  ThemeColorsMode,
  ThemeDefinition,
  ThemeFonts,
  ThemeInput,
  ThemeRef,
  ThemesConfig,
} from '../theme/types';

import type { ThemeDefinition, ThemeRef, ThemesConfig } from '../theme/types';

/** Sentry error reporting configuration. Only used in production; ignored in dev. */
export interface SentryConfig {
  /** Sentry DSN (Data Source Name). Required for Sentry to receive events. */
  dsn: string;
  /** Environment name (e.g. 'production', 'staging'). Shown in Sentry dashboard. */
  environment?: string;
  /** Release identifier (e.g. git SHA or version). Used for release-based grouping. */
  release?: string;
}

/**
 * Cookie consent categories for privacy-friendly grouping in the UI.
 * - strict_necessary: Required for the app to work; typically no consent needed.
 * - functional_performance: Analytics, performance, preferences.
 * - targeting: Advertising, personalisation.
 * - social_media_embedded: Social widgets, embedded content.
 */
export type CookieConsentCategory =
  'strict_necessary' | 'functional_performance' | 'targeting' | 'social_media_embedded';

/**
 * Definition of a cookie that can be toggled by the user via cookie consent.
 * Host is the unique key: use it to gate features (e.g. getCookieConsentAccepted('sentry.io')).
 */
export interface CookieDefinition {
  /** Display name for the cookie (e.g. "Sentry Error Reporting"). */
  name: string;
  /** Host or domain the cookie belongs to (e.g. "sentry.io", ".example.com"). Unique key for consent and feature gating. */
  host: string;
  /** Duration in seconds (e.g. 31536000 for 1 year). */
  durationSeconds: number;
  /** Type label for clarity (e.g. "first_party", "third_party", "http_only"). */
  type: string;
  /** Category for grouping in the consent UI. */
  category: CookieConsentCategory;
  /** Optional short description shown in the consent / settings UI. Can be a string or localized object with language keys. */
  description?: LocalizedString;
}

/**
 * Cookie consent configuration. Accepted hosts are stored in settings; store
 * consentedCookieHosts when user submits so we can detect new cookies and re-prompt while keeping existing approvals.
 */
export interface CookieConsentConfig {
  /** List of cookies the app may use. User consent is collected per category/cookie. */
  cookies: CookieDefinition[];
}

export interface LegalDocumentsConfig {
  privacyPolicy?: string;
  termsOfService?: string;
  legalNotice?: string;
  dataProcessingAgreement?: string;
}

/** Supported backend providers for auth/API communication. */
export type BackendType = 'shellui' | 'supabase';

/** Supported auth login methods that can be declared in config. */
export type BackendLoginMethod = 'password' | 'oauth' | 'magic_link' | 'web3';

/** Optional login capabilities declared by app config for immediate UI rendering. */
export interface BackendLoginConfig {
  /** Enabled login methods shown by the Login view. */
  methods?: BackendLoginMethod[];
  /** OAuth providers used when oauth is enabled (e.g. ["github"]). */
  oauthProviders?: string[];
  /** Full-bleed iframe URL for the login left panel (wins over panelImage). */
  panelUrl?: string;
  /** Centered, ratio-preserving image for the login left panel. */
  panelImage?: string;
}

/** Same-origin BFF auth for HttpOnly refresh cookies (see docs/features/security.md). */
export interface BffAuthConfig {
  /**
   * Shell-host refresh cookie (`shellui_refresh` on `/api/auth`).
   * `false` turns the routes off. The page then calls identity itself and
   * stores the refresh token in sessionStorage.
   * `true`, or leaving this out, mounts `/api/auth/*` on `shellui start` and
   * `serve:dist`. The page uses them only after `GET /api/auth/session`
   * returns `{ "ready": true }`. A static host without those routes keeps
   * the sessionStorage refresh token.
   */
  enabled?: boolean;
  /** HttpOnly cookie name. Default: `shellui_refresh`. */
  cookieName?: string;
}

/** Shell document security headers (CSP, staged rollout). */
export interface CspConfig {
  /**
   * Emit an enforcing `Content-Security-Policy` header.
   * Production builds enforce unless this is false. `shellui start` stays report-only unless this is true.
   */
  enforce?: boolean;
  /**
   * Emit `Content-Security-Policy-Report-Only`.
   * Default: true when the shell is not enforcing CSP.
   */
  reportOnly?: boolean;
  /** Optional CSP violation report endpoint (`report-uri` / `report-to`). */
  reportUri?: string;
  /** Extra hosts for `connect-src` (companion APIs, analytics, etc.). */
  connectSrc?: string[];
  /** Extra hosts for `frame-src` (companion iframes). */
  frameSrc?: string[];
}

/**
 * Host security options. Additive namespace for postMessage, CSP, BFF auth, etc.
 */
export interface SecurityConfig {
  /**
   * Extra http(s) origins (or absolute URLs) allowed for Shellui postMessage traffic.
   * Unioned with origins derived from navigation, storage, and admin URLs.
   */
  allowedMessageOrigins?: string[];
  bffAuth?: BffAuthConfig;
  csp?: CspConfig;
}

/**
 * Desktop (Tauri) sign-in. Ignored in the browser, so the web OAuth redirect stays as it is.
 * The scheme must match the OAuth application's `desktop_redirect_scheme`.
 */
export interface AuthConfig {
  /**
   * Custom URL scheme for Tauri sign-in, such as `shellui-playground`.
   * Lowercase. Not `http`, `https`, or another browser scheme.
   */
  desktopScheme?: string;
}

/** Child apps an embedded app may host, and the identity servers they may use. */
export interface ChildFramesConfig {
  /** Exact origins of child apps, such as `https://admin.shellui.com`. No wildcards. */
  origins: string[];
  /**
   * Exact origins of identity servers a child may sign in to, such as
   * `https://id.eu.shellui.com`. The shell keeps a separate session per server
   * and never sends its own token to a child. Omit to give children no token.
   */
  backendOrigins?: string[];
  /**
   * Exact origins of service URLs (email, storage, hosting) a host may pass to
   * a child with `ShelluiFrame` or `createAppFrame`, such as
   * `https://storage.eu.shellui.com`. No wildcards. A URL outside this list, or
   * a missing one, reaches the child as `null`. Omit to send children no service URLs.
   */
  serviceOrigins?: string[];
}

/**
 * Identity server for one embedded app when it differs from the shell `backend`.
 * `type` defaults to the shell backend type. `companyId` is not copied from the shell.
 */
export interface AppBackendConfig {
  /** `shellui` or `supabase`. When omitted, the shell backend type is used. */
  type?: BackendType;
  /** Base URL of this app's identity server. */
  url: string;
  /** Tenant id for this server. Not taken from the shell `backend.companyId`. */
  companyId?: string | number;
  /** Public key when `type` is `supabase`. */
  publishableKey?: string;
  /**
   * `upstream`: the shell gets the app session by OAuth token exchange (RFC 8693),
   * trading its own access token at this server. Recommended for Shellui regions.
   * Any other value, such as `google`, is the OAuth provider for silent sign-in.
   * When omitted, the shell uses the first `backend.login.oauthProviders` entry.
   */
  provider?: string;
}

/** Backend API configuration. */
export interface BackendConfig {
  /** Backend provider type. */
  type: BackendType;
  /** Base URL used to access backend APIs. */
  url: string;
  /** Admin route pathname (e.g. "/admin"). Used as Shell route path for embedded admin panel. */
  adminPathname?: string;
  /** Admin content URL loaded in the admin route view (e.g. "https://example.com/admin"). */
  adminUrl?: string;
  /**
   * Public origin (or full URL) of this shell, where `/login` and OAuth `/login/callback` live.
   * The shell allowlists this origin. It is not the iframe admin app (`adminUrl`).
   * Example: `https://app.example.com` or `http://127.0.0.1:4000`.
   */
  loginUrl?: string;
  /** Optional Supabase publishable key (public key). */
  publishableKey?: string;
  /** Optional login capabilities used by frontend for immediate rendering. */
  login?: BackendLoginConfig;
  /** Optional tenant id used for multi-tenant shellui-auth calls. */
  companyId?: string | number;
}

/**
 * Optional storage-service wiring for the shell and admin panel.
 * When set, admin shows the Storage sidebar (files explorer, statistics, Django admin).
 * Settings → Storage (quota) appears when `url` is set, unless `showInSettings` is false.
 * Shellui will also use this for the SDK file API (`shellui.storage`).
 */
export interface StorageConfig {
  /** Base URL of storage-service (e.g. `http://localhost:8001`). */
  url: string;
  /** Files explorer app URL embedded under Admin → Storage → Files (e.g. `http://localhost:5175/`). */
  filesUrl?: string;
  /**
   * When false, hide Settings → Storage even if `url` is set.
   * Admin Storage is unaffected. Default: true.
   */
  showInSettings?: boolean;
}

/**
 * On-device AI product feature (Ollama + browser / WebLLM).
 * Distinct from the per-user Settings → AI “Allow apps to use AI” toggle.
 */
export interface AiConfig {
  /**
   * Deploy-time opt-in for the whole AI feature. Default: false.
   * Only `true` enables it. Otherwise: no AiBridge, no Settings → AI, SDK AI calls answer
   * `unavailable`, and no WebLLM chunk/worker is loaded. Opt in with `"ai": { "enabled": true }`.
   */
  enabled?: boolean;
}

/**
 * Optional hosting-service wiring for `shellui deploy` preview uploads.
 * Preview sites expire after 7 days unless redeployed to the same slug.
 */
export interface HostingConfig {
  /** Base URL of hosting-service (e.g. `http://localhost:8002`). */
  url: string;
  /**
   * Optional public base for browsable app URLs when different from `url`
   * (e.g. CDN or path-style gateway). The deploy API returns `urls` when possible.
   */
  publicUrl?: string;
  /**
   * Optional preview site slug. When set, `shellui deploy` redeploys to this slug
   * (must belong to your company and user). When omitted, each deploy gets a new slug.
   */
  slug?: string;
  /** @deprecated Use `slug` instead. */
  app?: string;
  /**
   * When false, hide Admin → Hosting even if `url` is set.
   * Default: true when `url` is set. Does not affect `shellui deploy`.
   */
  showInAdmin?: boolean;
}

/**
 * Optional email-service wiring for Admin → Email and iframe apps.
 * The shell never invents a URL: without `url`, apps get no email service.
 */
export interface EmailConfig {
  /**
   * Base URL of email-service.
   * Required for apps to get email. There is no built-in default.
   * Local: `http://localhost:8003`.
   */
  url?: string;
  /**
   * When false, hide Admin → Email.
   * Default: true (shown) when `email` is set.
   */
  showInAdmin?: boolean;
}

/**
 * Optional ai-service wiring for Admin → AI and iframe apps.
 * The shell never invents a URL: without `url`, apps get no ai service.
 */
export interface AiServiceConfig {
  /**
   * Base URL of ai-service.
   * Required for apps to get AI. There is no built-in default.
   * Local: `http://localhost:8006`.
   */
  url?: string;
  /**
   * Full Shellui account MCP URL (path must be exactly `/mcp`).
   * When set, Settings shows this URL for MCP / AI agents, even if
   * `backend.companyId` is also set (as on the dashboard).
   * Use this for the global MCP (saas tools), for example
   * `https://ai.example/mcp` or `http://localhost:8008/mcp`.
   * Omit it in a regional project so Settings can use
   * `{url}/c/{companyId}/mcp`.
   */
  mcpUrl?: string;
  /**
   * When false, hide Admin → AI.
   * Default: true (shown) when `aiService` is set.
   */
  showInAdmin?: boolean;
}

/**
 * Custom navigation section for the staff administration panel.
 * Admin app URL remains `backend.adminUrl` / `backend.adminPathname`.
 * v1 is a flat list only (no nested groups).
 */
export interface AdministrationConfig {
  /** Section title shown in the admin sidebar below Dashboard. */
  title: string | LocalizedString;
  /**
   * Flat list of navigation items (same shape as top-level `navigation` items).
   * Order is preserved in the admin sidebar.
   */
  navigation: NavigationItem[];
}

/**
 * Brand asset path, or separate light/dark files when CSS theming is not enough
 * (typical for full-color PNGs). A single SVG/PNG is recolored for light/dark via CSS.
 */
export type ThemeAsset =
  | string
  | {
      light: string;
      dark: string;
    };

export interface ShellUIConfig {
  port?: number;
  title?: string;
  /** App version string (e.g. "1.2.0"). Shown in Settings > System > Update app. */
  version?: string;
  /** Favicon path (e.g. '/favicon.svg'). Used for the document link rel="icon". */
  favicon?: string;
  /**
   * Small square app icon (e.g. '/app-icon.svg').
   * Shown in the sidebar header, app-bar, and windows start menu.
   * Use a string for SVG/mono icons (auto light/dark via CSS), or `{ light, dark }` for paired PNGs.
   */
  appIcon?: ThemeAsset;
  /**
   * Logo path (e.g. '/logo.svg'). Wider wordmark; use a string or `{ light, dark }` pair.
   * Prefer `appIcon` for the small square mark in chrome.
   */
  logo?: ThemeAsset;
  language?: string | string[]; // Single language code or array of enabled language codes (e.g., 'en' or ['en', 'fr'])
  /** Layout mode: 'sidebar' (default) or 'fullscreen'. Fullscreen shows only content with no navigation. */
  layout?: LayoutType;
  /** When set, opening the app at "/" redirects to this path (e.g. "/playground"). */
  start_url?: string;
  navigation?: (NavigationItem | NavigationGroup)[];
  /**
   * Custom navigation for the staff admin panel (below Dashboard).
   * Propagated to the admin iframe via SDK settings. See Administration docs.
   */
  administration?: AdministrationConfig;
  /**
   * Storage-service connection. Propagated to iframes via SDK settings.
   * Enables Admin → Storage when `url` is set. Settings → Storage (quota) is shown
   * when `url` is set unless `storage.showInSettings` is false.
   */
  storage?: StorageConfig;
  /**
   * On-device AI (Ollama + browser WebLLM). Disabled by default; set `enabled: true` to
   * show Settings → AI and accept SDK AI calls. `@mlc-ai/web-llm` is never loaded otherwise.
   * See docs/features/ai.md. Distinct from Settings → AI “Allow apps to use AI”.
   */
  ai?: AiConfig;
  /**
   * Hosting-service connection. Propagated to iframes via SDK settings.
   * Enables `shellui deploy` when `url` is set.
   */
  hosting?: HostingConfig;
  /**
   * Email-service connection. Propagated to iframes via SDK settings.
   * Without `url`, the shell sends no email service (`null`).
   * `showInAdmin: false` hides Admin → Email.
   */
  email?: EmailConfig;
  /**
   * AI-service connection. Propagated to iframes via SDK settings.
   * Without `url`, the shell sends no ai service (`null`).
   * `showInAdmin: false` hides Admin → AI.
   */
  aiService?: AiServiceConfig;
  /**
   * Single theme: built-in name, path to a theme JSON/folder, or inline theme object.
   * When set without `themes`, only this theme is available in the selector.
   */
  theme?: ThemeRef;
  /**
   * Available themes for the app.
   * - Array of built-in names, paths, or inline objects
   * - Map of id → name | path | object
   * After CLI load, resolved to a `ThemeDefinition[]` for the runtime.
   */
  themes?: ThemesConfig | ThemeDefinition[];
  /**
   * Directory of theme JSON files (one `.json` per theme) with optional sibling
   * `<name>/fonts/` folders. Resolved by the CLI at load/build time.
   */
  themesDir?: string;
  /**
   * Active theme name on first visit (and when no user preference is stored).
   * Prefer this over `defaultTheme`.
   */
  activeTheme?: string;
  /**
   * Default theme name. Alias of `activeTheme` (kept for backward compatibility).
   */
  defaultTheme?: string;
  /** Sentry error reporting. Load from env (e.g. SENTRY_DSN). Only active in production builds. */
  sentry?: SentryConfig;
  /** Backend communication config. Defaults to undefined (no backend integration). */
  backend?: BackendConfig;
  /**
   * Desktop sign-in scheme for a Tauri shell. See `auth.desktopScheme`.
   * Browser shells ignore this block.
   */
  auth?: AuthConfig;
  /** Host security (postMessage allowlist, BFF auth, CSP: see docs/features/security.md). */
  security?: SecurityConfig;
  /**
   * Shellui Marketplace. `true` opts in with the public defaults
   * (marketplace URL, API URL, third-party installs, and navigation overlay storage).
   * An object overrides only the fields you set.
   */
  marketplace?: boolean | MarketplaceConfig;
  /** Cookie consent: list of cookies by category; accepted ids are stored in settings. */
  cookieConsent?: CookieConsentConfig;
  /** Legal documents content rendered as markdown. */
  legalDocuments?: LegalDocumentsConfig;
  /**
   * CLI-only companion for `shellui start`. Spawn `run` and/or follow `url`.
   * Stripped before the config is sent to the browser.
   */
  dev?: DevConfig;
}

/** Where a signed-in person's navigation overlay is stored. */
export type NavigationStorageMode = 'auto' | 'localStorage' | 'api';

/**
 * User-level navigation changes (order, hidden items, installed apps).
 * `auto` syncs with Shellui Identity when the person is signed in and Identity
 * is configured, and uses localStorage otherwise.
 */
export interface NavigationCustomizationConfig {
  /** When false, the shell ignores the runtime overlay. Default: true when marketplace is on. */
  enabled?: boolean;
  /** `auto` (default), `localStorage`, or `api`. */
  storage?: NavigationStorageMode;
  /**
   * Identity base URL, or the full navigation-overlay endpoint.
   * When omitted, the shell uses `backend.url` plus `/api/v1/navigation-overlay`.
   */
  apiUrl?: string;
}

/**
 * Shellui Marketplace.
 * `true` selects the public defaults. An object overrides only the fields you set.
 */
export interface MarketplaceConfig {
  /** Marketplace app origin. Default: `https://marketplace.shellui.com`. */
  url?: string;
  /** Marketplace HTTP API. Default: `https://api.marketplace.shellui.com`. */
  apiUrl?: string;
  /**
   * Extra API origins that may receive the access token, for a self-hosted marketplace.
   * Official Shellui API origins are always allowed. `http:` is refused outside development.
   */
  allowedApiOrigins?: string[];
  /** When false, third-party installs are rejected. Default: true. */
  allowThirdParty?: boolean;
  navigationCustomization?: NavigationCustomizationConfig;
}

/** Marketplace config after defaults are applied. */
export interface ResolvedMarketplaceConfig {
  url: string;
  apiUrl: string;
  /** Present when `marketplace.allowedApiOrigins` names at least one origin. */
  allowedApiOrigins?: string[];
  allowThirdParty: boolean;
  navigationCustomization: {
    enabled: boolean;
    storage: NavigationStorageMode;
    apiUrl?: string;
  };
}

/** Companion process for local `shellui start` (not used at runtime in the shell). */
export interface DevConfig {
  /** Command to spawn in the project root (e.g. `vite`). */
  run?: string;
  /** URL (or host:port) to wait for / follow. */
  url?: string;
  /** Log prefix name (default: `app`). */
  name?: string;
}
