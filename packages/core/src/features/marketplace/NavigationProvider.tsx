import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import i18n from 'i18next';
import {
  getLogger,
  sanitizeCapabilityList,
  shellui,
  MARKETPLACE_INSTALL,
  MARKETPLACE_INSTALL_RESULT,
  MARKETPLACE_LIST,
  MARKETPLACE_LIST_RESULT,
  MARKETPLACE_PIN,
  MARKETPLACE_PIN_RESULT,
  MARKETPLACE_UNINSTALL,
  renameOverlayPaths,
  MARKETPLACE_UNINSTALL_RESULT,
  type ShellUIMessage,
} from '@shellui/sdk';
import { useAuth } from '../auth/hooks/useAuth';
import { flattenNavigationItems } from '../layouts/utils';
import { movePathInOrder, nextHiddenPaths } from './navigationCustomization';
import type { LayoutFields } from './navigationLayout';
import { announceOverlaySaved, onOverlaySaved } from './overlaySync';
import { ConfigContext } from '../config/ConfigProvider';
import { isShellDevelopment } from '../security/urlAllowlist';
import { useConfig } from '../config/useConfig';
import { InstallConfirmDialog } from './InstallConfirmDialog';
import {
  prepareInstall,
  upsertInstalledApp,
  type InstallSummary,
  type MarketplaceInstallRequest,
} from './installApp';
import {
  createMarketplaceNavigationItem,
  mergeNavigationOverlay,
  type NavigationEntry,
} from './mergeNavigation';
import {
  applyCompanyCapabilityDecision,
  companyAppNeedsConfirm,
  companyConfirmSummary,
  readCompanyCapabilityDecisions,
  writeCompanyCapabilityDecision,
} from './companyCapabilities';
import {
  fetchLibrary,
  marketplaceApiAllowsAuthorization,
  readLibraryCache,
  reportInstall,
  companyPathMoves,
  companyRecords,
} from './library';
import { marketplaceOrigin, normalizeMarketplaceConfig } from './normalizeMarketplaceConfig';
import {
  applyPendingRemovals,
  readPendingRemovals,
  revokedCapabilities,
  writePendingRemovals,
  withoutUndoneRemovals,
  type PendingRemoval,
} from './narrowOverlay';
import {
  emptyNavigationOverlay,
  type InstalledAppRecord,
  type LoadedNavigationOverlay,
  type NavigationOverlay,
} from './overlay';
import { commitInstalledApps } from './securitySync';
import { createOverlayValidationContext } from './validationContext';
import {
  NavigationOverlayConflictError,
  NavigationOverlayDeviceOnlyError,
  NavigationOverlayScopeChangedError,
  createNavigationStorageAdapter,
  isIdentityConfigured,
} from './storage';

const logger = getLogger('shellcore');

const CONFLICT = 'Your layout changed on another device. The latest one is shown.';
const NOT_SAVED = 'Your change was NOT saved. Try again.';
/** How long the shell waits for the saved layout before it stops waiting and offers a retry. */
export const LAYOUT_READ_TIMEOUT_MS = 15_000;

/** An installed app with where it came from and whether the sidebar shows it. */
export type LibraryApp = InstalledAppRecord & { source: 'user' | 'company'; pinned: boolean };

type Outcome = { ok: true } | { ok: false; error: string };

export interface NavigationContextValue {
  customizationEnabled: boolean;
  installedApps: InstalledAppRecord[];
  /** Apps this person installed, then apps their company installed for everyone. */
  libraryApps: LibraryApp[];
  /** Show or hide an installed app in the sidebar. It stays installed and routable. */
  setAppPinned: (appId: string, pinned: boolean) => Promise<Outcome>;
  listInstalledApps: () => InstalledAppRecord[];
  uninstallApp: (appId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  setAppCapabilities: (
    appId: string,
    capabilities: readonly string[],
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  moveNavigationItem: (
    path: string,
    direction: 'up' | 'down',
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  setNavigationItemHidden: (
    path: string,
    hidden: boolean,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Save the order, titles, sections and placement the navigation editor produced. */
  saveNavigationLayout: (
    fields: LayoutFields,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** The navigation the config gives, with no layout applied. The editor compares against it. */
  defaultNavigation: NavigationEntry[];
  /** Custom item titles by path, and the config sections the person removed. */
  navigationTitles: Record<string, string>;
  deletedSectionIds: string[];
  resetNavigation: () => Promise<{ ok: true } | { ok: false; error: string }>;
  /** A removal on this device is in force but not saved to the layout yet. */
  unsavedRemovals: boolean;
  /** The saved layout has been read and committed. Until then every change is refused. */
  layoutReady: boolean;
  /** The first read did not answer in time. Changes stay refused until `retryLayoutLoad` works. */
  layoutLoadFailed: boolean;
  retryLayoutLoad: () => void;
  /** The layout is kept in identity, so a reset applies on every signed-in device. */
  syncsAcrossDevices: boolean;
}

const NO_TITLES: Record<string, string> = {};
const NO_IDS: string[] = [];

export const NavigationContext = createContext<NavigationContextValue | null>(null);

export function useNavigation(): NavigationContextValue {
  const value = useContext(NavigationContext);
  if (!value) {
    throw new Error('useNavigation must be used within a NavigationProvider.');
  }
  return value;
}

type PendingConfirm = {
  summary: InstallSummary;
  resolve: (accepted: boolean) => void;
};

function reply(type: string, payload: Record<string, unknown>, frameId: string | undefined): void {
  shellui.sendMessage({
    type,
    payload,
    ...(frameId ? { to: [frameId] } : {}),
  });
}

export function NavigationProvider({ children }: { children: ReactNode }) {
  const { config: base } = useConfig();
  const { session } = useAuth();
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = session?.accessToken ?? null;
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = session?.userId ?? null;
  const [overlay, setOverlay] = useState<NavigationOverlay | null>(null);
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const pendingRef = useRef<PendingConfirm | null>(null);
  const overlayRef = useRef<NavigationOverlay | null>(null);
  const commitSeqRef = useRef(0);
  const readyRef = useRef(false);
  const [layoutReady, setLayoutReady] = useState(false);
  const [layoutLoadFailed, setLayoutLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const retryLayoutLoad = useCallback(() => setLoadAttempt((attempt) => attempt + 1), []);
  /**
   * Removals made on this device that no successful save includes yet, for the signed-in user
   * and company only. They are kept in this tab's sessionStorage under that scope.
   */
  const pendingRemovalsRef = useRef<PendingRemoval[]>([]);
  const companyId =
    base.backend?.companyId === undefined || base.backend.companyId === null
      ? null
      : String(base.backend.companyId);
  const scope = JSON.stringify([session?.userId ?? null, companyId]);
  const signedIn = Boolean(session?.accessToken);
  const scopeRef = useRef<string | null>(null);
  const [sourceId] = useState(() => Math.random().toString(36).slice(2));
  const [unsavedRemovals, setUnsavedRemovals] = useState(false);
  const setPendingRemovals = useCallback((removals: PendingRemoval[]) => {
    pendingRemovalsRef.current = removals;
    setUnsavedRemovals(removals.length > 0);
    if (scopeRef.current !== null) writePendingRemovals(scopeRef.current, removals);
  }, []);

  const marketplace = useMemo(
    () => normalizeMarketplaceConfig(base.marketplace),
    [base.marketplace],
  );
  const customizationOn =
    marketplace?.navigationCustomization.enabled !== false && Boolean(marketplace);

  // Company library: apps an admin installed for everyone, and whether members may install.
  // Off until a successful library answer says otherwise.
  const [library, setLibrary] = useState<{ enabled: boolean; apps: unknown[] }>({
    enabled: false,
    apps: [],
  });
  const libraryEnabledRef = useRef(false);
  libraryEnabledRef.current = library.enabled;
  const apiUrl = marketplace?.apiUrl ?? null;
  const allowedApiOrigins = marketplace?.allowedApiOrigins;
  const libraryReq = useRef(0);
  const loadLibrary = useCallback(
    (reset: boolean) => {
      if (reset) setLibrary({ enabled: false, apps: [] });
      const token = tokenRef.current;
      if (!apiUrl || !customizationOn || !signedIn || !token) return;
      if (!marketplaceApiAllowsAuthorization(apiUrl, allowedApiOrigins)) return;
      const scopeAt = scope;
      const requestId = libraryReq.current + 1;
      libraryReq.current = requestId;
      void fetchLibrary(apiUrl, token, { scope: scopeAt, allowedOrigins: allowedApiOrigins }).then(
        (result) => {
          if (libraryReq.current !== requestId || scopeRef.current !== scopeAt) return;
          // A re-read (tab visible or focused) that fails hides company apps and
          // turns member installs off. The first load may still use a fresh cache.
          const answer = result ?? (reset ? readLibraryCache(apiUrl, scopeAt) : null);
          setLibrary(
            answer
              ? { enabled: answer.enabled, apps: answer.companyApps }
              : { enabled: false, apps: [] },
          );
        },
      );
    },
    [allowedApiOrigins, apiUrl, customizationOn, scope, signedIn],
  );
  useEffect(() => {
    loadLibrary(true);
  }, [loadLibrary]);
  useEffect(() => {
    const refresh = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      loadLibrary(false);
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [loadLibrary]);
  const staticItems = useMemo(
    () =>
      marketplace
        ? [
            ...flattenNavigationItems(base.navigation ?? []),
            createMarketplaceNavigationItem(marketplace.url),
          ]
        : [],
    [base, marketplace],
  );
  const catalogCompanyApps = useMemo<InstalledAppRecord[]>(() => {
    if (!marketplace || !customizationOn || library.apps.length === 0) return [];
    return companyRecords(library.apps, {
      allowThirdParty: marketplace.allowThirdParty,
      validation: createOverlayValidationContext({ staticItems }),
      takenPaths: new Set(staticItems.map((item) => item.path)),
    });
  }, [customizationOn, library.apps, marketplace, staticItems]);
  const [decisionState, setDecisionState] = useState(() => ({
    scope,
    decisions: readCompanyCapabilityDecisions(scope),
  }));
  const capabilityDecisions = useMemo(
    () =>
      decisionState.scope === scope
        ? decisionState.decisions
        : readCompanyCapabilityDecisions(scope),
    [decisionState, scope],
  );
  // A company app runs with theme and language until this member confirms the extras.
  const companyApps = useMemo(
    () =>
      catalogCompanyApps.map((app) =>
        applyCompanyCapabilityDecision(app, capabilityDecisions[app.id]),
      ),
    [capabilityDecisions, catalogCompanyApps],
  );
  // Company apps lived at `crm` before `app/crm`. Their saved hidden state, title, order and
  // section follow them, whichever of the layout and the library arrives first.
  const companyMoves = useMemo(
    () => companyPathMoves(companyApps, new Set(staticItems.map((item) => item.path))),
    [companyApps, staticItems],
  );
  const companyMovesRef = useRef(companyMoves);
  companyMovesRef.current = companyMoves;
  const companyAppsRef = useRef<InstalledAppRecord[]>([]);
  companyAppsRef.current = companyApps;

  /** Every app the shell runs: the person's own, then company apps they did not install. */
  const allApps = useCallback(
    (value: NavigationOverlay | null): InstalledAppRecord[] => {
      if (!customizationOn) return [];
      const own = value?.installedApps ?? [];
      const ids = new Set(own.map((app) => app.id));
      return [...own, ...companyApps.filter((app) => !ids.has(app.id))];
    },
    [companyApps, customizationOn],
  );

  const mergeFor = useCallback(
    (value: NavigationOverlay | null): NavigationEntry[] => {
      if (!marketplace) return base.navigation ?? [];
      return mergeNavigationOverlay(
        base.navigation,
        customizationOn ? value : null,
        createMarketplaceNavigationItem(marketplace.url),
        customizationOn ? companyApps : [],
      );
    },
    [base, companyApps, customizationOn, marketplace],
  );
  const mergedNavigation = useMemo(() => mergeFor(overlay), [mergeFor, overlay]);
  const defaultNavigation = useMemo(() => mergeFor(null), [mergeFor]);

  /**
   * The only writer of the installed-app registry and the message policy. It runs when the
   * overlay changes (save, load, reset), never during render. A layout effect runs it again for
   * the committed overlay. That applies the policy at mount and on a config change before the
   * layout has loaded, and it pulls the policy back to what was committed when an update that
   * is still pending in a transition had written ahead of it.
   */
  const syncSecurity = useCallback(
    (value: NavigationOverlay | null) => {
      if (!marketplace) return;
      commitInstalledApps({
        config: base,
        navigation: mergeFor(value),
        apps: allApps(value),
        marketplaceOrigin: marketplaceOrigin(marketplace.url),
      });
    },
    [allApps, base, marketplace, mergeFor],
  );

  useLayoutEffect(() => {
    syncSecurity(overlay);
  }, [overlay, syncSecurity]);

  const commitOverlay = useCallback(
    (next: NavigationOverlay) => {
      next = renameOverlayPaths(next, companyMovesRef.current);
      commitSeqRef.current += 1;
      overlayRef.current = next;
      syncSecurity(next);
      setOverlay(next);
    },
    [syncSecurity],
  );

  useLayoutEffect(() => {
    const current = overlayRef.current;
    if (current && renameOverlayPaths(current, companyMoves) !== current) commitOverlay(current);
  }, [commitOverlay, companyMoves]);

  const effectiveConfig = useMemo(() => {
    if (!marketplace) return base;
    return { ...base, navigation: mergedNavigation };
  }, [base, marketplace, mergedNavigation]);

  const adapter = useMemo(() => {
    if (!marketplace) return null;
    const stored = createNavigationStorageAdapter({
      mode: marketplace.navigationCustomization.storage,
      identityConfigured: isIdentityConfigured(base, marketplace.navigationCustomization.apiUrl),
      isSignedIn: () => Boolean(tokenRef.current),
      getAccessToken: () => tokenRef.current,
      identityBaseUrl: base.backend?.type === 'shellui' ? (base.backend.url ?? null) : null,
      apiUrl: marketplace.navigationCustomization.apiUrl ?? null,
      allowLocalhost: isShellDevelopment(),
      scope: () => ({ userId: userIdRef.current, companyId }),
      validation: () => createOverlayValidationContext({ staticItems }),
    });
    // Every stored change reaches the other shell documents, so the sidebar updates live.
    const announce = () => announceOverlaySaved(scopeRef.current, sourceId);
    return {
      ...stored,
      async save(next: NavigationOverlay) {
        await stored.save(next);
        announce();
      },
      ...(stored.reset
        ? {
            async reset(ifMatch?: string | null) {
              await stored.reset?.(ifMatch);
              announce();
            },
          }
        : {}),
    };
  }, [base, companyId, marketplace, sourceId, staticItems]);

  /**
   * Another account or company never inherits this one's removals or layout (the adapter keeps
   * the version per scope). On a switch the previous layout is dropped before the new one is read, and the new scope starts
   * from its device copy narrowed by its pending removals, or from nothing installed.
   */
  useLayoutEffect(() => {
    if (scopeRef.current === scope) return;
    const switched = scopeRef.current !== null;
    scopeRef.current = scope;
    pendingRemovalsRef.current = readPendingRemovals(scope);
    setUnsavedRemovals(pendingRemovalsRef.current.length > 0);
    // An install dialog opened for the previous account is closed unanswered.
    const openDialog = pendingRef.current;
    if (switched && openDialog) {
      pendingRef.current = null;
      setPending(null);
      openDialog.resolve(false);
    }
    if (!switched || !adapter || !customizationOn) return;
    readyRef.current = false;
    setLayoutReady(false);
    commitOverlay(
      applyPendingRemovals(
        adapter.readDevice?.() ?? emptyNavigationOverlay(),
        pendingRemovalsRef.current,
      ),
    );
  }, [adapter, commitOverlay, customizationOn, scope]);

  /**
   * Read the saved layout. Changes are refused until it is committed, so nothing is written on
   * top of a layout this device has not seen. Its version is adopted only when it is committed;
   * a read that a change in flight made stale is dropped and adopts nothing.
   */
  useEffect(() => {
    if (!adapter || !customizationOn) return;
    let cancelled = false;
    readyRef.current = false;
    setLayoutReady(false);
    setLayoutLoadFailed(false);
    const sequence = commitSeqRef.current;
    const ready = () => {
      clearTimeout(timer);
      readyRef.current = true;
      setLayoutReady(true);
    };
    // A read that never answers leaves the layout as it is (no apps on a first load) with every
    // change refused, and offers a retry. A late answer is ignored.
    const timer = setTimeout(() => {
      cancelled = true;
      setLayoutLoadFailed(true);
    }, LAYOUT_READ_TIMEOUT_MS);
    adapter
      .load()
      .then((loaded) => {
        if (cancelled) return;
        if (commitSeqRef.current === sequence) {
          commitOverlay(
            applyPendingRemovals(
              loaded.overlay ?? emptyNavigationOverlay(),
              pendingRemovalsRef.current,
            ),
          );
          adapter.adoptVersion?.(loaded.etag);
        }
        ready();
      })
      .catch((error: unknown) => {
        logger.warn('Navigation overlay could not be loaded', { error });
        if (cancelled) return;
        if (commitSeqRef.current === sequence) {
          commitOverlay(emptyNavigationOverlay());
          adapter.adoptVersion?.(null);
        }
        ready();
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Read again only when the scope or the signed-in state changes, not on a token refresh.
  }, [adapter, commitOverlay, customizationOn, loadAttempt, scope, signedIn]);

  // Another document saved a layout: read it again. Own saves are not announced to self.
  useEffect(() => {
    if (!adapter || !customizationOn) return;
    return onOverlaySaved(scope, sourceId, retryLayoutLoad);
  }, [adapter, customizationOn, retryLayoutLoad, scope, sourceId]);

  const syncsAcrossDevices = Boolean(
    marketplace &&
    (marketplace.navigationCustomization.storage === 'api' ||
      (marketplace.navigationCustomization.storage === 'auto' &&
        isIdentityConfigured(base, marketplace.navigationCustomization.apiUrl) &&
        session?.accessToken)),
  );

  const notify = useCallback((key: 'layoutConflict' | 'layoutNotSaved', defaultValue: string) => {
    shellui.toast({ type: 'warning', title: i18n.t(`marketplace.${key}`, { defaultValue }) });
  }, []);

  /** Load the saved identity copy after a conflict. Never the device copy. */
  const loadAfterConflict = useCallback(
    (): Promise<LoadedNavigationOverlay> =>
      adapter?.loadRemote
        ? adapter.loadRemote()
        : (adapter?.load() ?? Promise.resolve({ overlay: null, etag: null })),
    [adapter],
  );

  /**
   * Forget the removals a successful save included, in the scope (`at`) the save started in.
   * When another account is active by then, only that scope's stored list changes.
   */
  const settleRemovals = useCallback(
    (included: readonly PendingRemoval[], at: string | null) => {
      if (at === scopeRef.current) {
        setPendingRemovals(
          pendingRemovalsRef.current.filter((removal) => !included.includes(removal)),
        );
        return;
      }
      if (at === null) return;
      const saved = new Set(included.map((removal) => JSON.stringify(removal)));
      writePendingRemovals(
        at,
        readPendingRemovals(at).filter((removal) => !saved.has(JSON.stringify(removal))),
      );
    },
    [setPendingRemovals],
  );

  /**
   * Save the layout. Every pending removal is applied first, so the layout this device commits
   * and saves never grants what the person took away. On a conflict with another device:
   * - the newer layout is read from identity only, never from the device copy;
   * - when a newer local edit was made meanwhile, that edit resolves the conflict and carries
   *   the pending removals;
   * - otherwise the pending removals are applied to the newer layout, which is committed and
   *   saved once more. A change that only removes access then counts as saved. Any other
   *   change gives way to the newer layout, with a toast;
   * - if the newer layout cannot be read, or the second save fails, the local layout keeps the
   *   removals and the person is told plainly that the change was not saved.
   */
  const persist = useCallback(
    async (
      proposed: NavigationOverlay,
      options: { removal?: PendingRemoval | null; removalOnly?: boolean } = {},
    ): Promise<{ ok: true } | { ok: false; error: string; stored?: boolean }> => {
      if (!readyRef.current) return { ok: false, error: 'layout_loading' };
      const at = scopeRef.current;
      if (options.removal) setPendingRemovals([...pendingRemovalsRef.current, options.removal]);
      const included = pendingRemovalsRef.current;
      const next = applyPendingRemovals(proposed, included);
      commitOverlay(next);
      if (!adapter) {
        settleRemovals(included, at);
        return { ok: true };
      }
      const sequence = commitSeqRef.current;
      // Another account or company is active now: nothing is stored for it and it is not told.
      // If identity stored the change, the removals it carried are settled for the account that
      // made them.
      const scopeChanged = (stored: boolean, removals: readonly PendingRemoval[]) => {
        if (stored) settleRemovals(removals, at);
        return { ok: false as const, error: 'scope_changed', stored };
      };
      try {
        await adapter.save(next);
        if (scopeRef.current !== at) return scopeChanged(true, included);
        settleRemovals(included, at);
        return { ok: true };
      } catch (error) {
        if (error instanceof NavigationOverlayScopeChangedError) {
          return scopeChanged(error.stored, included);
        }
        // Only the device copy was written. Identity still has the older layout and wins on
        // the next load, so the removals stay pending and the person is told.
        if (error instanceof NavigationOverlayDeviceOnlyError) {
          notify('layoutNotSaved', NOT_SAVED);
          return { ok: false, error: 'not_saved' };
        }
        if (!(error instanceof NavigationOverlayConflictError)) throw error;
      }
      let remote: LoadedNavigationOverlay;
      try {
        remote = await loadAfterConflict();
      } catch (error) {
        if (error instanceof NavigationOverlayScopeChangedError) return scopeChanged(false, []);
        notify('layoutNotSaved', NOT_SAVED);
        return { ok: false, error: 'not_saved' };
      }
      // A newer local edit is in flight. It resolves the conflict and carries every pending
      // removal, this one included, so nothing is committed here.
      if (commitSeqRef.current !== sequence) return { ok: false, error: 'superseded' };
      const removals = pendingRemovalsRef.current;
      const merged = applyPendingRemovals(remote.overlay ?? emptyNavigationOverlay(), removals);
      commitOverlay(merged);
      adapter.adoptVersion?.(remote.etag);
      if (removals.length === 0) {
        notify('layoutConflict', CONFLICT);
        return { ok: false, error: 'layout_conflict' };
      }
      try {
        await adapter.save(merged);
        settleRemovals(removals, at);
      } catch (error) {
        if (error instanceof NavigationOverlayScopeChangedError) {
          return scopeChanged(error.stored, removals);
        }
        notify('layoutNotSaved', NOT_SAVED);
        return { ok: false, error: 'not_saved' };
      }
      if (options.removalOnly) return { ok: true };
      notify('layoutConflict', CONFLICT);
      return { ok: false, error: 'layout_conflict' };
    },
    [adapter, commitOverlay, loadAfterConflict, notify, setPendingRemovals, settleRemovals],
  );

  const currentOverlay = useCallback((): NavigationOverlay => {
    return overlayRef.current ?? emptyNavigationOverlay();
  }, []);

  const installLockRef = useRef(false);

  const askConfirm = useCallback((summary: InstallSummary) => {
    return new Promise<boolean>((resolve) => {
      const next = { summary, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);

  const companyPromptRef = useRef<string | null>(null);
  useEffect(() => {
    if (!layoutReady || !signedIn || !customizationOn) return;
    if (companyPromptRef.current || installLockRef.current || pendingRef.current) return;
    const app = catalogCompanyApps.find((entry) =>
      companyAppNeedsConfirm(entry, capabilityDecisions[entry.id]),
    );
    if (!app) return;
    companyPromptRef.current = app.id;
    installLockRef.current = true;
    const at = scope;
    const extras = app.capabilities.filter(
      (capability) => capability !== 'theme' && capability !== 'locale' && capability !== 'auth',
    );
    void askConfirm(companyConfirmSummary(app, library.apps)).then((accepted) => {
      companyPromptRef.current = null;
      installLockRef.current = false;
      if (scopeRef.current !== at) return;
      writeCompanyCapabilityDecision(at, app.id, {
        status: accepted ? 'granted' : 'declined',
        capabilities: extras,
        origin: app.origin,
      });
      setDecisionState({ scope: at, decisions: readCompanyCapabilityDecisions(at) });
    });
  }, [
    askConfirm,
    capabilityDecisions,
    catalogCompanyApps,
    customizationOn,
    layoutReady,
    library.apps,
    scope,
    signedIn,
  ]);

  /** Answer one install request. An answer meant for an earlier dialog does nothing. */
  const settleConfirm = useCallback((request: PendingConfirm | null, accepted: boolean) => {
    if (!request || pendingRef.current !== request) return;
    pendingRef.current = null;
    setPending(null);
    request.resolve(accepted);
  }, []);

  const uninstallApp = useCallback(
    async (appId: string) => {
      if (!marketplace || !customizationOn)
        return { ok: false as const, error: 'marketplace_disabled' };
      const current = currentOverlay();
      const existing = current.installedApps.find((app) => app.id === appId);
      if (!existing) {
        // Only an admin removes a company app, from the admin Marketplace section.
        if (companyAppsRef.current.some((app) => app.id === appId)) {
          return { ok: false as const, error: 'company_app' };
        }
        return { ok: false as const, error: 'not_found' };
      }
      const result = await persist(
        { ...current, updatedAt: new Date().toISOString() },
        { removal: { kind: 'uninstall', appId }, removalOnly: true },
      );
      const token = tokenRef.current;
      if (result.ok && token) {
        void reportInstall(
          marketplace.apiUrl,
          token,
          appId,
          'uninstall',
          marketplace.allowedApiOrigins,
        );
      }
      return result;
    },
    [currentOverlay, customizationOn, marketplace, persist],
  );

  const setAppPinned = useCallback(
    async (appId: string, pinned: boolean): Promise<Outcome> => {
      if (!marketplace || !customizationOn) return { ok: false, error: 'marketplace_disabled' };
      if (!readyRef.current) return { ok: false, error: 'layout_loading' };
      const current = currentOverlay();
      const own = current.installedApps.find((app) => app.id === appId);
      const now = new Date().toISOString();
      if (!own) {
        const company = companyAppsRef.current.find((app) => app.id === appId);
        if (!company) return { ok: false, error: 'not_found' };
        // A company app is pinned until the person hides it.
        const hiddenPaths = current.hiddenPaths.filter((path) => path !== company.path);
        if (!pinned) hiddenPaths.push(company.path);
        return persist({ ...current, hiddenPaths, updatedAt: now });
      }
      // A layout saved before pins shows every app, so its first pin change lists them all.
      const listed = current.pinnedPaths ?? current.installedApps.map((app) => app.path);
      const pinnedPaths = listed.filter((path) => path !== own.path);
      if (pinned) pinnedPaths.push(own.path);
      return persist({ ...current, pinnedPaths, updatedAt: now });
    },
    [currentOverlay, customizationOn, marketplace, persist],
  );

  const setAppCapabilities = useCallback(
    async (appId: string, capabilities: readonly string[]) => {
      if (!marketplace || !customizationOn)
        return { ok: false as const, error: 'marketplace_disabled' };
      const current = currentOverlay();
      const existing = current.installedApps.find((app) => app.id === appId);
      if (!existing) return { ok: false as const, error: 'not_found' };
      if (!readyRef.current) return { ok: false as const, error: 'layout_loading' };
      const now = new Date().toISOString();
      const nextCaps = sanitizeCapabilityList(
        ['theme', 'locale', ...capabilities.filter((capability) => capability !== 'auth')],
        true,
      );
      const next: NavigationOverlay = {
        ...current,
        installedApps: current.installedApps.map((app) =>
          app.id === appId ? { ...app, capabilities: nextCaps, updatedAt: now } : app,
        ),
        updatedAt: now,
      };
      // Granting again undoes an earlier pending revoke. Taking away is kept until saved.
      setPendingRemovals(withoutUndoneRemovals(pendingRemovalsRef.current, appId, nextCaps));
      const revoked = revokedCapabilities(existing.capabilities, nextCaps);
      const widens = nextCaps.some((capability) => !existing.capabilities.includes(capability));
      return persist(next, {
        removal: revoked.length ? { kind: 'revoke', appId, capabilities: revoked } : null,
        removalOnly: !widens,
      });
    },
    [currentOverlay, customizationOn, marketplace, persist, setPendingRemovals],
  );

  const moveNavigationItem = useCallback(
    async (path: string, direction: 'up' | 'down') => {
      if (!customizationOn)
        return { ok: false as const, error: 'navigation_customization_disabled' };
      const paths = flattenNavigationItems(mergedNavigation).map((item) => item.path);
      const order = movePathInOrder(paths, path, direction);
      if (!order) return { ok: false as const, error: 'not_moved' };
      const current = currentOverlay();
      return persist({ ...current, order, updatedAt: new Date().toISOString() });
    },
    [currentOverlay, customizationOn, mergedNavigation, persist],
  );

  const saveNavigationLayout = useCallback(
    async (fields: LayoutFields) => {
      if (!customizationOn)
        return { ok: false as const, error: 'navigation_customization_disabled' };
      const current = currentOverlay();
      const next: NavigationOverlay = {
        ...current,
        order: fields.order,
        updatedAt: new Date().toISOString(),
      };
      // Empty fields are left out, as the contract keeps them optional.
      const optional = {
        titles: fields.titles,
        sections: fields.sections,
        deletedSectionIds: fields.deletedSectionIds,
      };
      for (const [key, value] of Object.entries(optional)) {
        if (Object.keys(value).length) Object.assign(next, { [key]: value });
        else delete (next as unknown as Record<string, unknown>)[key];
      }
      return persist(next);
    },
    [currentOverlay, customizationOn, persist],
  );

  const setNavigationItemHidden = useCallback(
    async (path: string, hidden: boolean) => {
      if (!customizationOn)
        return { ok: false as const, error: 'navigation_customization_disabled' };
      const item = flattenNavigationItems(mergedNavigation).find((entry) => entry.path === path);
      if (!item) return { ok: false as const, error: 'not_found' };
      const current = currentOverlay();
      const next = nextHiddenPaths({
        hiddenPaths: current.hiddenPaths,
        path,
        hidden,
        locked: item.locked === true,
      });
      if (!next.ok) return next;
      return persist({
        ...current,
        hiddenPaths: next.hiddenPaths,
        updatedAt: new Date().toISOString(),
      });
    },
    [currentOverlay, customizationOn, mergedNavigation, persist],
  );

  const resetNavigation = useCallback(async () => {
    if (!customizationOn) return { ok: false as const, error: 'navigation_customization_disabled' };
    if (!readyRef.current) return { ok: false as const, error: 'layout_loading' };
    // Reset removes every installed app. Those removals stay pending until a reset succeeds, so
    // a concurrent edit or a conflict cannot bring an app back. A successful reset leaves nothing
    // to remove, so it clears every pending removal, including ones for apps already gone.
    const removals: PendingRemoval[] = currentOverlay().installedApps.map((app) => ({
      kind: 'uninstall',
      appId: app.id,
    }));
    const at = scopeRef.current;
    setPendingRemovals([...pendingRemovalsRef.current, ...removals]);
    commitOverlay(emptyNavigationOverlay());
    if (!adapter?.reset) {
      setPendingRemovals([]);
      return { ok: true as const };
    }
    const sequence = commitSeqRef.current;
    const settleReset = () => {
      if (at === scopeRef.current) setPendingRemovals([]);
      else if (at !== null) writePendingRemovals(at, []);
    };
    try {
      await adapter.reset();
      settleReset();
      if (scopeRef.current !== at)
        return { ok: false as const, error: 'scope_changed', stored: true };
      return { ok: true as const };
    } catch (error) {
      if (error instanceof NavigationOverlayScopeChangedError) {
        if (error.stored) settleReset();
        return { ok: false as const, error: 'scope_changed', stored: error.stored };
      }
      if (error instanceof NavigationOverlayDeviceOnlyError) {
        notify('layoutNotSaved', NOT_SAVED);
        return { ok: false as const, error: 'not_saved' };
      }
      if (!(error instanceof NavigationOverlayConflictError)) throw error;
    }
    // Another device saved first. Read its layout from identity (for the ETag), then reset
    // again, unless a newer local edit was made meanwhile. The device copy is kept until a
    // reset succeeds.
    try {
      const remote = await loadAfterConflict();
      if (commitSeqRef.current !== sequence) return { ok: false as const, error: 'superseded' };
      // This device never shows the newer layout, so its version is sent for this one delete
      // only. A refused retry leaves the version as it was, so the next edit cannot save over it.
      await adapter.reset(remote.etag);
      settleReset();
      return { ok: true as const };
    } catch (error) {
      if (error instanceof NavigationOverlayScopeChangedError) {
        if (error.stored) settleReset();
        return { ok: false as const, error: 'scope_changed', stored: error.stored };
      }
      notify('layoutNotSaved', NOT_SAVED);
      return { ok: false as const, error: 'not_saved' };
    }
  }, [
    adapter,
    commitOverlay,
    currentOverlay,
    customizationOn,
    loadAfterConflict,
    notify,
    setPendingRemovals,
  ]);

  const installFromMarketplace = useCallback(
    async (request: MarketplaceInstallRequest) => {
      const appId = typeof request.id === 'string' ? request.id.trim() : '';
      /** Refuse with a key the page maps to its message, and log why for whoever debugs it. */
      const fail = (step: string, error: string, detail?: unknown) => {
        if (error !== 'confirmation_declined') {
          // eslint-disable-next-line no-console -- the marketplace page only gets the key
          console.error(
            // The id comes from the page, so it is cut short in the log.
            `[Shellui] Install of "${appId.slice(0, 64)}" failed at ${step}: ${error}`,
            detail ?? '',
          );
        }
        return { ok: false as const, error };
      };
      if (!marketplace) return fail('config', 'marketplace_disabled');
      if (!customizationOn) return fail('config', 'navigation_customization_disabled');
      // One install at a time. A second request while the dialog is open is refused, so a page
      // cannot queue installs behind a confirmation the person already answered.
      if (installLockRef.current) return fail('queue', 'install_in_progress');
      if (!readyRef.current) return fail('layout', 'layout_loading');
      // Signed in, member installs stay off until a successful library answer says otherwise.
      // Signed out, a local install does not ask the company switch.
      if (tokenRef.current && !libraryEnabledRef.current) {
        return fail('company', 'marketplace_disabled');
      }
      installLockRef.current = true;
      let step = 'validate';
      try {
        const current = currentOverlay();
        const prepared = prepareInstall(request, {
          allowThirdParty: marketplace.allowThirdParty,
          validation: createOverlayValidationContext({ staticItems }),
          takenPaths: new Set([
            ...staticItems.map((item) => item.path),
            ...current.installedApps.map((app) => app.path),
            ...companyAppsRef.current.map((app) => app.path),
          ]),
          existing: current.installedApps.find((app) => app.id === appId) ?? null,
        });
        if (!prepared.ok) {
          // Only the origin of the url is logged, never a query or a fragment.
          return fail('validate', prepared.error, {
            origin: URL.canParse(String(request.url)) ? new URL(String(request.url)).origin : null,
            path: String(request.path).slice(0, 200),
          });
        }
        const at = scopeRef.current;
        step = 'confirm';
        const accepted = await askConfirm(prepared.summary);
        // The dialog is closed when the account or company changes; it never installs for
        // the next one.
        if (scopeRef.current !== at) return fail('confirm', 'scope_changed');
        if (!accepted) return fail('confirm', 'confirmation_declined');
        // Signed in: the service checks the company switch before the shell saves.
        const token = tokenRef.current;
        step = 'company';
        if (token) {
          const allowed = await reportInstall(
            marketplace.apiUrl,
            token,
            prepared.record.id,
            'install',
            marketplace.allowedApiOrigins,
          );
          if (!allowed.ok) return fail('company', allowed.error);
          if (scopeRef.current !== at) return fail('company', 'scope_changed');
        }
        // The layout may have changed while the dialog was open.
        const latest = currentOverlay();
        const record = prepared.record;
        setPendingRemovals(
          withoutUndoneRemovals(pendingRemovalsRef.current, record.id, 'reinstall'),
        );
        const installedApps = upsertInstalledApp(latest.installedApps, record);
        const stored = installedApps.find((app) => app.id === record.id) ?? record;
        const next: NavigationOverlay = {
          ...latest,
          installedApps,
          order: latest.order.includes(stored.path) ? latest.order : [...latest.order, stored.path],
          // A new install is pinned. A layout saved before pins keeps showing every app.
          ...(latest.pinnedPaths
            ? {
                pinnedPaths: latest.pinnedPaths.includes(stored.path)
                  ? latest.pinnedPaths
                  : [...latest.pinnedPaths, stored.path],
              }
            : {}),
          updatedAt: record.updatedAt,
        };
        step = 'save';
        const saved = await persist(next);
        if (!saved.ok) return fail('save', saved.error);
        shellui.toast({
          type: 'success',
          title: i18n.t('marketplace.installed', {
            name: stored.name,
            defaultValue: '{{name}} installed. Pinned to your sidebar.',
          }),
          action: {
            label: i18n.t('marketplace.open', { defaultValue: 'Open' }),
            onClick: () => shellui.navigate(`/${stored.path}`),
          },
        });
        return { ok: true as const, app: stored };
      } catch (error) {
        return fail(step, 'install_failed', error);
      } finally {
        installLockRef.current = false;
      }
    },
    [
      askConfirm,
      currentOverlay,
      customizationOn,
      marketplace,
      persist,
      setPendingRemovals,
      staticItems,
    ],
  );

  useEffect(() => {
    if (!marketplace) return;
    const expectedOrigin = marketplaceOrigin(marketplace.url);
    const frameIdOf = (message: ShellUIMessage) => message.from?.find(Boolean);

    const onList = (message: ShellUIMessage, event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      reply(
        MARKETPLACE_LIST_RESULT,
        {
          id: (message.payload as { id?: string } | undefined)?.id,
          ok: true,
          apps: libraryAppsRef.current,
        },
        frameIdOf(message),
      );
    };

    const onInstall = (message: ShellUIMessage, event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      const payload = message.payload as
        { id?: string; request?: MarketplaceInstallRequest } | undefined;
      void installFromMarketplace(payload?.request ?? {}).then((result) => {
        reply(
          MARKETPLACE_INSTALL_RESULT,
          result.ok
            ? { id: payload?.id, ok: true, app: result.app }
            : { id: payload?.id, ok: false, error: result.error },
          frameIdOf(message),
        );
      });
    };

    const onUninstall = (message: ShellUIMessage, event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      const payload = message.payload as { id?: string; appId?: string } | undefined;
      void uninstallApp(payload?.appId ?? '').then((result) => {
        reply(
          MARKETPLACE_UNINSTALL_RESULT,
          result.ok
            ? { id: payload?.id, ok: true }
            : { id: payload?.id, ok: false, error: result.error },
          frameIdOf(message),
        );
      });
    };

    const onPin = (message: ShellUIMessage, event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      const payload = message.payload as
        { id?: string; appId?: string; pinned?: unknown } | undefined;
      void setAppPinned(payload?.appId ?? '', payload?.pinned === true).then((result) => {
        reply(
          MARKETPLACE_PIN_RESULT,
          result.ok
            ? { id: payload?.id, ok: true }
            : { id: payload?.id, ok: false, error: result.error },
          frameIdOf(message),
        );
      });
    };

    const stopList = shellui.addMessageListener(MARKETPLACE_LIST, onList);
    const stopPin = shellui.addMessageListener(MARKETPLACE_PIN, onPin);
    const stopInstall = shellui.addMessageListener(MARKETPLACE_INSTALL, onInstall);
    const stopUninstall = shellui.addMessageListener(MARKETPLACE_UNINSTALL, onUninstall);
    return () => {
      stopList();
      stopInstall();
      stopUninstall();
      stopPin();
    };
  }, [installFromMarketplace, marketplace, setAppPinned, uninstallApp]);

  const libraryApps = useMemo<LibraryApp[]>(() => {
    const pinned = overlay?.pinnedPaths ? new Set(overlay.pinnedPaths) : null;
    const hidden = new Set(overlay?.hiddenPaths ?? []);
    const own = new Set((overlay?.installedApps ?? []).map((app) => app.id));
    return allApps(overlay).map((app) =>
      own.has(app.id)
        ? { ...app, source: 'user' as const, pinned: !pinned || pinned.has(app.path) }
        : { ...app, source: 'company' as const, pinned: !hidden.has(app.path) },
    );
  }, [allApps, overlay]);
  const libraryAppsRef = useRef<LibraryApp[]>([]);
  libraryAppsRef.current = libraryApps;

  const value = useMemo<NavigationContextValue>(
    () => ({
      customizationEnabled: customizationOn,
      installedApps: customizationOn ? (overlay?.installedApps ?? []) : [],
      listInstalledApps: () => overlayRef.current?.installedApps ?? [],
      libraryApps,
      setAppPinned,
      uninstallApp,
      setAppCapabilities,
      moveNavigationItem,
      setNavigationItemHidden,
      saveNavigationLayout,
      defaultNavigation,
      navigationTitles: overlay?.titles ?? NO_TITLES,
      deletedSectionIds: overlay?.deletedSectionIds ?? NO_IDS,
      resetNavigation,
      unsavedRemovals,
      layoutReady,
      layoutLoadFailed,
      retryLayoutLoad,
      syncsAcrossDevices,
    }),
    [
      customizationOn,
      defaultNavigation,
      layoutLoadFailed,
      layoutReady,
      libraryApps,
      moveNavigationItem,
      overlay,
      resetNavigation,
      retryLayoutLoad,
      saveNavigationLayout,
      setAppCapabilities,
      setAppPinned,
      setNavigationItemHidden,
      syncsAcrossDevices,
      uninstallApp,
      unsavedRemovals,
    ],
  );

  const tree = (
    <NavigationContext.Provider value={value}>
      {children}
      <InstallConfirmDialog
        summary={pending?.summary ?? null}
        onConfirm={() => settleConfirm(pending, true)}
        onCancel={() => settleConfirm(pending, false)}
      />
    </NavigationContext.Provider>
  );

  if (!marketplace) return tree;
  return (
    <ConfigContext.Provider value={{ config: effectiveConfig }}>{tree}</ConfigContext.Provider>
  );
}
