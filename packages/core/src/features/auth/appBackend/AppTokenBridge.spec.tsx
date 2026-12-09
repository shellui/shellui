// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellUIMessage } from '@shellui/sdk';

const listeners = new Map<string, (message: ShellUIMessage, event: MessageEvent) => void>();
const sendMessage = vi.fn();
const session = { current: { accessToken: 'shell' } as { accessToken: string } | null };

vi.mock('@shellui/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shellui/sdk')>();
  return {
    ...actual,
    shellui: {
      frameRegistry: { getAllIframes: () => [] },
      sendMessage: (message: ShellUIMessage) => sendMessage(message),
      addMessageListener: (
        type: string,
        listener: (m: ShellUIMessage, e: MessageEvent) => void,
      ) => {
        listeners.set(type, listener);
        return () => listeners.delete(type);
      },
    },
  };
});
vi.mock('../../config/useConfig', () => ({ useConfig: () => ({ config: {} }) }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ session: session.current }) }));
const answer = vi.fn();
const clear = vi.fn();
vi.mock('./appTokens', () => ({
  answerAppTokenRequest: (input: unknown) => answer(input),
  clearAppTokenCache: () => clear(),
}));

const { AppTokenBridge } = await import('./AppTokenBridge');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
  act(() => root.render(<AppTokenBridge />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.clearAllMocks();
  session.current = { accessToken: 'shell' };
});

describe('AppTokenBridge', () => {
  it('replies to the asking frame only, with the request id', async () => {
    answer.mockResolvedValue({ token: 't', expiresAt: 1, audience: 'app:kanban' });
    const listener = listeners.get('SHELLUI_APP_TOKEN_REQUEST');
    await act(async () => {
      listener?.({ type: 'SHELLUI_APP_TOKEN_REQUEST', payload: { id: 'r1' }, from: ['frame-1'] }, {
        origin: 'https://kanban.example',
      } as MessageEvent);
    });
    expect(answer).toHaveBeenCalledWith(
      expect.objectContaining({
        from: ['frame-1'],
        eventOrigin: 'https://kanban.example',
        shellToken: 'shell',
      }),
    );
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'SHELLUI_APP_TOKEN',
      payload: { id: 'r1', token: 't', expiresAt: 1, audience: 'app:kanban' },
      to: ['frame-1'],
    });
  });

  it('ignores a request with no id or no sender frame', async () => {
    const listener = listeners.get('SHELLUI_APP_TOKEN_REQUEST');
    await act(async () => {
      listener?.(
        { type: 'SHELLUI_APP_TOKEN_REQUEST', payload: {}, from: ['f'] },
        {} as MessageEvent,
      );
      listener?.({ type: 'SHELLUI_APP_TOKEN_REQUEST', payload: { id: 'x' } }, {} as MessageEvent);
    });
    expect(answer).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('clears the app token cache on sign-out', () => {
    clear.mockClear();
    session.current = null;
    act(() => root.render(<AppTokenBridge />));
    expect(clear).toHaveBeenCalled();
  });
});
