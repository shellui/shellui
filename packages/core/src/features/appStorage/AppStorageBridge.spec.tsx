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
vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ config: { storage: { url: 'https://storage.example' } } }),
}));
vi.mock('../auth/hooks/useAuth', () => ({ useAuth: () => ({ session: session.current }) }));
const handle = vi.fn();
vi.mock('./handleRequest', () => ({
  handleAppStorageRequest: (input: unknown) => handle(input),
}));

const { AppStorageBridge } = await import('./AppStorageBridge');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
  act(() => root.render(<AppStorageBridge />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.clearAllMocks();
  session.current = { accessToken: 'shell' };
});

describe('AppStorageBridge', () => {
  it('replies to the asking frame only, with the request id', async () => {
    handle.mockResolvedValue({ id: 'r1', data: { userBytes: 0 } });
    const listener = listeners.get('SHELLUI_APP_STORAGE_REQUEST');
    await act(async () => {
      listener?.(
        {
          type: 'SHELLUI_APP_STORAGE_REQUEST',
          payload: { id: 'r1', op: 'usage' },
          from: ['frame-1'],
        },
        { origin: 'https://notes.example' } as MessageEvent,
      );
    });
    expect(handle).toHaveBeenCalledWith(
      expect.objectContaining({
        from: ['frame-1'],
        eventOrigin: 'https://notes.example',
        accessToken: 'shell',
      }),
    );
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'SHELLUI_APP_STORAGE_RESPONSE',
      payload: { id: 'r1', data: { userBytes: 0 } },
      to: ['frame-1'],
    });
  });

  it('broadcasts SHELLUI_APP_STORAGE_CLEARED on logout and company switch', () => {
    const token = (claims: Record<string, unknown>) =>
      `${btoa('{}')}.${btoa(JSON.stringify({ sub: '7', company_id: 1, sid: 'a', ...claims }))}.sig`;
    const show = (next: { accessToken: string } | null) => {
      session.current = next;
      act(() => root.render(<AppStorageBridge />));
    };
    show({ accessToken: token({}) });
    sendMessage.mockClear();
    show({ accessToken: token({ exp: 2 }) });
    expect(sendMessage).not.toHaveBeenCalled();
    show({ accessToken: token({ company_id: 2 }) });
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'SHELLUI_APP_STORAGE_CLEARED',
      payload: {},
      to: ['*'],
    });
    sendMessage.mockClear();
    show(null);
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'SHELLUI_APP_STORAGE_CLEARED',
      payload: {},
      to: ['*'],
    });
  });
});
