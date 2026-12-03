import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { shellui } from '@shellui/sdk';
import { Button } from '../../../components/ui/button';
import { Switch } from '../../../components/ui/switch';
import { BuildingIcon, NavIcon } from '../../layouts/sidebar/SidebarIcons';
import { MARKETPLACE_NAV_PATH } from '../../marketplace/normalizeMarketplaceConfig';
import { useNavigation, type LibraryApp } from '../../marketplace/NavigationProvider';

/** Settings › Preferences › Marketplace: installed apps, where each came from, pin and uninstall. */
export function MarketplaceApps() {
  const { t } = useTranslation('settings');
  const { libraryApps, setAppPinned, uninstallApp, layoutReady } = useNavigation();
  const [errors, setErrors] = useState<Record<string, string>>({});

  const report = (appId: string, result: { ok: true } | { ok: false; error: string }) => {
    setErrors((current) => {
      const next = { ...current };
      if (result.ok) delete next[appId];
      else next[appId] = t('marketplaceApps.failed');
      return next;
    });
  };

  const confirmUninstall = (app: LibraryApp) => {
    shellui.dialog({
      title: t('marketplaceApps.uninstallConfirm.title', { name: app.name }),
      description: t('marketplaceApps.uninstallConfirm.description', { name: app.name }),
      mode: 'delete',
      size: 'sm',
      okLabel: t('marketplaceApps.uninstallConfirm.confirm'),
      cancelLabel: t('marketplaceApps.uninstallConfirm.cancel'),
      onOk: () => {
        void uninstallApp(app.id).then((result) => report(app.id, result));
      },
    });
  };

  if (!layoutReady) {
    return (
      <p
        role="status"
        className="text-sm text-muted-foreground"
      >
        {t('marketplaceApps.loading')}
      </p>
    );
  }

  if (libraryApps.length === 0) {
    return (
      <div className="flex max-w-2xl flex-col items-start gap-3">
        <p className="text-sm font-medium">{t('marketplaceApps.empty')}</p>
        <p className="text-sm text-muted-foreground">{t('marketplaceApps.emptyHint')}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => shellui.navigate(`/${MARKETPLACE_NAV_PATH}`)}
        >
          {t('marketplaceApps.browse')}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t('marketplaceApps.description')}</p>
      <ul className="flex flex-col gap-3">
        {libraryApps.map((app) => {
          const company = app.source === 'company';
          return (
            <li
              key={app.id}
              className="flex flex-col gap-3 rounded-lg border border-border p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <NavIcon
                    src={app.icon}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{app.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{app.origin}</p>
                    <p className="mt-1 inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">
                      {company ? <BuildingIcon className="size-3" /> : null}
                      {t(
                        company ? 'marketplaceApps.source.company' : 'marketplaceApps.source.user',
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={company}
                    onClick={() => confirmUninstall(app)}
                  >
                    {t('marketplaceApps.uninstall')}
                  </Button>
                  {errors[app.id] ? (
                    <p
                      role="alert"
                      className="text-xs text-destructive"
                    >
                      {errors[app.id]}
                    </p>
                  ) : null}
                </div>
              </div>
              {company ? (
                <p className="text-xs text-muted-foreground">{t('marketplaceApps.companyHint')}</p>
              ) : null}
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>{t('marketplaceApps.showInSidebar')}</span>
                <Switch
                  checked={app.pinned}
                  aria-label={t('marketplaceApps.showInSidebarFor', { name: app.name })}
                  onCheckedChange={(pinned) => {
                    void setAppPinned(app.id, pinned).then((result) => report(app.id, result));
                  }}
                />
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
