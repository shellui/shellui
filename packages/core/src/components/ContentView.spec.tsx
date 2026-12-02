// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavigationItem } from '../features/config/types';
import { validateAndNormalizeUrl } from '../features/modal/validateAndNormalizeUrl';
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
});
