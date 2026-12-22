import { useMemo, useLayoutEffect, useRef, useState, useEffect } from 'react';
import { RouterProvider } from 'react-router';
import { shellui } from '@shellui/sdk';
import { useConfig } from './features/config/useConfig';
import { ConfigProvider } from './features/config/ConfigProvider';
import { createAppRouter } from './routes/router';
import { routeSignature } from './routes/routeSignature';
import { SettingsProvider } from './features/settings/SettingsProvider';
import { ThemeProvider } from './features/theme/ThemeProvider';
import { I18nProvider } from './i18n/I18nProvider';
import { DialogProvider } from './features/alertDialog/DialogContext';
import { CookieConsentModal } from './features/cookieConsent/CookieConsentModal';
import { AppBackendSessionHost } from './features/auth/appBackend/AppBackendSessionHost';
import { AuthProvider } from './features/auth/AuthProvider';
import { StorageBridge } from './features/storage/StorageBridge';
import { AppTokenBridge } from './features/auth/appBackend/AppTokenBridge';
import { AppStorageBridge } from './features/appStorage/AppStorageBridge';
import { ShellAiHost } from './features/ai/ShellAiHost';
import { SonnerProvider } from './features/sonner/SonnerContext';
import { ChromeActionsHost, ChromeActionsProvider } from './features/chromeActions';
import { Toaster } from './components/ui/sonner';
import { TransferToaster } from './features/transfers/TransferToaster';
import './features/sentry/initSentry';
import './i18n/config'; // Initialize i18n
import './index.css';
import {
  registerServiceWorker,
  unregisterServiceWorker,
  isTauri,
  isServiceWorkerEnabledInSettings,
  ensureServiceWorkerDisabledWhenOff,
} from './service-worker/register';
import { useSettings } from './features/settings/hooks/useSettings';
import { DesktopChrome } from './features/layouts/chrome/DesktopChrome';
import { MessagingSecurityBootstrap } from './features/messaging/MessagingSecurityBootstrap';
import { NavigationProvider } from './features/marketplace/NavigationProvider';
import { McpPersonalStatusPrefetch } from './features/settings/components/McpPersonalStatusPrefetch';

const AppContent = () => {
  const { config } = useConfig();
  const { settings } = useSettings();

  // Apply favicon from config when available (allows projects to override default)
  useEffect(() => {
    if (config?.favicon) {
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (link) link.href = config.favicon;
    }
  }, [config?.favicon]);

  // Unregister any stale service worker as early as possible when the setting is off
  useLayoutEffect(() => {
    if (isTauri()) {
      void unregisterServiceWorker();
      return;
    }
    if (!isServiceWorkerEnabledInSettings()) {
      void ensureServiceWorkerDisabledWhenOff();
    }
  }, []);

  // Register or unregister service worker based on setting
  useEffect(() => {
    if (isTauri()) {
      unregisterServiceWorker();
      return;
    }
    const serviceWorkerEnabled = settings?.serviceWorker?.enabled ?? false;

    // Don't register service worker if navigation is empty or undefined
    // This helps prevent issues in development or misconfigured apps
    if (!config?.navigation || config.navigation.length === 0) {
      if (serviceWorkerEnabled) {
        // eslint-disable-next-line no-console
        console.warn('[Service Worker] Disabled: No navigation items configured');
        unregisterServiceWorker();
      }
      return;
    }

    if (serviceWorkerEnabled) {
      registerServiceWorker({
        enabled: true,
      });
    } else {
      unregisterServiceWorker();
      void ensureServiceWorkerDisabledWhenOff();
    }
  }, [settings?.serviceWorker?.enabled, config?.navigation]);

  // Create router from config using data mode
  // Rebuild only when the set of routes changes. A hide or reorder keeps the router.
  const configRef = useRef(config);
  configRef.current = config;
  const signature = config ? routeSignature(config) : null;
  const router = useMemo(() => {
    if (!signature || !configRef.current) {
      return null;
    }
    return createAppRouter(configRef.current);
  }, [signature]);

  // If no navigation, show simple layout
  if (!config.navigation || config.navigation.length === 0) {
    return (
      <>
        <DesktopChrome />
        <CookieConsentModal />
        <div style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
          <h1>{config.title || 'Shellui'}</h1>
          <p>No navigation items configured.</p>
        </div>
      </>
    );
  }

  if (!router) {
    return null;
  }

  return (
    <>
      <DesktopChrome />
      <CookieConsentModal />
      <RouterProvider router={router} />
    </>
  );
};

const App = () => {
  const [isLoading, setIsLoading] = useState(true);
  // Initialize Shellui SDK to support recursive nesting
  useLayoutEffect(() => {
    shellui.init().then(() => {
      setIsLoading(false);
    });
  }, []);

  if (isLoading) {
    return null;
  }

  return (
    <ConfigProvider>
      <MessagingSecurityBootstrap />
      <AuthProvider>
        <NavigationProvider>
          <AppBackendSessionHost />
          <StorageBridge />
          <AppTokenBridge />
          <AppStorageBridge />
          <SettingsProvider>
            <McpPersonalStatusPrefetch />
            <ShellAiHost />
            <ThemeProvider>
              <I18nProvider>
                <DialogProvider>
                  <SonnerProvider>
                    <ChromeActionsProvider>
                      {/* Toaster + transfer progress (uploads / AI downloads) live at Shellui root. */}
                      <Toaster />
                      <TransferToaster />
                      <ChromeActionsHost />
                      <AppContent />
                    </ChromeActionsProvider>
                  </SonnerProvider>
                </DialogProvider>
              </I18nProvider>
            </ThemeProvider>
          </SettingsProvider>
        </NavigationProvider>
      </AuthProvider>
    </ConfigProvider>
  );
};

export default App;
