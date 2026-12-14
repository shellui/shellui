import http from 'http';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  assertShellPost,
  buildRefreshCookie,
  devBffCookieSecure,
  closeThenFlushRevokes,
  createShutdownSignal,
  dispatchAuthBff,
  flushAuthBffLogoutRevocations,
  LOGOUT_REVOKE_FLUSH_MS,
  isBffHostEnabled,
  originOfRedirectTo,
  publicSessionPayload,
  refreshCookieMaxAge,
  resolveBffUpstreamUrl,
  resolveShellOrigin,
} from '../auth-bff-plugin.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../');

const envSnapshot = {
  NODE_ENV: process.env.NODE_ENV,
  SHELLUI_BFF_SECURE_COOKIE: process.env.SHELLUI_BFF_SECURE_COOKIE,
  SHELLUI_BFF_BACKEND_URL: process.env.SHELLUI_BFF_BACKEND_URL,
};

afterEach(() => {
  for (const [key, value] of Object.entries(envSnapshot)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe('dev BFF cookie', () => {
  test('omits Secure on http, even when NODE_ENV is production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.SHELLUI_BFF_SECURE_COOKIE;
    expect(devBffCookieSecure({ headers: {}, socket: {} })).toBe(false);
    expect(buildRefreshCookie('shellui_refresh', 'abc', { secure: false })).not.toContain('Secure');
  });

  test('sets Secure for https or when the flag is on', () => {
    delete process.env.SHELLUI_BFF_SECURE_COOKIE;
    expect(devBffCookieSecure({ headers: { 'x-forwarded-proto': 'https' }, socket: {} })).toBe(
      true,
    );
    expect(devBffCookieSecure({ headers: { 'x-forwarded-proto': 'http' }, socket: {} })).toBe(
      false,
    );
    process.env.SHELLUI_BFF_SECURE_COOKIE = '1';
    expect(devBffCookieSecure({ headers: {}, socket: {} })).toBe(true);
    expect(buildRefreshCookie('shellui_refresh', 'abc', { secure: true })).toContain('Secure');
    process.env.SHELLUI_BFF_SECURE_COOKIE = '0';
    expect(
      devBffCookieSecure({
        headers: { 'x-forwarded-proto': 'https' },
        socket: { encrypted: true },
      }),
    ).toBe(false);
  });
});

describe('resolveBffUpstreamUrl', () => {
  test('uses backend.url unless the dev container override is set', () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    expect(resolveBffUpstreamUrl('http://localhost:8001/')).toBe('http://localhost:8001');
    process.env.SHELLUI_BFF_BACKEND_URL = 'http://identity:8000/';
    expect(resolveBffUpstreamUrl('http://localhost:8001')).toBe('http://identity:8000');
  });
});

describe('dev stack BFF config', () => {
  test('enables bff auth and points container refresh at identity', () => {
    const security = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'dev/config/shellui.security.config.json'), 'utf8'),
    );
    expect(security.security.bffAuth.enabled).toBe(true);
    const compose = fs.readFileSync(path.join(repoRoot, 'dev/docker-compose.yml'), 'utf8');
    expect(compose).toContain('SHELLUI_BFF_BACKEND_URL: http://identity:8000');
    const entry = fs.readFileSync(
      path.join(repoRoot, 'dev/container/shell-dev-entrypoint.sh'),
      'utf8',
    );
    expect(entry).toContain('packages/cli/bin/shellui.js start');
  });
});

function accessJwt() {
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user-1',
      email: 'ada@example.com',
      user_metadata: { name: 'Ada' },
    }),
  ).toString('base64url');
  return `eyJhbGciOiJub25lIn0.${payload}.sig`;
}

function readReqBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function withIdentity(onRequest) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const raw = await readReqBody(req);
    const body = raw ? JSON.parse(raw) : {};
    requests.push({
      url: req.url,
      origin: req.headers.origin ?? null,
      cookie: req.headers.cookie ?? null,
      authorization: req.headers.authorization ?? null,
      body,
    });
    const result = await onRequest(requests.at(-1));
    res.statusCode = result.status ?? 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result.body ?? {}));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    requests,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function shellPostHeaders(extra = {}) {
  return {
    host: 'shell.example',
    origin: 'https://shell.example',
    'content-type': 'application/json',
    'x-forwarded-proto': 'https',
    ...extra,
  };
}

function shellConfig(url, security = {}) {
  return {
    backend: { type: 'shellui', url },
    security,
  };
}

describe('host BFF is on unless explicitly disabled', () => {
  test('mounts routes when enabled is omitted and a backend URL is set', () => {
    expect(isBffHostEnabled({ backend: { url: 'http://localhost:8001' } })).toBe(true);
    expect(isBffHostEnabled({ backend: { url: 'http://localhost:8001' }, security: {} })).toBe(
      true,
    );
    expect(
      isBffHostEnabled({
        backend: { url: 'http://localhost:8001' },
        security: { bffAuth: { enabled: true } },
      }),
    ).toBe(true);
  });

  test('stays off when enabled is false or there is no backend URL', () => {
    expect(
      isBffHostEnabled({
        backend: { url: 'http://localhost:8001' },
        security: { bffAuth: { enabled: false } },
      }),
    ).toBe(false);
    expect(isBffHostEnabled({ security: { bffAuth: { enabled: true } } })).toBe(false);
  });
});

describe('originOfRedirectTo', () => {
  test('is the shell origin of an http(s) callback', () => {
    expect(originOfRedirectTo('https://shell.example/login/callback?next=%2Fapps')).toEqual({
      invalid: false,
      origin: 'https://shell.example',
    });
  });

  test('omits Origin for a desktop custom scheme', () => {
    expect(originOfRedirectTo('shellui-playground://callback')).toEqual({
      invalid: false,
      origin: null,
    });
  });
});

describe('resolveShellOrigin', () => {
  test('uses the forwarded host, not the request Origin', () => {
    expect(
      resolveShellOrigin({
        origin: 'https://evil.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'shell.example',
      }),
    ).toBe('https://shell.example');
  });

  test('falls back to the forwarded shell host', () => {
    expect(
      resolveShellOrigin({
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'shell.example',
      }),
    ).toBe('https://shell.example');
  });

  test('uses https when the socket is TLS and no forwarded proto is set', () => {
    expect(resolveShellOrigin({ host: 'shell.example' }, { secure: true })).toBe(
      'https://shell.example',
    );
  });
});

describe('publicSessionPayload', () => {
  test('drops the refresh token', () => {
    const payload = publicSessionPayload({
      access_token: accessJwt(),
      refresh_token: 'refresh-secret',
      expires_in: 300,
      token_type: 'bearer',
    });
    expect(payload).not.toHaveProperty('refresh_token');
    expect(JSON.stringify(payload)).not.toContain('refresh-secret');
    expect(payload.user).toEqual({ id: 'user-1', email: 'ada@example.com', name: 'Ada' });
  });
});

describe('dispatchAuthBff code exchange', () => {
  test('exchanges the code with the shell Origin and hides the refresh token', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    const identity = await withIdentity(() => ({
      body: {
        access_token: accessJwt(),
        refresh_token: 'refresh-secret',
        expires_in: 300,
        token_type: 'bearer',
      },
    }));
    try {
      const result = await dispatchAuthBff({
        method: 'POST',
        pathname: '/session',
        headers: shellPostHeaders({
          cookie: 'shellui_refresh=browser-cookie',
        }),
        body: {
          auth_code: 'code-1',
          redirect_to: 'https://shell.example/login/callback',
          code_verifier: 'verifier-1',
          refresh_token: 'should-not-forward',
        },
        shelluiConfig: shellConfig(identity.url),
        secure: true,
      });
      expect(identity.requests).toHaveLength(1);
      expect(identity.requests[0].url).toBe('/api/v1/oauth/session');
      expect(identity.requests[0].origin).toBe('https://shell.example');
      expect(identity.requests[0].cookie).toBeNull();
      expect(identity.requests[0].body).toEqual({
        auth_code: 'code-1',
        redirect_to: 'https://shell.example/login/callback',
        code_verifier: 'verifier-1',
      });
      expect(result.status).toBe(200);
      const setCookie = result.headers['Set-Cookie'];
      expect(setCookie).toContain('shellui_refresh=');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Path=/api/auth');
      expect(setCookie).toContain('Secure');
      expect(setCookie).toContain('Max-Age=604800');
      expect(setCookie).toContain(encodeURIComponent('refresh-secret'));
      expect(result.body).not.toContain('refresh-secret');
      expect(result.body).not.toContain('should-not-forward');
      const parsed = JSON.parse(result.body);
      expect(parsed.access_token).toBe(accessJwt());
      expect(parsed.expires_in).toBe(300);
      expect(parsed.user.email).toBe('ada@example.com');
      expect(parsed).not.toHaveProperty('refresh_token');
    } finally {
      await identity.close();
    }
  });

  test('forwards an origin mismatch without inventing error_code', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    const identity = await withIdentity(() => ({
      status: 400,
      body: { error: 'Origin does not match redirect_to.' },
    }));
    try {
      const result = await dispatchAuthBff({
        method: 'POST',
        pathname: '/session',
        headers: shellPostHeaders(),
        body: {
          auth_code: 'code-1',
          redirect_to: 'https://shell.example/login/callback',
          code_verifier: 'verifier-1',
        },
        shelluiConfig: shellConfig(identity.url),
        secure: true,
      });
      expect(result.status).toBe(400);
      expect(JSON.parse(result.body)).toEqual({ error: 'Origin does not match redirect_to.' });
      expect(result.headers['Set-Cookie']).toBeUndefined();
    } finally {
      await identity.close();
    }
  });

  test('forwards a PKCE failure and its error_code', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    const identity = await withIdentity(() => ({
      status: 400,
      body: { error: 'PKCE verification failed.', error_code: 'pkce_failed' },
    }));
    try {
      const result = await dispatchAuthBff({
        method: 'POST',
        pathname: '/session',
        headers: shellPostHeaders(),
        body: {
          auth_code: 'code-1',
          redirect_to: 'https://shell.example/login/callback',
          code_verifier: 'wrong',
        },
        shelluiConfig: shellConfig(identity.url),
        secure: false,
      });
      expect(result.status).toBe(400);
      expect(JSON.parse(result.body)).toEqual({
        error: 'PKCE verification failed.',
        error_code: 'pkce_failed',
      });
    } finally {
      await identity.close();
    }
  });

  test('refuses a refresh token posted by the page', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    const result = await dispatchAuthBff({
      method: 'POST',
      pathname: '/session',
      headers: shellPostHeaders(),
      body: { refresh_token: 'from-the-page', access_token: 'access' },
      shelluiConfig: shellConfig('http://127.0.0.1:9'),
      secure: true,
    });
    expect(result.status).toBe(400);
    expect(JSON.parse(result.body).error).toBe('auth_code required');
    expect(result.headers['Set-Cookie']).toBeUndefined();
  });

  test('answers the route probe without calling identity', async () => {
    const result = await dispatchAuthBff({
      method: 'GET',
      pathname: '/session',
      headers: {},
      shelluiConfig: shellConfig('http://127.0.0.1:9'),
      secure: false,
    });
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ ready: true });
  });

  test('does not handle routes when the host is explicitly off', async () => {
    const result = await dispatchAuthBff({
      method: 'GET',
      pathname: '/session',
      headers: {},
      shelluiConfig: shellConfig('http://127.0.0.1:9', { bffAuth: { enabled: false } }),
      secure: false,
    });
    expect(result.handled).toBe(false);
  });
});

describe('dispatchAuthBff refresh and logout', () => {
  test('rotates the cookie and does not return the refresh token', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    const identity = await withIdentity(() => ({
      body: {
        access_token: accessJwt(),
        refresh_token: 'new-refresh',
        expires_in: 300,
        token_type: 'bearer',
      },
    }));
    try {
      const result = await dispatchAuthBff({
        method: 'POST',
        pathname: '/refresh',
        headers: shellPostHeaders({
          cookie: 'shellui_refresh=old-refresh',
        }),
        body: {},
        shelluiConfig: shellConfig(identity.url),
        secure: true,
      });
      expect(identity.requests[0].url).toBe('/api/v1/token?grant_type=refresh_token');
      expect(identity.requests[0].origin).toBeNull();
      expect(identity.requests[0].cookie).toBeNull();
      expect(identity.requests[0].body).toEqual({ refresh_token: 'old-refresh' });
      expect(result.status).toBe(200);
      expect(result.headers['Set-Cookie']).toContain(encodeURIComponent('new-refresh'));
      expect(result.body).not.toContain('new-refresh');
      expect(result.body).not.toContain('old-refresh');
      expect(JSON.parse(result.body).access_token).toBe(accessJwt());
    } finally {
      await identity.close();
    }
  });

  test('returns 401 when the refresh cookie is missing and does not call identity', async () => {
    const result = await dispatchAuthBff({
      method: 'POST',
      pathname: '/refresh',
      headers: shellPostHeaders(),
      body: {},
      shelluiConfig: shellConfig('http://127.0.0.1:9'),
      secure: true,
    });
    expect(result.status).toBe(401);
    expect(JSON.parse(result.body).error).toBe('missing refresh cookie');
  });

  test('returns 401 and clears the cookie when the refresh cookie is malformed', async () => {
    const result = await dispatchAuthBff({
      method: 'POST',
      pathname: '/refresh',
      headers: shellPostHeaders({ cookie: 'shellui_refresh=%E0%A4%A' }),
      body: {},
      shelluiConfig: shellConfig('http://127.0.0.1:9'),
      secure: true,
    });
    expect(result.status).toBe(401);
    expect(JSON.parse(result.body).error).toBe('invalid refresh cookie');
    expect(result.headers['Set-Cookie']).toBe(
      'shellui_refresh=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0; Secure',
    );
  });

  test('logout with a malformed refresh cookie still clears it', async () => {
    const result = await dispatchAuthBff({
      method: 'POST',
      pathname: '/logout',
      headers: shellPostHeaders({ cookie: 'shellui_refresh=%' }),
      body: {},
      shelluiConfig: shellConfig('http://127.0.0.1:9'),
      secure: true,
    });
    expect(result.status).toBe(204);
    expect(result.headers['Set-Cookie']).toBe(
      'shellui_refresh=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0; Secure',
    );
  });

  test('logout revokes with the cookie on the host and clears it', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    const identity = await withIdentity(() => ({ status: 200, body: { success: true } }));
    try {
      const result = await dispatchAuthBff({
        method: 'POST',
        pathname: '/logout',
        headers: shellPostHeaders({
          authorization: 'Bearer access-1',
          cookie: 'shellui_refresh=refresh-secret',
        }),
        body: { refresh_token: 'from-the-page' },
        shelluiConfig: shellConfig(identity.url),
        secure: true,
      });
      await flushAuthBffLogoutRevocations();
      expect(identity.requests).toHaveLength(1);
      expect(identity.requests[0].url).toBe('/api/v1/logout');
      expect(identity.requests[0].origin).toBeNull();
      expect(identity.requests[0].cookie).toBeNull();
      expect(identity.requests[0].authorization).toBe('Bearer access-1');
      expect(identity.requests[0].body).toEqual({ refresh_token: 'refresh-secret' });
      expect(result.status).toBe(204);
      expect(result.body).toBe('');
      expect(result.headers['Set-Cookie']).toContain('Max-Age=0');
      expect(result.headers['Set-Cookie']).toContain('HttpOnly');
    } finally {
      await identity.close();
    }
  });

  test('logout returns the cookie clear before identity answers', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    let release = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const identity = await withIdentity(async () => {
      await gate;
      return { status: 200, body: { success: true } };
    });
    try {
      const resultPromise = dispatchAuthBff({
        method: 'POST',
        pathname: '/logout',
        headers: shellPostHeaders({
          authorization: 'Bearer access-1',
          cookie: 'shellui_refresh=refresh-secret',
        }),
        body: {},
        shelluiConfig: shellConfig(identity.url),
        secure: true,
      });
      const raced = await Promise.race([
        resultPromise.then((result) => ({ kind: 'done', result })),
        new Promise((resolve) => {
          setTimeout(() => resolve({ kind: 'slow' }), 200);
        }),
      ]);
      expect(raced.kind).toBe('done');
      if (raced.kind !== 'done') return;
      expect(raced.result.status).toBe(204);
      expect(raced.result.headers['Set-Cookie']).toContain('Max-Age=0');
      expect(raced.result.headers['Set-Cookie']).not.toContain('refresh-secret');
      release();
      await flushAuthBffLogoutRevocations();
      expect(identity.requests).toHaveLength(1);
      expect(identity.requests[0].body).toEqual({ refresh_token: 'refresh-secret' });
    } finally {
      release();
      await flushAuthBffLogoutRevocations();
      await identity.close();
    }
  });

  test('logout logs a failed identity revoke without the refresh token', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const identity = await withIdentity(() => ({ status: 500, body: { error: 'down' } }));
    try {
      const result = await dispatchAuthBff({
        method: 'POST',
        pathname: '/logout',
        headers: shellPostHeaders({
          authorization: 'Bearer access-1',
          cookie: 'shellui_refresh=refresh-secret',
        }),
        body: {},
        shelluiConfig: shellConfig(identity.url),
        secure: true,
      });
      expect(result.status).toBe(204);
      await flushAuthBffLogoutRevocations();
      const logged = errorSpy.mock.calls.map((call) => call.join(' ')).join('\n');
      expect(logged).toContain('[shellui-auth-bff] logout revoke failed');
      expect(logged).toContain('500');
      expect(logged).not.toContain('refresh-secret');
    } finally {
      errorSpy.mockRestore();
      await identity.close();
    }
  });

  test('flush stops waiting for a revoke after 5 seconds', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    let release = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const identity = await withIdentity(async () => {
      await gate;
      return { status: 200, body: { success: true } };
    });
    try {
      const result = await dispatchAuthBff({
        method: 'POST',
        pathname: '/logout',
        headers: shellPostHeaders({
          authorization: 'Bearer access-1',
          cookie: 'shellui_refresh=refresh-secret',
        }),
        body: {},
        shelluiConfig: shellConfig(identity.url),
        secure: true,
      });
      expect(result.status).toBe(204);
      vi.useFakeTimers();
      let settled = false;
      const pending = flushAuthBffLogoutRevocations().then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(LOGOUT_REVOKE_FLUSH_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
      release();
      await identity.close();
    }
  });

  test('a second shutdown signal exits immediately', () => {
    const exits = [];
    const onSignal = createShutdownSignal((code) => exits.push(code));
    expect(onSignal(0)).toBe(false);
    expect(exits).toEqual([]);
    expect(onSignal(0)).toBe(true);
    expect(exits).toEqual([0]);
  });

  test('the preview server closes before it flushes revokes', async () => {
    const order = [];
    const server = {
      close(callback) {
        order.push('close');
        callback();
      },
    };
    const shutdown = closeThenFlushRevokes(server, {
      flush: async () => {
        order.push('flush');
      },
      exit: () => {
        order.push('exit');
      },
    });
    shutdown();
    await vi.waitFor(() => {
      expect(order).toEqual(['close', 'flush', 'exit']);
    });
    shutdown();
    expect(order).toEqual(['close', 'flush', 'exit', 'exit']);
  });

  test('clears the cookie when identity rejects the refresh token', async () => {
    delete process.env.SHELLUI_BFF_BACKEND_URL;
    for (const status of [400, 401]) {
      const identity = await withIdentity(() => ({
        status,
        body: { error: 'Invalid refresh token.' },
      }));
      try {
        const result = await dispatchAuthBff({
          method: 'POST',
          pathname: '/refresh',
          headers: shellPostHeaders({ cookie: 'shellui_refresh=revoked-refresh' }),
          body: {},
          shelluiConfig: shellConfig(identity.url),
          secure: true,
        });
        expect(result.status).toBe(status);
        expect(result.headers['Set-Cookie']).toContain('Max-Age=0');
        expect(result.headers['Set-Cookie']).not.toContain('revoked-refresh');
      } finally {
        await identity.close();
      }
    }
  });
});

function refreshJwt(claims) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `eyJhbGciOiJub25lIn0.${payload}.sig`;
}

describe('refresh cookie lifetime', () => {
  test('uses the refresh JWT exp, a staff cap, or 7 days', () => {
    const now = 1_700_000_000;
    const threeDays = refreshJwt({ exp: now + 60 * 60 * 24 * 3 });
    expect(refreshCookieMaxAge(threeDays, {}, now)).toBe(60 * 60 * 24 * 3);
    const staff = refreshJwt({
      exp: now + 60 * 60 * 24 * 7,
      cli_staff_session_exp: now + 60 * 60 * 12,
    });
    expect(refreshCookieMaxAge(staff, {}, now)).toBe(60 * 60 * 12);
    expect(refreshCookieMaxAge('opaque-token', { refresh_expires_in: 3600 }, now)).toBe(3600);
    expect(refreshCookieMaxAge('opaque-token', {}, now)).toBe(60 * 60 * 24 * 7);
  });
});

describe('auth POST same-origin JSON', () => {
  test('rejects a cross-site Origin before calling identity', async () => {
    const result = await dispatchAuthBff({
      method: 'POST',
      pathname: '/session',
      headers: shellPostHeaders({ origin: 'https://evil.example' }),
      body: {
        auth_code: 'attacker-code',
        redirect_to: 'https://shell.example/login/callback',
        code_verifier: 'attacker-verifier',
      },
      shelluiConfig: shellConfig('http://127.0.0.1:9'),
      secure: true,
    });
    expect(result.status).toBe(403);
    expect(result.headers['Set-Cookie']).toBeUndefined();
    expect(
      assertShellPost(shellPostHeaders({ origin: 'https://evil.example' }), { secure: true }).ok,
    ).toBe(false);
  });

  test('rejects a text/plain body', async () => {
    const result = await dispatchAuthBff({
      method: 'POST',
      pathname: '/session',
      headers: shellPostHeaders({ 'content-type': 'text/plain' }),
      body: {
        auth_code: 'attacker-code',
        redirect_to: 'https://shell.example/login/callback',
        code_verifier: 'attacker-verifier',
      },
      shelluiConfig: shellConfig('http://127.0.0.1:9'),
      secure: true,
    });
    expect(result.status).toBe(415);
    expect(result.headers['Set-Cookie']).toBeUndefined();
  });

  test('rejects redirect_to on another origin', async () => {
    const result = await dispatchAuthBff({
      method: 'POST',
      pathname: '/session',
      headers: shellPostHeaders(),
      body: {
        auth_code: 'code-1',
        redirect_to: 'https://evil.example/login/callback',
        code_verifier: 'verifier-1',
      },
      shelluiConfig: shellConfig('http://127.0.0.1:9'),
      secure: true,
    });
    expect(result.status).toBe(403);
    expect(JSON.parse(result.body).error).toBe('redirect_to origin must match the shell');
    expect(result.headers['Set-Cookie']).toBeUndefined();
  });

  test('accepts a same-origin request that omits Origin when Sec-Fetch-Site is same-origin', async () => {
    const headers = shellPostHeaders();
    delete headers.origin;
    headers['sec-fetch-site'] = 'same-origin';
    expect(assertShellPost(headers, { secure: true }).ok).toBe(true);
  });
});
