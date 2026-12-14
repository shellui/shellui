/**
 * Sign-out drops the local session first, then revokes it in the background.
 * A session stored after `beginSignOut` bumps the epoch so the page ignores
 * that revoke's result. The request itself keeps running: the host has already
 * cleared its cookie, and cancelling it would leave the old refresh token valid.
 */

export const SIGN_OUT_TIMEOUT_MS = 15_000;

let epoch = 0;
let active: AbortController | null = null;
let navigationBlocked = false;
const inflight = new Set<AbortController>();

export function currentAuthEpoch(): number {
  return epoch;
}

/** True when no newer session has been stored since `epochAtStart`. */
export function authEpochStill(epochAtStart: number): boolean {
  return epoch === epochAtStart;
}

/**
 * Run `apply` only when this sign-out is still the latest epoch.
 * Returns false when a newer session is stored, and does not call `apply`.
 */
export function applyIfSignOutCurrent(epochAtSignOut: number, apply: () => void): boolean {
  if (!authEpochStill(epochAtSignOut)) return false;
  apply();
  return true;
}

export function currentSignOutSignal(): AbortSignal | undefined {
  return active?.signal;
}

function trackSignOut(controller: AbortController): () => void {
  inflight.add(controller);
  const timer = setTimeout(() => controller.abort(), SIGN_OUT_TIMEOUT_MS);
  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    inflight.delete(controller);
    if (active === controller) active = null;
  };
  controller.signal.addEventListener('abort', finish, { once: true });
  return finish;
}

/**
 * Abort signal for a revoke that is not the page sign-out.
 * Same 15s bound as `beginSignOut`, without replacing that sign-out's signal.
 * `cancel` clears the timer without aborting, for when the revoke has settled.
 */
export function createSignOutTimeoutSignal(): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  return { signal: controller.signal, cancel: trackSignOut(controller) };
}

/** Mark this sign-out as the current epoch and arm a timeout for its revoke. */
export function beginSignOut(): number {
  navigationBlocked = false;
  epoch += 1;
  const controller = new AbortController();
  active = controller;
  trackSignOut(controller);
  return epoch;
}

/**
 * A new session is stored. Later page updates from the sign-out are ignored.
 * The revoke request is left running.
 */
export function commitSessionEpoch(): number {
  epoch += 1;
  navigationBlocked = true;
  return epoch;
}

/** Sign-in started. Keep the revoke request, but do not leave the page. */
export function blockSignOutNavigation(): void {
  navigationBlocked = true;
}

export function signOutMayNavigate(epochAtSignOut: number): boolean {
  return authEpochStill(epochAtSignOut) && !navigationBlocked;
}

/**
 * `POST` logout with `keepalive` so the request can finish after `logout_url`
 * navigation. `Authorization` is required, so `sendBeacon` is not used.
 * The signal aborts on the sign-out timeout only.
 */
export async function signOutFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<void> {
  // Callers pass the signal captured at `beginSignOut`. Reading `active` here
  // would pick up a later sign-out's timer if this fetch has not started yet.
  const signal = init.signal;
  const response = await fetch(input, {
    ...init,
    keepalive: true,
    ...(signal ? { signal } : {}),
  });
  if (!response.ok && response.status !== 401 && response.status !== 404) {
    throw new Error(`Sign-out request failed (HTTP ${response.status}).`);
  }
}

export function resetSignOutStateForTests(): void {
  for (const controller of inflight) controller.abort();
  inflight.clear();
  active = null;
  navigationBlocked = false;
  epoch = 0;
}
