// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavigationItem } from '../features/config/types';
import { validateAndNormalizeUrl } from '../features/modal/validateAndNormalizeUrl';
import {
  clearInstalledAppRecords,
  replaceInstalledAppRecords,
} from '../features/marketplace/installedAppRegistry';
import { THIRD_PARTY_IFRAME_SANDBOX } from '../features/marketplace/framePolicy';
import { ContentView } from './ContentView';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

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
  clearInstalledAppRecords();
});

function render(url: string, navItem?: NavigationItem) {
  act(() => {
    root.render(
      <MemoryRouter>
        <ContentView
          url={url}
          pathPrefix="settings"
          ignoreMessages
          layoutChrome={false}
          navItem={navItem}
        />
      </MemoryRouter>,
    );
  });
}

describe('ContentView without a matching navigation item', () => {
  it('renders a modal opened on a built-in route such as /__settings', () => {
    // openModal makes the URL absolute, so it never equals the relative nav item URL.
    const url = validateAndNormalizeUrl('/__settings');
    expect(url).not.toBe('/__settings');
    render(url as string);
    expect(container.querySelector('iframe')?.getAttribute('src')).toBe(url);
  });

  it('still reads the navigation item when there is one', () => {
    render('/__settings', { label: 'Settings', path: 'settings', url: '/__settings' });
    expect(container.querySelector('iframe')?.getAttribute('src')).toBe('/__settings');
  });

  it('judges an installed third-party frame by its URL when there is no navigation item', () => {
    replaceInstalledAppRecords([
      {
        id: 'notes',
        name: 'Notes',
        origin: 'https://notes.example',
        url: 'https://notes.example/app',
        path: 'notes',
        thirdParty: true,
        capabilities: ['theme'],
        installedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    render('https://notes.example/app/deep?x=1#h');
    const iframe = container.querySelector('iframe');
    expect(iframe?.getAttribute('src')).toBe('https://notes.example/app/deep?x=1#h');
    expect(iframe?.getAttribute('sandbox')).toBe(THIRD_PARTY_IFRAME_SANDBOX);
    expect(iframe?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe?.getAttribute('allow')).toBe('');
  });
});
