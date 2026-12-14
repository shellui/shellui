/**
 * Sign-out drops the local session first, then revokes it in the background.
 * A session stored after `beginSignOut` bumps the epoch. The in-flight revoke
 * must not clear that session, and `logout_url` navigation is skipped.
 */

export const SIGN_OUT_TIMEOUT_MS = 15_000;

let epoch = 0;
let active: AbortController | null = null;
let timeoutId: ReturnType<typeof setTimeout> | null = null;
let navigationBlocked = false;
let removeNavigationGuard: (() => void) | null = null;

export function currentAuthEpoch(): number {
  return epoch;
}

/** True when no newer session has been stored since `epochAtStart`. */
export function authEpochStill(epochAtStart: number): boolean {
  return epoch === epochAtStart;
}

export function currentSignOutSignal(): AbortSignal | undefined {
  return active?.signal;
}

function clearSignOutTimer(): void {
  if (timeoutId !== null) {
    clearTimeout(timeoutId);
    timeoutId = null;
  }
}

function removeGuard(): void {
  removeNavigationGuard?.();
  removeNavigationGuard = null;
}

/**
 * A click or Enter after sign-out means the person is moving on (usually to
 * sign in). Do not follow `logout_url` over that.
 */
function armNavigationGuard(): void {
  const doc = globalThis.document;
  if (!doc?.addEventListener) return;

  let detach = () => {};
  const stop = () => {
    navigationBlocked = true;
    detach();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') stop();
  };
  const armId = setTimeout(() => {
    if (navigationBlocked) return;
    doc.addEventListener('click', stop, true);
    doc.addEventListener('keydown', onKey, true);
    detach = () => {
      doc.removeEventListener('click', stop, true);
      doc.removeEventListener('keydown', onKey, true);
    };
    removeNavigationGuard = detach;
  }, 0);
  removeNavigationGuard = () => {
    clearTimeout(armId);
    detach();
  };
}

/** Mark this sign-out as the current epoch and arm its abort signal. */
export function beginSignOut(): number {
  active?.abort();
  clearSignOutTimer();
  removeGuard();
  navigationBlocked = false;
  epoch += 1;
  const controller = new AbortController();
  active = controller;
  timeoutId = setTimeout(() => {
    if (active !== controller) return;
    controller.abort();
    if (active === controller) active = null;
    removeGuard();
  }, SIGN_OUT_TIMEOUT_MS);
  controller.signal.addEventListener(
    'abort',
    () => {
      if (active === controller) clearSignOutTimer();
    },
    { once: true },
  );
  armNavigationGuard();
  return epoch;
}

/**
 * A new session is stored. The sign-out that started earlier must not apply
 * its response, including a host `Set-Cookie` that would clear this session.
 */
export function commitSessionEpoch(): number {
  epoch += 1;
  const controller = active;
  active = null;
  clearSignOutTimer();
  navigationBlocked = true;
  removeGuard();
  controller?.abort();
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
 * The signal aborts on timeout or when a newer session is stored.
 */
export async function signOutFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<void> {
  const signal = init.signal ?? active?.signal;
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
  const controller = active;
  active = null;
  clearSignOutTimer();
  removeGuard();
  navigationBlocked = false;
  epoch = 0;
  controller?.abort();
}
