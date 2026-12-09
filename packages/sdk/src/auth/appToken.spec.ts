import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellUIMessage } from '../types.js';
import {
  clearParentTargetOriginHints,
  setParentTargetOriginHints,
} from '../utils/messageSecurity.js';
import {
  APP_TOKEN_REQUEST,
  APP_TOKEN_RESPONSE,
  APP_TOKEN_TIMEOUT_MS,
  createAppTokenClient,
  isValidAppId,
} from './appToken.js';

type Listener = (message: ShellUIMessage, event: MessageEvent) => void;

const NOW = 1_800_000_000;

function jwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part(payload)}.sig`;
}

function setup(options: { embedded?: boolean; shellToken?: string | null } = {}) {
  const listeners = new Map<string, Set<Listener>>();
  const posted: Array<{ type: string; payload: { id: string } }> = [];
  const parent = {
    postMessage: vi.fn((message: { type: string; payload: { id: string } }) => {
      posted.push(message);
    }),
  } as unknown as Window;
  const win = {
    location: { origin: 'https://app.example', href: 'https://app.example/' },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  } as unknown as Window & { parent: Window };
  (win as { parent: Window }).parent = options.embedded === false ? win : parent;
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', { referrer: '', location: { ancestorOrigins: undefined } });
  setParentTargetOriginHints(['https://shell.example']);

  const client = createAppTokenClient({
    addMessageListener: (type, listener) => {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
      return () => set.delete(listener);
    },
    shellAccessToken: () => options.shellToken ?? null,
  });

  const reply = (payload: Record<string, unknown>, source: unknown = parent) => {
    for (const listener of [...(listeners.get(APP_TOKEN_RESPONSE) ?? [])]) {
      listener({ type: APP_TOKEN_RESPONSE, payload }, { source } as MessageEvent);
    }
  };
  return { client, posted, reply, parent };
}

describe('getAccessToken', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);
  });
  afterEach(() => {
    vi.useRealTimers();
    clearParentTargetOriginHints();
    vi.unstubAllGlobals();
  });

  it('returns null outside a shell without asking anyone', async () => {
    const { client, posted } = setup({ embedded: false });
    await expect(client.getAccessToken()).resolves.toBeNull();
    expect(posted).toHaveLength(0);
  });

  it('asks the parent and returns the app token', async () => {
    const { client, posted, reply } = setup();
    const pending = client.getAccessToken();
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe(APP_TOKEN_REQUEST);
    reply({ id: posted[0].payload.id, token: 'app-jwt', expiresAt: NOW + 300, audience: 'app:x' });
    await expect(pending).resolves.toBe('app-jwt');
  });

  it('reuses the token until 30 seconds before it expires', async () => {
    const { client, posted, reply } = setup();
    const first = client.getAccessToken();
    reply({ id: posted[0].payload.id, token: 'one', expiresAt: NOW + 100, audience: 'app:x' });
    await first;
    await expect(client.getAccessToken()).resolves.toBe('one');
    expect(posted).toHaveLength(1);

    vi.setSystemTime((NOW + 71) * 1000);
    const second = client.getAccessToken();
    expect(posted).toHaveLength(2);
    reply({ id: posted[1].payload.id, token: 'two', expiresAt: NOW + 400, audience: 'app:x' });
    await expect(second).resolves.toBe('two');
  });

  it('shares one request between concurrent callers', async () => {
    const { client, posted, reply } = setup();
    const a = client.getAccessToken();
    const b = client.getAccessToken();
    expect(posted).toHaveLength(1);
    reply({ id: posted[0].payload.id, token: 't', expiresAt: NOW + 300, audience: 'app:x' });
    await expect(Promise.all([a, b])).resolves.toEqual(['t', 't']);
  });

  it('returns null for an error reply and never falls back to the shell token', async () => {
    const { client, posted, reply } = setup({ shellToken: jwt({ exp: NOW + 600 }) });
    const pending = client.getAccessToken();
    reply({ id: posted[0].payload.id, error: 'no_app_id' });
    await expect(pending).resolves.toBeNull();
  });

  it('returns null for a token that expires within 30 seconds', async () => {
    const { client, posted, reply } = setup();
    const pending = client.getAccessToken();
    reply({ id: posted[0].payload.id, token: 't', expiresAt: NOW + 29, audience: 'app:x' });
    await expect(pending).resolves.toBeNull();
  });

  it('ignores replies from another window and for another request', async () => {
    const { client, posted, reply } = setup();
    const pending = client.getAccessToken();
    const id = posted[0].payload.id;
    reply({ id, token: 'forged', expiresAt: NOW + 300 }, { postMessage: vi.fn() });
    reply({ id: 'other', token: 'other', expiresAt: NOW + 300 });
    reply({ id, token: 'real', expiresAt: NOW + 300 });
    await expect(pending).resolves.toBe('real');
  });

  it('gives up after 3 seconds when an older shell does not answer', async () => {
    const { client } = setup();
    const pending = client.getAccessToken();
    vi.advanceTimersByTime(APP_TOKEN_TIMEOUT_MS);
    await expect(pending).resolves.toBeNull();
  });

  it('drops the cached token and a late answer after clear()', async () => {
    const { client, posted, reply } = setup();
    const first = client.getAccessToken();
    reply({ id: posted[0].payload.id, token: 'one', expiresAt: NOW + 300 });
    await first;
    client.clear();
    const second = client.getAccessToken();
    expect(posted).toHaveLength(2);
    client.clear();
    reply({ id: posted[1].payload.id, token: 'late', expiresAt: NOW + 300 });
    await expect(second).resolves.toBeNull();
  });

  it('returns the shell token only when asked and still fresh', async () => {
    const fresh = jwt({ exp: NOW + 600 });
    await expect(
      setup({ shellToken: fresh }).client.getAccessToken({ audience: 'shell' }),
    ).resolves.toBe(fresh);
    const stale = jwt({ exp: NOW + 10 });
    await expect(
      setup({ shellToken: stale }).client.getAccessToken({ audience: 'shell' }),
    ).resolves.toBeNull();
    await expect(
      setup({ shellToken: null }).client.getAccessToken({ audience: 'shell' }),
    ).resolves.toBeNull();
  });
});

describe('isValidAppId', () => {
  it('accepts catalog slugs only, lowercase', () => {
    expect(isValidAppId('kanban')).toBe(true);
    expect(isValidAppId('acme/kanban-board')).toBe(true);
    for (const bad of ['Kanban', 'a/b/c', '-a', 'a-', 'a--b', 'a_b', '', 'a'.repeat(81), 1]) {
      expect(isValidAppId(bad)).toBe(false);
    }
  });
});
