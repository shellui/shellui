// @vitest-environment happy-dom
import { act, useContext } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../../../../i18n/translations/en/settings.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavigationGroup, NavigationItem, ShellUIConfig } from '../../../config/types';
import { ConfigContext } from '../../../config/ConfigProvider';
import { NavigationProvider } from '../../../marketplace/NavigationProvider';
import { CustomizeNavigation } from './NavigationEditor';

const page = vi.hoisted(() => ({ config: {} as unknown as ShellUIConfig }));
vi.mock('../../../config/useConfig', async () => {
  const { useContext: use } = await import('react');
  const { ConfigContext: Context } = await import('../../../config/ConfigProvider');
  return {
    useConfig: () => ({ loading: false, config: use(Context)?.config ?? page.config }),
  };
});
vi.mock('../../../auth/hooks/useAuth', () => ({ useAuth: () => ({ session: null }) }));

void i18n.use(initReactI18next).init({
  lng: 'en',
  defaultNS: 'settings',
  resources: { en: { settings: en } },
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

page.config = {
  title: 'Shell',
  navigation: [
    { label: 'Home', path: 'home', url: 'https://home.example/' },
    {
      title: 'Docs',
      items: [{ label: 'Guide', path: 'guide', url: 'https://guide.example/' }],
    },
  ],
  marketplace: {
    url: 'https://marketplace.example',
    apiUrl: 'https://api.marketplace.example',
    allowThirdParty: true,
    navigationCustomization: { enabled: true, storage: 'localStorage' },
  },
} as unknown as ShellUIConfig;

const localStorageKey = () =>
  Object.keys(localStorage).find((key) => key.includes('navigation')) as string;

let root: Root;
let sidebar: (NavigationItem | NavigationGroup)[] = [];

async function tick() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function typeInto(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('CustomizeNavigation', () => {
  beforeEach(async () => {
    localStorage.clear();
    const Probe = () => {
      sidebar = useContext(ConfigContext)?.config.navigation ?? [];
      return null;
    };
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => {
      root.render(
        <NavigationProvider>
          <Probe />
          <CustomizeNavigation />
        </NavigationProvider>,
      );
    });
    await tick();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = '';
  });

  it('lists items and sections with a handle and a title field each', () => {
    expect(document.querySelectorAll('[data-slot="nav-editor-row"]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-slot="nav-editor-section"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-slot="nav-editor-title"] input')).toHaveLength(3);
  });

  it('renames an item on blur and the sidebar shows it at once', async () => {
    const input = document.querySelector('input[aria-label*="Home"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      typeInto(input, '  Start   page ');
    });
    await act(async () => {
      input.blur();
    });
    await tick();
    const home = sidebar.find(
      (entry) => 'path' in entry && entry.path === 'home',
    ) as NavigationItem;
    expect(home.label).toBe('Start page');
  });

  it('cancels a rename on Escape, without saving it', async () => {
    const input = document.querySelector('input[aria-label*="Home"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      typeInto(input, 'Typed then cancelled');
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await tick();
    const home = sidebar.find(
      (entry) => 'path' in entry && entry.path === 'home',
    ) as NavigationItem;
    expect(home.label).toBe('Home');
    expect(input.value).toBe('Home');
  });

  it('writes only the section it created, not the config sections', async () => {
    const add = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Add section',
    ) as HTMLButtonElement;
    await act(async () => add.click());
    await tick();
    const saved = JSON.parse(localStorage.getItem(localStorageKey()) ?? '{}');
    expect(saved.sections.map((s: { id: string }) => s.id)).toEqual(['custom:section-1']);
  });

  it('refuses a name the shell reserves', async () => {
    const input = document.querySelector('input[aria-label*="Home"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      typeInto(input, 'Settings');
    });
    await act(async () => {
      input.blur();
    });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    const home = sidebar.find(
      (entry) => 'path' in entry && entry.path === 'home',
    ) as NavigationItem;
    expect(home.label).toBe('Home');
  });

  it('adds a section that the sidebar model keeps', async () => {
    const add = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Add section',
    ) as HTMLButtonElement;
    await act(async () => add.click());
    await tick();
    expect(document.querySelectorAll('[data-slot="nav-editor-section"]')).toHaveLength(2);
    expect(sidebar.some((entry) => 'key' in entry && entry.key === 'custom:section-1')).toBe(true);
  });
});
