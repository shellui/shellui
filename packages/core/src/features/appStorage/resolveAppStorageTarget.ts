import { isValidAppId } from '@shellui/sdk';
import type { FrameRegistryLike } from '../security/trustedFrames';
import { resolveOneHopEmbeddedFrame } from '../auth/appBackend/appTokens';
import {
  frameMatchesInstalledApp,
  getInstalledAppRecords,
} from '../marketplace/installedAppRegistry';
import { appUrlSpecificity } from '../auth/appBackend/identity';

export type AppStorageTargetError =
  'not_allowed' | 'not_marketplace' | 'missing_capability' | 'no_app_id';

export type AppStorageTarget =
  { ok: true; appId: string; appName: string } | { ok: false; error: AppStorageTargetError };

const refuse = (error: AppStorageTargetError): AppStorageTarget => ({ ok: false, error });

/**
 * Which installed Marketplace app a frame is, from the shell's own records.
 * Reuses the app-token 1-hop `event.source` and origin match. Config frames and
 * nested frames are refused. The child never supplies `app_id`.
 */
export function resolveAppStorageTarget(input: {
  from: readonly string[] | undefined;
  eventOrigin: string;
  frameRegistry: FrameRegistryLike;
}): AppStorageTarget {
  const frame = resolveOneHopEmbeddedFrame(input);
  if (!frame) return refuse('not_allowed');

  const onOrigin = getInstalledAppRecords().filter(
    (app) => app.thirdParty && app.origin === frame.origin,
  );
  if (onOrigin.length === 0) return refuse('not_marketplace');

  const record = onOrigin
    .filter((app) => frameMatchesInstalledApp(frame.frameSrc, app.url))
    .sort((a, b) => appUrlSpecificity(b.url) - appUrlSpecificity(a.url))[0];
  if (!record) return refuse('not_marketplace');
  if (!record.capabilities.includes('app-storage')) return refuse('missing_capability');
  if (!record.appId || !isValidAppId(record.appId)) return refuse('no_app_id');
  if (onOrigin.some((app) => app.appId !== record.appId)) return refuse('not_allowed');
  return { ok: true, appId: record.appId, appName: record.name };
}
