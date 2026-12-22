/**
 * Shellui SDK Type Definitions
 */

export interface ShellUIUrlPayload {
  pathname: string;
  search: string;
  hash: string;
  fullPath: string;
  /** True when the child replaced its URL (redirect): the host should replace too. */
  replace?: boolean;
}

export interface ToastOptions {
  id?: string;
  title?: string;
  description?: string;
  type?: 'default' | 'success' | 'error' | 'warning' | 'info' | 'loading';
  duration?: number;
  position?:
    'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
  action?: {
    label: string;
    onClick: () => void;
  };
  cancel?: {
    label: string;
    onClick: () => void;
  };
}

export type DialogMode = 'ok' | 'okCancel' | 'delete' | 'confirm' | 'onlyCancel';

export type AlertDialogSize = 'default' | 'sm';

export type DialogPosition = 'center' | 'bottom-left';

export interface DialogOptions {
  id?: string;
  title: string;
  description?: string;
  mode?: DialogMode;
  okLabel?: string;
  cancelLabel?: string;
  size?: AlertDialogSize;
  position?: DialogPosition;
  secondaryButton?: {
    label: string;
    onClick: () => void;
  };
  icon?: string; // Icon identifier (e.g., 'cookie') - React nodes cannot be serialized
  onOk?: () => void;
  onCancel?: () => void;
}

/** Navigation item exposed to sub-apps (root-level nav config) */
export interface SettingsNavigationItem {
  path: string;
  url: string;
  label?: string;
  icon?: string;
}

/**
 * Custom admin-panel navigation item (from host `administration.navigation`).
 * Labels are resolved to the active language before propagation.
 */
export interface SettingsAdministrationNavigationItem {
  path: string;
  url: string;
  label: string;
  icon?: string;
  /** When true, only staff users should see this item in the admin sidebar. */
  requiresStaff?: boolean;
  /**
   * How to open the item in the admin panel.
   * - `default` (or omitted): embed `url` in a content iframe
   * - `external`: open `url` in a new tab (`target="_blank"`) — use for apps that block iframes (e.g. Django admin)
   */
  openIn?: 'default' | 'external';
}

/**
 * Custom navigation section for the staff admin panel (from host `administration`).
 * Injected by the shell when sending settings to iframes.
 */
export interface SettingsAdministration {
  title: string;
  navigation: SettingsAdministrationNavigationItem[];
}

/**
 * Storage-service connection from host `storage` in shellui.config.json.
 * Used by Admin → Storage, Settings → Storage (quota), and the SDK file API
 * (`shellui.storage`) which the shell executes against this URL.
 */
export interface SettingsStorage {
  /** Base URL of storage-service (no trailing slash). */
  url: string;
  /** Files explorer app URL when configured. */
  filesUrl?: string | null;
}

/**
 * Hosting-service connection from host `hosting` in shellui.config.json.
 * Used by iframe apps that need the hosting API base URL and default app slug.
 */
export interface SettingsHosting {
  /** Base URL of hosting-service (no trailing slash). */
  url: string;
  /** Default hosted app slug or UUID when configured. */
  app?: string | null;
  /** When false, admin panel hides Hosting navigation even if `url` is set. */
  showInAdmin?: boolean;
}

/**
 * Shellui Marketplace, when the host turned it on (`marketplace` in shellui.config.json).
 * The admin app reads `apiUrl` to manage company apps.
 */
export interface SettingsMarketplace {
  /** Directory page loaded in the shell. Absent in an embedded child frame. */
  url?: string;
  /** marketplace-service base URL (no trailing slash). */
  apiUrl: string;
}

/**
 * Email-service connection from host `email` in shellui.config.json.
 * Used by iframe apps that need the email API base URL.
 */
export interface SettingsEmail {
  /** Base URL of email-service (no trailing slash). */
  url: string;
  /** When false, admin panel hides Email navigation. */
  showInAdmin?: boolean;
}

/**
 * AI-service connection from host `aiService` in shellui.config.json.
 * Used by iframe apps that need the ai-service API base URL.
 */
export interface SettingsAiService {
  /** Base URL of ai-service (no trailing slash). */
  url: string;
  /** When false, admin panel hides AI navigation. */
  showInAdmin?: boolean;
}

/** Single mode color set (light or dark). All values provided so apps can style without knowing theme. */
export interface ThemeColorsMode {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  popover: string;
  popoverForeground: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  destructiveForeground: string;
  border: string;
  input: string;
  ring: string;
  radius: string;
  sidebarBackground: string;
  sidebarForeground: string;
  sidebarPrimary: string;
  sidebarPrimaryForeground: string;
  sidebarAccent: string;
  sidebarAccentForeground: string;
  sidebarBorder: string;
  sidebarRing: string;
}

/** Theme colors for both light and dark modes. */
export interface ThemeColors {
  light: ThemeColorsMode;
  dark: ThemeColorsMode;
}

/**
 * Full theme object with all variable values so applications can style without knowing the theme name.
 */
export interface SettingsTheme {
  name: string;
  displayName: string;
  /** Resolved color mode currently in use (from colorScheme + system preference). */
  mode: 'light' | 'dark';
  colors: ThemeColors;
  fontFamily?: string;
  bodyFontFamily?: string;
  headingFontFamily?: string;
  letterSpacing?: string;
  textShadow?: string;
  lineHeight?: string;
  fontFiles?: string[];
}

/**
 * Slim theme descriptor for the list of available themes (e.g. theme picker).
 * Injected by shell when sending settings to sub-apps; includes name, displayName,
 * light/dark ThemeColorsMode, and optional typography used for preview.
 */
export interface SettingsAvailableTheme {
  name: string;
  displayName: string;
  colors: ThemeColors;
  fontFamily?: string;
  letterSpacing?: string;
  textShadow?: string;
}

/**
 * Appearance settings: full theme values plus user color scheme preference.
 * This is the default structure for settings.appearance.
 */
export interface Appearance extends SettingsTheme {
  /** User preference: light, dark, or follow system. */
  colorScheme: 'light' | 'dark' | 'system';
  /**
   * List of available themes (name, displayName, light/dark colors, optional typography).
   * Set by shell when propagating settings to sub-apps so they can render a theme picker.
   */
  availableThemes?: SettingsAvailableTheme[];
}

export interface SettingsUser {
  id: string | null;
  email: string | null;
  name: string | null;
  profilePicture: string | null;
  authProvider: string | null;
  /** Optional snapshot of group names propagated to iframe apps (e.g. from JWT). */
  groups?: string[] | null;
  /** Staff flag from the shell session (Django `is_staff`). */
  isStaff?: boolean;
  /** Company-owner flag from the shell session for the active tenant. */
  isCompanyOwner?: boolean;
}

/** Viewport tier used by adaptive layouts (e.g. floating). */
export type LayoutChromeViewport = 'mobile' | 'tablet' | 'desktop';

/** CSS-pixel insets the shell chrome occupies over full-bleed content. */
export interface LayoutChromeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Layout chrome snapshot for embedded apps.
 * Keep content clear of floating nav by applying these insets (auto or manually).
 */
export interface LayoutChrome {
  layout: string;
  viewport: LayoutChromeViewport;
  insets: LayoutChromeInsets;
  chromeVisible: boolean;
  /** When true (default), SDK applies body padding from insets after init / chrome updates. */
  autoPadding: boolean;
}

/** Payload for `SHELLUI_LAYOUT_CHROME` (shell → iframe). */
export type LayoutChromePayload = {
  layoutChrome: LayoutChrome;
};

/** Payload for `SHELLUI_CONTENT_SCROLL` (iframe → shell). */
export type ContentScrollPayload = {
  scrollY: number;
  direction: 'up' | 'down' | 'none';
  /** Pixels remaining until bottom of the scroller; used to re-show floating chrome. */
  distanceFromBottom?: number;
};

export interface Settings {
  developerFeatures: {
    enabled: boolean;
    /**
     * When true, skips proactive / restore token refresh so an access token can expire
     * for local testing (Settings → Develop).
     */
    disableTokenAutoRefresh?: boolean;
  };
  /** User toggle for sending error reports (only relevant when app has reporting configured). */
  errorReporting: {
    enabled: boolean;
  };
  logging: {
    namespaces: {
      shellsdk: boolean;
      shellcore: boolean;
    };
  };
  appearance: Appearance;
  language: {
    code: 'en' | 'fr';
  };
  region: {
    timezone: string;
  };
  /**
   * Cookie consent: hosts the user has accepted. Only enable a feature when its cookie host is in acceptedHosts.
   * consentedCookieHosts = list of hosts that were in config when user last gave consent; if config has a host
   * not in this list, re-prompt and pre-fill with acceptedHosts so existing approvals are kept.
   */
  cookieConsent?: {
    /** Hosts the user has accepted (e.g. ["sentry.io", ".example.com"]). */
    acceptedHosts: string[];
    /** Hosts that were in config when user last consented; used to detect new cookies and re-collect consent. */
    consentedCookieHosts: string[];
  };
  /** Service worker settings (caching, offline) */
  serviceWorker?: {
    /** Whether the service worker is enabled */
    enabled: boolean;
  };
  /**
   * On-device AI preferences (Settings → AI).
   * When `enabled` is false, apps get `unavailable` from `shellui.ai.languageModel.availability()`.
   */
  ai: {
    /** Allow embedded apps to call shell AI once a model is ready. */
    enabled: boolean;
    /** Qualified model id (`ollama:…` / `webllm:…`) used when apps omit a model. */
    defaultModelId: string | null;
    /** Soft-enable Ollama probing and listing. */
    ollamaEnabled: boolean;
    /** Soft-enable browser catalog (WebLLM adapter). */
    browserEnabled: boolean;
    /**
     * Soft-enable the Chrome built-in Prompt API provider. Defaults to true when
     * omitted; the provider only appears when the browser exposes `LanguageModel`.
     */
    promptApiEnabled?: boolean;
    /** Override Ollama base URL (default http://127.0.0.1:11434). */
    ollamaBaseUrl?: string;
  };
  /** Override layout at runtime. When set, overrides config.layout (e.g. from Develop settings). */
  layout?:
    | 'sidebar'
    | 'sidebar-inset'
    | 'fullscreen'
    | 'windows'
    | 'app-bar'
    | 'app-bar-inset'
    | 'floating';
  /**
   * Floating chrome safe-area for iframe content (layout + viewport dependent).
   * Published by the shell (e.g. floating); apps apply via `shellui.applyLayoutChrome()`.
   */
  layoutChrome?: LayoutChrome;
  /** Root-level navigation items (injected by shell when sending settings to sub-apps) */
  navigation?: {
    items: SettingsNavigationItem[];
  };
  /**
   * Custom admin-panel navigation (from host `administration` in shellui.config.json).
   * Consumed by the staff admin app to render extra sidebar links below Dashboard.
   */
  administration?: SettingsAdministration | null;
  /**
   * Storage-service connection (from host `storage` in shellui.config.json).
   * When set, Admin shows Storage and iframe apps can call `shellui.storage`.
   * Settings → Storage (quota) is a host UI and is omitted when `storage` is
   * unset or `showInSettings` is false.
   * An app `storage` replaces this. It is `null` when that app's identity server
   * differs and the item does not set `storage`.
   */
  storage?: SettingsStorage | null;
  /**
   * Hosting-service connection (from host `hosting` in shellui.config.json).
   * Omitted or null when hosting is not configured.
   * An app `hosting` replaces this. It is `null` when that app's identity server
   * differs and the item does not set `hosting`.
   */
  hosting?: SettingsHosting | null;
  /** Shellui Marketplace URLs. Null when it is off, in the desktop app, and for third-party apps. */
  marketplace?: SettingsMarketplace | null;
  /**
   * Email-service connection (from host `email` in shellui.config.json).
   * Omitted or null when `email` is not set.
   * Null when `email.url` is not set. There is no built-in default.
   * An app `email` replaces this. It is `null` when that app's identity server
   * differs and the item does not set `email`.
   */
  email?: SettingsEmail | null;
  /**
   * AI-service connection (from host `aiService` in shellui.config.json).
   * Omitted or null when `aiService` is not set.
   * Null when `aiService.url` is not set. There is no built-in default.
   * An app `aiService` replaces this. It is `null` when that app's identity server
   * differs and the item does not set `aiService`.
   */
  aiService?: SettingsAiService | null;
  /** Authenticated user snapshot injected by shell for sub-apps. */
  user?: SettingsUser | null;
  /**
   * Session access token for this app's identity server.
   * Present only for trusted frames. When the app sets its own `backend`, this is
   * that server's token. The shell token is not sent, and the refresh token is never included.
   */
  accessToken?: string | null;
  /**
   * Random marker for the sign-in session and company behind this frame's app token. It is made
   * fresh on a new sign-in, a sign-out or a company switch, and stays the same when the session
   * token is refreshed. It is sent to a frame that holds the `app-token` grant (an installed
   * app with the capability, or a config item with an `appId`) or the `app-storage` grant,
   * including one that gets no `accessToken`. It differs per origin and session source and
   * means nothing outside the shell.
   */
  sessionMarker?: string | null;
  /**
   * Opaque IndexedDB cache key for `shellui.appStorage`. Made per origin and session, never
   * derived from the user or company id. Sent only to a frame that holds the `app-storage`
   * grant. Changes on sign-in, sign-out and a company switch, and stays the same on a token
   * refresh.
   */
  appStorageScope?: string | null;
  /**
   * Identity API base URL (no trailing slash) for this app.
   * The shell `backend.url` when `backend.type` is `shellui`, or the app's own
   * `backend.url` when that navigation item names a different identity server.
   * Null when that server is not a Shellui identity backend.
   */
  authBackendBaseUrl?: string | null;
  // Add more settings here as needed
  // notifications: { ... }
}

export type DrawerPosition = 'top' | 'bottom' | 'left' | 'right';

/**
 * Named overlay size presets.
 * - `content` — grow/shrink with iframe reports via `shellui.overlay.reportSize` / `autoSize`
 * - CSS lengths (e.g. `"400px"`, `"80vh"`) remain supported for drawers
 */
export type OverlaySizePreset = 'sm' | 'md' | 'lg' | 'xl' | 'full' | 'content';

export type OverlaySizeValue = OverlaySizePreset | (string & {});

/** Shared size + dismiss options for modals and drawers. */
export interface OverlayOpenOptions {
  /**
   * Size preset (`sm` | `md` | `lg` | `xl` | `full` | `content`) or a CSS length
   * (e.g. `"400px"`, `"80vh"`) for freeform drawer sizing.
   */
  size?: OverlaySizeValue;
  /** Explicit width (CSS length or px number). Clamped to the viewport. */
  width?: string | number;
  /** Explicit height (CSS length or px number). Clamped to the viewport. */
  height?: string | number;
  maxWidth?: string | number;
  maxHeight?: string | number;
  /**
   * When true (default), render the overlay chrome close (×) control.
   * When false, the host app owns dismiss UI; Escape / overlay click / swipe
   * still follow `dismissible` / `closeOnOverlayClick`.
   */
  showCloseButton?: boolean;
  /**
   * When true (default), Escape and swipe-to-dismiss can close the overlay.
   * Set false to require an explicit close from app content or `closeModal` / `closeDrawer`.
   */
  dismissible?: boolean;
  /** When true (default), clicking the backdrop closes the overlay. */
  closeOnOverlayClick?: boolean;
  /**
   * When true, the overlay height follows iframe content via
   * `shellui.overlay.autoSize()` / `SHELLUI_OVERLAY_SIZE` (same as `size: 'content'`).
   * Manual resize is disabled while dynamic sizing is active.
   */
  dynamicSizing?: boolean;
}

export interface OpenModalOptions extends OverlayOpenOptions {
  url?: string;
  /**
   * When true (default), desktop/tablet dialog can be dragged by its title bar.
   * Ignored for mobile sheet presentation.
   */
  movable?: boolean;
  /**
   * When true (default), desktop/tablet dialog can be resized from edges/corners.
   * Ignored for mobile sheet presentation.
   */
  resizable?: boolean;
}

export interface OpenDrawerOptions extends OverlayOpenOptions {
  url?: string;
  position?: DrawerPosition;
  /**
   * Show the native drag handle when swipe-to-dismiss is enabled.
   * Defaults to true when `dismissible` is true.
   */
  showDragHandle?: boolean;
  /**
   * When true (default), desktop drawers can be resized from the free edge
   * (left/right width, top/bottom height). Ignored on mobile. Not movable.
   */
  resizable?: boolean;
}

/** Child → parent size report for content-sized overlays. */
export interface OverlayReportSizeOptions {
  /** Content height in CSS pixels. */
  height: number;
  /** Optional content width in CSS pixels. */
  width?: number;
  /** Optional id when multiple overlays could be open. */
  overlayId?: string;
}

export interface OverlayAutoSizeOptions {
  /** When true (default), start observing; when false, stop any active observer. */
  observe?: boolean;
  /** Also report width. Default true. */
  includeWidth?: boolean;
  /**
   * Optional debounce interval in ms. Default 0 (report on the next animation frame).
   * Set only if you need to coalesce noisy observers.
   */
  debounceMs?: number;
  /**
   * Element (or CSS selector) whose content size should be measured.
   * Prefer a content-sized root — observing `html`/`body` alone often misses growth
   * when they are `height: 100%` of a fixed iframe.
   */
  target?: Element | string | null;
  overlayId?: string;
}

/** Payload for `SHELLUI_OVERLAY_SIZE` (iframe → shell). */
export interface OverlaySizePayload {
  version: 1;
  height: number;
  width?: number;
  overlayId?: string;
}

/**
 * Minimal login payload used when a nested iframe requests the root shell
 * to perform authentication (e.g. OAuth redirect from top-level window).
 */
export interface LoginOptions {
  /** Login strategy currently requested. */
  method: 'oauth' | 'web3';
  /** OAuth provider id (e.g. "github", "google"). Required for oauth. */
  provider?: string;
  /** Web3 chain id. Defaults to ethereum in shell. */
  chain?: 'ethereum';
  /** Shell page to open after sign-in. Defaults to the page that called `login`. */
  redirectPath?: string;
  /** Optional company OAuth client id when backend supports per-tenant keys. */
  oauthClientId?: number;
}

/** What the storage picker can choose. `folders` never selects files. */
export type StorageSelectMode = 'folders' | 'files' | 'any';

export type StorageSelectOptions = {
  /** Allow more than one item. Default: `false`. */
  multiple?: boolean;
  /**
   * - `folders` — folders only (files are hidden)
   * - `files` — files only (folders are for navigation)
   * - `any` — files and folders
   */
  mode?: StorageSelectMode;
};

/**
 * One picked file or folder. Keep `id` to survive a later rename; `path` is the
 * location at the moment of selection.
 */
export type StorageSelectedItem = {
  /** Stable id (file UUID, or folder placeholder UUID). */
  id: string;
  bucket: string;
  /** Current path in the bucket (`''` = bucket root). */
  path: string;
  name: string;
  type: 'file' | 'folder';
};

export type StorageSelectResult = {
  items: StorageSelectedItem[];
};

export type StorageSelectRequestPayload = {
  id: string;
  multiple: boolean;
  mode: StorageSelectMode;
};

export type StorageSelectResponsePayload = {
  id: string;
  items?: StorageSelectedItem[];
  cancelled?: boolean;
  error?: { message: string; status?: number };
};

/** Button variants for chrome actions (back / trailing). Primary FAB stays `default`. */
export const CHROME_ACTION_VARIANTS = [
  'outline',
  'secondary',
  'default',
  'ghost',
  'destructive',
] as const;
export type ChromeActionVariant = (typeof CHROME_ACTION_VARIANTS)[number];
/** Default for back / trailing when `variant` is omitted. */
export const CHROME_ACTION_VARIANT_DEFAULT: ChromeActionVariant = 'outline';

/** Icon animations the shell can apply to a chrome action glyph. */
export const CHROME_ACTION_ANIMATIONS = ['icon-rotate'] as const;
export type ChromeActionAnimation = (typeof CHROME_ACTION_ANIMATIONS)[number];

/** Single chrome action button declared by an embedded app. */
export type ChromeActionItem = {
  /** Stable id used for click round-trip (`SHELLUI_ACTION`). Required. */
  id: string;
  /** Visible label (optional when `icon` is set). */
  label?: string;
  /**
   * Icon for the control. Prefer one of:
   * - Built-in name: `back`, `plus`, `more`, `edit`, `share`, `filter`, `archive`, `settings`, `delete`, `star`, `refresh`
   * - Image / SVG URL or path the shell can load (`/icons/edit.svg`, `https://…`, `data:image/…`)
   *
   * Custom React nodes are not supported (actions cross the iframe boundary as JSON).
   * Optional when `label` is set. With both, the host shows icon + label.
   */
  icon?: string;
  /** Overrides the set-level `variant` for this control. */
  variant?: ChromeActionVariant;
  /** When true, the control is non-interactive (still visible). */
  disabled?: boolean;
  /**
   * Animate the glyph. Use `icon-rotate` for a continuous spin (e.g. refresh / loading).
   * Combine with `disabled: true` while work is in flight.
   */
  animate?: ChromeActionAnimation;
  /** Invoked in the declaring iframe when the shell posts `SHELLUI_ACTION`. */
  onClick?: () => void;
};

/**
 * Declarative floating action chrome for one contentView / iframe.
 * Apps must re-`set` or `clear` on their own SPA navigations — the shell does
 * not infer routes from the iframe URL.
 */
export type ChromeActionsSpec = {
  /**
   * Default button variant for back + trailing controls.
   * @default 'outline'
   */
  variant?: ChromeActionVariant;
  back?: ChromeActionItem;
  title?: string | { text: string };
  trailing?: ChromeActionItem[];
  primary?: ChromeActionItem;
};

/** Serializable chrome-action button (callbacks stripped). */
export type ChromeActionPayloadItem = {
  id: string;
  label?: string;
  icon?: string;
  variant?: ChromeActionVariant;
  disabled?: boolean;
  animate?: ChromeActionAnimation;
};

/** Serializable payload sent to the shell (callbacks stripped). */
export type ChromeActionsPayload = {
  variant?: ChromeActionVariant;
  back?: ChromeActionPayloadItem;
  title?: string;
  trailing?: ChromeActionPayloadItem[];
  primary?: ChromeActionPayloadItem;
};

/** Max trailing actions kept after clamp (extras dropped with a warning). */
export const CHROME_ACTIONS_MAX_TRAILING = 8;
/** Trailing actions shown before the mobile / narrow `···` overflow menu. */
export const CHROME_ACTIONS_VISIBLE_TRAILING = 3;

export type ShellUIMessageType =
  | 'SHELLUI_URL_CHANGED'
  | 'SHELLUI_OPEN_MODAL'
  | 'SHELLUI_CLOSE_MODAL'
  | 'SHELLUI_OPEN_DRAWER'
  | 'SHELLUI_CLOSE_DRAWER'
  | 'SHELLUI_OVERLAY_SIZE'
  | 'SHELLUI_NAVIGATE'
  | 'SHELLUI_SETTINGS_UPDATED'
  | 'SHELLUI_SETTINGS'
  | 'SHELLUI_SETTINGS_REQUESTED'
  | 'SHELLUI_TOAST'
  | 'SHELLUI_TOAST_UPDATE'
  | 'SHELLUI_TOAST_ACTION'
  | 'SHELLUI_TOAST_CANCEL'
  | 'SHELLUI_TOAST_CLEAR'
  | 'SHELLUI_DIALOG'
  | 'SHELLUI_DIALOG_UPDATE'
  | 'SHELLUI_DIALOG_OK'
  | 'SHELLUI_DIALOG_CANCEL'
  | 'SHELLUI_DIALOG_SECONDARY'
  | 'SHELLUI_INITIALIZED'
  | 'SHELLUI_REFRESH_PAGE'
  | 'SHELLUI_LOGOUT'
  | 'SHELLUI_LOGIN'
  | 'SHELLUI_DELETE_ACCOUNT_REQUEST'
  | 'SHELLUI_DELETE_ACCOUNT_RESULT'
  | 'SHELLUI_UPDATE_PROFILE_REQUEST'
  | 'SHELLUI_UPDATE_PROFILE_RESULT'
  | 'SHELLUI_STORAGE_REQUEST'
  | 'SHELLUI_STORAGE_RESPONSE'
  | 'SHELLUI_SELECT_STORAGE'
  | 'SHELLUI_SELECT_STORAGE_RESULT'
  | 'SHELLUI_UPLOAD_TOAST_DEMO'
  | 'SHELLUI_LAYOUT_CHROME'
  | 'SHELLUI_CONTENT_SCROLL'
  | 'SHELLUI_ACTIONS_SET'
  | 'SHELLUI_ACTIONS_CLEAR'
  | 'SHELLUI_ACTION'
  | 'SHELLUI_AI_REQUEST'
  | 'SHELLUI_AI_RESPONSE'
  | 'SHELLUI_AI_STREAM'
  | 'SHELLUI_APP_TOKEN_REQUEST'
  | 'SHELLUI_APP_TOKEN'
  | 'SHELLUI_APP_STORAGE_REQUEST'
  | 'SHELLUI_APP_STORAGE_RESPONSE'
  | 'SHELLUI_APP_STORAGE_CLEARED';

export interface ShellUIMessage {
  type: ShellUIMessageType | string;
  payload:
    | ShellUIUrlPayload
    | Record<string, never>
    | { url?: string | null }
    | { url: string }
    | OpenModalOptions
    | OpenDrawerOptions
    | OverlaySizePayload
    | ToastOptions
    | DialogOptions
    | ChromeActionsPayload
    | { id: string }
    | { [key: string]: unknown };
  from?: string[];
  to?: string[];
}

export interface LoggerInstance {
  log: (message: string, context?: Record<string, unknown>) => void;
  info: (message: string, context?: Record<string, unknown>) => void;
  warn: (message: string, context?: Record<string, unknown>) => void;
  error: (message: string, context?: Record<string, unknown>) => void;
  debug: (message: string, context?: Record<string, unknown>) => void;
}
