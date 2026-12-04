/**
 * Vite plugin for the local Sentry tunnel.
 *
 * The dev server accepts POST /api/sentry-tunnel and forwards the envelope.
 * The target host is only *.ingest.sentry.io, or the host of the DSN already
 * in config (SENTRY_DSN / sentry.dsn). A DSN in the body cannot replace a
 * configured DSN. Redirects are not followed. The same allowlist applies when
 * `shellui start --host` listens beyond localhost.
 */

/** Reject a tunnel body larger than this. 1 MB. */
export const SENTRY_TUNNEL_MAX_BODY_BYTES = 1024 * 1024;

const INGEST_SUFFIX = '.ingest.sentry.io';

/**
 * @param {string} hostname
 * @returns {boolean}
 */
function isSentryIngestHost(hostname) {
  if (typeof hostname !== 'string') return false;
  const host = hostname.toLowerCase();
  if (!host.endsWith(INGEST_SUFFIX)) return false;
  const label = host.slice(0, -INGEST_SUFFIX.length);
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(
    label,
  );
}

/**
 * @param {string} dsn
 * @returns {{ host: string, projectId: string, origin: string } | null}
 */
function parseSentryDsn(dsn) {
  if (typeof dsn !== 'string' || !dsn || dsn.length > 2000) return null;
  let url;
  try {
    url = new URL(dsn);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !url.username || url.password) return null;
  if (url.hostname.endsWith('.')) return null;
  const projectId = url.pathname.replace(/^\/+|\/+$/g, '');
  if (!/^[0-9]{1,20}$/.test(projectId)) return null;
  const origin = url.port ? `https://${url.hostname}:${url.port}` : `https://${url.hostname}`;
  return { host: url.hostname, projectId, origin };
}

/**
 * Where this envelope may be sent. A configured DSN wins over the body.
 * @param {{ bodyDsn?: string, configuredDsn?: string }} input
 * @returns {{ url: string } | null}
 */
function resolveSentryTunnelTarget(input) {
  const configured =
    typeof input.configuredDsn === 'string' && input.configuredDsn
      ? parseSentryDsn(input.configuredDsn)
      : null;
  if (typeof input.configuredDsn === 'string' && input.configuredDsn) {
    if (!configured) return null;
    return { url: `${configured.origin}/api/${configured.projectId}/envelope/` };
  }
  const parsed = parseSentryDsn(input.bodyDsn ?? '');
  if (!parsed || parsed.origin !== `https://${parsed.host}`) return null;
  if (!isSentryIngestHost(parsed.host)) return null;
  return { url: `${parsed.origin}/api/${parsed.projectId}/envelope/` };
}

/**
 * @param {import('http').IncomingMessage} req
 * @returns {Promise<Buffer | { tooLarge: true }>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers?.['content-length']);
    if (Number.isFinite(declared) && declared > SENTRY_TUNNEL_MAX_BODY_BYTES) {
      resolve({ tooLarge: true });
      req.resume?.();
      return;
    }
    const chunks = [];
    let received = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      received += chunk.length;
      if (received > SENTRY_TUNNEL_MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(tooLarge ? { tooLarge: true } : Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

/**
 * @param {Buffer} body
 * @returns {string}
 */
function envelopeDsn(body) {
  const first = body.toString('utf8').split('\n', 1)[0];
  if (!first) return '';
  try {
    const header = JSON.parse(first);
    return typeof header.dsn === 'string' ? header.dsn : '';
  } catch {
    return '';
  }
}

/**
 * @param {import('http').ServerResponse} res
 * @param {number} status
 * @param {string} message
 */
function finish(res, status, message) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.end(message);
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {{ dsn?: string, fetchImpl?: typeof fetch }} [options]
 */
export async function handleSentryTunnel(req, res, options = {}) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Allow', 'POST');
    res.end('Method Not Allowed');
    return;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const body = await readBody(req);
    if (!Buffer.isBuffer(body)) {
      finish(res, 413, 'Payload Too Large');
      return;
    }
    if (body.length === 0) {
      finish(res, 400, 'Invalid Sentry envelope: empty body');
      return;
    }

    const target = resolveSentryTunnelTarget({
      bodyDsn: envelopeDsn(body),
      configuredDsn: options.dsn,
    });
    if (!target) {
      finish(res, 400, 'Invalid DSN format');
      return;
    }

    const fetchResponse = await fetchImpl(target.url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'User-Agent': 'sentry-tunnel/1.0',
      },
      body,
    });

    if (
      fetchResponse.status === 0 ||
      fetchResponse.type === 'opaqueredirect' ||
      (fetchResponse.status >= 300 && fetchResponse.status < 400)
    ) {
      finish(res, 502, 'Bad Gateway');
      return;
    }

    res.statusCode = fetchResponse.status;
    fetchResponse.headers.forEach((value, key) => {
      const lowerKey = key.toLowerCase();
      if (
        ![
          'content-encoding',
          'transfer-encoding',
          'connection',
          'keep-alive',
          'location',
          'set-cookie',
          'set-cookie2',
        ].includes(lowerKey)
      ) {
        res.setHeader(key, value);
      }
    });
    const responseBody = await fetchResponse.arrayBuffer();
    res.end(Buffer.from(responseBody));
  } catch (error) {
    console.error('Error in Sentry tunnel:', error);
    finish(res, 502, 'Bad Gateway: Failed to proxy to Sentry');
  }
}

/**
 * @param {{ dsn?: string }} [options]
 */
export function sentryTunnelPlugin(options = {}) {
  return {
    name: 'sentry-tunnel',
    configureServer(server) {
      server.middlewares.use('/api/sentry-tunnel', (req, res) => {
        void handleSentryTunnel(req, res, options);
      });
    },
  };
}
