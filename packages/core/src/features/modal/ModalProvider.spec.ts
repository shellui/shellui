// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellUIConfig } from '../config/types';
import { ConfigContext } from '../config/ConfigProvider';
import { ModalProvider, useModal } from './ModalContext';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = {
  isOpen: false,
  modalUrl: null as string | null,
  openModal: (_url?: string) => {},
  closeModal: () => {},
};

function Probe() {
  const modal = useModal();
  state.isOpen = modal.isOpen;
  state.modalUrl = modal.modalUrl;
  state.openModal = modal.openModal;
  state.closeModal = modal.closeModal;
  return null;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      createElement(
        ConfigContext.Provider,
        { value: { config: { title: 'Shell' } as ShellUIConfig } },
        createElement(ModalProvider, null, createElement(Probe)),
      ),
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('ModalProvider close timer', () => {
  it('keeps a modal opened within 200 ms of a close', () => {
    act(() => state.openModal('/first'));
    act(() => state.closeModal());
    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => state.openModal('/__settings'));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(state.isOpen).toBe(true);
    expect(state.modalUrl).toBe(`${window.location.origin}/__settings`);
  });
});
