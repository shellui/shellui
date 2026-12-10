/**
 * App tokens: short-lived identity tokens made for one app (`aud: app:<app id>`).
 * The shell decides which app a frame is and mints the token. The app never chooses its id.
 */

import type { ShellUIMessage } from '../types.js';
import { generateUuid } from '../utils/uuid.js';
import { postShellMessage } from '../utils/postShellMessage.js';
import { readJwtExp } from '../utils/embeddedSession.js';

export const APP_TOKEN_REQUEST = 'SHELLUI_APP_TOKEN_REQUEST';
export const APP_TOKEN_RESPONSE = 'SHELLUI_APP_TOKEN';

/** An older shell never answers. The SDK gives up after this. */
export const APP_TOKEN_TIMEOUT_MS = 3000;
/** A token is handed out only while it stays valid for at least this long. */
export const APP_TOKEN_MIN_VALIDITY_SECONDS = 30;

/** Audience prefix of every app token. */
export const APP_AUDIENCE_PREFIX = 'app:';

/** Catalog slug format. Lowercase only, at most 80 characters, one optional publisher prefix. */
export const APP_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
export const APP_ID_MAX_LENGTH = 80;

export function isValidAppId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= APP_ID_MAX_LENGTH && APP_ID_PATTERN.test(value)
  );
}

export type AppTokenErrorCode = 'no_app_id' | 'not_allowed' | 'mint_failed';

export interface AppTokenRequestPayload {
  id: string;
}

export type AppTokenResponsePayload =
  | { id: string; token: string; expiresAt: number; audience: string }
  | { id: string; error: AppTokenErrorCode };

export interface GetAccessTokenOptions {
  /**
   * `app` (default): the token made for this app. `shell`: the shell session token, only for
   * frames that already receive it in settings.
   */
  audience?: 'app' | 'shell';
}

type AppTokenSdk = {
  addMessageListener: (
    messageType: string,
    listener: (messageData: ShellUIMessage, originalEvent: MessageEvent) => void,
  ) => () => void;
  /** The shell token from settings, when this frame receives one. */
  shellAccessToken: () => string | null | undefined;
};

type CachedToken = { token: string; expiresAt: number };

const nowSeconds = () => Math.floor(Date.now() / 1000);

function validFor(expiresAt: number, now: number): boolean {
  return expiresAt - now >= APP_TOKEN_MIN_VALIDITY_SECONDS;
}

export function createAppTokenClient(sdk: AppTokenSdk, timeoutMs = APP_TOKEN_TIMEOUT_MS) {
  let cached: CachedToken | null = null;
  let inFlight: Promise<string | null> | null = null;
  // Bumped by clear(), so an answer to a request sent before a sign-out is dropped.
  let generation = 0;

  const request = (): Promise<string | null> => {
    const id = generateUuid();
    const asked = generation;
    return new Promise((resolve) => {
      const timeoutId = window.setTimeout(() => {
        cleanup();
        resolve(null);
      }, timeoutMs);
      const cleanup = sdk.addMessageListener(APP_TOKEN_RESPONSE, (message, event) => {
        // Only the parent shell answers. A sibling or child window is ignored.
        if (event?.source !== window.parent) return;
        const payload = message.payload as Partial<Record<string, unknown>> | undefined;
        if (!payload || payload.id !== id) return;
        window.clearTimeout(timeoutId);
        cleanup();
        const { token, expiresAt } = payload;
        if (
          asked !== generation ||
          typeof token !== 'string' ||
          !token ||
          typeof expiresAt !== 'number' ||
          !validFor(expiresAt, nowSeconds())
        ) {
          resolve(null);
          return;
        }
        cached = { token, expiresAt };
        resolve(token);
      });
      postShellMessage({ type: APP_TOKEN_REQUEST, payload: { id } });
    });
  };

  return {
    getAccessToken(options?: GetAccessTokenOptions): Promise<string | null> {
      if (options?.audience === 'shell') {
        const token = sdk.shellAccessToken() ?? null;
        if (!token) return Promise.resolve(null);
        const exp = readJwtExp(token);
        return Promise.resolve(exp !== null && !validFor(exp, nowSeconds()) ? null : token);
      }
      if (typeof window === 'undefined' || window.parent === window) {
        return Promise.resolve(null);
      }
      if (cached && validFor(cached.expiresAt, nowSeconds())) {
        return Promise.resolve(cached.token);
      }
      cached = null;
      if (!inFlight) {
        const run = request().finally(() => {
          if (inFlight === run) inFlight = null;
        });
        inFlight = run;
      }
      return inFlight;
    },
    /** Forget the cached token, on sign-out or when the person changes. */
    clear(): void {
      cached = null;
      inFlight = null;
      generation += 1;
    },
  };
}

export type AppTokenClient = ReturnType<typeof createAppTokenClient>;
