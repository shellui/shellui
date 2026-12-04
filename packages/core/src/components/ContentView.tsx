import type { NavigationItem } from '../features/config/types';
import { isHashRouterNavItem, getHashPathFromUrl } from '../features/layouts/utils';
import {
  addIframe,
  removeIframe,
  shellui,
  getLogger,
  type ShellUIUrlPayload,
  type ShellUIMessage,
} from '@shellui/sdk';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { LoadingOverlay } from './LoadingOverlay';
import { LOADING_OVERLAY_DURATION_MS } from '../constants/loading';
import { IFRAME_FOREIGN_ATTR } from '../features/layouts/chrome/constants';
import { isSafeIframeUrl, isSameOrigin } from './iframeUrlSafety';
import { useTranslation } from 'react-i18next';
import { resolveContentFramePolicy } from '../features/marketplace/framePolicy';
import { isThirdPartyFrameSrc } from '../features/marketplace/installedAppRegistry';
import { resolveThirdPartyNavigatePath } from '../features/layouts/resolveSdkNavigatePath';

const logger = getLogger('shellcore');

function normalizeShellPath(pathname: string, search: string): string {
  const pathnamePart = pathname.replace(/\/+$/, '') || '/';
  return pathnamePart + search;
}

/** Reject protocol-relative and scheme-based paths so navigate() stays on-shell. */
function isSafeShellPath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  // e.g. "/javascript:..." should never be treated as a router path we trust blindly
  if (/^\/[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) return false;
  return true;
}

function isSameOriginAsNavItem(targetUrl: string, navItem?: NavigationItem): boolean {
  return navItem !== undefined && isSameOrigin(targetUrl, navItem.url);
}

/** Apply a URL inside the iframe without adding a joint session-history entry. */
function replaceIframeLocation(iframe: HTMLIFrameElement, targetUrl: string): boolean {
  if (!isSafeIframeUrl(targetUrl)) {
    logger.warn('ContentView: refused unsafe iframe URL', targetUrl);
    return false;
  }
  try {
    iframe.contentWindow?.location.replace(targetUrl);
    return true;
  } catch {
    return false;
  }
}

interface ContentViewProps {
  url: string;
  pathPrefix: string;
  ignoreMessages?: boolean;
  /** Absent when an overlay opens a URL that is no navigation item (e.g. `/__settings`). */
  navItem?: NavigationItem;
  /**
   * When true (default), this iframe is a main layout content frame and receives
   * floating layout-chrome insets. Modal / drawer / picker frames set false.
   */
  layoutChrome?: boolean;
}

export const ContentView = ({
  url,
  pathPrefix,
  ignoreMessages = false,
  navItem,
  layoutChrome = true,
}: ContentViewProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const cancelRevealRef = useRef<(() => void) | null>(null);
  const mountTimeRef = useRef(Date.now());
  /** Shell path last synced with the iframe. */
  const lastShellPathFromIframeRef = useRef<string | null>(null);
  /** Iframe reports not rendered back yet: their echo must not drive the iframe. */
  const pendingFromIframeRef = useRef<string[]>([]);
  const skipInitialShellSyncRef = useRef(true);
  const prevNavPathRef = useRef(navItem?.path ?? '');

  // Always start covered: remounts (e.g. /layout → /) create a fresh iframe that would
  // otherwise flash blank/white at opacity 1 before SHELLUI_INITIALIZED.
  const [isLoading, setIsLoading] = useState(true);

  const [iframeUrl, setIframeUrl] = useState(url);
  /** Bumped only when the iframe element must remount (nav item / app change). */
  const [frameGeneration, setFrameGeneration] = useState(0);

  const MIN_LOADING_MS = 80; // Don't reveal before this, reduces blink from theme/layout paint

  // Stable object ref + layout effect — do NOT use an inline ref callback.
  // Inline ref identity changes every render → React calls ref(null) and
  // unregisters the frame on each update (breaks SHELLUI_DIALOG, etc.).
  useLayoutEffect(() => {
    const node = iframeRef.current;
    if (!node) return;
    const iframeId = addIframe(node);
    return () => {
      removeIframe(iframeId);
    };
  }, [iframeUrl, navItem?.path ?? '', frameGeneration]);
  // Drive iframe when the shell location changes from outside the iframe
  // (nav item click, router back/forward). Prefer location.replace so we do not
  // pollute joint session history (same-origin iframe src changes would).
  useLayoutEffect(() => {
    if (ignoreMessages) return;

    const currentShellPath = normalizeShellPath(location.pathname, location.search);
    const navPath = navItem?.path ?? '';
    const navItemChanged = prevNavPathRef.current !== navPath;
    prevNavPathRef.current = navPath;

    if (skipInitialShellSyncRef.current) {
      skipInitialShellSyncRef.current = false;
      lastShellPathFromIframeRef.current = currentShellPath;
      if (isSafeIframeUrl(url) && isSameOriginAsNavItem(url, navItem)) {
        setIframeUrl(url);
      }
      return;
    }

    const echo = pendingFromIframeRef.current.indexOf(currentShellPath);
    if (echo >= 0 && !navItemChanged) {
      pendingFromIframeRef.current = pendingFromIframeRef.current.slice(echo + 1);
      lastShellPathFromIframeRef.current = currentShellPath;
      return;
    }
    if (lastShellPathFromIframeRef.current === currentShellPath && !navItemChanged) {
      return;
    }
    pendingFromIframeRef.current = [];

    lastShellPathFromIframeRef.current = currentShellPath;
    mountTimeRef.current = Date.now();
    cancelRevealRef.current?.();

    if (navItemChanged) {
      if (!isSafeIframeUrl(url) || !isSameOriginAsNavItem(url, navItem)) {
        logger.warn('ContentView: refused remount to unsafe or cross-origin URL', url);
        return;
      }
      setIsLoading(true);
      setIframeUrl(url);
      setFrameGeneration((generation) => generation + 1);
      return;
    }

    const iframe = iframeRef.current;
    if (iframe && isSameOriginAsNavItem(url, navItem) && replaceIframeLocation(iframe, url)) {
      // Do not update the src prop — React would re-navigate the iframe and can
      // push a joint session-history entry, wiping intermediate shell routes.
      // Loading stays as-is: same-document (e.g. hash) hops do not re-send
      // SHELLUI_INITIALIZED, and blanking for the fallback timeout would feel stuck.
      return;
    }

    if (!isSafeIframeUrl(url) || !isSameOriginAsNavItem(url, navItem)) {
      logger.warn('ContentView: refused remount to unsafe or cross-origin URL', url);
      return;
    }

    setIsLoading(true);
    setIframeUrl(url);
    setFrameGeneration((generation) => generation + 1);
  }, [location.pathname, location.search, url, ignoreMessages, navItem]);

  // Sync parent URL when iframe notifies us of a change
  useEffect(() => {
    const cleanup = shellui.addMessageListener(
      'SHELLUI_URL_CHANGED',
      (data: ShellUIMessage, event: MessageEvent) => {
        if (ignoreMessages || !navItem) {
          return;
        }

        if (isLoading) return;

        // Ignore URL CHANGE from other than ContentView iframe
        if (event.source !== iframeRef.current?.contentWindow) {
          return;
        }

        const { pathname, search, hash, replace } = data.payload as ShellUIUrlPayload;
        // Shell URL is always path + search only (no hash) so it's transparent whether the sub-app uses hash routing or not
        let pathSegment: string;
        if (isHashRouterNavItem(navItem) && hash) {
          // Hash-router app: use path relative to nav item's hash (e.g. nav #/themes, iframe #/themes → segment ''; iframe #/themes/foo → segment 'foo')
          const iframeHashPath = hash.replace(/^#\/?/, '').replace(/\/+$/, '') || '';
          const navHashPath = getHashPathFromUrl(navItem.url).replace(/^\/+|\/+$/g, '');
          const relative = navHashPath
            ? iframeHashPath === navHashPath || iframeHashPath.startsWith(`${navHashPath}/`)
              ? iframeHashPath.slice(navHashPath.length).replace(/^\//, '')
              : iframeHashPath
            : iframeHashPath;
          pathSegment = relative;
        } else {
          // Non-hash app: route is pathname
          let cleanPathname = pathname.startsWith(navItem.url)
            ? pathname.slice(navItem.url.length)
            : pathname;
          cleanPathname = cleanPathname.startsWith('/') ? cleanPathname.slice(1) : cleanPathname;
          pathSegment = cleanPathname.replace(/\/+$/, '');
        }
        // Root (pathPrefix '' or '/') must produce /segment not //segment
        const isRoot = pathPrefix === '' || pathPrefix === '/';
        let newShellPath = isRoot
          ? pathSegment
            ? `/${pathSegment}${search}`
            : search
              ? `/${search}`
              : '/'
          : pathSegment
            ? `/${pathPrefix}/${pathSegment}${search}`
            : `/${pathPrefix}${search}`;

        // Normalize: remove trailing slashes from pathname part only (preserve query)
        const urlParts = newShellPath.match(/^([^?#]*)([?#].*)?$/);
        if (urlParts) {
          const pathnamePart = urlParts[1].replace(/\/+$/, '') || '/';
          const queryPart = urlParts[2] || '';
          newShellPath = pathnamePart + queryPart;
        }

        // Normalize current path for comparison (remove trailing slashes from pathname)
        const currentPathname = window.location.pathname.replace(/\/+$/, '') || '/';
        const currentPath = currentPathname + window.location.search + window.location.hash;

        // Normalize new path for comparison
        const newPathParts = newShellPath.match(/^([^?#]*)([?#].*)?$/);
        const normalizedNewPathname = newPathParts?.[1]?.replace(/\/+$/, '') || '/';
        const normalizedNewPath = normalizedNewPathname + (newPathParts?.[2] || '');

        if (currentPath !== normalizedNewPath) {
          if (!isSafeShellPath(normalizedNewPath)) {
            logger.warn('ContentView: refused unsafe shell path from iframe', normalizedNewPath);
            return;
          }
          const thirdPartyNav =
            isThirdPartyFrameSrc(navItem.url) || isThirdPartyFrameSrc(iframeRef.current?.src ?? '');
          if (thirdPartyNav) {
            const allowed = resolveThirdPartyNavigatePath(normalizedNewPath, navItem.path);
            if (!allowed) {
              logger.warn('ContentView: refused third-party shell path', {
                path: normalizedNewPath,
              });
              return;
            }
          }
          // Mark before navigate so the shell-sync effect does not drive the iframe back.
          pendingFromIframeRef.current = [
            ...pendingFromIframeRef.current.slice(-19),
            normalizedNewPath,
          ];
          // Iframe pushState is replace-only when embedded, so the shell owns back and
          // forward. A child redirect replaces, so it never adds an entry.
          navigate(newShellPath, { replace: replace === true });
        }
      },
    );

    return () => {
      cleanup();
    };
  }, [pathPrefix, navigate, navItem, ignoreMessages, isLoading]);

  const scheduleReveal = (reveal: () => void) => {
    const doReveal = () => {
      const elapsed = Date.now() - mountTimeRef.current;
      if (elapsed < MIN_LOADING_MS) {
        const timer = setTimeout(doReveal, MIN_LOADING_MS - elapsed);
        cancelRevealRef.current = () => {
          clearTimeout(timer);
          cancelRevealRef.current = null;
        };
        return;
      }
      reveal();
    };
    requestAnimationFrame(() => requestAnimationFrame(doReveal));
  };

  // Hide loading overlay when iframe sends SHELLUI_INITIALIZED.
  // Defer reveal (double rAF + min time) so the iframe has time to apply theme and paint.
  useEffect(() => {
    const cleanup = shellui.addMessageListener(
      'SHELLUI_INITIALIZED',
      (_data: ShellUIMessage, event: MessageEvent) => {
        if (event.source !== iframeRef.current?.contentWindow) return;
        cancelRevealRef.current?.();
        let cancelled = false;
        cancelRevealRef.current = () => {
          cancelled = true;
          cancelRevealRef.current = null;
        };
        scheduleReveal(() => {
          if (!cancelled) setIsLoading(false);
          cancelRevealRef.current = null;
        });
      },
    );
    return () => {
      cancelRevealRef.current?.();
      cancelRevealRef.current = null;
      cleanup();
    };
  }, [ignoreMessages]);

  // Non-shellui pages never send SHELLUI_INITIALIZED — reveal once the bar finishes
  // (one pass, no loop) so the iframe is not stuck behind a looping overlay.
  useEffect(() => {
    if (!isLoading) return;
    const timer = setTimeout(() => {
      cancelRevealRef.current?.();
      let cancelled = false;
      cancelRevealRef.current = () => {
        cancelled = true;
        cancelRevealRef.current = null;
      };
      scheduleReveal(() => {
        if (!cancelled) setIsLoading(false);
        cancelRevealRef.current = null;
      });
    }, LOADING_OVERLAY_DURATION_MS);
    return () => clearTimeout(timer);
  }, [isLoading, iframeUrl, frameGeneration]);

  // After the first load, a cross-origin document (OAuth/login) cannot be inspected.
  // Flag it so desktop Back can restore the iframe to its assigned app URL.
  // Handshake is request-driven: the companion posts SETTINGS_REQUESTED when ready;
  // we do not nudge or send anything on load.
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    let loads = 0;
    const onLoad = () => {
      loads += 1;
      try {
        void iframe.contentWindow?.location.href;
        iframe.removeAttribute(IFRAME_FOREIGN_ATTR);
      } catch {
        if (loads > 1) iframe.setAttribute(IFRAME_FOREIGN_ATTR, 'true');
      }
    };
    iframe.addEventListener('load', onLoad);
    return () => iframe.removeEventListener('load', onLoad);
  }, [iframeUrl, navItem?.path, frameGeneration]);

  const thirdParty =
    (navItem !== undefined && isThirdPartyFrameSrc(navItem.url)) || isThirdPartyFrameSrc(iframeUrl);
  const framePolicy = resolveContentFramePolicy(iframeUrl, { thirdParty });

  return (
    <div
      style={{ width: '100%', height: '100%', display: 'flex', position: 'relative' }}
      className="min-h-0 flex-1 bg-background"
    >
      {thirdParty && !framePolicy.permitted ? (
        <p className="m-auto max-w-sm px-6 text-center text-sm text-muted-foreground">
          {t('marketplace.blockedFrame')}
        </p>
      ) : null}
      {/* Sandbox policy: see contentIframeSandbox.ts and docs/features/companion-isolation.md */}
      {/* Strategy to prevent browser deprioritizing iframe rendering:
          - loading="eager" explicitly requests immediate loading (not deferred)
          - opacity:0 hides the iframe during loading while keeping it in the rendering pipeline
          - Reveal is instant (no transition) after deferred double-rAF to avoid blink */}
      {thirdParty && !framePolicy.permitted ? null : (
        <iframe
          ref={iframeRef}
          src={iframeUrl}
          key={`${navItem?.path ?? ''}:${frameGeneration}`}
          loading="eager"
          data-shellui-frame={layoutChrome ? 'main' : 'overlay'}
          style={{
            width: '100%',
            height: '100%',
            border: 'none',
            display: 'block',
            opacity: isLoading ? 0 : 1,
          }}
          sandbox={framePolicy.sandbox}
          referrerPolicy={framePolicy.referrerPolicy}
          allow={framePolicy.allow}
        />
      )}
      {isLoading && <LoadingOverlay />}
    </div>
  );
};
