import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  SIGN_OUT_TIMEOUT_MS,
  applyIfSignOutCurrent,
  authEpochStill,
  beginSignOut,
  blockSignOutNavigation,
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
  test('a session stored after sign-out is not the sign-out epoch, and the revoke keeps running', async () => {
    let finish: (response: Response) => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const epoch = beginSignOut();
    const signal = currentSignOutSignal();
    const pending = signOutFetch('https://auth.example.com/api/v1/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer old-access' },
      signal,
    });
    let stored = 'new-access-token';
    commitSessionEpoch();
    const applied = applyIfSignOutCurrent(epoch, () => {
      stored = '';
    });
    expect(applied).toBe(false);
    expect(stored).toBe('new-access-token');
    expect(signal?.aborted).toBe(false);
    expect(signOutMayNavigate(epoch)).toBe(false);
    finish(new Response(null, { status: 204 }));
    await pending;
    expect(stored).toBe('new-access-token');
  });

  test('a second sign-out does not abort the first revoke', async () => {
    beginSignOut();
    const first = currentSignOutSignal();
    let seen: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      seen = init?.signal ?? undefined;
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    beginSignOut();
    await signOutFetch('https://auth.example.com/api/v1/logout', {
      method: 'POST',
      signal: first,
    });
    expect(first?.aborted).toBe(false);
    expect(seen).toBe(first);
    expect(currentSignOutSignal()).not.toBe(first);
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

  test('starting sign-in skips logout_url navigation and leaves the revoke running', () => {
    const epoch = beginSignOut();
    const signal = currentSignOutSignal();
    expect(signOutMayNavigate(epoch)).toBe(true);
    blockSignOutNavigation();
    expect(signOutMayNavigate(epoch)).toBe(false);
    expect(authEpochStill(epoch)).toBe(true);
    expect(signal?.aborted).toBe(false);
  });
});
