import { createContext, useContext } from 'react';
import type { AuthEvent, AuthSession, AuthSettings, AuthUser, UserPreferences } from '../types';

export type { AuthSession, AuthUser } from '../types';

export interface OAuthCallbackResult {
  ok: boolean;
  error?: string | null;
  errorCode?: string | null;
}

export interface AuthContextValue {
  session: AuthSession | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  /**
   * True while the first session restore is in flight (e.g. refresh-token exchange after a page
   * reload). Background token refreshes never set it, so UI can show loading placeholders safely.
   */
  isLoading: boolean;
  error: string | null;
  errorCode: string | null;
  authEvent: AuthEvent;
  clearAuthEvent: () => void;
  completeOAuthSessionCallback: (params: {
    authCode: string;
    redirectTo: string;
    codeVerifier?: string;
  }) => Promise<OAuthCallbackResult>;
  completeOAuthCallback: (params: {
    provider: string;
    code: string;
    redirectUri: string;
    oauthClientId?: number;
  }) => Promise<OAuthCallbackResult>;
  startOAuth: (provider: string, redirectPath?: string, oauthClientId?: number) => boolean;
  startWeb3Ethereum: () => Promise<boolean>;
  getAuthSettings: () => Promise<AuthSettings>;
  sendMagicLink: (email: string, redirectPath?: string) => Promise<void>;
  syncUserPreferences: (preferences: UserPreferences) => Promise<void>;
  loadUserPreferences: () => Promise<UserPreferences | null>;
  /**
   * Sign out. Clears the local session before identity answers, then revokes
   * the server session in the background. `returnTo` is a shell path or
   * same-origin URL to open afterwards. When identity exposes `logout_url`,
   * the browser is sent there and identity redirects to `returnTo`.
   * Otherwise the shell opens `returnTo` itself. A session stored while the
   * revoke request is still open is left in place.
   */
  logout: (options?: { returnTo?: string }) => Promise<void>;
  /** Whether the configured auth backend supports self-service account deletion. */
  supportsAccountDeletion: boolean;
  /** Delete the signed-in account for the current company, then sign out. */
  deleteAccount: () => Promise<void>;
  /** Whether the configured auth backend supports editing the display name. */
  supportsProfileUpdate: boolean;
  /** Update the signed-in user's display name and the local session. */
  updateProfile: (profile: { name: string }) => Promise<{ name: string }>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return context;
};
