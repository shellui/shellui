// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppBackendSessionHost } from './AppBackendSessionHost';
import { SIGN_OUT_TIMEOUT_MS, resetSignOutStateForTests } from '../utils/signOutRequest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const endAppBackendSessions = vi.hoisted(() =>
  vi.fn<(signal?: AbortSignal) => Promise<void>>(async () => {}),
);
const hasAppBackendSessions = vi.hoisted(() => vi.fn(() => false));

vi.mock('./appBackendSessions', () => ({
  endAppBackendSessions,
  hasAppBackendSessions,
  ensureConfiguredAppBackends: vi.fn(async () => {}),
  resetAppBackendSilentAttempts: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ session: null, isLoading: false }),
}));

vi.mock('../../config/useConfig', () => ({
  useConfig: () => ({ config: { navigation: [] } }),
}));

let container: HTMLDivElement;
let root: Root;

describe('AppBackendSessionHost signed-out revoke', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    endAppBackendSessions.mockReset();
    endAppBackendSessions.mockImplementation(async () => {});
    hasAppBackendSessions.mockReset();
    hasAppBackendSessions.mockReturnValue(false);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    resetSignOutStateForTests();
    vi.useRealTimers();
  });

  it('does not arm a revoke timer when there is no app session', () => {
    act(() => {
      root.render(<AppBackendSessionHost />);
    });
    expect(endAppBackendSessions).toHaveBeenCalledTimes(1);
    expect(endAppBackendSessions.mock.calls[0]?.[0]).toBeUndefined();
  });

  it('aborts a hanging revoke after 15s and clears the timer when it settles', async () => {
    hasAppBackendSessions.mockReturnValue(true);
    let release: () => void = () => {};
    endAppBackendSessions.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    act(() => {
      root.render(<AppBackendSessionHost />);
    });
    const signal = endAppBackendSessions.mock.calls[0]?.[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    act(() => {
      vi.advanceTimersByTime(SIGN_OUT_TIMEOUT_MS);
    });
    expect(signal?.aborted).toBe(true);

    act(() => root.unmount());
    root = createRoot(container);
    release();
    endAppBackendSessions.mockImplementation(async () => {});
    act(() => {
      root.render(<AppBackendSessionHost />);
    });
    const settled =
      endAppBackendSessions.mock.calls[endAppBackendSessions.mock.calls.length - 1]?.[0];
    expect(settled).toBeInstanceOf(AbortSignal);
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(SIGN_OUT_TIMEOUT_MS);
    });
    expect(settled?.aborted).toBe(false);
  });
});
