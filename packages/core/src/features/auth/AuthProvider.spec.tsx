// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from './AuthProvider';
import { useAuth } from './hooks/useAuth';
import type { AuthSession } from './types';
import { clearStoredAuthSession, persistAuthSession } from './utils/authSessionPersistence';
import { AUTH_REFRESH_STORAGE_KEY } from './utils/authStorageKeys';
import { resetBffRouteProbeForTests } from './utils/bffAuthClient';
import { resetSignOutStateForTests, signOutFetch } from './utils/signOutRequest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { shellConfig, backend } = vi.hoisted(() => ({
  shellConfig: {
    title: 'Shell',
    backend: { type: 'shellui' as const, url: 'https://auth.example.com', companyId: 7 },
    navigation: [],
    security: { bffAuth: { enabled: false } },
  },
  backend: {
    type: 'shellui' as const,
    refreshAuthSession: vi.fn(),
    exchangeOAuthSessionCode: vi.fn(),
    exchangeOAuthCode: vi.fn(async () => null),
    restoreSession: vi.fn(async () => null),
    logout: vi.fn(),
    resolveIdentityBrowserLogoutUrl: vi.fn(async () => null as string | null),
    startOAuth: vi.fn(async () => {}),
    startWeb3Ethereum: vi.fn(async () => null),
    readSessionFromCallback: vi.fn(() => null),
    deleteAccount: vi.fn(async () => {}),
    updateProfile: vi.fn(async () => ({ name: '' })),
    getAuthSettings: vi.fn(async () => ({
      methods: [],
      oauthProviders: [],
      oauthClients: [],
      logoutUrl: null,
    })),
    sendMagicLink: vi.fn(async () => {}),
    syncUserPreferences: vi.fn(async () => {}),
    loadUserPreferences: vi.fn(async () => null),
    supportsAccountDeletion: false,
    supportsProfileUpdate: false,
  },
}));

vi.mock('./backends', () => ({
  createAuthBackend: () => backend,
}));

vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ config: shellConfig }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en', resolvedLanguage: 'en', getFixedT: () => (key: string) => key },
    t: (key: string) => key,
  }),
}));

type Release = (response: Response) => void;

let container: HTMLDivElement;
let root: Root;
let releaseLogout: Release = () => {};
let logoutSignals: AbortSignal[] = [];
const replace = vi.fn();

function session(over: Partial<AuthSession> = {}): AuthSession {
  return {
    accessToken: 'access-old',
    refreshToken: 'refresh-old',
    tokenType: 'bearer',
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    provider: 'github',
    userId: 'user-1',
    userEmail: 'ada@example.com',
    userName: 'Ada',
    userAvatarUrl: null,
    userIsStaff: false,
    userIsCompanyOwner: false,
    userGroups: [],
    ...over,
  };
}

function Probe() {
  const auth = useAuth();
  return (
    <output
      data-state={auth.isAuthenticated ? 'in' : 'out'}
      data-email={auth.user?.email ?? ''}
      data-loading={auth.isLoading ? 'yes' : 'no'}
    />
  );
}

function output(): HTMLOutputElement {
  const node = container.querySelector('output');
  if (!node) throw new Error('auth probe is missing');
  return node;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

async function waitFor(read: () => string, expected: string) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await flush();
    if (read() === expected) return;
  }
  throw new Error(`expected ${expected}, saw ${read()}`);
}

function authApi() {
  let current: ReturnType<typeof useAuth> | null = null;
  function Grab() {
    current = useAuth();
    return <Probe />;
  }
  return {
    Grab,
    get current() {
      if (!current) throw new Error('auth is not mounted');
      return current;
    },
  };
}

describe('AuthProvider sign-out races', () => {
  const api = authApi();

  beforeEach(() => {
    resetBffRouteProbeForTests();
    resetSignOutStateForTests();
    clearStoredAuthSession();
    logoutSignals = [];
    releaseLogout = () => {};
    replace.mockReset();
    vi.spyOn(window.location, 'replace').mockImplementation((url: string | URL) => {
      replace(String(url));
    });
    backend.refreshAuthSession.mockReset();
    backend.refreshAuthSession.mockImplementation(async () => session());
    backend.exchangeOAuthSessionCode.mockReset();
    backend.exchangeOAuthSessionCode.mockImplementation(async () =>
      session({
        accessToken: 'access-new',
        refreshToken: 'refresh-new',
        userEmail: 'grace@example.com',
        userName: 'Grace',
      }),
    );
    backend.resolveIdentityBrowserLogoutUrl.mockReset();
    backend.resolveIdentityBrowserLogoutUrl.mockResolvedValue(
      'https://auth.example.com/oauth/logout?company_id=7',
    );
    backend.logout.mockReset();
    backend.logout.mockImplementation(async (current: AuthSession | null, signal?: AbortSignal) => {
      if (!current?.accessToken) return;
      await signOutFetch('https://auth.example.com/api/v1/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${current.accessToken}` },
        body: JSON.stringify({ refresh_token: current.refreshToken }),
        signal,
      });
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise<Response>((resolve, reject) => {
          const signal = init?.signal;
          if (signal) logoutSignals.push(signal);
          const onAbort = () =>
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          signal?.addEventListener('abort', onAbort, { once: true });
          releaseLogout = (response) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(response);
          };
        });
      }),
    );
    persistAuthSession(session());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <AuthProvider>
          <api.Grab />
        </AuthProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    resetSignOutStateForTests();
    clearStoredAuthSession();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function signedIn() {
    await waitFor(() => output().dataset.email ?? '', 'ada@example.com');
  }

  function holdLogoutUrl() {
    let releaseSettings: (url: string | null) => void = () => {};
    backend.resolveIdentityBrowserLogoutUrl.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          releaseSettings = resolve;
        }),
    );
    return (url: string | null) => releaseSettings(url);
  }

  it('keeps a sign-in that starts before logout finishes', async () => {
    await signedIn();
    const releaseSettings = holdLogoutUrl();
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = api.current.logout();
      await Promise.resolve();
    });
    await waitFor(() => output().dataset.state ?? '', 'out');
    expect(logoutSignals[0]?.aborted).toBe(false);
    expect(sessionStorage.getItem(AUTH_REFRESH_STORAGE_KEY)).toBeNull();

    await act(async () => {
      await api.current.completeOAuthSessionCallback({
        authCode: 'code-new',
        redirectTo: `${window.location.origin}/login/callback`,
      });
    });

    expect(output().dataset.email).toBe('grace@example.com');
    expect(sessionStorage.getItem(AUTH_REFRESH_STORAGE_KEY)).toBe('refresh-new');
    expect(logoutSignals[0]?.aborted).toBe(false);
    const logoutCall = backend.logout.mock.calls[0]?.[0] as AuthSession;
    expect(logoutCall.accessToken).toBe('access-old');
    releaseSettings('https://auth.example.com/oauth/logout?company_id=7');
    await act(async () => {
      await done;
    });
    expect(replace).not.toHaveBeenCalled();
    releaseLogout(new Response(null, { status: 204 }));
    await act(async () => {
      await done;
    });
    expect(output().dataset.email).toBe('grace@example.com');
    expect(sessionStorage.getItem(AUTH_REFRESH_STORAGE_KEY)).toBe('refresh-new');
  });

  it('does not clear the new session when a slow revoke resolves', async () => {
    await signedIn();
    const releaseSettings = holdLogoutUrl();
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = api.current.logout();
      await Promise.resolve();
    });
    await waitFor(() => output().dataset.state ?? '', 'out');
    const signal = logoutSignals[0];
    await act(async () => {
      await api.current.completeOAuthSessionCallback({
        authCode: 'code-new',
        redirectTo: `${window.location.origin}/login/callback`,
      });
    });
    expect(signal?.aborted).toBe(false);
    releaseSettings('https://auth.example.com/oauth/logout?company_id=7');
    await act(async () => {
      await done;
    });
    releaseLogout(new Response(null, { status: 204 }));
    await flush();
    await flush();
    expect(signal?.aborted).toBe(false);
    expect(output().dataset.state).toBe('in');
    expect(output().dataset.email).toBe('grace@example.com');
    expect(sessionStorage.getItem(AUTH_REFRESH_STORAGE_KEY)).toBe('refresh-new');
  });

  it('a second logout does not abort the first revoke', async () => {
    await signedIn();
    await act(async () => {
      void api.current.logout();
      await Promise.resolve();
    });
    await waitFor(() => output().dataset.state ?? '', 'out');
    const first = logoutSignals[0];
    await act(async () => {
      void api.current.logout();
      await Promise.resolve();
    });
    expect(first?.aborted).toBe(false);
    expect(backend.logout.mock.calls[0]?.[0]?.accessToken).toBe('access-old');
    expect(backend.logout.mock.calls[1]?.[0]).toBeNull();
    releaseLogout(new Response(null, { status: 204 }));
    await flush();
  });

  it('a stray click or Enter still follows logout_url', async () => {
    await signedIn();
    let releaseSettings: (url: string | null) => void = () => {};
    backend.resolveIdentityBrowserLogoutUrl.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          releaseSettings = resolve;
        }),
    );
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = api.current.logout();
      await Promise.resolve();
    });
    await waitFor(() => output().dataset.state ?? '', 'out');
    // The old click guard armed itself on a zero-delay timer. A real wait lets
    // that timer run, so this test fails if the guard comes back.
    await new Promise((resolve) => setTimeout(resolve, 30));
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    releaseSettings('https://auth.example.com/oauth/logout?company_id=7');
    await act(async () => {
      await done;
    });
    expect(replace).toHaveBeenCalledWith('https://auth.example.com/oauth/logout?company_id=7');
    releaseLogout(new Response(null, { status: 204 }));
    await flush();
  });

  it('starting sign-in skips logout_url and leaves the revoke running', async () => {
    await signedIn();
    let releaseSettings: (url: string | null) => void = () => {};
    backend.resolveIdentityBrowserLogoutUrl.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          releaseSettings = resolve;
        }),
    );
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = api.current.logout();
      await Promise.resolve();
    });
    await waitFor(() => output().dataset.state ?? '', 'out');
    const signal = logoutSignals[0];
    act(() => {
      api.current.startOAuth('github');
    });
    releaseSettings('https://auth.example.com/oauth/logout?company_id=7');
    await act(async () => {
      await done;
    });
    expect(replace).not.toHaveBeenCalled();
    expect(signal?.aborted).toBe(false);
    expect(backend.startOAuth).toHaveBeenCalled();
    releaseLogout(new Response(null, { status: 204 }));
    await flush();
  });
});
