// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstalledAppRecordShape } from '@shellui/sdk';
import { AppPermissions } from './AppPermissions';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const app = (extra: Partial<InstalledAppRecordShape>): InstalledAppRecordShape => ({
  id: 'notes',
  name: 'Notes',
  origin: 'https://notes.example',
  url: 'https://notes.example/',
  path: 'app/notes',
  thirdParty: true,
  capabilities: ['theme', 'locale', 'app-token'],
  installedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});

function render(value: InstalledAppRecordShape, onCapabilities = vi.fn()) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() =>
    root?.render(
      <AppPermissions
        app={value}
        name="Notes"
        disabled={false}
        onUninstall={() => undefined}
        onCapabilities={onCapabilities}
      />,
    ),
  );
  return onCapabilities;
}

describe('AppPermissions app-token toggle', () => {
  it('lets the person turn app-token off for an app with an app id', () => {
    const onCapabilities = render(app({ appId: 'acme/notes' }));
    expect(document.body.textContent).toContain('marketplace.capability.app-token');
    const toggles = document.querySelectorAll('button[role="switch"], input[type="checkbox"]');
    expect(toggles).toHaveLength(6);
    act(() => (toggles[4] as HTMLElement).click());
    expect(onCapabilities).toHaveBeenCalledWith(['theme', 'locale']);
  });

  it('does not offer app-token to an app without an app id', () => {
    render(app({ appId: undefined }));
    expect(document.body.textContent).not.toContain('marketplace.capability.app-token');
    expect(document.body.textContent).not.toContain('marketplace.capability.app-storage');
  });

  it('lets the person turn app-storage off for an app with an app id', () => {
    render(app({ appId: 'acme/notes', capabilities: ['theme', 'locale', 'app-storage'] }));
    expect(document.body.textContent).toContain('marketplace.capability.app-storage');
  });
});
