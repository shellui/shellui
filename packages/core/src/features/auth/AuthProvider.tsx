import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  bindVisibleResume,
  getLogger,
  postShellMessage,
  shellui,
  type Settings,
} from '@shellui/sdk';
import urls from '../../constants/urls';
import { useConfig } from '../config/useConfig';
import { useIsTauriRuntime } from '../layouts/chrome/runtime';
import { isShellSettingsFrameMessage } from '../security/trustedFrames';
import { endAppBackendSessions } from './appBackend/appBackendSessions';
import { isSilentAuthCallbackFrame } from './appBackend/silentSignIn';
import { createAuthBackend } from './backends';
import { AuthContext, type AuthContextValue, type OAuthCallbackResult } from './hooks/useAuth';
import type { AuthEvent, AuthSession, AuthUser, UserPreferences } from './types';
import { clearMcpPersonalStatusCache } from '../settings/utils/mcpPersonalStatusCache';
import {
  AuthRequestError,
  clearStoredAuthSession,
  exchangeShellSessionCode,
  getAccessTokenFromSdkSettings,
  getAuthRequestErrorCode,
  getUserFromSdkSettings,
  hasPendingCliCallback,
  hashHasOAuthTokens,
  hasStoredAuthSession,
  inferAccessPendingErrorCode,
  isBffAuthExplicitlyDisabled,
  isUnauthorizedRefreshError,
  planStoredSessionBoot,
  isSessionExpired,
  isTokenAutoRefreshDisabled,
  logoutBffAuthSession,
  persistAuthSession,
  readStoredAuthSession,
  refreshBffAuthSession,
  rememberHostCookieSession,
  resolveBffAuthRoutes,
  shareInFlight,
  toAuthSessionFromSettingsUser,
  type InFlightSlot,
} from './utils';
import { buildAuthUrlWithNext } from './utils/buildAuthUrlWithNext';
import { resolveSdkLoginRedirectPath } from './utils/resolveSdkLoginRedirectPath';
import {
  beginDesktopOAuth,
  clearDesktopPkce,
  createAndStoreDesktopPkce,
  desktopSignInBlockReason,
  ensureDesktopDeepLinkListener,
  isLiveTauriRuntime,
  setActiveDesktopScheme,
  shouldUseDesktopSignIn,
  subscribeDesktopAuth,
} from './utils/desktopSignIn';
import { normalizeDesktopScheme } from './utils/desktopAuthCallback';
import type { DeleteAccountResultStatus, UpdateProfileResult } from './shellAccountRequests';
import { accessTokenRefreshDue } from './utils/accessTokenRefreshDue';
import { finishShellSignOut, resolveLogoutReturnTo } from './utils/identityBrowserLogout';
import {
  applyIfSignOutCurrent,
  authEpochStill,
  beginSignOut,
  blockSignOutNavigation,
  commitSessionEpoch,
  currentAuthEpoch,
  currentSignOutSignal,
  signOutMayNavigate,
} from './utils/signOutRequest';
import { registerFrameSessionRefresher } from './utils/frameSessionRefresher';

const logger = getLogger('shellcore');

/** Periodic check while the shell tab is open (also mitigates background-tab timer throttling). */
const TOKEN_REFRESH_TICK_MS = 45_000;

/**
 * Shared across StrictMode remounts (component refs reset). Prevents two restore refreshes
 * with the same refresh token — identity rotation revokes the family on reuse (401 → logout).
 */
const restoreRefreshSlot: InFlightSlot<AuthSession | null> = { current: null };

/**
 * Initial `isLoading`: true only when the first mount has a session to resolve, so signed-out
 * visitors render the login entry right away instead of a skeleton flash. Later background
 * refreshes never touch `isLoading`.
 */
const hasInitialSessionToResolve = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (window.parent !== window) return getUserFromSdkSettings() !== null;
  return hashHasOAuthTokens(window.location.hash) || hasStoredAuthSession();
};

type LoginMessagePayload = {
  method?: 'oauth' | 'web3';
  provider?: string;
  oauthClientId?: number;
  chain?: 'ethereum';
  redirectPath?: string;
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const { config } = useConfig();
  const { i18n } = useTranslation();
  const tauriRuntime = useIsTauriRuntime();
  const bffExplicitlyDisabled = isBffAuthExplicitlyDisabled(config.security);
  const shelluiBackend = config.backend?.type === 'shellui';
  /** Host routes answered the probe. The refresh token is not in page storage. */
  const [hostCookieActive, setHostCookieActive] = useState(false);
  /**
   * Cookie refresh returned 401 while this tab still holds a refresh token from
   * a path that does not use the host (URL fragment, legacy provider code).
   * Later refreshes skip the host so they do not repeat that 401.
   */
  const cookieRefreshSkippedRef = useRef(false);
  const backend = useMemo(
    () => createAuthBackend(config.backend),
    [config.backend?.publishableKey, config.backend?.type, config.backend?.url],
  );

  const refreshUsesHostCookie = useCallback(async () => {
    const ready = await resolveBffAuthRoutes({
      backendType: shelluiBackend ? 'shellui' : config.backend?.type,
      explicitlyDisabled: bffExplicitlyDisabled,
    });
    setHostCookieActive(ready);
    return ready;
  }, [bffExplicitlyDisabled, config.backend?.type, shelluiBackend]);

  const commitAuthSession = useCallback(
    async (
      nextSession: AuthSession,
      options?: { hideRefreshToken?: boolean },
    ): Promise<AuthSession> => {
      if (options?.hideRefreshToken) {
        return rememberHostCookieSession(nextSession);
      }
      persistAuthSession(nextSession);
      return nextSession;
    },
    [],
  );

  const refreshAuthSession = useCallback(
    async (current: AuthSession, nowSeconds: number): Promise<AuthSession | null> => {
      const useHost = (await refreshUsesHostCookie()) && !cookieRefreshSkippedRef.current;
      if (!useHost) {
        return backend.refreshAuthSession(current, nowSeconds);
      }
      try {
        const viaCookie = await refreshBffAuthSession(current, nowSeconds);
        if (!viaCookie) return null;
        return rememberHostCookieSession(viaCookie);
      } catch (err) {
        // The page already holds a refresh token from a path the host does not
        // exchange (fragment or legacy provider code). Refresh that token
        // directly. Do not post it to the host.
        const pageRefresh = current.refreshToken || readStoredAuthSession()?.refreshToken || '';
        if (!isUnauthorizedRefreshError(err) || !pageRefresh) {
          throw err;
        }
        cookieRefreshSkippedRef.current = true;
        return backend.refreshAuthSession({ ...current, refreshToken: pageRefresh }, nowSeconds);
      }
    },
    [backend, refreshUsesHostCookie],
  );

  /**
   * Refresh when the access token is inside the leeway (or already expired) and
   * return the token iframes should use. Concurrent callers share one request
   * so a visibility resume and a SETTINGS_REQUESTED reply cannot rotate twice.
   */
  const ensureFreshAccessToken = useCallback(async (): Promise<string | null> => {
    const current = sessionRef.current;
    if (!current?.accessToken) return null;
    if (!hostCookieActive && !current.refreshToken) return current.accessToken;

    const now = Math.floor(Date.now() / 1000);
    if (!accessTokenRefreshDue(current.expiresAt, now)) return current.accessToken;

    if (isTokenAutoRefreshDisabled()) {
      if (!skippedRefreshLoggedRef.current) {
        skippedRefreshLoggedRef.current = true;
        logger.info('Skipped token refresh because Develop → Disable token auto-refresh is on', {
          expiresAt: current.expiresAt,
          secondsLeft: current.expiresAt - now,
        });
      }
      return current.accessToken;
    }

    if (refreshInFlightRef.current) return refreshInFlightRef.current;

    const flight: { current: Promise<string | null> | null } = { current: null };
    flight.current = (async () => {
      const epochAtStart = currentAuthEpoch();
      try {
        const next = await refreshAuthSession(current, now);
        // Sign-out or a new login happened while this refresh was open.
        let storedToken: string | null = null;
        const kept = applyIfSignOutCurrent(epochAtStart, () => {
          if (!next) return;
          if (next.refreshToken) {
            persistAuthSession(next);
          } else {
            rememberHostCookieSession(next);
          }
          sessionRef.current = next;
          setSession(next);
          storedToken = next.accessToken;
        });
        if (!kept || !storedToken) return sessionRef.current?.accessToken ?? null;
        return storedToken;
      } catch (err) {
        logger.error('Token refresh failed', { err });
        let dropped = false;
        const kept = applyIfSignOutCurrent(epochAtStart, () => {
          const message = err instanceof Error ? err.message : '';
          if (/\b401\b/.test(message)) {
            // Refresh failed in this tab (including after another tab cleared the
            // shared BFF cookie). Drop the local session only. The identity
            // browser logout navigation belongs to the tab that called logout().
            clearStoredAuthSession();
            sessionRef.current = null;
            setSession(null);
            dropped = true;
          }
        });
        if (kept && dropped) return null;
        return sessionRef.current?.accessToken ?? null;
      } finally {
        if (refreshInFlightRef.current === flight.current) refreshInFlightRef.current = null;
      }
    })();

    refreshInFlightRef.current = flight.current;
    return flight.current;
  }, [hostCookieActive, refreshAuthSession]);

  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLoading, setIsLoading] = useState(hasInitialSessionToResolve);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [authEvent, setAuthEvent] = useState<AuthEvent>(null);
  const sessionRef = useRef<AuthSession | null>(null);
  sessionRef.current = session;
  const refreshInFlightRef = useRef<Promise<string | null> | null>(null);
  const skippedRefreshLoggedRef = useRef(false);
  /** Bumps on every preferences sync so a slower older PUT can’t overwrite a newer theme. */
  const preferencesSyncGenRef = useRef(0);

  useEffect(() => {
    let cancelled = false;

    const initializeSession = async () => {
      setIsLoading(true);
      setError(null);
      setErrorCode(null);

      if (typeof window === 'undefined') {
        setIsLoading(false);
        return;
      }

      // The hidden frame that finishes sign-in for another identity server must
      // not read or write the shell session (sessionStorage is shared).
      if (isSilentAuthCallbackFrame()) {
        if (!cancelled) {
          setSession(null);
          setIsLoading(false);
        }
        return;
      }

      const isIframe = window.parent !== window;
      const now = Math.floor(Date.now() / 1000);
      const sessionFromHash = backend.readSessionFromCallback(window.location.hash, now);
      if (sessionFromHash) {
        if (!cancelled) {
          try {
            const committed = await commitAuthSession(sessionFromHash);
            setSession(committed);
          } catch {
            // Keep the refresh token so a reload can still restore this fragment session.
            persistAuthSession(sessionFromHash, { storeRefreshToken: true });
            setSession(sessionFromHash);
          }
          setAuthEvent('oauth_callback');
          if (window.location.hash) {
            window.history.replaceState(
              {},
              document.title,
              window.location.pathname + window.location.search,
            );
          }
          setIsLoading(false);
        }
        return;
      }

      if (isIframe) {
        const sdkUser = getUserFromSdkSettings();
        const sdkAccessToken = getAccessTokenFromSdkSettings();
        if (!cancelled) {
          setSession(sdkUser ? toAuthSessionFromSettingsUser(sdkUser, sdkAccessToken) : null);
          setIsLoading(false);
        }
        return;
      }

      const stored = readStoredAuthSession();
      if (!stored) {
        if (!cancelled) {
          setSession(null);
          setIsLoading(false);
        }
        return;
      }

      const applyRestoredSession = async (source: AuthSession) => {
        try {
          const restored = await shareInFlight(restoreRefreshSlot, () =>
            refreshAuthSession(source, now),
          );
          if (!restored) {
            // Only the active mount may clear — a cancelled StrictMode pass must not wipe
            // storage after a sibling mount already rotated the refresh token.
            if (!cancelled) {
              clearStoredAuthSession();
              setSession(null);
              setIsLoading(false);
            }
            return;
          }
          // Persist even when cancelled so a rotated refresh token is not lost mid-remount.
          if (restored.refreshToken) {
            persistAuthSession(restored);
          } else {
            rememberHostCookieSession(restored);
          }
          if (!cancelled) {
            setSession(restored);
            setIsLoading(false);
          }
        } catch (err) {
          // 401: the BFF cookie or refresh token cannot restore this profile.
          // Clear it even if this mount was cancelled, so login is not stuck on it.
          if (!cancelled || isUnauthorizedRefreshError(err)) {
            clearStoredAuthSession();
          }
          if (!cancelled) {
            setSession(null);
            setIsLoading(false);
          }
        }
      };

      const useHost = await refreshUsesHostCookie();
      if (cancelled) return;

      const plan = planStoredSessionBoot(stored, useHost, {
        autoRefreshDisabled: isTokenAutoRefreshDisabled(),
      });

      // Profile with nothing to refresh (host routes absent, no refresh token).
      // Drop it so the next paint is a normal login.
      if (plan.action === 'clear') {
        clearStoredAuthSession();
        if (!cancelled) {
          setSession(null);
          setIsLoading(false);
        }
        return;
      }

      if (plan.action === 'use') {
        // Keep the expired session so apps can exercise 401 / re-auth flows locally.
        if (isTokenAutoRefreshDisabled() && stored.accessToken && isSessionExpired(stored)) {
          logger.info(
            'Skipped session restore refresh because Develop → Disable token auto-refresh is on',
          );
        }
        if (!cancelled) {
          setSession(plan.session);
          setIsLoading(false);
        }
        return;
      }

      await applyRestoredSession(plan.session);
    };

    void initializeSession();
    return () => {
      cancelled = true;
    };
  }, [backend, commitAuthSession, refreshAuthSession, refreshUsesHostCookie]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window) return;
    return registerFrameSessionRefresher(() => ensureFreshAccessToken());
  }, [ensureFreshAccessToken]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window || isLoading) {
      return;
    }
    if (!session || (!hostCookieActive && !session.refreshToken)) {
      return;
    }

    const maybeRefresh = () => {
      void ensureFreshAccessToken();
    };

    maybeRefresh();
    const intervalId = window.setInterval(maybeRefresh, TOKEN_REFRESH_TICK_MS);
    // visibilitychange, focus, and pageshow. Background tabs throttle the interval.
    const stopResume = bindVisibleResume(maybeRefresh);

    return () => {
      window.clearInterval(intervalId);
      stopResume();
    };
  }, [hostCookieActive, ensureFreshAccessToken, isLoading, session, session?.expiresAt]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) {
      return;
    }

    const syncSessionFromSettings = (message: { payload: unknown }) => {
      const payload = message.payload as { settings?: Settings };
      const settingsUser = payload.settings?.user ?? null;
      const settingsAccessToken = payload.settings?.accessToken ?? null;
      setSession(
        settingsUser ? toAuthSessionFromSettingsUser(settingsUser, settingsAccessToken) : null,
      );
    };

    // Parent shell pushes rotated JWTs via `SHELLUI_SETTINGS` (and sometimes UPDATED).
    const cleanupSettings = shellui.addMessageListener('SHELLUI_SETTINGS', syncSessionFromSettings);
    const cleanupSettingsUpdated = shellui.addMessageListener(
      'SHELLUI_SETTINGS_UPDATED',
      syncSessionFromSettings,
    );

    return () => {
      cleanupSettings();
      cleanupSettingsUpdated();
    };
  }, []);

  const startOAuth = useCallback(
    (provider: string, redirectPath = urls.login, oauthClientId?: number) => {
      blockSignOutNavigation();
      try {
        setError(null);
        setErrorCode(null);
        const liveTauri = tauriRuntime || isLiveTauriRuntime();
        const blocked = desktopSignInBlockReason(config, liveTauri);
        if (blocked) {
          setError(blocked);
          setErrorCode('invalid_desktop_scheme');
          return false;
        }
        if (shouldUseDesktopSignIn(config, liveTauri)) {
          void beginDesktopOAuth({
            backendUrl: config.backend?.url ?? '',
            companyId: config.backend?.companyId,
            provider,
            oauthClientId,
            scheme: config.auth?.desktopScheme ?? '',
          }).catch((err) => {
            setError(err instanceof Error ? err.message : 'Unable to start desktop sign-in.');
            setErrorCode(err instanceof AuthRequestError ? err.code : null);
          });
          return true;
        }
        void Promise.resolve(backend.startOAuth(provider, redirectPath, oauthClientId)).catch(
          (err) => {
            setError(err instanceof Error ? err.message : 'Unable to start OAuth login.');
            setErrorCode(err instanceof AuthRequestError ? err.code : null);
          },
        );
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to start OAuth login.');
        setErrorCode(err instanceof AuthRequestError ? err.code : null);
        return false;
      }
    },
    [backend, config, tauriRuntime],
  );

  const persistOAuthSession = useCallback(
    async (nextSession: AuthSession, options?: { hideRefreshToken?: boolean }) => {
      // Drop a sign-out that started before this session existed.
      commitSessionEpoch();
      try {
        const committed = await commitAuthSession(nextSession, options);
        setSession(committed);
      } catch {
        if (options?.hideRefreshToken) {
          setSession(rememberHostCookieSession(nextSession));
        } else {
          persistAuthSession(nextSession, { storeRefreshToken: true });
          setSession(nextSession);
        }
      }
      setAuthEvent('oauth_callback');
    },
    [commitAuthSession],
  );

  const mapOAuthCallbackError = useCallback((err: unknown): OAuthCallbackResult => {
    const message = err instanceof Error ? err.message : 'Unable to complete OAuth login.';
    const oauthErrorCode =
      getAuthRequestErrorCode(err) ??
      inferAccessPendingErrorCode(message) ??
      (err instanceof AuthRequestError ? err.code : null);
    setError(message);
    setErrorCode(oauthErrorCode);
    return { ok: false, error: message, errorCode: oauthErrorCode };
  }, []);

  const completeOAuthSessionCallback = useCallback(
    async ({
      authCode,
      redirectTo,
      codeVerifier,
    }: {
      authCode: string;
      redirectTo: string;
      codeVerifier?: string;
    }): Promise<OAuthCallbackResult> => {
      try {
        setError(null);
        setErrorCode(null);
        const now = Math.floor(Date.now() / 1000);
        // `shellui login` still needs the refresh token so it can hand it to the CLI.
        const cliCallbackPending = hasPendingCliCallback();
        const useBff = !cliCallbackPending && (await refreshUsesHostCookie());
        const nextSession = await exchangeShellSessionCode({
          useBff,
          authCode,
          redirectTo,
          codeVerifier,
          nowSeconds: now,
          exchangeDirect: () =>
            backend.exchangeOAuthSessionCode({
              authCode,
              redirectTo,
              codeVerifier,
              nowSeconds: now,
            }),
        });
        if (!nextSession) {
          const message = 'Unable to complete OAuth login.';
          setError(message);
          setErrorCode(null);
          return { ok: false, error: message, errorCode: null };
        }
        const cookieHoldsRefresh = useBff && !nextSession.refreshToken;
        if (cookieHoldsRefresh) {
          cookieRefreshSkippedRef.current = false;
        } else if (useBff) {
          setHostCookieActive(false);
        }
        await persistOAuthSession(nextSession, { hideRefreshToken: cookieHoldsRefresh });
        return { ok: true };
      } catch (err) {
        return mapOAuthCallbackError(err);
      }
    },
    [backend, mapOAuthCallbackError, persistOAuthSession, refreshUsesHostCookie],
  );

  const completeOAuthCallback = useCallback(
    async ({
      provider,
      code,
      redirectUri,
      oauthClientId,
    }: {
      provider: string;
      code: string;
      redirectUri: string;
      oauthClientId?: number;
    }): Promise<OAuthCallbackResult> => {
      try {
        setError(null);
        setErrorCode(null);
        const now = Math.floor(Date.now() / 1000);
        const nextSession = await backend.exchangeOAuthCode({
          provider,
          code,
          redirectUri,
          oauthClientId,
          nowSeconds: now,
        });
        if (!nextSession) {
          const message = 'Unable to complete OAuth login.';
          setError(message);
          setErrorCode(null);
          return { ok: false, error: message, errorCode: null };
        }
        await persistOAuthSession(nextSession);
        return { ok: true };
      } catch (err) {
        return mapOAuthCallbackError(err);
      }
    },
    [backend, mapOAuthCallbackError, persistOAuthSession],
  );

  const startWeb3Ethereum = useCallback(async () => {
    blockSignOutNavigation();
    try {
      setError(null);
      setErrorCode(null);
      const nextSession = await backend.startWeb3Ethereum();
      if (!nextSession) {
        setError('Unable to complete Ethereum wallet login.');
        setErrorCode(null);
        return false;
      }
      commitSessionEpoch();
      const committed = await commitAuthSession(nextSession);
      setSession(committed);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Ethereum wallet login.');
      setErrorCode(err instanceof AuthRequestError ? err.code : null);
      return false;
    }
  }, [backend, commitAuthSession]);

  const getAuthSettings = useCallback(() => backend.getAuthSettings(), [backend]);

  const sendMagicLink = useCallback(
    async (email: string, redirectPath = urls.loginCallback) => {
      blockSignOutNavigation();
      const liveTauri = tauriRuntime || isLiveTauriRuntime();
      try {
        if (shouldUseDesktopSignIn(config, liveTauri)) {
          const scheme = normalizeDesktopScheme(config.auth?.desktopScheme);
          if (!scheme) {
            throw new Error(
              'auth.desktopScheme must be a lowercase custom scheme such as shellui-playground.',
            );
          }
          setActiveDesktopScheme(scheme);
          const prepared = await createAndStoreDesktopPkce(scheme);
          try {
            await backend.sendMagicLink(email, redirectPath, {
              language: i18n.resolvedLanguage ?? i18n.language,
              redirectTo: prepared.redirectTo,
              codeChallenge: prepared.challenge,
            });
          } catch (sendError) {
            clearDesktopPkce();
            throw sendError;
          }
          void ensureDesktopDeepLinkListener({ replayLaunchUrl: false });
          return;
        }
        await backend.sendMagicLink(email, redirectPath, {
          language: i18n.resolvedLanguage ?? i18n.language,
        });
      } catch (err) {
        if (err instanceof AuthRequestError) throw err;
        const message = err instanceof Error ? err.message : 'Could not send magic link.';
        throw new Error(message);
      }
    },
    [backend, config, i18n, tauriRuntime],
  );

  const syncUserPreferences = useCallback(
    async (preferences: UserPreferences) => {
      const gen = ++preferencesSyncGenRef.current;
      const epochAtStart = currentAuthEpoch();
      const sessionAtStart = sessionRef.current;
      try {
        await backend.syncUserPreferences(sessionAtStart, preferences);
        // A newer appearance change started another sync — drop this result.
        if (gen !== preferencesSyncGenRef.current) return;

        const now = Math.floor(Date.now() / 1000);
        let nextSession: AuthSession | null = null;
        try {
          if (sessionAtStart && isTokenAutoRefreshDisabled()) {
            logger.info(
              'Skipped token refresh after preferences sync because Develop → Disable token auto-refresh is on',
            );
            nextSession = null;
          } else {
            nextSession = sessionAtStart ? await refreshAuthSession(sessionAtStart, now) : null;
          }
        } catch (refreshErr) {
          logger.error('Failed to refresh auth session after syncing preferences', { refreshErr });
        }
        if (gen !== preferencesSyncGenRef.current) return;
        applyIfSignOutCurrent(epochAtStart, () => {
          if (!nextSession && sessionAtStart) {
            nextSession = { ...sessionAtStart, userPreferences: preferences };
          }
          if (!nextSession) return;
          // Keep stored snapshot aligned with what we synced (JWT claims can lag the PUT).
          nextSession = { ...nextSession, userPreferences: preferences };
          if (typeof window !== 'undefined' && window.parent === window) {
            if (nextSession.refreshToken) {
              persistAuthSession(nextSession);
            } else {
              rememberHostCookieSession(nextSession);
            }
          }
          setSession(nextSession);
        });
      } catch (err) {
        logger.error('Failed to sync user preferences to auth provider metadata', { err });
      }
    },
    [backend, refreshAuthSession],
  );

  const loadUserPreferences = useCallback(async () => {
    try {
      return await backend.loadUserPreferences(session);
    } catch (err) {
      logger.error('Failed to load user preferences from auth provider metadata', { err });
      return null;
    }
  }, [backend, session]);

  const logout = useCallback(
    async (options?: { returnTo?: string }) => {
      const topLevel = typeof window !== 'undefined' && window.parent === window;
      // The desktop webview does not hold the identity cookie (sign-in opens
      // the system browser). Navigating it would leave the app.
      const initiatedHere = topLevel && !isLiveTauriRuntime();
      const current = sessionRef.current;
      const epoch = beginSignOut();
      const signal = currentSignOutSignal();

      const navigated = await finishShellSignOut({
        revoke: async () => {
          // Clear app sessions before the first await so a fast re-login can
          // store new ones without this call wiping them.
          const appSignOut = endAppBackendSessions(signal);
          let failure: unknown = null;
          try {
            const useHost = await refreshUsesHostCookie();
            try {
              if (useHost) await logoutBffAuthSession(current?.accessToken, signal);
            } catch (revokeError) {
              failure = revokeError;
            }
            // A fragment or legacy session still has the refresh token in the page.
            // The host never receives that token. Revoke it directly.
            try {
              if (!useHost || current?.refreshToken) await backend.logout(current, signal);
            } catch (revokeError) {
              failure ??= revokeError;
            }
            if (failure) throw failure;
          } finally {
            await appSignOut;
          }
        },
        clearLocal: () => {
          clearStoredAuthSession();
          clearMcpPersonalStatusCache();
          sessionRef.current = null;
          setSession(null);
          setAuthEvent(null);
          setError(null);
          setErrorCode(null);
        },
        readBrowserLogoutUrl: async () => {
          const resolve = backend.resolveIdentityBrowserLogoutUrl;
          if (!resolve || typeof window === 'undefined') return null;
          const returnTo = resolveLogoutReturnTo({
            origin: window.location.origin,
            pathname: window.location.pathname,
            search: window.location.search,
            navigation: config.navigation,
            returnTo: options?.returnTo,
          });
          if (!returnTo) return null;
          return resolve(returnTo);
        },
        navigate: (url) => {
          window.location.replace(url);
        },
        initiatedHere,
        signOutIsCurrent: () => authEpochStill(epoch),
        mayNavigate: () => signOutMayNavigate(epoch),
        onRevokeError: (revokeError) => {
          logger.warn('Sign-out request failed', { err: revokeError });
        },
      });

      if (
        !navigated &&
        options?.returnTo &&
        topLevel &&
        typeof window !== 'undefined' &&
        signOutMayNavigate(epoch)
      ) {
        const local = resolveLogoutReturnTo({
          origin: window.location.origin,
          pathname: window.location.pathname,
          search: window.location.search,
          returnTo: options.returnTo,
        });
        if (local) window.location.assign(local);
      }
    },
    [backend, config.navigation, refreshUsesHostCookie],
  );

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window) return;
    const liveTauri = tauriRuntime || isLiveTauriRuntime();
    if (!shouldUseDesktopSignIn(config, liveTauri)) return;
    const scheme = normalizeDesktopScheme(config.auth?.desktopScheme);
    if (!scheme) return;
    setActiveDesktopScheme(scheme);
    let cancelled = false;

    // The login page may sit in a modal or drawer iframe that cannot see this result.
    const finishOverlayLogin = (failure: string | null) => {
      postShellMessage({ type: 'SHELLUI_CLOSE_MODAL', payload: {} });
      postShellMessage({ type: 'SHELLUI_CLOSE_DRAWER', payload: {} });
      if (failure === null || window.location.pathname === urls.login) return;
      shellui.toast({
        type: 'error',
        title: i18n.getFixedT(null, 'common')('loginPage.signInCouldNotContinue'),
        description: failure || undefined,
      });
    };

    const unsubscribe = subscribeDesktopAuth((event) => {
      if (cancelled) return;
      if (event.type === 'error') {
        setError(event.message);
        setErrorCode(event.errorCode);
        finishOverlayLogin(event.message);
        return;
      }
      void completeOAuthSessionCallback({
        authCode: event.authCode,
        redirectTo: event.redirectTo,
        codeVerifier: event.codeVerifier,
      }).then((result) => {
        if (!cancelled) finishOverlayLogin(result.ok ? null : (result.error ?? ''));
      });
    });
    void ensureDesktopDeepLinkListener({ replayLaunchUrl: true });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [completeOAuthSessionCallback, config, i18n, tauriRuntime]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window) {
      return;
    }

    const cleanup = shellui.addMessageListener('SHELLUI_LOGOUT', () => {
      void logout();
    });

    return () => cleanup();
  }, [logout]);

  const deleteAccount = useCallback(async () => {
    await backend.deleteAccount(session);
    await logout();
  }, [backend, logout, session]);

  const updateProfile = useCallback(
    async ({ name }: { name: string }) => {
      const saved = await backend.updateProfile(session, { name });
      const current = sessionRef.current;
      if (current) {
        const next = { ...current, userName: saved.name };
        if (next.refreshToken) {
          persistAuthSession(next);
        } else {
          rememberHostCookieSession(next);
        }
        setSession(next);
      }
      return saved;
    },
    [backend, session],
  );

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window) {
      return;
    }

    const cleanup = shellui.addMessageListener('SHELLUI_UPDATE_PROFILE_REQUEST', (message) => {
      const payload = message.payload as { id?: unknown; name?: unknown } | undefined;
      const id = payload?.id;
      if (typeof id !== 'string' || !id) {
        return;
      }
      const from = message.from?.filter(Boolean) as string[] | undefined;
      const reply = (result: UpdateProfileResult) => {
        const response = {
          type: 'SHELLUI_UPDATE_PROFILE_RESULT' as const,
          payload: { id, ...result },
        };
        if (from?.length) {
          shellui.sendMessage({ ...response, to: from });
          return;
        }
        postShellMessage(response);
      };

      if (
        !backend.supportsProfileUpdate ||
        !session ||
        typeof payload?.name !== 'string' ||
        !isShellSettingsFrameMessage(
          from,
          shellui.frameRegistry,
          urls.settings,
          window.location.origin,
        )
      ) {
        logger.warn('Rejected profile update request', { from });
        reply({ status: 'error' });
        return;
      }

      void updateProfile({ name: payload.name }).then(
        (saved) => reply({ status: 'saved', name: saved.name }),
        (err: unknown) => {
          logger.error('Profile update failed', { err });
          reply({ status: 'error', error: err instanceof Error ? err.message : undefined });
        },
      );
    });

    return () => cleanup();
  }, [backend, session, updateProfile]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window) {
      return;
    }

    const cleanup = shellui.addMessageListener('SHELLUI_DELETE_ACCOUNT_REQUEST', (message) => {
      const id = (message.payload as { id?: unknown } | undefined)?.id;
      if (typeof id !== 'string' || !id) {
        return;
      }
      const from = message.from?.filter(Boolean) as string[] | undefined;
      const reply = (status: DeleteAccountResultStatus) => {
        const result = {
          type: 'SHELLUI_DELETE_ACCOUNT_RESULT' as const,
          payload: { id, status },
        };
        if (from?.length) {
          shellui.sendMessage({ ...result, to: from });
          return;
        }
        postShellMessage(result);
      };

      if (
        !backend.supportsAccountDeletion ||
        !session ||
        !isShellSettingsFrameMessage(
          from,
          shellui.frameRegistry,
          urls.settings,
          window.location.origin,
        )
      ) {
        logger.warn('Rejected account deletion request', { from });
        reply('error');
        return;
      }

      const t = i18n.getFixedT(null, 'settings');
      const appName = config.title?.trim() || window.location.host;
      const isAdmin = session.userIsCompanyOwner === true || session.userIsStaff === true;
      const description = [
        t('userAccount.deleteAccount.description', { appName }),
        isAdmin ? t('userAccount.deleteAccount.adminWarning', { appName }) : null,
      ]
        .filter(Boolean)
        .join('\n\n');
      shellui.dialog({
        title: t('userAccount.deleteAccount.title'),
        description,
        mode: 'delete',
        size: 'sm',
        okLabel: t('userAccount.deleteAccount.confirm'),
        cancelLabel: t('userAccount.deleteAccount.cancel'),
        onOk: () => {
          void (async () => {
            try {
              await deleteAccount();
              reply('deleted');
              postShellMessage({ type: 'SHELLUI_CLOSE_MODAL', payload: {} });
              postShellMessage({ type: 'SHELLUI_CLOSE_DRAWER', payload: {} });
              shellui.toast({
                type: 'success',
                title: t('userAccount.deleteAccount.successTitle'),
                description: t('userAccount.deleteAccount.successDescription', { appName }),
              });
            } catch (err) {
              reply('error');
              const deleteErrorCode = getAuthRequestErrorCode(err);
              if (deleteErrorCode === 'last_company_owner') {
                const companies =
                  err instanceof AuthRequestError && Array.isArray(err.details.companies)
                    ? (err.details.companies as Array<{ name?: unknown }>)
                        .map((c) => (typeof c?.name === 'string' ? c.name : ''))
                        .filter(Boolean)
                        .join(', ')
                    : '';
                shellui.dialog({
                  title: t('userAccount.deleteAccount.lastOwnerTitle'),
                  description: t('userAccount.deleteAccount.lastOwnerDescription', {
                    companies: companies || appName,
                  }),
                  mode: 'ok',
                  size: 'sm',
                });
                return;
              }
              if (deleteErrorCode === 'recent_login_required') {
                shellui.dialog({
                  title: t('userAccount.deleteAccount.reauthTitle'),
                  description: t('userAccount.deleteAccount.reauthDescription'),
                  mode: 'okCancel',
                  size: 'sm',
                  okLabel: t('userAccount.deleteAccount.reauthAction'),
                  cancelLabel: t('userAccount.deleteAccount.cancel'),
                  onOk: () => {
                    void logout({
                      returnTo: buildAuthUrlWithNext(urls.login, `${urls.settings}/user`),
                    });
                  },
                });
                return;
              }
              logger.error('Account deletion failed', { err });
              shellui.toast({
                type: 'error',
                title: t('userAccount.deleteAccount.errorTitle'),
                description: err instanceof Error ? err.message : undefined,
              });
            }
          })();
        },
        onCancel: () => reply('cancelled'),
      });
    });

    return () => cleanup();
  }, [backend, config.title, deleteAccount, i18n, logout, session]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window) {
      return;
    }

    const cleanup = shellui.addMessageListener('SHELLUI_LOGIN', (message) => {
      const payload = (message.payload ?? {}) as LoginMessagePayload;
      if (payload.method === 'web3') {
        if (payload.chain && payload.chain !== 'ethereum') {
          return;
        }
        void (async () => {
          const started = await startWeb3Ethereum();
          if (started && typeof window !== 'undefined') {
            postShellMessage({ type: 'SHELLUI_CLOSE_MODAL', payload: {} });
          }
        })();
        return;
      }
      if (payload.method !== 'oauth' || typeof payload.provider !== 'string') {
        return;
      }

      const provider = payload.provider.trim();
      if (!provider) {
        return;
      }

      const currentPath =
        typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}`
          : '/';
      startOAuth(
        provider,
        resolveSdkLoginRedirectPath(payload.redirectPath, currentPath),
        payload.oauthClientId,
      );
    });

    return () => cleanup();
  }, [startOAuth, startWeb3Ethereum]);

  const clearAuthEvent = useCallback(() => setAuthEvent(null), []);
  const user = useMemo<AuthUser | null>(
    () =>
      session
        ? {
            id: session.userId,
            email: session.userEmail,
            name: session.userName,
            profilePicture: session.userAvatarUrl,
            isStaff: session.userIsStaff,
            isCompanyOwner: session.userIsCompanyOwner === true,
            authProvider: session.provider,
            groups: session.userGroups ?? [],
          }
        : null,
    [session],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      isAuthenticated: session !== null && !isSessionExpired(session),
      isLoading,
      error,
      errorCode,
      authEvent,
      clearAuthEvent,
      completeOAuthSessionCallback,
      completeOAuthCallback,
      startOAuth,
      startWeb3Ethereum,
      getAuthSettings,
      sendMagicLink,
      syncUserPreferences,
      loadUserPreferences,
      logout,
      supportsAccountDeletion: backend.supportsAccountDeletion,
      deleteAccount,
      supportsProfileUpdate: backend.supportsProfileUpdate,
      updateProfile,
    }),
    [
      backend.supportsAccountDeletion,
      deleteAccount,
      backend.supportsProfileUpdate,
      updateProfile,
      session,
      user,
      isLoading,
      error,
      errorCode,
      authEvent,
      clearAuthEvent,
      completeOAuthSessionCallback,
      completeOAuthCallback,
      startOAuth,
      startWeb3Ethereum,
      getAuthSettings,
      sendMagicLink,
      syncUserPreferences,
      loadUserPreferences,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
