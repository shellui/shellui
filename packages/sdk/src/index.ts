/**
 * Shellui SDK
 * Handles communication between the iframe content and the Shellui parent frame.
 */

import { setupUrlMonitoring } from './utils/setupUrlMonitoring.js';
import { setupKeyListener } from './utils/setupKeyListener.js';
import { openModal as openModalAction } from './actions/openModal.js';
import { closeModal as closeModalAction } from './actions/closeModal.js';
import { openDrawer as openDrawerAction } from './actions/openDrawer.js';
import { closeDrawer as closeDrawerAction } from './actions/closeDrawer.js';
import { reportSize as overlayReportSize, autoSize as overlayAutoSize } from './actions/overlay.js';
import { login as loginAction } from './actions/login.js';
import { toast as toastAction } from './actions/toast.js';
import { dialog as dialogAction } from './actions/dialog.js';
import { actions as chromeActionsApi } from './actions/chromeActions.js';
import {
  selectStorage as selectStorageAction,
  selectFolders as selectFoldersAction,
  selectFiles as selectFilesAction,
} from './actions/selectStorage.js';
import { getLogger } from './logger/logger.js';
import { FrameRegistry } from './utils/frameRegistry.js';
import { MessageListenerRegistry } from './utils/messageListenerRegistry.js';
import { MessageSecurityPolicy } from './utils/messageSecurity.js';
import { CallbackRegistry } from './utils/callbackRegistry.js';
import { createAppFrameWith, type AppFrameHandle, type AppFrameOptions } from './utils/appFrame.js';
import type {
  ShellUIMessage,
  ToastOptions,
  DialogOptions,
  Settings,
  OpenDrawerOptions,
  OpenModalOptions,
  OverlayAutoSizeOptions,
  OverlayReportSizeOptions,
  LoginOptions,
  StorageSelectOptions,
  StorageSelectResult,
  LayoutChrome,
  ContentScrollPayload,
  ChromeActionsSpec,
} from './types.js';
import { StorageClient } from './storage/client.js';
import { createPostMessageTransport } from './storage/transport.js';
import { AiClient } from './ai/languageModel.js';
import { createAiPostMessageTransport } from './ai/transport.js';
import {
  applyLayoutChromeStyles,
  getScrollMetrics,
  scrollDirectionFromDelta,
  setLayoutChromeAnimationsEnabled,
  LAYOUT_CHROME_ANIMATE_READY_MS,
} from './layoutChrome.js';
import { waitForInitialSettings } from './utils/waitForInitialSettings.js';
import { createMarketplaceClient, type MarketplaceClient } from './marketplace/client.js';
import {
  createAppTokenClient,
  type AppTokenClient,
  type GetAccessTokenOptions,
} from './auth/appToken.js';
import { createAppStorageClient, type AppStorageClient } from './appStorage/client.js';
import { createAppStorageTransport } from './appStorage/transport.js';
import {
  bindVisibleResume,
  createSessionRequestGate,
  reconcileEmbeddedAccessToken,
  sessionIdentity,
  SESSION_HANDOFF_RETRY_MS,
} from './utils/embeddedSession.js';

import packageJson from '../package.json';

const logger = getLogger('shellsdk');

export type {
  ShellUIMessage,
  ShellUIUrlPayload,
  ToastOptions,
  DialogOptions,
  DialogMode,
  AlertDialogSize,
  DialogPosition,
  DrawerPosition,
  OverlaySizePreset,
  OverlaySizeValue,
  OverlayOpenOptions,
  OpenModalOptions,
  OpenDrawerOptions,
  OverlayReportSizeOptions,
  OverlayAutoSizeOptions,
  OverlaySizePayload,
  LoginOptions,
  StorageSelectOptions,
  StorageSelectResult,
  StorageSelectedItem,
  StorageSelectMode,
  StorageSelectRequestPayload,
  StorageSelectResponsePayload,
  ChromeActionItem,
  ChromeActionsSpec,
  ChromeActionsPayload,
  ChromeActionVariant,
  ChromeActionAnimation,
  ChromeActionPayloadItem,
  LoggerInstance,
  Settings,
  SettingsUser,
  SettingsNavigationItem,
  SettingsAdministration,
  SettingsAdministrationNavigationItem,
  SettingsStorage,
  SettingsHosting,
  SettingsMarketplace,
  SettingsEmail,
  SettingsAiService,
  ThemeColorsMode,
  ThemeColors,
  SettingsTheme,
  SettingsAvailableTheme,
  Appearance,
  LayoutChrome,
  LayoutChromeInsets,
  LayoutChromeViewport,
  LayoutChromePayload,
  ContentScrollPayload,
} from './types.js';

export {
  CHROME_ACTIONS_MAX_TRAILING,
  CHROME_ACTIONS_VISIBLE_TRAILING,
  CHROME_ACTION_VARIANTS,
  CHROME_ACTION_VARIANT_DEFAULT,
  CHROME_ACTION_ANIMATIONS,
} from './types.js';

export { clampChromeActions } from './actions/clampChromeActions.js';

export {
  MessageSecurityPolicy,
  PRIVILEGED_COMPANION_MESSAGE_TYPES,
  collectOriginsFromUrls,
  resolveIframeTargetOrigin,
  isIframeReadyForTargetOrigin,
  resolveParentTargetOrigin,
  resolveSelfTargetOrigin,
} from './utils/messageSecurity.js';
export type { MessageSourceKind } from './utils/messageSecurity.js';
export { postShellMessage } from './utils/postShellMessage.js';
export {
  CHILD_FRAME_REGISTER,
  CHILD_FRAME_UNREGISTER,
  CHILD_FRAME_SESSION,
  appFrameOrigin,
  createAppFrameWith,
} from './utils/appFrame.js';
export type {
  AppFrameSessionStatus,
  AppFrameBackend,
  AppFrameServices,
  AppFrameHandle,
  AppFrameHost,
  AppFrameOptions,
  ChildFrameRegisterPayload,
} from './utils/appFrame.js';
export {
  waitForInitialSettings,
  SETTINGS_HANDSHAKE_TIMEOUT_MS,
  SETTINGS_REQUEST_RETRY_MS,
  SETTINGS_REQUEST_MAX_ATTEMPTS,
} from './utils/waitForInitialSettings.js';
export {
  bindVisibleResume,
  reconcileEmbeddedAccessToken,
  deliverSessionHandoff,
  runNowAndSoon,
  createSessionRequestGate,
  isAccessTokenExpired,
  readJwtExp,
  SESSION_HANDOFF_RETRY_MS,
} from './utils/embeddedSession.js';
export type {
  InitialSettingsHandshakeResult,
  WaitForInitialSettingsOptions,
} from './utils/waitForInitialSettings.js';

export {
  applyLayoutChromeStyles,
  ensureLayoutChromePadStyles,
  getScrollMetrics,
  reduceScrollChromeVisibility,
  scrollDirectionFromDelta,
  setLayoutChromeAnimationsEnabled,
  LAYOUT_CHROME_CSS_VARS,
  LAYOUT_CHROME_PAD_CLASS,
  LAYOUT_CHROME_ANIMATE_ATTR,
  LAYOUT_CHROME_INSET_TRANSITION_MS,
  LAYOUT_CHROME_ANIMATE_READY_MS,
} from './layoutChrome.js';

export type { ScrollChromeState, ScrollMetrics, ContentScrollDirection } from './layoutChrome.js';

/** Iframe helpers for content-sized modal/drawer overlays. */
export const overlay = {
  reportSize: (options: OverlayReportSizeOptions): void => overlayReportSize(options),
  autoSize: (options?: OverlayAutoSizeOptions): (() => void) => overlayAutoSize(options),
};

/** Floating action chrome (back / title / trailing / primary FAB). */
export const actions = chromeActionsApi;

export { StorageError } from './storage/types.js';
export type {
  StorageResponse,
  StorageListOptions,
  StorageUploadOptions,
  StorageMoveOptions,
  StorageBucket,
  StorageFileObject,
  StorageFolderStats,
  StorageFolderMoveResult,
  StorageObjectAccess,
  StorageRequestPayload,
  StorageRequestInput,
  StorageResponsePayload,
  StorageErrorPayload,
  StorageOp,
  StorageResolvedItem,
} from './storage/types.js';
export { StorageClient, StorageBucketApi } from './storage/client.js';
export { AppStorageClient } from './appStorage/client.js';
export { AppStorageError } from './appStorage/types.js';
export type {
  AppStorageScope,
  AppStorageErrorCode,
  AppStorageJsonOptions,
  AppStorageJsonSetOptions,
  AppStorageJsonRemoveOptions,
  AppStorageJsonDocument,
  AppStorageJsonKey,
  AppStorageJsonWriteResult,
  AppStorageFileListOptions,
  AppStorageFileUploadOptions,
  AppStorageFileObject,
  AppStorageFileWriteResult,
  AppStorageUsage,
  AppStorageChange,
  AppStorageChangeListener,
  AppStorageRequestPayload,
  AppStorageResponsePayload,
} from './appStorage/types.js';
export {
  APP_STORAGE_REQUEST,
  APP_STORAGE_RESPONSE,
  APP_STORAGE_CLEARED,
} from './appStorage/types.js';

export { AiClient, LanguageModelApi } from './ai/languageModel.js';
export type { LanguageModelSession } from './ai/languageModel.js';
export type {
  AiAvailabilityResult,
  AiAvailabilityValue,
  AiCreateResult,
  AiErrorPayload,
  AiModelInfo,
  AiModelStatus,
  AiOp,
  AiProviderId,
  AiRequestPayload,
  AiResponsePayload,
  AiStatusSnapshot,
  AiStreamPayload,
  LanguageModelCreateOptions,
} from './ai/types.js';

export class ShellUISDK {
  initialized = false;
  currentPath: string;
  version: string;
  frameRegistry: FrameRegistry;
  messageListenerRegistry: MessageListenerRegistry;
  messageSecurity: MessageSecurityPolicy;
  callbackRegistry: CallbackRegistry;
  initialSettings: Settings | null;
  storage: StorageClient;
  /** Per-app JSON documents and files. Installed Marketplace apps with `app-storage`. */
  appStorage: AppStorageClient;
  /** On-device AI (Prompt API / LanguageModel shape). Shell runs inference. */
  ai: AiClient;
  /** Shellui Marketplace bridge. The host accepts these calls only from `marketplace.url`. */
  marketplace: MarketplaceClient;
  private _appTokens: AppTokenClient;
  /** Cached layout chrome from settings / SHELLUI_LAYOUT_CHROME. */
  layoutChrome: LayoutChrome | null = null;
  private _autoLayoutPadding = true;
  private _lastReportedScrollY = 0;
  /** After boot settle, inset padding transitions animate (clear / re-activate). */
  private _layoutChromeAnimateReady = false;
  private _layoutChromeAnimateTimer: ReturnType<typeof setTimeout> | null = null;
  /** In-flight init so concurrent callers (e.g. React StrictMode) share one setup. */
  private _initPromise: Promise<this> | null = null;
  private _stopVisibleResume: (() => void) | null = null;
  private _sessionRequestGate = createSessionRequestGate();
  /** Last access token we already asked the shell to replace. Stops an expired reply from looping. */
  private _lastFreshRequestToken: string | null | undefined = undefined;

  constructor() {
    this.currentPath =
      typeof window !== 'undefined'
        ? window.location.pathname + window.location.search + window.location.hash
        : '';
    this.version = (packageJson as { version: string }).version;
    this.frameRegistry = new FrameRegistry();
    this.messageSecurity = new MessageSecurityPolicy();
    this.messageListenerRegistry = new MessageListenerRegistry(
      this.frameRegistry,
      this.messageSecurity,
    );
    this.callbackRegistry = new CallbackRegistry();
    this.initialSettings = null;
    this.storage = new StorageClient(createPostMessageTransport(this));
    this.appStorage = createAppStorageClient(this, createAppStorageTransport(this));
    this.ai = new AiClient(createAiPostMessageTransport(this));
    this.marketplace = createMarketplaceClient(this);
    this._appTokens = createAppTokenClient({
      addMessageListener: (type, listener) => this.addMessageListener(type, listener),
      shellAccessToken: () => this.initialSettings?.accessToken,
    });
  }

  /**
   * A token for this app's own backend, for example a Supabase project
   * (`accessToken: () => shellui.getAccessToken()` in supabase-js).
   *
   * By default it is a short-lived token made for this app only (`aud: app:<app id>`),
   * valid for at least 30 more seconds. It is `null` outside a shell, when the shell
   * gives this frame no app id or no `app-token` grant, when nobody is signed in, or
   * when the shell could not get one. It never falls back to the shell token.
   *
   * `{ audience: 'shell' }` returns the shell session token from settings, only for
   * frames that already receive it.
   */
  getAccessToken(options?: GetAccessTokenOptions): Promise<string | null> {
    return this._appTokens.getAccessToken(options);
  }

  configureMessageSecurity(options?: {
    allowedOrigins?: string[];
    marketplaceOrigin?: string | null;
  }): void {
    this.messageListenerRegistry.configureMessageSecurity(options);
  }

  async init(options?: {
    autoLayoutPadding?: boolean;
    allowedMessageOrigins?: string[];
  }): Promise<this> {
    if (this.initialized) return this;
    if (this._initPromise) return this._initPromise;

    this._initPromise = this._runInit(options).catch((error) => {
      // Allow a clean retry after a failed init.
      this._initPromise = null;
      throw error;
    });
    return this._initPromise;
  }

  private async _runInit(options?: {
    autoLayoutPadding?: boolean;
    allowedMessageOrigins?: string[];
  }): Promise<this> {
    if (options?.autoLayoutPadding === false) {
      this._autoLayoutPadding = false;
    }

    if (options?.allowedMessageOrigins?.length) {
      this.configureMessageSecurity({ allowedOrigins: options.allowedMessageOrigins });
    }

    await setupUrlMonitoring(this);
    await this.messageListenerRegistry.setupGlobalListener();
    await setupKeyListener();
    await this._setupCallbackListeners();
    await this._setupInitialSettings();
    this.appStorage.start();
    this._setupEmbeddedSessionRefresh();
    this._setupLayoutChromeListeners();
    this._applyChromeFromSettings(this.initialSettings ?? undefined);
    // Seed 0px inset padding so later action-chrome updates can CSS-transition
    // instead of jumping when the pad class is first added.
    if (this._autoLayoutPadding !== false) {
      this.applyLayoutChrome();
    }
    this._setupContentScrollReporting();

    this.initialized = true;
    logger.info(`Shellui SDK ${this.version} initialized`);

    this.sendMessageToParent({
      type: 'SHELLUI_INITIALIZED',
      payload: {},
    });
    return this;
  }

  getLayoutChrome(): LayoutChrome | null {
    return this.layoutChrome ?? this.initialSettings?.layoutChrome ?? null;
  }

  /**
   * Apply layout chrome CSS variables. When autoPadding is on, keeps
   * `shellui-apply-layout-chrome-pad` on `document.body` (including at 0px) so
   * inset changes — e.g. action buttons show/hide — animate via CSS.
   * The iframe stays 100%; padding is inside the app.
   *
   * First paints after init snap without transition; later updates animate.
   */
  applyLayoutChrome(options?: { autoPadding?: boolean; el?: HTMLElement }): void {
    const chrome = this.getLayoutChrome();
    const autoPadding =
      options?.autoPadding ?? this._autoLayoutPadding ?? chrome?.autoPadding ?? true;
    applyLayoutChromeStyles(chrome, {
      el: options?.el,
      autoPadding,
      animate: this._layoutChromeAnimateReady,
    });
    this._scheduleLayoutChromeAnimations();
  }

  /** Enable inset/pad transitions after boot-time chrome applies settle. */
  private _scheduleLayoutChromeAnimations(): void {
    if (this._layoutChromeAnimateReady || typeof window === 'undefined') return;
    if (this._layoutChromeAnimateTimer !== null) {
      clearTimeout(this._layoutChromeAnimateTimer);
    }
    this._layoutChromeAnimateTimer = setTimeout(() => {
      this._layoutChromeAnimateReady = true;
      this._layoutChromeAnimateTimer = null;
      setLayoutChromeAnimationsEnabled(true);
    }, LAYOUT_CHROME_ANIMATE_READY_MS);
  }

  /** Report iframe scroll so the shell can hide/show floating chrome (floating). */
  reportContentScroll(payload: ContentScrollPayload): void {
    this.sendMessageToParent({
      type: 'SHELLUI_CONTENT_SCROLL',
      payload,
    });
  }

  private _applyChromeFromSettings(settings: Settings | undefined): void {
    if (settings?.layoutChrome) {
      this.layoutChrome = settings.layoutChrome;
      if (this._autoLayoutPadding !== false && settings.layoutChrome.autoPadding !== false) {
        this.applyLayoutChrome();
      } else if (settings.layoutChrome) {
        this.applyLayoutChrome({ autoPadding: false });
      }
    }
  }

  private _setupLayoutChromeListeners(): void {
    const onChrome = (data: ShellUIMessage) => {
      const payload = data.payload as { layoutChrome?: LayoutChrome } | undefined;
      if (payload?.layoutChrome) {
        this.layoutChrome = payload.layoutChrome;
        if (this.initialSettings) {
          this.initialSettings = { ...this.initialSettings, layoutChrome: payload.layoutChrome };
        }
        if (this._autoLayoutPadding !== false && payload.layoutChrome.autoPadding !== false) {
          this.applyLayoutChrome();
        } else {
          this.applyLayoutChrome({ autoPadding: false });
        }
      }
    };

    this.addMessageListener('SHELLUI_LAYOUT_CHROME', onChrome);

    const onSettings = (data: ShellUIMessage) => {
      const settings = (data.payload as { settings?: Settings } | undefined)?.settings;
      this._applyChromeFromSettings(settings);
    };
    this.addMessageListener('SHELLUI_SETTINGS', onSettings);
    this.addMessageListener('SHELLUI_SETTINGS_UPDATED', onSettings);
  }

  private _setupContentScrollReporting(): void {
    if (typeof window === 'undefined' || window.parent === window) return;

    let raf = 0;
    const report = (target: EventTarget | null) => {
      const metrics = getScrollMetrics(target ?? document);
      if (!metrics) return;
      const direction = scrollDirectionFromDelta(metrics.scrollY - this._lastReportedScrollY);
      this._lastReportedScrollY = metrics.scrollY;
      this.reportContentScroll({
        scrollY: metrics.scrollY,
        direction,
        distanceFromBottom: metrics.distanceFromBottom,
      });
    };

    const onScroll = (event: Event) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        report(event.target);
      });
    };

    // Capture nested overflow scrollers (Settings panels, etc.) — scroll does not bubble.
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    // Initial edge state for host fades / chrome (before any user scroll).
    requestAnimationFrame(() => report(document));
  }

  private _requestSettingsFromParent(force = false): void {
    if (typeof window === 'undefined' || window.parent === window) return;
    this._sessionRequestGate.request(() => {
      this.sendMessageToParent({
        type: 'SHELLUI_SETTINGS_REQUESTED',
        payload: {},
      });
    }, force);
  }

  /**
   * After the one-shot handshake, ask again on the next turn and whenever the
   * tab is shown. A reply that arrives before the app subscribes is otherwise lost.
   */
  private _setupEmbeddedSessionRefresh(): void {
    if (typeof window === 'undefined' || window.parent === window) return;
    this._stopVisibleResume?.();
    this._stopVisibleResume = bindVisibleResume(() => {
      this._requestSettingsFromParent(true);
    });
    // After init() resolves the app renders and subscribes. Ask again then.
    setTimeout(() => this._requestSettingsFromParent(true), SESSION_HANDOFF_RETRY_MS);
  }

  private async _setupInitialSettings(): Promise<void> {
    const applySettings = (data: ShellUIMessage) => {
      const payload = data.payload as { settings?: Settings } | undefined;
      const settings = payload?.settings;
      if (!settings) return;

      const embedded = typeof window !== 'undefined' && window.parent !== window;
      const nowSeconds = Math.floor(Date.now() / 1000);
      const reconciled = embedded
        ? reconcileEmbeddedAccessToken(this.initialSettings, settings, nowSeconds)
        : { settings, requestFreshToken: false };

      if (reconciled.settings.accessToken !== settings.accessToken) {
        settings.accessToken = reconciled.settings.accessToken;
      }
      // Another person, company or session, or nobody, must never get the previous app token.
      if (sessionIdentity(this.initialSettings) !== sessionIdentity(reconciled.settings)) {
        this._appTokens.clear();
      }
      this.initialSettings = reconciled.settings;
      this.appStorage.applySettings(reconciled.settings);
      if (reconciled.settings.layoutChrome) {
        this.layoutChrome = reconciled.settings.layoutChrome;
      }
      if (reconciled.requestFreshToken) {
        const token = reconciled.settings.accessToken ?? null;
        if (token !== this._lastFreshRequestToken) {
          this._lastFreshRequestToken = token;
          this._requestSettingsFromParent(true);
        }
      }
    };

    // Keep `initialSettings` fresh across token refresh / preference pushes so late
    // readers (nested iframes, hooks mounting after a refresh) do not reuse a stale JWT.
    this.addMessageListener('SHELLUI_SETTINGS', applySettings);
    this.addMessageListener('SHELLUI_SETTINGS_UPDATED', applySettings);

    await waitForInitialSettings({
      isEmbedded: typeof window !== 'undefined' && window.parent !== window,
      requestSettings: () => {
        this.sendMessageToParent({
          type: 'SHELLUI_SETTINGS_REQUESTED',
          payload: {},
        });
      },
      onSettings: (listener) => this.addMessageListener('SHELLUI_SETTINGS', () => listener()),
      onTimeout: () => {
        logger.warn(
          'Timed out waiting for SHELLUI_SETTINGS from parent; continuing init with defaults',
        );
      },
    });
  }

  private _setupCallbackListeners(): void {
    this.addMessageListener('SHELLUI_TOAST_ACTION', (data) => {
      const { id } = (data.payload as { id?: string }) ?? {};
      if (id) {
        this.callbackRegistry.triggerAction(id);
        this.callbackRegistry.clear(id);
      } else {
        logger.warn('SHELLUI_TOAST_ACTION message missing id');
      }
    });

    this.addMessageListener('SHELLUI_TOAST_CANCEL', (data) => {
      const { id } = (data.payload as { id?: string }) ?? {};
      if (id) {
        this.callbackRegistry.triggerCancel(id);
        this.callbackRegistry.clear(id);
      } else {
        logger.warn('SHELLUI_TOAST_CANCEL message missing id');
      }
    });

    this.addMessageListener('SHELLUI_TOAST_CLEAR', (data) => {
      const { id } = (data.payload as { id?: string }) ?? {};
      if (id) {
        this.callbackRegistry.clear(id);
      } else {
        logger.warn('SHELLUI_TOAST_CLEAR message missing id');
      }
    });

    this.addMessageListener('SHELLUI_DIALOG_OK', (data) => {
      const { id } = (data.payload as { id?: string }) ?? {};
      if (id) {
        this.callbackRegistry.triggerAction(id);
        this.callbackRegistry.clear(id);
      } else {
        logger.warn('SHELLUI_DIALOG_OK message missing id');
      }
    });

    this.addMessageListener('SHELLUI_DIALOG_CANCEL', (data) => {
      const { id } = (data.payload as { id?: string }) ?? {};
      if (id) {
        this.callbackRegistry.triggerCancel(id);
        this.callbackRegistry.clear(id);
      } else {
        logger.warn('SHELLUI_DIALOG_CANCEL message missing id');
      }
    });

    this.addMessageListener('SHELLUI_DIALOG_SECONDARY', (data) => {
      const { id } = (data.payload as { id?: string }) ?? {};
      if (id) {
        this.callbackRegistry.triggerSecondary(id);
        this.callbackRegistry.clear(id);
      } else {
        logger.warn('SHELLUI_DIALOG_SECONDARY message missing id');
      }
    });

    // Sticky chrome actions — do not clear callbacks on click (until set/clear).
    this.addMessageListener('SHELLUI_ACTION', (data) => {
      const { id } = (data.payload as { id?: string }) ?? {};
      if (id) {
        this.callbackRegistry.triggerAction(id);
      } else {
        logger.warn('SHELLUI_ACTION message missing id');
      }
    });

    this.addMessageListener('SHELLUI_REFRESH_PAGE', () => {
      if (typeof window !== 'undefined' && window.parent === window) {
        window.location.reload();
      }
    });
  }

  /** Iframe helpers for content-sized modal/drawer overlays. */
  overlay = {
    reportSize: (options: OverlayReportSizeOptions): void => overlayReportSize(options),
    autoSize: (options?: OverlayAutoSizeOptions): (() => void) => overlayAutoSize(options),
  };

  /**
   * Floating action chrome. Re-`set` / `clear` on in-app SPA navigations —
   * the shell does not infer actions from the iframe URL.
   */
  actions = {
    set: (spec: ChromeActionsSpec): void => chromeActionsApi.set(spec),
    clear: (): void => chromeActionsApi.clear(),
  };

  openModal(urlOrOptions?: string | OpenModalOptions): void {
    openModalAction(urlOrOptions);
  }

  closeModal(): void {
    closeModalAction();
  }

  openDrawer(options?: OpenDrawerOptions): void {
    openDrawerAction(options);
  }

  closeDrawer(): void {
    closeDrawerAction();
  }

  navigate(url: string): void {
    this.sendMessageToParent({
      type: 'SHELLUI_NAVIGATE',
      payload: { url },
    });
  }

  login(options: LoginOptions): void {
    loginAction(options);
  }

  toast(options?: ToastOptions): string | void {
    return toastAction(options);
  }

  dialog(options?: DialogOptions): string | void {
    return dialogAction(options);
  }

  selectStorage(options?: StorageSelectOptions): Promise<StorageSelectResult | null> {
    return selectStorageAction(options);
  }

  selectFolders(options?: { multiple?: boolean }): Promise<StorageSelectResult | null> {
    return selectFoldersAction(options);
  }

  selectFiles(options?: {
    multiple?: boolean;
    folders?: boolean;
  }): Promise<StorageSelectResult | null> {
    return selectFilesAction(options);
  }

  getVersion(): string {
    return this.version;
  }

  getUuidByIframe(windowRef: Window): string | undefined {
    return this.frameRegistry.getUuidByIframe(windowRef);
  }

  addIframe(iframe: HTMLIFrameElement): string {
    return this.frameRegistry.addIframe(iframe);
  }

  removeIframe(identifier: string | HTMLIFrameElement): boolean {
    return this.frameRegistry.removeIframe(identifier);
  }

  addMessageListener(
    messageType: string,
    listener: (messageData: ShellUIMessage, originalEvent: MessageEvent) => void,
  ): () => void {
    return this.messageListenerRegistry.addMessageListener(messageType, listener);
  }

  removeMessageListener(
    messageType: string,
    listener: (messageData: ShellUIMessage, originalEvent: MessageEvent) => void,
  ): boolean {
    return this.messageListenerRegistry.removeMessageListener(messageType, listener);
  }

  sendMessage(message: ShellUIMessage): number {
    return this.messageListenerRegistry.sendMessage(message);
  }

  propagateMessage(message: ShellUIMessage): number {
    return this.messageListenerRegistry.propagateMessage(message);
  }

  sendMessageToParent(message: ShellUIMessage): boolean {
    return this.messageListenerRegistry.sendMessageToParent(message);
  }
}

const sdk = new ShellUISDK();

export const init = async (options?: {
  autoLayoutPadding?: boolean;
  allowedMessageOrigins?: string[];
}): Promise<ShellUISDK> => await sdk.init(options);
export const configureMessageSecurity = (options?: {
  allowedOrigins?: string[];
  marketplaceOrigin?: string | null;
}): void => sdk.configureMessageSecurity(options);
export const getVersion = (): string => sdk.getVersion();
export const openModal = (urlOrOptions?: string | OpenModalOptions): void =>
  openModalAction(urlOrOptions);
export const closeModal = (): void => closeModalAction();
export const openDrawer = (options?: OpenDrawerOptions): void => openDrawerAction(options);
export const closeDrawer = (): void => closeDrawerAction();
export const navigate = (url: string): void => sdk.navigate(url);
export const login = (options: LoginOptions): void => sdk.login(options);
export const toast = (options?: ToastOptions): string | void => toastAction(options);
export const dialog = (options?: DialogOptions): string | void => dialogAction(options);
export const selectStorage = (
  options?: StorageSelectOptions,
): Promise<StorageSelectResult | null> => selectStorageAction(options);
export const selectFolders = (options?: {
  multiple?: boolean;
}): Promise<StorageSelectResult | null> => selectFoldersAction(options);
export const selectFiles = (options?: {
  multiple?: boolean;
  folders?: boolean;
}): Promise<StorageSelectResult | null> => selectFilesAction(options);
export const addIframe = (iframe: HTMLIFrameElement): string => sdk.addIframe(iframe);
export const removeIframe = (identifier: string | HTMLIFrameElement): boolean =>
  sdk.removeIframe(identifier);
export const addMessageListener = (
  messageType: string,
  listener: (messageData: ShellUIMessage, originalEvent: MessageEvent) => void,
): (() => void) => sdk.addMessageListener(messageType, listener);
export const removeMessageListener = (
  messageType: string,
  listener: (messageData: ShellUIMessage, originalEvent: MessageEvent) => void,
): boolean => sdk.removeMessageListener(messageType, listener);
export const sendMessage = (message: ShellUIMessage): number => sdk.sendMessage(message);
export const propagateMessage = (message: ShellUIMessage): number => sdk.propagateMessage(message);
export const sendMessageToParent = (message: ShellUIMessage): boolean =>
  sdk.sendMessageToParent(message);
/**
 * Host a child Shellui app in `iframe`. This app's SDK relays the child's
 * messages to the shell, and the shell gives the child its own session.
 */
export const createAppFrame = (
  iframe: HTMLIFrameElement,
  options: AppFrameOptions,
): AppFrameHandle => createAppFrameWith(sdk, iframe, options);
export const callbackRegistry = sdk.callbackRegistry;
export { getLogger } from './logger/logger.js';
export {
  APP_LOCATION_EVENT,
  navigateApp,
  normalizeAppPath,
  readAppLocation,
  stripBasePath,
  subscribeAppLocation,
  withBasePath,
  type AppLocation,
} from './utils/appLocation.js';
export const shellui = sdk;
export const storage = sdk.storage;
export const appStorage = sdk.appStorage;
export const ai = sdk.ai;
export const marketplace = sdk.marketplace;
export const getAccessToken = (options?: GetAccessTokenOptions): Promise<string | null> =>
  sdk.getAccessToken(options);
export {
  APP_AUDIENCE_PREFIX,
  APP_ID_MAX_LENGTH,
  APP_ID_PATTERN,
  APP_TOKEN_MIN_VALIDITY_SECONDS,
  APP_TOKEN_REQUEST,
  APP_TOKEN_RESPONSE,
  APP_TOKEN_TIMEOUT_MS,
  isValidAppId,
} from './auth/appToken.js';
export type {
  AppTokenErrorCode,
  AppTokenRequestPayload,
  AppTokenResponsePayload,
  GetAccessTokenOptions,
} from './auth/appToken.js';

export type { AppCapability } from './marketplace/capabilities.js';
export {
  APP_CAPABILITIES,
  DEFAULT_APP_CAPABILITIES,
  GRANTABLE_EXTRA_CAPABILITIES,
  MARKETPLACE_REQUEST_TYPES,
  sanitizeCapabilityList,
  explainCapabilityDenial,
  explainMarketplaceRequestDenial,
} from './marketplace/capabilities.js';
export type { MarketplaceAppInfo, MarketplaceInstallRequest } from './marketplace/types.js';
export {
  CUSTOM_KEY_PREFIX,
  GROUP_KEY_PREFIX,
  NAVIGATION_OVERLAY_VERSION,
  INSTALLED_APP_SEGMENT,
  OVERLAY_LIMITS,
  RESERVED_PATH_SEGMENTS,
  THIRD_PARTY_CAPABILITIES,
  isPrivateOrLoopbackHost,
  hasPathTraversal,
  installedAppPath,
  renameOverlayPaths,
  isReservedAppPath,
  normalizeInstalledAppPath,
  slugifyPath,
  validateInstalledApp,
  validateNavigationOverlay,
  type InstalledAppRecordShape,
  type OverlaySectionShape,
  type NavigationOverlayShape,
  type OverlayRejection,
  type OverlayValidationContext,
} from './marketplace/overlayContract.js';
export {
  THIRD_PARTY_INBOUND_MESSAGE_TYPES,
  isThirdPartyMessageAllowed,
} from './marketplace/capabilities.js';
export type { FrameCapabilityGrantInput } from './utils/frameRegistry.js';
export {
  MARKETPLACE_INSTALL,
  MARKETPLACE_INSTALL_RESULT,
  MARKETPLACE_LIST,
  MARKETPLACE_LIST_RESULT,
  MARKETPLACE_PIN,
  MARKETPLACE_PIN_RESULT,
  MARKETPLACE_UNINSTALL,
  MARKETPLACE_UNINSTALL_RESULT,
} from './marketplace/messages.js';

export default sdk;
