/**
 * Origin allowlist and trusted-frame checks for Shellui postMessage traffic.
 */

import {
  explainCapabilityDenial,
  explainMarketplaceRequestDenial,
} from '../marketplace/capabilities.js';
import type { FrameRegistry } from './frameRegistry.js';
import { isConcreteOrigin, shouldApplySettingsFromParent } from './parentSettingsMessage.js';

/** Payloads that can carry shell settings and an access token. */
const SETTINGS_MESSAGE_TYPES = new Set(['SHELLUI_SETTINGS', 'SHELLUI_SETTINGS_UPDATED']);

export type MessageSourceKind = 'same-window' | 'parent' | 'registered-frame' | 'untrusted';

/**
 * Companion → shell messages that must come from a registered iframe or same-window
 * (Settings → Develop). Parent-only sources are rejected for these types.
 */
export const PRIVILEGED_COMPANION_MESSAGE_TYPES = new Set([
  'SHELLUI_LOGIN',
  'SHELLUI_LOGOUT',
  'SHELLUI_DELETE_ACCOUNT_REQUEST',
  'SHELLUI_UPDATE_PROFILE_REQUEST',
  'SHELLUI_OPEN_MODAL',
  'SHELLUI_CLOSE_MODAL',
  'SHELLUI_OPEN_DRAWER',
  'SHELLUI_CLOSE_DRAWER',
  'SHELLUI_TOAST',
  'SHELLUI_TOAST_UPDATE',
  'SHELLUI_DIALOG',
  'SHELLUI_DIALOG_UPDATE',
  'SHELLUI_ACTIONS_SET',
  'SHELLUI_ACTIONS_CLEAR',
  'SHELLUI_NAVIGATE',
  'SHELLUI_URL_CHANGED',
  'SHELLUI_INITIALIZED',
  'SHELLUI_CONTENT_SCROLL',
  'SHELLUI_OVERLAY_SIZE',
  'SHELLUI_STORAGE_REQUEST',
  'SHELLUI_SELECT_STORAGE',
  'SHELLUI_SETTINGS_REQUESTED',
  'SHELLUI_AI_REQUEST',
  'SHELLUI_APP_STORAGE_REQUEST',
]);

/** Origins the host passed as `allowedMessageOrigins`, used when the browser cannot name the parent. */
let parentOriginHints: string[] = [];

export function setParentTargetOriginHints(origins: readonly string[]): void {
  parentOriginHints = origins.filter((origin) => origin && origin !== '*');
}

export function clearParentTargetOriginHints(): void {
  parentOriginHints = [];
}

function hintedParentOrigin(selfOrigin: string): string | null {
  const hints = parentOriginHints.filter((origin) => origin !== selfOrigin && origin !== 'null');
  if (hints.length === 1) return hints[0];
  return null;
}

const originFromUrl = (value: string | undefined | null): string | null => {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
};

/** Collect unique origins from absolute http(s) URLs (nav apps, storage, admin, etc.). */
export function collectOriginsFromUrls(...urls: (string | undefined | null)[]): string[] {
  const origins = new Set<string>();
  for (const url of urls) {
    const origin = originFromUrl(url);
    if (origin) origins.add(origin);
  }
  return [...origins];
}

function frameSrcForEvent(event: MessageEvent, frameRegistry: FrameRegistry | null): string | null {
  if (!frameRegistry || typeof frameRegistry.getAllIframes !== 'function') return null;
  if (typeof frameRegistry.getUuidByIframe !== 'function') return null;
  const uuid = frameRegistry.getUuidByIframe(event.source as Window | null);
  if (!uuid) return null;
  const iframe = frameRegistry.getAllIframes().find(([id]) => id === uuid)?.[1];
  const src = iframe?.src?.trim();
  return src || null;
}

export class MessageSecurityPolicy {
  private extraAllowedOrigins = new Set<string>();
  /** Exact origins of child app frames this window hosts. Counted so two frames can share one. */
  private frameOrigins = new Map<string, number>();
  /** Shellui Marketplace app origin. Marketplace requests from anywhere else are dropped. */
  private marketplaceOrigin: string | null = null;

  /**
   * Trust one exact child frame origin until the returned cleanup runs.
   * Kept apart from `configure()`, which replaces the configured list.
   */
  allowFrameOrigin(origin: string): () => void {
    const exact = originFromUrl(origin);
    if (!exact || exact !== origin) {
      throw new Error('allowFrameOrigin needs an exact http(s) origin');
    }
    this.frameOrigins.set(exact, (this.frameOrigins.get(exact) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = (this.frameOrigins.get(exact) ?? 1) - 1;
      if (count <= 0) this.frameOrigins.delete(exact);
      else this.frameOrigins.set(exact, count);
    };
  }

  configure(options?: { allowedOrigins?: string[]; marketplaceOrigin?: string | null }): void {
    this.extraAllowedOrigins.clear();
    if (options?.allowedOrigins) {
      for (const origin of options.allowedOrigins) {
        const trimmed = origin?.trim();
        if (trimmed) this.extraAllowedOrigins.add(trimmed);
      }
    }
    if (options && 'marketplaceOrigin' in options) {
      const origin = options.marketplaceOrigin?.trim();
      this.marketplaceOrigin = origin || null;
    }
    setParentTargetOriginHints([...this.extraAllowedOrigins]);
  }

  getAllowedOrigins(): string[] {
    const origins = new Set<string>();
    if (typeof window !== 'undefined') {
      origins.add(window.location.origin);
      // Embedded companions always trust the parent shell origin (same as tiny).
      // Cross-origin dev (e.g. :4000 ↔ :5173) otherwise rejects SHELLUI_SETTINGS.
      if (window.parent !== window) {
        const parentOrigin = resolveParentTargetOrigin();
        if (parentOrigin && parentOrigin !== 'null') {
          origins.add(parentOrigin);
        }
      }
    }
    for (const origin of this.extraAllowedOrigins) {
      origins.add(origin);
    }
    for (const origin of this.frameOrigins.keys()) {
      origins.add(origin);
    }
    return [...origins];
  }

  isOriginAllowed(origin: string): boolean {
    if (!origin || origin === 'null') return false;
    return this.getAllowedOrigins().includes(origin);
  }

  classifySource(event: MessageEvent, frameRegistry: FrameRegistry | null): MessageSourceKind {
    const source = event.source;
    if (typeof window === 'undefined') return 'untrusted';
    // A missing source is not this window. Browsers use null when the sender is gone.
    if (source === null) return 'untrusted';
    if (source === window) return 'same-window';
    if (source === window.parent) return 'parent';
    if (frameRegistry?.getUuidByIframe(source as Window)) return 'registered-frame';
    return 'untrusted';
  }

  isTrustedInboundMessage(
    event: MessageEvent,
    frameRegistry: FrameRegistry | null,
    messageType: string,
  ): boolean {
    return this.explainUntrustedInboundMessage(event, frameRegistry, messageType) === null;
  }

  /**
   * Human-readable rejection reason, or `null` when the message is trusted.
   * Used for debuggable logs when dropping SHELLUI_* traffic.
   */
  explainUntrustedInboundMessage(
    event: MessageEvent,
    frameRegistry: FrameRegistry | null,
    messageType: string,
  ): string | null {
    // Embedded apps apply settings and access tokens only from window.parent,
    // and only when that origin is known. The top-level shell still receives
    // these messages and decides which frames may change settings.
    if (
      SETTINGS_MESSAGE_TYPES.has(messageType) &&
      typeof window !== 'undefined' &&
      window.parent !== window
    ) {
      const parentOrigin = resolveParentTargetOrigin();
      if (
        !shouldApplySettingsFromParent({
          parentOrigin,
          sourceIsParent: event.source === window.parent,
          eventOrigin: event.origin,
        })
      ) {
        return 'settings message requires the parent window and a verified parent origin';
      }
      return null;
    }

    const sourceKind = this.classifySource(event, frameRegistry);

    // Every type from the embedding parent must match the resolved parent origin.
    // Settings payloads are decided above and use the same comparison.
    if (sourceKind === 'parent' && typeof window !== 'undefined' && window.parent !== window) {
      const parentOrigin = resolveParentTargetOrigin();
      if (!isConcreteOrigin(parentOrigin) || event.origin !== parentOrigin) {
        return 'parent message requires a verified parent origin';
      }
    }

    if (!this.isOriginAllowed(event.origin)) {
      const allowed = this.getAllowedOrigins();
      return `origin not allowlisted (${event.origin}; allowed: ${allowed.join(', ') || 'none'})`;
    }

    if (sourceKind === 'untrusted') {
      return 'source is not a registered frame, parent, or same-window';
    }

    if (PRIVILEGED_COMPANION_MESSAGE_TYPES.has(messageType)) {
      if (sourceKind !== 'registered-frame' && sourceKind !== 'same-window') {
        return `privileged message type requires registered frame or same-window (got ${sourceKind})`;
      }
    }

    const frameSrc = frameSrcForEvent(event, frameRegistry);
    const grant =
      frameSrc && frameRegistry && typeof frameRegistry.matchCapabilityGrant === 'function'
        ? frameRegistry.matchCapabilityGrant(frameSrc)
        : null;
    const capabilityDenial = explainCapabilityDenial(messageType, grant);
    if (capabilityDenial) return capabilityDenial;

    const marketplaceDenial = explainMarketplaceRequestDenial(
      messageType,
      event.origin,
      this.marketplaceOrigin,
    );
    if (marketplaceDenial) return marketplaceDenial;

    return null;
  }
}

export function resolveSelfTargetOrigin(): string {
  if (typeof window === 'undefined') return '*';
  return window.location.origin;
}

/**
 * Target origin for iframe → parent posts.
 * Returns null when the parent origin is not known. Callers must not post with `*`.
 */
export function resolveParentTargetOrigin(): string | null {
  if (typeof window === 'undefined') return null;
  if (window.parent === window) return window.location.origin;

  try {
    const parentOrigin = window.parent.location.origin;
    if (typeof parentOrigin === 'string' && parentOrigin && parentOrigin !== 'null') {
      return parentOrigin;
    }
  } catch {
    // Cross-origin parent. The origin is resolved below.
  }

  if (typeof document !== 'undefined') {
    const locationWithAncestors = document.location as Location & {
      ancestorOrigins?: DOMStringList;
    };
    const ancestors = locationWithAncestors.ancestorOrigins;
    const ancestorOrigin = ancestors?.[0];
    if (ancestorOrigin) return ancestorOrigin;

    if (document.referrer) {
      try {
        return new URL(document.referrer).origin;
      } catch {
        /* ignore */
      }
    }
  }

  return hintedParentOrigin(window.location.origin);
}

/** Target origin for shell → iframe posts. */
export function resolveIframeTargetOrigin(
  iframe: HTMLIFrameElement,
  fallbackOrigin?: string,
): string | null {
  const fallback = fallbackOrigin ?? resolveSelfTargetOrigin();
  const src = iframe?.src?.trim();
  if (!src || src === 'about:blank') return fallback;
  try {
    return new URL(src, typeof window !== 'undefined' ? window.location.href : undefined).origin;
  } catch {
    return fallback;
  }
}

/**
 * Whether `iframe.contentWindow` is ready for `postMessage(..., targetOrigin)`.
 *
 * Fresh iframes start at `about:blank`, which inherits the shell origin. Posting
 * with the companion `src` origin then fails with:
 * "The target origin provided (…) does not match the recipient window’s origin (…)"
 * and the message is dropped — a common localhost white-screen handshake race.
 */
export function isIframeReadyForTargetOrigin(
  iframe: HTMLIFrameElement,
  targetOrigin: string,
): boolean {
  const win = iframe?.contentWindow;
  if (!win || !targetOrigin || targetOrigin === 'null') return false;
  try {
    // Readable ⇒ same-origin with the caller (shell). about:blank inherits shell origin.
    return win.location.origin === targetOrigin;
  } catch {
    // Cross-origin document — browsing context left the shell origin.
    return true;
  }
}
