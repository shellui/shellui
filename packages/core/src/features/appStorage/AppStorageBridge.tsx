import { useEffect, useRef } from 'react';
import {
  APP_STORAGE_CLEARED,
  APP_STORAGE_REQUEST,
  APP_STORAGE_RESPONSE,
  shellui,
  type AppStorageRequestPayload,
  type ShellUIMessage,
} from '@shellui/sdk';
import { useAuth } from '../auth/hooks/useAuth';
import { decodeJwtPayload } from '../auth/utils/decodeJwtPayload';
import { useConfig } from '../config/useConfig';
import { getStorageBaseUrl } from '../storage/quota';
import { handleAppStorageRequest } from './handleRequest';

function subjectOf(token: string | null): string {
  if (!token) return '';
  const claims = decodeJwtPayload(token) ?? {};
  return `${claims.sub ?? claims.user_id ?? ''}\n${claims.company_id ?? ''}\n${claims.sid ?? ''}`;
}

export function broadcastAppStorageCleared(): void {
  shellui.sendMessage({ type: APP_STORAGE_CLEARED, payload: {}, to: ['*'] });
}

/**
 * Root-window bridge for `shellui.appStorage`. The child never sends `app_id` or
 * `user_id`. The installed Marketplace record supplies the app slug, and
 * storage-service maps `me` from the JWT. Root shell only.
 */
export const AppStorageBridge = () => {
  const { config } = useConfig();
  const { session } = useAuth();
  const storageUrl = getStorageBaseUrl(config);
  const accessToken = session?.accessToken ?? null;
  const subject = subjectOf(accessToken);
  const lastSubject = useRef(subject);

  useEffect(() => {
    if (lastSubject.current !== subject) {
      broadcastAppStorageCleared();
    }
    lastSubject.current = subject;
  }, [subject]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window) return;

    const listener = (message: ShellUIMessage, event: MessageEvent) => {
      const payload = message.payload as AppStorageRequestPayload | undefined;
      if (!payload?.id || !payload.op) return;
      const from = (message.from ?? []).filter(Boolean);
      void handleAppStorageRequest({
        storageUrl,
        accessToken,
        from,
        eventOrigin: event.origin,
        frameRegistry: shellui.frameRegistry,
        payload,
      }).then((response) => {
        shellui.sendMessage({
          type: APP_STORAGE_RESPONSE,
          payload: response,
          to: from.length ? from : undefined,
        });
      });
    };

    return shellui.addMessageListener(APP_STORAGE_REQUEST, listener);
  }, [storageUrl, accessToken]);

  return null;
};
