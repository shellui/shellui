import type { AppStorageRequestPayload, AppStorageResponsePayload } from '@shellui/sdk';
import { AppStorageHttpError, executeAppStorageOp } from './api';
import { resolveAppStorageTarget } from './resolveAppStorageTarget';
import type { FrameRegistryLike } from '../security/trustedFrames';

const HOST_ERROR_STATUS: Record<string, number> = {
  not_allowed: 403,
  not_marketplace: 403,
  missing_capability: 403,
  no_app_id: 403,
  not_authenticated: 401,
  storage_unconfigured: 503,
  invalid_request: 400,
};

const HOST_ERROR_MESSAGE: Record<string, string> = {
  not_allowed: 'App storage is not allowed for this frame',
  not_marketplace: 'App storage is only available to installed Marketplace apps',
  missing_capability: 'App is missing the app-storage capability',
  no_app_id: 'Installed app has no app id',
  not_authenticated: 'Not authenticated',
  storage_unconfigured: 'Storage is not configured',
  invalid_request: 'Invalid app storage request',
};

export async function handleAppStorageRequest(input: {
  storageUrl: string | null;
  accessToken: string | null;
  from: readonly string[] | undefined;
  eventOrigin: string;
  frameRegistry: FrameRegistryLike;
  payload: AppStorageRequestPayload;
  fetchImpl?: typeof fetch;
}): Promise<AppStorageResponsePayload> {
  const id = typeof input.payload?.id === 'string' ? input.payload.id : '';
  if (!id || !input.payload?.op) {
    return {
      id,
      error: { message: HOST_ERROR_MESSAGE.invalid_request, status: 400, code: 'invalid_request' },
    };
  }

  const target = resolveAppStorageTarget({
    from: input.from,
    eventOrigin: input.eventOrigin,
    frameRegistry: input.frameRegistry,
  });
  if (!target.ok) {
    return {
      id,
      error: {
        message: HOST_ERROR_MESSAGE[target.error],
        status: HOST_ERROR_STATUS[target.error],
        code: target.error,
      },
    };
  }

  if (!input.storageUrl) {
    return {
      id,
      error: {
        message: HOST_ERROR_MESSAGE.storage_unconfigured,
        status: 503,
        code: 'storage_unconfigured',
      },
    };
  }
  if (!input.accessToken) {
    return {
      id,
      error: {
        message: HOST_ERROR_MESSAGE.not_authenticated,
        status: 401,
        code: 'not_authenticated',
      },
    };
  }

  try {
    const data = await executeAppStorageOp({
      storageUrl: input.storageUrl,
      accessToken: input.accessToken,
      appId: target.appId,
      appName: target.appName,
      payload: input.payload,
      fetchImpl: input.fetchImpl,
    });
    return { id, data };
  } catch (err) {
    if (err instanceof AppStorageHttpError) {
      return { id, error: { message: err.message, status: err.status, code: err.code } };
    }
    return {
      id,
      error: { message: err instanceof Error ? err.message : 'Request failed', status: 500 },
    };
  }
}
