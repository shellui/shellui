// @vitest-environment happy-dom
import { act, useContext } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavigationGroup, NavigationItem, ShellUIConfig } from '../config/types';
import { ConfigContext } from '../config/ConfigProvider';
import {
  NavigationProvider,
  useNavigation,
  type NavigationContextValue,
} from './NavigationProvider';
import { layoutFromNavigation, layoutToFields, moveItem, setTitle } from './navigationLayout';

const page = vi.hoisted(() => ({ config: {} as unknown as ShellUIConfig }));
vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ loading: false, config: page.config }),
}));
vi.mock('../auth/hooks/useAuth', () => ({ useAuth: () => ({ session: null }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

page.config = {
  title: 'Shell',
  navigation: [
    { label: 'Home', path: 'home', url: 'https://home.example/' },
    {
      title: 'Docs',
      items: [
        { label: 'Guide', path: 'guide', url: 'https://guide.example/' },
        { label: 'Api', path: 'api', url: 'https://api.example/' },
      ],
    },
  ],
  marketplace: {
    url: 'https://marketplace.example',
    apiUrl: 'https://api.marketplace.example',
    allowThirdParty: true,
    navigationCustomization: { enabled: true, storage: 'localStorage' },
  },
} as unknown as ShellUIConfig;

interface Frame {
  api: () => NavigationContextValue;
  nav: () => (NavigationItem | NavigationGroup)[];
  root: Root;
}

const mounted: Frame[] = [];

/** One shell document: the sidebar frame, or the Settings frame. Both share this origin. */
async function mountFrame(): Promise<Frame> {
  let api!: NavigationContextValue;
  let nav: (NavigationItem | NavigationGroup)[] = [];
  const Probe = () => {
    api = useNavigation();
    nav = useContext(ConfigContext)?.config.navigation ?? [];
    return null;
  };
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(
      <NavigationProvider>
        <Probe />
      </NavigationProvider>,
    );
  });
  await waitFor(() => api.layoutReady);
  const frame = { api: () => api, nav: () => nav, root };
  mounted.push(frame);
  return frame;
}

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  expect(check()).toBe(true);
}

/** The editable part of the sidebar. The marketplace item is host-pinned and left out. */
const labels = (nav: (NavigationItem | NavigationGroup)[]) =>
  nav
    .filter((entry) => !('locked' in entry && entry.locked))
    .map((entry) =>
      'items' in entry ? [entry.title, ...entry.items.map((i) => i.label)] : entry.label,
    );

async function editInSettings(frame: Frame) {
  const layout = layoutFromNavigation(frame.nav(), frame.api().navigationTitles);
  const moved = moveItem(layout, 'guide', { section: null, index: 0 });
  const next = setTitle(setTitle(moved, 'home', 'Start'), 'group:docs', 'Reading');
  await act(async () => {
    await frame.api().saveNavigationLayout(layoutToFields(next));
  });
}

describe('navigation editor saves and live updates', () => {
  beforeEach(() => localStorage.clear());
  afterEach(async () => {
    for (const frame of mounted.splice(0)) await act(async () => frame.root.unmount());
    document.body.innerHTML = '';
  });

  it('updates the sidebar frame at once when Settings saves, with no reload', async () => {
    const sidebar = await mountFrame();
    const settings = await mountFrame();
    expect(labels(sidebar.nav())).toEqual(['Home', ['Docs', 'Guide', 'Api']]);

    await editInSettings(settings);

    await waitFor(() => JSON.stringify(labels(sidebar.nav())).includes('Reading'));
    expect(labels(sidebar.nav())).toEqual(['Guide', 'Start', ['Reading', 'Api']]);
  });

  it('keeps titles, order and sections after a reload', async () => {
    const settings = await mountFrame();
    await editInSettings(settings);
    await act(async () => settings.root.unmount());
    mounted.length = 0;

    const reloaded = await mountFrame();
    expect(labels(reloaded.nav())).toEqual(['Guide', 'Start', ['Reading', 'Api']]);
  });

  it('keeps an overlay without the new fields working', async () => {
    const frame = await mountFrame();
    expect(labels(frame.nav())).toEqual(['Home', ['Docs', 'Guide', 'Api']]);
    expect(frame.api().navigationTitles).toEqual({});
    expect(frame.api().deletedSectionIds).toEqual([]);
  });
});
