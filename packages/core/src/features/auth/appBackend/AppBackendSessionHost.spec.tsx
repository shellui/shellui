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

vi.mock('./appBackendSessions', () => ({
  endAppBackendSessions,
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
    endAppBackendSessions.mockClear();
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

  it('passes a revoke signal that aborts after 15s', () => {
    act(() => {
      root.render(<AppBackendSessionHost />);
    });
    const signal = endAppBackendSessions.mock.calls[0]?.[0] as AbortSignal | undefined;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    act(() => {
      vi.advanceTimersByTime(SIGN_OUT_TIMEOUT_MS - 1);
    });
    expect(signal?.aborted).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(signal?.aborted).toBe(true);
  });
});
