// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
const sessionToken = (claims: Record<string, unknown>) =>
  `${part({ alg: 'none' })}.${part({ sub: '7', exp: 4_000_000_000, ...claims })}.sig`;

describe('getAccessToken after a session change', () => {
  it('asks the shell again when the company, session or person changes, not on a refresh', async () => {
    const posts: Array<{ type: string; payload: { id: string } }> = [];
    const parentWindow = {
      postMessage: (message: { type: string; payload: { id: string } }) => posts.push(message),
      location: { origin: 'https://shell.example' },
    } as unknown as Window;
    Object.defineProperty(window, 'parent', { configurable: true, get: () => parentWindow });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { shellui } = await import('./index.js');
    await shellui.init();

    const deliver = (type: string, payload: unknown) =>
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type, payload, to: [] },
          origin: 'https://shell.example',
          source: parentWindow,
        }),
      );
    const settings = (user: string, claims: Record<string, unknown>) =>
      deliver('SHELLUI_SETTINGS_UPDATED', {
        settings: { user: { id: user }, accessToken: sessionToken({ sub: user, ...claims }) },
      });
    const appTokenRequests = () => posts.filter((m) => m.type === 'SHELLUI_APP_TOKEN_REQUEST');
    // One request, answered by the shell, so the token is cached.
    const fetchToken = async (token: string) => {
      const before = appTokenRequests().length;
      const pending = shellui.getAccessToken();
      const request = appTokenRequests()[before];
      if (!request) return { asked: false, token: await pending };
      deliver('SHELLUI_APP_TOKEN', {
        id: request.payload.id,
        token,
        expiresAt: 4_000_000_000,
        audience: 'app:acme/kanban',
      });
      return { asked: true, token: await pending };
    };

    settings('7', { company_id: 1, sid: 'a' });
    expect(await fetchToken('t1')).toEqual({ asked: true, token: 't1' });
    expect(await fetchToken('unused')).toEqual({ asked: false, token: 't1' });

    // A refresh keeps person, company and session: the cached token stays.
    settings('7', { company_id: 1, sid: 'a', iat: 2 });
    expect(await fetchToken('unused')).toEqual({ asked: false, token: 't1' });

    // Another company.
    settings('7', { company_id: 2, sid: 'a' });
    expect(await fetchToken('t2')).toEqual({ asked: true, token: 't2' });

    // A new session for the same person and company.
    settings('7', { company_id: 2, sid: 'b' });
    expect(await fetchToken('t3')).toEqual({ asked: true, token: 't3' });

    // Another person.
    settings('8', { company_id: 2, sid: 'c' });
    expect(await fetchToken('t4')).toEqual({ asked: true, token: 't4' });
  });

  it('notices a company switch or a new sign-in in a frame that gets no token and no user', async () => {
    const posts: Array<{ type: string; payload: { id: string } }> = [];
    const parentWindow = {
      postMessage: (message: { type: string; payload: { id: string } }) => posts.push(message),
      location: { origin: 'https://shell.example' },
    } as unknown as Window;
    Object.defineProperty(window, 'parent', { configurable: true, get: () => parentWindow });
    vi.resetModules();
    const { shellui } = await import('./index.js');
    await shellui.init();

    const deliver = (type: string, payload: unknown) =>
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type, payload, to: [] },
          origin: 'https://shell.example',
          source: parentWindow,
        }),
      );
    // What a third-party frame receives: no user, no accessToken, only the opaque marker.
    const settings = (sessionMarker: string) =>
      deliver('SHELLUI_SETTINGS', { settings: { user: null, accessToken: null, sessionMarker } });
    const fetchToken = async (token: string) => {
      const before = posts.filter((m) => m.type === 'SHELLUI_APP_TOKEN_REQUEST').length;
      const pending = shellui.getAccessToken();
      const request = posts.filter((m) => m.type === 'SHELLUI_APP_TOKEN_REQUEST')[before];
      if (!request) return { asked: false, token: await pending };
      deliver('SHELLUI_APP_TOKEN', {
        id: request.payload.id,
        token,
        expiresAt: 4_000_000_000,
        audience: 'app:acme/kanban',
      });
      return { asked: true, token: await pending };
    };

    settings('m1');
    expect(await fetchToken('t1')).toEqual({ asked: true, token: 't1' });
    settings('m1');
    expect(await fetchToken('unused')).toEqual({ asked: false, token: 't1' });
    // Company switch or new sign-in: the shell sends a new marker.
    settings('m2');
    expect(await fetchToken('t2')).toEqual({ asked: true, token: 't2' });
  });
});
