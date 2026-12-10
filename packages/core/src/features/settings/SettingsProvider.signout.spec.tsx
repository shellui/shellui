// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellui } from '@shellui/sdk';
import { replaceInstalledAppRecords } from '../marketplace/installedAppRegistry';
import { resetSessionMarkers } from '../auth/utils/sessionMarker';
import { SettingsProvider } from './SettingsProvider';

const session = vi.hoisted(() => ({ current: null as { accessToken: string } | null }));

vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ config: { navigation: [] }, isLoading: false }),
}));
vi.mock('../auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: null,
    session: session.current,
    syncUserPreferences: vi.fn(async () => undefined),
    loadUserPreferences: vi.fn(async () => null),
    logout: vi.fn(async () => undefined),
  }),
}));

const token = `${btoa('{}')}.${btoa(JSON.stringify({ sub: '7', company_id: 1, sid: 'a' }))}.sig`;

describe('sign-out and frames that get no token', () => {
  let container: HTMLDivElement;
  let root: Root;
  const sent: Array<{ to?: string[]; payload?: { settings?: { sessionMarker?: string } } }> = [];

  beforeEach(() => {
    sent.length = 0;
    resetSessionMarkers();
    replaceInstalledAppRecords([
      {
        id: 'notes',
        name: 'Notes',
        origin: 'https://notes.example',
        url: 'https://notes.example/',
        path: 'notes',
        thirdParty: true,
        capabilities: ['theme', 'app-token'],
        appId: 'notes',
        installedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    const frame = [
      ['frame-1', { src: 'https://notes.example/', dataset: {} } as unknown as HTMLIFrameElement],
    ] as Array<[string, HTMLIFrameElement]>;
    vi.spyOn(shellui.frameRegistry, 'getLiveIframes').mockReturnValue(frame);
    vi.spyOn(shellui.frameRegistry, 'getAllIframes').mockReturnValue(frame);
    vi.spyOn(shellui, 'addMessageListener').mockImplementation(() => () => undefined);
    vi.spyOn(shellui, 'sendMessage').mockImplementation(((message: (typeof sent)[number]) => {
      sent.push(message);
    }) as never);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.restoreAllMocks();
    session.current = null;
  });

  const render = () =>
    act(async () => {
      root.render(<SettingsProvider>{null}</SettingsProvider>);
    });
  const lastMarker = () =>
    [...sent].reverse().find((m) => m.to?.[0] === 'frame-1')?.payload?.settings?.sessionMarker;

  it('pushes settings without a marker when the session ends, so the SDK drops its app token', async () => {
    session.current = { accessToken: token };
    await render();
    expect(lastMarker()).toMatch(/^[0-9a-f]{32}$/);

    sent.length = 0;
    session.current = null;
    await render();
    expect(sent.some((m) => m.to?.[0] === 'frame-1')).toBe(true);
    expect(lastMarker()).toBeUndefined();
  });
});
