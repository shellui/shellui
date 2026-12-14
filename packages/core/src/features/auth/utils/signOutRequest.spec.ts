import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  SIGN_OUT_TIMEOUT_MS,
  authEpochStill,
  beginSignOut,
  commitSessionEpoch,
  currentSignOutSignal,
  resetSignOutStateForTests,
  signOutFetch,
  signOutMayNavigate,
} from './signOutRequest';

afterEach(() => {
  resetSignOutStateForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sign-out epoch', () => {
  test('a late sign-out does not clear a session stored after it started', () => {
    const epoch = beginSignOut();
    let stored = 'old-access-token';
    commitSessionEpoch();
    stored = 'new-access-token';
    if (authEpochStill(epoch)) stored = '';
    expect(stored).toBe('new-access-token');
    expect(currentSignOutSignal()).toBeUndefined();
  });

  test('storing a session aborts the in-flight revoke', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    beginSignOut();
    const pending = signOutFetch('https://auth.example.com/api/v1/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer old-access' },
      body: JSON.stringify({ refresh_token: 'old-refresh' }),
    });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.keepalive).toBe(true);
    expect(init.signal).toBe(currentSignOutSignal());
    commitSessionEpoch();
    await expect(pending).rejects.toThrow(/aborted/i);
    expect(init.signal?.aborted).toBe(true);
  });

  test('the timeout aborts the revoke and still counts as this sign-out', () => {
    vi.useFakeTimers();
    const epoch = beginSignOut();
    const signal = currentSignOutSignal();
    expect(signal?.aborted).toBe(false);
    vi.advanceTimersByTime(SIGN_OUT_TIMEOUT_MS);
    expect(signal?.aborted).toBe(true);
    expect(authEpochStill(epoch)).toBe(true);
  });

  test('a click after sign-out cancels logout_url navigation and leaves the revoke running', () => {
    const clicks = new Set<(event: Event) => void>();
    vi.stubGlobal('document', {
      addEventListener: (type: string, listener: (event: Event) => void) => {
        if (type === 'click') clicks.add(listener);
      },
      removeEventListener: (type: string, listener: (event: Event) => void) => {
        if (type === 'click') clicks.delete(listener);
      },
    });
    vi.useFakeTimers();
    const epoch = beginSignOut();
    const signal = currentSignOutSignal();
    vi.advanceTimersByTime(0);
    expect(signOutMayNavigate(epoch)).toBe(true);
    for (const listener of clicks) listener(new Event('click'));
    expect(signOutMayNavigate(epoch)).toBe(false);
    expect(authEpochStill(epoch)).toBe(true);
    expect(signal?.aborted).toBe(false);
  });
});
