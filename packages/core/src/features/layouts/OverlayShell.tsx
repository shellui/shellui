import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { shellui } from '@shellui/sdk';
import {
  findThirdPartyAppForFrameSrc,
  getInstalledAppRecords,
} from '../marketplace/installedAppRegistry';
import type { NavigationItem } from '../config/types';
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from '../../components/ui/drawer';
import type { WithFadeFromProps, WithoutFadeFromProps } from 'vaul';
import { ContentView } from '../../components/ContentView';
import { useModal } from '../modal/ModalContext';
import { useDrawer } from '../drawer/DrawerContext';
import { useStoragePicker } from '../storage/StoragePickerContext';
import { useNavigationItems } from '../../routes/hooks/useNavigationItems';
import { useConfig } from '../config/useConfig';
import { useIsMobile } from '../../hooks/use-mobile';
import { findOverlayNavigationItem, flattenNavigationItems, resolveLocalizedString } from './utils';
import { resolveSdkNavigatePath, resolveThirdPartyNavigatePath } from './resolveSdkNavigatePath';
import {
  DYNAMIC_DRAWER_PENDING_PX,
  DYNAMIC_OVERLAY_MEASURE_WIDTH_PX,
  DYNAMIC_OVERLAY_PENDING_PX,
  resolveBottomSheetSnapPoints,
  resolveDialogSize,
  resolveDismissOptions,
  resolveDrawerSize,
  resolveDrawerSizeForViewport,
  resolveEffectiveDrawerPosition,
  resolveDrawerChrome,
  isDynamicSizing,
  SHEET_EXPANDED_HEIGHT_CSS,
} from '../overlays/overlaySize';
import { useOverlayReportedSize } from '../overlays/useOverlayReportedSize';
import { ResponsiveModal } from '../overlays/ResponsiveModal';
import { OverlayPendingSpinner } from '../overlays/OverlayPendingSpinner';
import { OverlayDrawerPendingBar } from '../overlays/OverlayDrawerPendingBar';

/** Matches --shellui-overlay-max-height in index.css */
const OVERLAY_MAX_H = 'var(--shellui-overlay-max-height)';
/** Matches --shellui-drawer-max-height: the viewport minus the floating offsets. */
const DRAWER_MAX_H = 'var(--shellui-drawer-max-height)';

interface OverlayShellProps {
  children: ReactNode;
}

function OverlayUrlError({ kind }: { kind: 'modal' | 'drawer' }) {
  const label = kind === 'modal' ? 'openModal' : 'openDrawer';
  const title = kind === 'modal' ? 'Modal' : 'Drawer';
  return (
    <div className="flex-1 p-4">
      <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4">
        <h3 className="font-semibold text-destructive mb-2">Error: {title} URL is undefined</h3>
        <p className="text-sm text-muted-foreground">
          The <code className="text-xs bg-background px-1 py-0.5 rounded">{label}</code> function
          was called without a valid URL parameter. Please ensure you provide a URL when opening the{' '}
          {kind}.
        </p>
      </div>
    </div>
  );
}

function OverlayIframe({
  url,
  navItem,
  contentSized,
  reportedHeight: _reportedHeight,
  reportedWidth,
  allowInnerScroll,
  pending,
  pendingFill,
  pendingChrome = 'spinner',
  /** Mobile sheet: measure and lay out at full viewport width (ignore reported width). */
  forceFullWidth = false,
}: {
  url: string;
  navItem?: NavigationItem;
  contentSized: boolean;
  reportedHeight: number | null;
  reportedWidth?: number | null;
  /** When content-size fallback / clamp kicks in, allow the iframe area to scroll. */
  allowInnerScroll?: boolean;
  /** Waiting for first SHELLUI_OVERLAY_SIZE — show pending chrome, keep iframe loading underneath. */
  pending?: boolean;
  /** Side drawers: fill the pending strip instead of using a square height. */
  pendingFill?: boolean;
  /** Modal: centered spinner. Drawer: full-bleed 40px loading bar. */
  pendingChrome?: 'spinner' | 'bar';
  forceFullWidth?: boolean;
}) {
  // Content-sized: iframe tracks reported content. While pending, chrome is a square/strip
  // but the iframe lays out at a realistic width (opacity 0) so the first report matches
  // final wrap — drawers / mobile sheets use viewport width; desktop modals use compact measure.
  const scroll = allowInnerScroll || !contentSized;
  const modalPendingPx = DYNAMIC_OVERLAY_PENDING_PX;
  const drawerPendingPx = DYNAMIC_DRAWER_PENDING_PX;
  const useSquarePending =
    pending && !pendingFill && pendingChrome === 'spinner' && !forceFullWidth;
  const useDrawerBarPending = pending && pendingChrome === 'bar';
  const useFullWidthPending = pending && forceFullWidth && pendingChrome === 'spinner';
  const viewportW =
    typeof window !== 'undefined' ? window.innerWidth : DYNAMIC_OVERLAY_MEASURE_WIDTH_PX;
  const measureW =
    forceFullWidth || pendingChrome === 'bar' ? viewportW : DYNAMIC_OVERLAY_MEASURE_WIDTH_PX;

  if (!contentSized) {
    // Fill drawer chrome so ContentView's top loading bar is visible (not a 0-height flex quirk).
    return (
      <div className="relative h-full min-h-0 w-full flex-1">
        <div className="absolute inset-0 overflow-hidden bg-background">
          <ContentView
            url={url}
            pathPrefix="settings"
            ignoreMessages={true}
            layoutChrome={false}
            navItem={navItem}
          />
        </div>
      </div>
    );
  }

  const iframeWrapStyle: CSSProperties = pending
    ? {
        // Hidden measure box — width must match final chrome or height reflows (tall→short)
        position: 'absolute',
        left: 0,
        top: 0,
        width: measureW,
        height: 'auto',
        opacity: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
      }
    : {
        // Fill the chrome. Do NOT set an absolute pixel height here — the chrome
        // owns height/maxHeight; a taller iframe would paint past the visible sheet.
        height: '100%',
        minHeight: 0,
        width: forceFullWidth ? '100%' : (reportedWidth ?? '100%'),
        overflow: scroll ? 'auto' : 'hidden',
      };

  return (
    <div
      className={`relative w-full min-h-0 bg-background${
        pending ? '' : ' h-full'
      }${useDrawerBarPending && pendingFill ? ' h-full min-h-0' : ''}`}
      style={
        useSquarePending
          ? { width: modalPendingPx, height: modalPendingPx, overflow: 'hidden' }
          : useFullWidthPending
            ? { width: '100%', height: modalPendingPx, overflow: 'hidden' }
            : useDrawerBarPending && !pendingFill
              ? { width: '100%', height: drawerPendingPx, overflow: 'hidden' }
              : useDrawerBarPending && pendingFill
                ? { width: '100%', height: '100%', minHeight: drawerPendingPx, overflow: 'hidden' }
                : undefined
      }
      aria-busy={pending || undefined}
      aria-live={pending ? 'polite' : undefined}
    >
      {pending && pendingChrome === 'spinner' ? <OverlayPendingSpinner /> : null}
      {useDrawerBarPending ? <OverlayDrawerPendingBar /> : null}
      <div
        className={pending ? undefined : 'h-full w-full'}
        style={iframeWrapStyle}
        aria-hidden={pending || undefined}
      >
        <ContentView
          url={url}
          pathPrefix="settings"
          ignoreMessages={true}
          layoutChrome={false}
          navItem={navItem}
        />
      </div>
    </div>
  );
}

/**
 * `undefined` when the sender is not a third-party app (the shell list applies).
 * A string is that app's route. `null` means a third-party origin we cannot pin to one app.
 */
function thirdPartyNavigatePath(event: MessageEvent): string | null | undefined {
  const apps = getInstalledAppRecords().filter(
    (app) => app.thirdParty && app.origin === event.origin,
  );
  if (apps.length === 0) return undefined;
  const source = event.source as Window | null;
  const uuid = source ? shellui.frameRegistry.getUuidByIframe(source) : undefined;
  const iframe = uuid
    ? shellui.frameRegistry.getAllIframes().find(([id]) => id === uuid)?.[1]
    : undefined;
  const src = iframe?.src?.trim();
  if (src) {
    const match = findThirdPartyAppForFrameSrc(src);
    if (match && match.origin === event.origin) return match.path;
  }
  if (apps.length === 1) return apps[0].path;
  return null;
}

/** Renders modal and drawer overlays and handles SHELLUI_OPEN_MODAL / SHELLUI_NAVIGATE. */
export const OverlayShell = ({ children }: OverlayShellProps) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { navigationItems } = useNavigationItems();
  const { config } = useConfig();
  const isMobile = useIsMobile();
  const { isOpen, modalUrl, options: modalOptions, closeModal } = useModal();
  const {
    isOpen: isDrawerOpen,
    drawerUrl,
    position: drawerPosition,
    options: drawerOptions,
    closeDrawer,
  } = useDrawer();
  const { isOpen: isPickerOpen, closePicker } = useStoragePicker();
  const { t, i18n } = useTranslation('common');
  const currentLanguage = i18n.language || 'en';

  const modalDismiss = useMemo(() => resolveDismissOptions(modalOptions), [modalOptions]);
  const drawerDismiss = useMemo(() => resolveDismissOptions(drawerOptions), [drawerOptions]);

  const modalDynamic = isDynamicSizing(modalOptions);
  const drawerDynamic = isDynamicSizing(drawerOptions);

  const dialogSize = useMemo(() => resolveDialogSize(modalOptions), [modalOptions]);
  // Mobile: every drawer edge uses bottom-sheet chrome (consistent with openModal).
  const effectiveDrawerPosition = resolveEffectiveDrawerPosition(drawerPosition, isMobile);
  const drawerSize = useMemo(
    () => resolveDrawerSizeForViewport(drawerOptions, drawerPosition, isMobile),
    [drawerOptions, drawerPosition, isMobile],
  );
  // Sheet presentation for mobile — bottom drawer sizing from the same modal options.
  const sheetSize = useMemo(
    () =>
      resolveDrawerSize(
        {
          ...modalOptions,
          size: modalDynamic ? 'content' : (modalOptions?.size ?? 'lg'),
          dynamicSizing: modalDynamic || modalOptions?.dynamicSizing,
        },
        'bottom',
      ),
    [modalOptions, modalDynamic],
  );
  const drawerIsVertical =
    effectiveDrawerPosition === 'top' || effectiveDrawerPosition === 'bottom';

  const modalContentSized = dialogSize.contentSized || sheetSize.contentSized || modalDynamic;
  const {
    reported: modalReported,
    usedFallback: modalSizeFallback,
    wasClamped: modalWasClamped,
  } = useOverlayReportedSize(modalContentSized, isOpen && !isDrawerOpen);
  // Phone sheets grow up to the drawer max height (CSS), so the report is not cut at 92%.
  const {
    reported: drawerReported,
    usedFallback: drawerSizeFallback,
    wasClamped: drawerWasClamped,
  } = useOverlayReportedSize(
    drawerSize.contentSized || drawerDynamic,
    isDrawerOpen,
    isMobile ? 1 : undefined,
  );

  const modalPending = isOpen && modalContentSized && !modalReported;
  const drawerPending =
    isDrawerOpen && (drawerSize.contentSized || drawerDynamic) && !drawerReported;
  const pendingPx = DYNAMIC_OVERLAY_PENDING_PX;
  const drawerPendingPx = DYNAMIC_DRAWER_PENDING_PX;

  // Close modal and drawer when app URL changes (navigation, back button) so overlay content stays url-specific
  const locationKeyRef = useRef(location.pathname + location.search + location.hash);
  useEffect(() => {
    const currentKey = location.pathname + location.search + location.hash;
    if (locationKeyRef.current !== currentKey) {
      closeModal();
      closeDrawer();
      closePicker();
      locationKeyRef.current = currentKey;
    }
  }, [location.pathname, location.search, location.hash, closeModal, closeDrawer, closePicker]);

  useEffect(() => {
    const cleanup = shellui.addMessageListener('SHELLUI_OPEN_MODAL', () => {
      closeDrawer();
    });
    return () => cleanup();
  }, [closeDrawer]);

  useEffect(() => {
    const cleanup = shellui.addMessageListener('SHELLUI_NAVIGATE', (data, event) => {
      const payload = data.payload as { url?: string };
      const rawUrl = payload?.url;
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;

      const appPath = thirdPartyNavigatePath(event);
      if (appPath === null) return;
      const resolvedPath = appPath
        ? resolveThirdPartyNavigatePath(rawUrl, appPath)
        : resolveSdkNavigatePath(rawUrl, config, navigationItems);
      if (!resolvedPath) {
        if (appPath) return;
        shellui.toast({
          type: 'error',
          title: t('navigationError') ?? 'Navigation error',
          description:
            t('navigationNotAllowed') ?? 'This URL is not configured in the app navigation.',
        });
        return;
      }

      closeModal();
      closeDrawer();
      navigate(resolvedPath);
    });
    return () => cleanup();
  }, [navigate, closeModal, closeDrawer, config, navigationItems, t]);

  const overlayItems = useMemo(
    () => flattenNavigationItems(config?.navigation ?? []),
    [config?.navigation],
  );
  const modalNavItem = findOverlayNavigationItem(overlayItems, modalUrl);
  const drawerNavItem = findOverlayNavigationItem(overlayItems, drawerUrl);

  const presentation = isMobile ? 'sheet' : 'dialog';

  const modalChromeClassName = modalPending
    ? presentation === 'sheet'
      ? 'w-full max-w-none p-0 overflow-hidden flex flex-col'
      : 'rounded-lg p-0 overflow-hidden flex flex-col !w-auto !max-w-none'
    : presentation === 'sheet'
      ? // Dynamic mobile sheets always fill width; height still follows content reports
        modalContentSized
        ? 'w-full max-w-none p-0 overflow-hidden flex flex-col'
        : sheetSize.className
      : dialogSize.className;

  const overlayMaxH = OVERLAY_MAX_H;

  const modalChromeStyle: CSSProperties = {
    // Dynamic overlays snap to reported size — no height/width tween (avoids multi-step jumps)
    ...(modalContentSized ? { transition: 'none' } : {}),
    ...(modalPending
      ? presentation === 'sheet'
        ? {
            width: '100%',
            maxWidth: '100%',
            height: pendingPx,
            minHeight: pendingPx,
            maxHeight: pendingPx,
          }
        : {
            width: pendingPx,
            height: pendingPx,
            minWidth: pendingPx,
            minHeight: pendingPx,
            maxWidth: pendingPx,
            maxHeight: pendingPx,
          }
      : {
          ...(presentation === 'sheet' ? sheetSize.style : dialogSize.style),
          ...(modalReported
            ? presentation === 'sheet'
              ? {
                  height: modalReported.height,
                  maxHeight: `min(${modalReported.height}px, ${overlayMaxH})`,
                  // Phone sheets: always full width (dynamic sizing only drives height)
                  width: '100%',
                  maxWidth: '100%',
                }
              : {
                  height: modalReported.height,
                  maxHeight: `min(${modalReported.height}px, ${overlayMaxH})`,
                  width: modalReported.width ?? DYNAMIC_OVERLAY_MEASURE_WIDTH_PX,
                  maxWidth: 'min(92vw, 100%)',
                }
            : presentation === 'sheet' && sheetSize.drawerSize
              ? {
                  height: sheetSize.drawerSize,
                  maxHeight: `min(${sheetSize.drawerSize}, ${overlayMaxH})`,
                  width: '100%',
                  maxWidth: '100%',
                }
              : presentation === 'sheet'
                ? { width: '100%', maxWidth: '100%' }
                : {}),
        }),
  };

  // Phone sheet from an app that never reports its size: use the requested preset.
  const drawerPhoneFallback =
    drawerSizeFallback && drawerSize.fallbackHeight ? drawerSize.fallbackHeight : null;

  const drawerContentStyle: CSSProperties = {
    ...drawerSize.style,
    ...(drawerSize.contentSized || drawerDynamic ? { transition: 'none' } : {}),
    ...(drawerPending
      ? drawerIsVertical
        ? {
            height: drawerPendingPx,
            maxHeight: drawerPendingPx,
            minHeight: drawerPendingPx,
          }
        : {
            width: drawerPendingPx,
            maxWidth: drawerPendingPx,
            minWidth: drawerPendingPx,
          }
      : drawerPhoneFallback
        ? { height: drawerPhoneFallback, maxHeight: DRAWER_MAX_H }
        : drawerReported
          ? drawerIsVertical
            ? {
                height: drawerReported.height,
                maxHeight: `min(${drawerReported.height}px, ${DRAWER_MAX_H})`,
              }
            : {
                width: drawerReported.width ?? drawerReported.height,
                maxWidth: `min(${drawerReported.width ?? drawerReported.height}px, 92vw)`,
              }
          : {}),
  };

  const handleModalOpenChange = (open: boolean) => {
    if (!open && isPickerOpen) return;
    if (!open) {
      if (!modalDismiss.dismissible && !modalDismiss.closeOnOverlayClick) return;
      closeModal();
    }
  };

  const handleDrawerOpenChange = (open: boolean) => {
    if (!open) {
      if (!drawerDismiss.dismissible) return;
      closeDrawer();
    }
  };

  const drawerDesktopResizable =
    !drawerPending && !isMobile && !drawerDynamic && drawerOptions?.resizable !== false;

  // Phones: always a bottom sheet with a drag handle. Desktop: requested edge and options.
  const drawerChrome = resolveDrawerChrome({
    position: drawerPosition,
    isMobile,
    dismiss: drawerDismiss,
    pending: drawerPending,
    desktopResizable: drawerDesktopResizable,
    contentSized: drawerSize.contentSized || drawerDynamic,
  });

  // Desktop bottom sheets: snap between the configured height and near-full so drag-up
  // expands. Phones never snap (content-height sheets). Skip when desktop free-edge
  // resize is active (those compete with Vaul snaps).
  const drawerSnapPoints = useMemo(() => {
    if (!drawerChrome.allowSnapPoints) return undefined;
    return resolveBottomSheetSnapPoints(drawerOptions, drawerReported?.height ?? null) ?? undefined;
  }, [drawerChrome.allowSnapPoints, drawerOptions, drawerReported?.height]);

  // Floating sheet: show the scrim from the first snap, not only when expanded.
  const drawerSnapProps: WithFadeFromProps | WithoutFadeFromProps = drawerSnapPoints
    ? { snapPoints: drawerSnapPoints, fadeFromIndex: 0 }
    : {};

  const [drawerActiveSnap, setDrawerActiveSnap] = useState<number | string | null>(null);

  useEffect(() => {
    if (!isDrawerOpen || !drawerSnapPoints?.length) {
      setDrawerActiveSnap(null);
      return;
    }
    setDrawerActiveSnap((prev) => {
      if (typeof prev === 'number' && drawerSnapPoints.some((p) => Math.abs(p - prev) < 0.0001)) {
        return prev;
      }
      return drawerSnapPoints[0];
    });
  }, [isDrawerOpen, drawerSnapPoints]);

  const modalTitle =
    resolveLocalizedString(modalNavItem?.label, currentLanguage) ||
    (t('modalContent') ?? 'Modal content');

  return (
    <>
      {children}

      {/*
        Single host for openModal: presentation morphs dialog ↔ sheet via CSS.
        One OverlayIframe stays mounted across breakpoint changes (no iframe reload).
      */}
      <ResponsiveModal
        open={isOpen}
        onOpenChange={handleModalOpenChange}
        presentation={presentation}
        className={modalChromeClassName}
        style={modalChromeStyle}
        title={modalTitle}
        description={t('modalContent') ?? 'Modal content'}
        showCloseButton={!modalPending && modalDismiss.showCloseButton}
        dismissible={modalDismiss.dismissible}
        closeOnOverlayClick={modalDismiss.closeOnOverlayClick}
        showDragHandle={!modalPending && modalDismiss.showDragHandle && modalDismiss.dismissible}
        movable={!modalPending && modalOptions?.movable !== false}
        // Dynamic height and manual resize fight each other — dynamic wins
        resizable={!modalPending && !modalDynamic && modalOptions?.resizable !== false}
      >
        {modalUrl ? (
          <OverlayIframe
            url={modalUrl}
            navItem={modalNavItem}
            contentSized={modalContentSized}
            reportedHeight={modalReported?.height ?? null}
            reportedWidth={presentation === 'sheet' ? null : (modalReported?.width ?? null)}
            allowInnerScroll={modalSizeFallback || modalWasClamped}
            pending={modalPending}
            forceFullWidth={presentation === 'sheet'}
          />
        ) : (
          <OverlayUrlError kind="modal" />
        )}
      </ResponsiveModal>

      {/*
        Explicit drawers — on mobile every edge presents as a bottom sheet
        (same chrome as openModal sheet), so side panels stay usable.
      */}
      <Drawer
        open={isDrawerOpen}
        onOpenChange={handleDrawerOpenChange}
        direction={effectiveDrawerPosition}
        dismissible={drawerDismiss.dismissible}
        {...drawerSnapProps}
        activeSnapPoint={drawerSnapPoints ? drawerActiveSnap : undefined}
        setActiveSnapPoint={drawerSnapPoints ? setDrawerActiveSnap : undefined}
      >
        <DrawerContent
          direction={effectiveDrawerPosition}
          open={isDrawerOpen}
          size={
            drawerSnapPoints
              ? SHEET_EXPANDED_HEIGHT_CSS
              : drawerPhoneFallback
                ? drawerPhoneFallback
                : drawerReported
                  ? drawerIsVertical
                    ? `${drawerReported.height}px`
                    : `${drawerReported.width ?? drawerReported.height}px`
                  : drawerPending
                    ? `${drawerPendingPx}px`
                    : drawerSize.drawerSize
          }
          style={
            drawerSnapPoints
              ? // Vaul snap transform owns visible height — don't pin reported/pending px
                {
                  ...drawerSize.style,
                  ...(drawerSize.contentSized || drawerDynamic ? { transition: 'none' } : {}),
                }
              : drawerContentStyle
          }
          className={drawerSize.className}
          showCloseButton={!drawerPending && drawerDismiss.showCloseButton}
          showDragHandle={drawerChrome.showDragHandle}
          closeOnOverlayClick={drawerDismiss.closeOnOverlayClick}
          resizable={drawerDesktopResizable}
        >
          {drawerUrl ? (
            <>
              <DrawerTitle className="sr-only">
                {resolveLocalizedString(drawerNavItem?.label, currentLanguage) ||
                  (t('modalContent') ?? 'Drawer content')}
              </DrawerTitle>
              <DrawerDescription className="sr-only">
                {t('modalContent') ?? 'Drawer content'}
              </DrawerDescription>
              <OverlayIframe
                url={drawerUrl}
                navItem={drawerNavItem}
                contentSized={drawerSize.contentSized}
                reportedHeight={
                  drawerIsVertical
                    ? (drawerReported?.height ?? null)
                    : (drawerReported?.width ?? drawerReported?.height ?? null)
                }
                reportedWidth={!drawerIsVertical ? (drawerReported?.width ?? null) : null}
                allowInnerScroll={drawerSizeFallback || drawerWasClamped}
                pending={drawerPending}
                pendingFill={!drawerIsVertical}
                pendingChrome="bar"
              />
            </>
          ) : (
            <OverlayUrlError kind="drawer" />
          )}
        </DrawerContent>
      </Drawer>
    </>
  );
};
export default OverlayShell;
