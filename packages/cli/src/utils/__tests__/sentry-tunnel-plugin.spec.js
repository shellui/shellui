import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, test, vi } from 'vitest';
import { SENTRY_TUNNEL_MAX_BODY_BYTES, handleSentryTunnel } from '../sentry-tunnel-plugin.js';

const startSource = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../commands/start.js'),
  'utf8',
);

function fakeResponse(status, headers = {}, body = '') {
  const map = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    status,
    type: 'basic',
    headers: {
      forEach(fn) {
        for (const [key, value] of map) fn(value, key);
      },
    },
    async arrayBuffer() {
      return Buffer.from(body);
    },
  };
}

function envelope(dsn) {
  return `${JSON.stringify({ dsn })}\n{}`;
}

async function post(body, options = {}) {
  const req = new EventEmitter();
  req.method = options.method ?? 'POST';
  req.headers = options.headers ?? {};
  const res = {
    statusCode: 0,
    writableEnded: false,
    setHeader: vi.fn(),
    end(payload) {
      this.writableEnded = true;
      this.endedBody = payload;
    },
  };
  const pending = handleSentryTunnel(req, res, options);
  if (req.method === 'POST') {
    if (body) req.emit('data', Buffer.isBuffer(body) ? body : Buffer.from(body));
    req.emit('end');
  }
  await pending;
  return res;
}

describe('SH-04 sentry tunnel', () => {
  test('passes the configured DSN from shellui start, including host mode', () => {
    expect(startSource).toMatch(/sentryTunnelPlugin\(\{\s*dsn:\s*config\?\.sentry\?\.dsn\s*\}\)/);
  });

  test('a link-local or unknown DSN host returns 400 and does not fetch', async () => {
    for (const dsn of ['https://key@169.254.169.254/1', 'https://key@evil.example/1']) {
      const fetchImpl = vi.fn();
      const res = await post(envelope(dsn), { fetchImpl });
      expect(res.statusCode).toBe(400);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  test('a 302 from an allowed host to http://127.0.0.1/ is not followed', async () => {
    const fetchImpl = vi.fn(async (url, init) => {
      if (init?.redirect !== 'manual') {
        return fetchImpl('http://127.0.0.1/', init);
      }
      if (String(url).includes('127.0.0.1')) {
        throw new Error('followed redirect');
      }
      return fakeResponse(302, { location: 'http://127.0.0.1/' });
    });

    const res = await post(envelope('https://key@o123.ingest.sentry.io/789012'), { fetchImpl });

    expect(res.statusCode).toBe(502);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://o123.ingest.sentry.io/api/789012/envelope/');
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  test('an ingest host is forwarded once, and a configured DSN ignores the body', async () => {
    const fetchImpl = vi.fn(async () => fakeResponse(200, { 'content-type': 'text/plain' }, 'ok'));

    const open = await post(envelope('https://key@o123.ingest.sentry.io/789012'), { fetchImpl });
    expect(open.statusCode).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://o123.ingest.sentry.io/api/789012/envelope/');

    const pinned = await post(envelope('https://key@evil.example/9'), {
      dsn: 'https://public@o123.ingest.sentry.io/789012',
      fetchImpl,
    });
    expect(pinned.statusCode).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][0]).toBe('https://o123.ingest.sentry.io/api/789012/envelope/');
  });

  test('a project path is not appended raw', async () => {
    const fetchImpl = vi.fn();
    const res = await post(envelope('https://key@o123.ingest.sentry.io/../secret'), { fetchImpl });
    expect(res.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('rejects a body over 1 MB with 413 and does not fetch', async () => {
    const fetchImpl = vi.fn();
    const res = await post(Buffer.alloc(SENTRY_TUNNEL_MAX_BODY_BYTES + 1), { fetchImpl });
    expect(res.statusCode).toBe(413);
    expect(res.endedBody).toBe('Payload Too Large');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('does not forward Set-Cookie from the upstream response', async () => {
    const fetchImpl = vi.fn(async () =>
      fakeResponse(
        200,
        {
          'content-type': 'application/json',
          'set-cookie': 'sid=secret; HttpOnly',
          'set-cookie2': 'sid2=secret',
        },
        'ok',
      ),
    );
    const res = await post(envelope('https://key@o123.ingest.sentry.io/789012'), { fetchImpl });
    expect(res.statusCode).toBe(200);
    const names = res.setHeader.mock.calls.map((call) => String(call[0]).toLowerCase());
    expect(names).toContain('content-type');
    expect(names).not.toContain('set-cookie');
    expect(names).not.toContain('set-cookie2');
    expect(JSON.stringify(res.setHeader.mock.calls)).not.toContain('sid=secret');
    expect(JSON.stringify(res.setHeader.mock.calls)).not.toContain('sid2=secret');
  });
});
