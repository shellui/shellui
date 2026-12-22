import { generateUuid } from '../utils/uuid.js';
import { postShellMessage } from '../utils/postShellMessage.js';
import type { ShellUIMessage } from '../types.js';
import {
  APP_STORAGE_REQUEST,
  APP_STORAGE_REQUEST_TIMEOUT_MS,
  APP_STORAGE_RESPONSE,
  AppStorageError,
  type AppStorageRequestInput,
  type AppStorageResponsePayload,
} from './types.js';

export type AppStorageTransport = {
  request: <T>(payload: AppStorageRequestInput) => Promise<T>;
};

type AppStorageMessageSdk = {
  addMessageListener: (
    messageType: string,
    listener: (messageData: ShellUIMessage, originalEvent: MessageEvent) => void,
  ) => () => void;
};

export function createAppStorageTransport(
  sdk: AppStorageMessageSdk,
  timeoutMs = APP_STORAGE_REQUEST_TIMEOUT_MS,
): AppStorageTransport {
  return {
    request: <T>(payload: AppStorageRequestInput): Promise<T> => {
      if (typeof window === 'undefined') {
        return Promise.reject(new AppStorageError('Window is undefined', 0));
      }

      const id = generateUuid();
      return new Promise((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          cleanup();
          reject(new AppStorageError('App storage request timed out', 408));
        }, timeoutMs);

        const cleanup = sdk.addMessageListener(APP_STORAGE_RESPONSE, (message, event) => {
          if (event?.source && event.source !== window.parent) return;
          const response = message.payload as AppStorageResponsePayload | undefined;
          if (!response || response.id !== id) return;
          window.clearTimeout(timeoutId);
          cleanup();
          if (response.error) {
            reject(
              new AppStorageError(
                response.error.message,
                response.error.status,
                response.error.code,
              ),
            );
            return;
          }
          resolve(response.data as T);
        });

        postShellMessage({
          type: APP_STORAGE_REQUEST,
          payload: { id, ...payload },
        });
      });
    },
  };
}
