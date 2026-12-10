import { isValidAppId, type AppTokenErrorCode } from '@shellui/sdk';
import type { ShellUIConfig } from '../../config/types';
import {
  getInstalledAppRecords,
  frameMatchesInstalledApp,
} from '../../marketplace/installedAppRegistry';
import {
  appUrlSpecificity,
  resolveFrameAppBackend,
  resolveFrameNavigationItem,
  type FrameAppBackend,
} from './identity';

export type AppTokenTarget =
  { ok: true; appId: string; backend: FrameAppBackend } | { ok: false; error: AppTokenErrorCode };

const refuse = (error: AppTokenErrorCode): AppTokenTarget => ({ ok: false, error });

/**
 * Does this top-level frame hold an app token grant, and for which app id? An installed
 * third-party origin is decided by its records alone: the most specific one must hold
 * `app-token` and an `appId`, and every record on the origin must agree on that id. Any other
 * frame uses the `appId` of its most specific config navigation item.
 */
export function resolveAppTokenGrant(
  frameSrc: string,
  origin: string,
  config: ShellUIConfig | undefined,
): AppTokenTarget {
  const onOrigin = getInstalledAppRecords().filter(
    (app) => app.thirdParty && app.origin === origin,
  );
  if (onOrigin.length > 0) {
    const record = onOrigin
      .filter((app) => frameMatchesInstalledApp(frameSrc, app.url))
      .sort((a, b) => appUrlSpecificity(b.url) - appUrlSpecificity(a.url))[0];
    if (!record || !record.capabilities.includes('app-token')) return refuse('not_allowed');
    if (!record.appId || !isValidAppId(record.appId)) return refuse('no_app_id');
    if (onOrigin.some((app) => app.appId !== record.appId)) return refuse('not_allowed');
    return { ok: true, appId: record.appId, backend: { kind: 'shell' } };
  }

  const item = resolveFrameNavigationItem(frameSrc, config);
  if (!item?.appId || !isValidAppId(item.appId)) return refuse('no_app_id');
  return { ok: true, appId: item.appId, backend: resolveFrameAppBackend(frameSrc, config) };
}
