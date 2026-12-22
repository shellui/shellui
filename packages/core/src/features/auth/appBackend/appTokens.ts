import { APP_AUDIENCE_PREFIX, type AppTokenErrorCode } from '@shellui/sdk';
import type { ShellUIConfig } from '../../config/types';
import { resolveRegisteredFrameSrc, type FrameRegistryLike } from '../../security/trustedFrames';
import { decodeJwtPayload } from '../utils/decodeJwtPayload';
import { ensureAppBackendSession } from './appBackendSessions';
import { normalizeBackendUrl } from './identity';

import { resolveAppTokenGrant, type AppTokenTarget } from './appTokenGrant';

/** A cached app token is minted again this many seconds before it expires. */
export const APP_TOKEN_REUSE_MARGIN_SECONDS = 60;
const MINT_TIMEOUT_MS = 10_000;

export type { AppTokenTarget };
const refuse = (error: AppTokenErrorCode): AppTokenTarget => ({ ok: false, error });

/**
 * Which app a frame is, from the shell's own records. Nothing in the message is trusted.
 *
 * - Only a frame the shell embeds itself may ask. A nested frame is refused.
 * - The message must come from the origin the shell loaded in that frame.
 * - On an origin that hosts an installed third-party app, only the installed record counts:
 *   it must hold `app-token` and an `appId`, and every record on that origin must agree on
 *   the app id, because the origin is what separates apps in the browser.
 * - Any other frame uses `appId` of its most specific config navigation item.
 */
export function resolveAppTokenTarget(input: {
  from: readonly string[] | undefined;
  eventOrigin: string;
  frameRegistry: FrameRegistryLike;
  config?: ShellUIConfig;
}): AppTokenTarget {
  const frame = resolveOneHopEmbeddedFrame(input);
  if (!frame) return refuse('not_allowed');
  return resolveAppTokenGrant(frame.frameSrc, frame.origin, input.config);
}

/**
 * A top-level registered frame whose message origin matches the URL the shell loaded.
 * Nested frames, unknown senders, and a mismatched origin are refused.
 */
export function resolveOneHopEmbeddedFrame(input: {
  from: readonly string[] | undefined;
  eventOrigin: string;
  frameRegistry: FrameRegistryLike;
}): { frameSrc: string; origin: string } | null {
  const chain = (input.from ?? []).filter(Boolean);
  if (chain.length !== 1) return null;
  const frameSrc = resolveRegisteredFrameSrc(chain, input.frameRegistry);
  if (!frameSrc) return null;
  let origin: string;
  try {
    origin = new URL(frameSrc, globalThis.window?.location?.href).origin;
  } catch {
    return null;
  }
  if (origin === 'null' || input.eventOrigin !== origin) return null;
  return { frameSrc, origin };
}

type MintedToken = { token: string; expiresAt: number; audience: string };

const cache = new Map<string, MintedToken>();
const inFlight = new Map<string, Promise<MintedToken | null>>();
// Bumped by clearAppTokenCache, so a mint that started before a sign-out is not cached.
let generation = 0;

/** Drop every app token. Called on sign-out and when the person or company changes. */
export function clearAppTokenCache(): void {
  cache.clear();
  inFlight.clear();
  generation += 1;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

function cacheKey(serverUrl: string, appId: string, sessionToken: string): string {
  const claims = decodeJwtPayload(sessionToken) ?? {};
  const user = claims.sub ?? claims.user_id ?? '';
  // The session id is part of the key: a new sign-in never reuses an earlier session's token.
  return [serverUrl, appId, `${user}`, `${claims.company_id ?? ''}`, `${claims.sid ?? ''}`].join(
    '\n',
  );
}

async function mint(
  serverUrl: string,
  sessionToken: string,
  appId: string,
  fetchImpl: typeof fetch,
): Promise<MintedToken | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MINT_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${serverUrl}/api/v1/app-token`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ app_id: appId }),
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Record<string, unknown>;
    const audience = `${APP_AUDIENCE_PREFIX}${appId}`;
    if (
      typeof body.access_token !== 'string' ||
      !body.access_token ||
      typeof body.expires_at !== 'number' ||
      body.audience !== audience
    ) {
      return null;
    }
    return { token: body.access_token, expiresAt: body.expires_at, audience };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** An app token from cache, or a new one from `{serverUrl}/api/v1/app-token`. Memory only. */
export function getAppToken(input: {
  serverUrl: string;
  sessionToken: string;
  appId: string;
  fetchImpl?: typeof fetch;
}): Promise<MintedToken | null> {
  const key = cacheKey(input.serverUrl, input.appId, input.sessionToken);
  const hit = cache.get(key);
  if (hit && hit.expiresAt - nowSeconds() > APP_TOKEN_REUSE_MARGIN_SECONDS) {
    return Promise.resolve(hit);
  }
  cache.delete(key);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const at = generation;
  const run = mint(input.serverUrl, input.sessionToken, input.appId, input.fetchImpl ?? fetch)
    .then((minted) => {
      if (minted && at === generation) cache.set(key, minted);
      return at === generation ? minted : null;
    })
    .finally(() => {
      if (inFlight.get(key) === run) inFlight.delete(key);
    });
  inFlight.set(key, run);
  return run;
}

/** The reply body without the request id. */
export type AppTokenAnswer = MintedToken | { error: AppTokenErrorCode };

/** Answer one `SHELLUI_APP_TOKEN_REQUEST`, without the request id. */
export async function answerAppTokenRequest(input: {
  from: readonly string[] | undefined;
  eventOrigin: string;
  frameRegistry: FrameRegistryLike;
  config?: ShellUIConfig;
  shellToken: string | null;
  fetchImpl?: typeof fetch;
  ensureSession?: typeof ensureAppBackendSession;
}): Promise<AppTokenAnswer> {
  const target = resolveAppTokenTarget(input);
  if (!target.ok) return { error: target.error };

  let serverUrl: string | null = null;
  let sessionToken: string | null = null;
  if (target.backend.kind === 'shell') {
    const type = input.config?.backend?.type ?? 'shellui';
    if (type !== 'shellui') return { error: 'not_allowed' };
    serverUrl = normalizeBackendUrl(input.config?.backend?.url);
    sessionToken = input.shellToken;
  } else if (target.backend.kind === 'foreign' && target.backend.identity.type === 'shellui') {
    serverUrl = target.backend.identity.url;
    const ensure = input.ensureSession ?? ensureAppBackendSession;
    sessionToken = await ensure(target.backend.identity, { allowSilent: true });
  } else {
    return { error: 'not_allowed' };
  }
  if (!serverUrl || !sessionToken) return { error: 'not_allowed' };

  const minted = await getAppToken({
    serverUrl,
    sessionToken,
    appId: target.appId,
    fetchImpl: input.fetchImpl,
  });
  if (!minted) return { error: 'mint_failed' };
  return minted;
}
