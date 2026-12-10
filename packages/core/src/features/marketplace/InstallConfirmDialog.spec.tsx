// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import i18n, { initializeI18n } from '../../i18n/config';
import enCommon from '../../i18n/translations/en/common.json';
import frCommon from '../../i18n/translations/fr/common.json';
import { InstallConfirmDialog } from './InstallConfirmDialog';
import type { InstallSummary } from './installApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  initializeI18n(['en', 'fr']);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const summary = (capabilities: InstallSummary['capabilities']): InstallSummary => ({
  name: 'Notes',
  origin: 'https://notes.example',
  capabilities,
  deniedPrivileged: false,
  update: false,
});

async function show(value: InstallSummary, language: 'en' | 'fr') {
  await act(async () => {
    await i18n.changeLanguage(language);
  });
  act(() => {
    root.render(
      <InstallConfirmDialog
        summary={value}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
  });
  return document.querySelector('[data-testid="install-app-token-disclosure"]');
}

describe('InstallConfirmDialog app token disclosure', () => {
  it.each([
    ['en', enCommon],
    ['fr', frCommon],
  ] as const)('names what the app receives when it asks for app-token (%s)', async (lang, copy) => {
    const block = await show(summary(['theme', 'locale', 'app-token']), lang);
    expect(block?.textContent).toContain(copy.marketplace.appTokenTitle);
    expect(block?.textContent).toContain(copy.marketplace.appTokenBody);
    expect(document.body.textContent).toContain(copy.marketplace.capability['app-token']);
  });

  it('is not shown for an app that does not ask for app-token', async () => {
    expect(await show(summary(['theme', 'locale', 'storage']), 'en')).toBeNull();
  });

  it('names every claim of the app token in the English copy', () => {
    const body = enCommon.marketplace.appTokenBody;
    for (const claim of ['account ID', 'name', 'email address', 'company', 'groups', 'own']) {
      expect(body).toContain(claim);
    }
  });
});
