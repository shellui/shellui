// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellui } from '@shellui/sdk';
import en from '../../../i18n/translations/en/common.json';
import { SidebarProvider } from '../../../components/ui/sidebar';
import { TooltipProvider } from '../../../components/ui/tooltip';
import {
  NavigationContext,
  type LibraryApp,
  type NavigationContextValue,
} from '../../marketplace/NavigationProvider';
import { NavigationContent } from './NavigationContent';

vi.mock('../../../hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, values?: Record<string, string>) => {
      const [group, leaf] = key.split('.') as [keyof typeof en, string];
      const text = (en[group] as Record<string, string>)?.[leaf] ?? key;
      return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values?.[name] ?? '');
    },
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const notes = {
  id: 'notes',
  name: 'Notes',
  path: 'notes',
  source: 'user',
  pinned: true,
} as LibraryApp;

function render(setAppPinned: NavigationContextValue['setAppPinned']) {
  const value = { libraryApps: [notes], setAppPinned } as unknown as NavigationContextValue;
  act(() => {
    root.render(
      <MemoryRouter>
        <TooltipProvider>
          <SidebarProvider>
            <NavigationContext.Provider value={value}>
              <NavigationContent
                navigation={[
                  { label: 'Home', path: 'home', url: 'https://home.example/' },
                  { label: 'Notes (third-party)', path: 'notes', url: 'https://notes.example/' },
                ]}
              />
            </NavigationContext.Provider>
          </SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>,
    );
  });
}

describe('NavigationContent unpin', () => {
  it('shows an unpin action only on pinned apps, and offers Undo', async () => {
    const setAppPinned = vi.fn(async () => ({ ok: true as const }));
    const toast = vi.spyOn(shellui, 'toast').mockImplementation(() => undefined);
    render(setAppPinned);

    const actions = container.querySelectorAll('[data-sidebar="menu-action"]');
    expect(actions).toHaveLength(1);
    expect(actions[0].getAttribute('aria-label')).toBe('Unpin Notes from sidebar');

    await act(async () => {
      (actions[0] as HTMLButtonElement).click();
    });
    expect(setAppPinned).toHaveBeenCalledWith('notes', false);
    const options = toast.mock.calls[0]?.[0];
    expect(options?.title).toBe('Notes unpinned.');
    expect(options?.action?.label).toBe('Undo');

    await act(async () => options?.action?.onClick());
    expect(setAppPinned).toHaveBeenLastCalledWith('notes', true);
  });

  it('shows no toast when the change was not saved', async () => {
    const setAppPinned = vi.fn(async () => ({ ok: false as const, error: 'not_saved' }));
    const toast = vi.spyOn(shellui, 'toast').mockImplementation(() => undefined);
    render(setAppPinned);
    await act(async () => {
      (container.querySelector('[data-sidebar="menu-action"]') as HTMLButtonElement).click();
    });
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('NavigationContent selected item', () => {
  it('selects only the current route when the sidebar lists items in two parts', () => {
    const home = { label: 'Home', path: '', url: 'https://home.example/' };
    const store = { label: 'Marketplace', path: 'marketplace', url: 'https://store.example/' };
    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/marketplace']}>
          <TooltipProvider>
            <SidebarProvider>
              <NavigationContent
                navigation={[home]}
                activeScope={[home, store]}
              />
              <NavigationContent
                navigation={[store]}
                activeScope={[home, store]}
              />
            </SidebarProvider>
          </TooltipProvider>
        </MemoryRouter>,
      );
    });
    const current = container.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain('Marketplace');
  });
});
