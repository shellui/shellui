import { useEffect, useRef } from 'react';
import { APP_TOKEN_REQUEST, APP_TOKEN_RESPONSE, shellui, type ShellUIMessage } from '@shellui/sdk';
import { useConfig } from '../../config/useConfig';
import { useAuth } from '../hooks/useAuth';
import { decodeJwtPayload } from '../utils/decodeJwtPayload';
import { answerAppTokenRequest, clearAppTokenCache } from './appTokens';

function subjectOf(token: string | null): string {
  if (!token) return '';
  const claims = decodeJwtPayload(token) ?? {};
  return `${claims.sub ?? claims.user_id ?? ''}\n${claims.company_id ?? ''}\n${claims.sid ?? ''}`;
}

/**
 * Answers `SHELLUI_APP_TOKEN_REQUEST` from embedded apps with a token made for that app
 * (`aud: app:<app id>`). The reply goes to the asking frame only. Root shell only.
 */
export const AppTokenBridge = () => {
  const { config } = useConfig();
  const { session } = useAuth();
  const shellToken = session?.accessToken ?? null;
  const subject = subjectOf(shellToken);
  const lastSubject = useRef(subject);

  // Sign-out, another person, company or session: no earlier app token is reused.
  useEffect(() => {
    if (lastSubject.current !== subject || !subject) clearAppTokenCache();
    lastSubject.current = subject;
  }, [subject]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent !== window) return;
    const listener = (message: ShellUIMessage, event: MessageEvent) => {
      const payload = message.payload as { id?: unknown } | undefined;
      const id = typeof payload?.id === 'string' ? payload.id.slice(0, 64) : '';
      const from = (message.from ?? []).filter(Boolean);
      if (!id || from.length === 0) return;
      void answerAppTokenRequest({
        from,
        eventOrigin: event.origin,
        frameRegistry: shellui.frameRegistry,
        config,
        shellToken,
      }).then((answer) => {
        shellui.sendMessage({ type: APP_TOKEN_RESPONSE, payload: { id, ...answer }, to: from });
      });
    };
    return shellui.addMessageListener(APP_TOKEN_REQUEST, listener);
  }, [config, shellToken]);

  return null;
};
