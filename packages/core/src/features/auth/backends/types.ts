import type { BackendConfig } from '../../config/types';
import type { AuthSession, AuthSettings, UserPreferences } from '../types';

export interface AuthBackend {
  type: BackendConfig['type'] | 'none';
  readSessionFromCallback: (locationHash: string, nowSeconds: number) => AuthSession | null;
  exchangeOAuthSessionCode: (params: {
    authCode: string;
    redirectTo: string;
    /** PKCE verifier for a custom-scheme desktop redirect. Omit on the web flow. */
    codeVerifier?: string;
    nowSeconds: number;
  }) => Promise<AuthSession | null>;
  exchangeOAuthCode: (params: {
    provider: string;
    code: string;
    redirectUri: string;
    oauthClientId?: number;
    nowSeconds: number;
  }) => Promise<AuthSession | null>;
  restoreSession: (
    storedSession: AuthSession | null,
    nowSeconds: number,
  ) => Promise<AuthSession | null>;
  /** Re-fetch tokens so the access JWT reflects latest user claims (e.g. after preference sync). */
  refreshAuthSession: (
    session: AuthSession | null,
    nowSeconds: number,
  ) => Promise<AuthSession | null>;
  /** May resolve after creating the PKCE pair; then the page navigates away. */
  startOAuth: (
    provider: string,
    redirectPath: string,
    oauthClientId?: number,
  ) => void | Promise<void>;
  startWeb3Ethereum: () => Promise<AuthSession | null>;
  logout: (session: AuthSession | null, signal?: AbortSignal) => Promise<void>;
  /**
   * Absolute identity browser logout URL for `returnTo`, or null when this
   * backend has no `logout_url`. Does not navigate and does not revoke tokens.
   */
  resolveIdentityBrowserLogoutUrl?: (returnTo: string) => Promise<string | null>;
  /** Whether {@link deleteAccount} is implemented for this backend. */
  supportsAccountDeletion: boolean;
  /** Permanently delete the signed-in user for the session's company. */
  deleteAccount: (session: AuthSession | null) => Promise<void>;
  /** Whether {@link updateProfile} is implemented for this backend. */
  supportsProfileUpdate: boolean;
  /** Update the signed-in user's display name; resolves with the name as stored. */
  updateProfile: (
    session: AuthSession | null,
    profile: { name: string },
  ) => Promise<{ name: string }>;
  getAuthSettings: () => Promise<AuthSettings>;
  sendMagicLink: (
    email: string,
    redirectPath: string,
    options?: {
      language?: string;
      /** Custom-scheme redirect for desktop sign-in. Omit to keep the web origin. */
      redirectTo?: string;
      /** S256 challenge for a desktop magic link. Omit on the web flow, which creates its own. */
      codeChallenge?: string;
    },
  ) => Promise<void>;
  syncUserPreferences: (session: AuthSession | null, preferences: UserPreferences) => Promise<void>;
  loadUserPreferences: (session: AuthSession | null) => Promise<UserPreferences | null>;
}
