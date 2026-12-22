import { useTranslation } from 'react-i18next';
import type { AppCapability, InstalledAppRecordShape } from '@shellui/sdk';
import { Button } from '../../../../components/ui/button';
import { Switch } from '../../../../components/ui/switch';

const TOGGLEABLE: AppCapability[] = ['ui', 'navigate', 'storage', 'ai'];

/** `app-token` and `app-storage` need an app id. Without one they would do nothing. */
function toggleable(app: InstalledAppRecordShape): AppCapability[] {
  return app.appId ? [...TOGGLEABLE, 'app-token', 'app-storage'] : TOGGLEABLE;
}

interface AppPermissionsProps {
  app: InstalledAppRecordShape;
  name: string;
  disabled: boolean;
  onUninstall: () => void;
  onCapabilities: (capabilities: string[]) => void;
}

/** Source, permissions and uninstall of one installed app, under its row. */
export function AppPermissions({
  app,
  name,
  disabled,
  onUninstall,
  onCapabilities,
}: AppPermissionsProps) {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation();
  return (
    <div
      className="mx-3 mb-3 flex flex-col gap-3 rounded-md border border-border bg-muted/30 p-3 sm:ml-14"
      data-slot="nav-editor-app"
    >
      <p className="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
        <span className="shrink-0">{t('customizeNavigation.app.source')}</span>
        <span className="truncate font-mono text-foreground">{app.origin}</span>
      </p>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">{t('customizeNavigation.app.permissions')}</legend>
        <p className="text-xs text-muted-foreground">
          {t('customizeNavigation.app.permissionsHint', { name })}
        </p>
        <ul className="mt-1 flex flex-col divide-y divide-border">
          {toggleable(app).map((capability) => {
            const capabilityLabel = tCommon(`marketplace.capability.${capability}`);
            return (
              <li key={capability}>
                <label className="flex items-center justify-between gap-4 py-2">
                  <span className="flex flex-col">
                    <span className="text-sm">{capabilityLabel}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(`customizeNavigation.app.capability.${capability}`)}
                    </span>
                  </span>
                  <Switch
                    size="sm"
                    checked={app.capabilities.includes(capability)}
                    disabled={disabled}
                    aria-label={t('customizeNavigation.capabilityFor', {
                      name,
                      capability: capabilityLabel,
                    })}
                    onCheckedChange={(next) =>
                      onCapabilities(
                        next
                          ? [...app.capabilities, capability]
                          : app.capabilities.filter((entry) => entry !== capability),
                      )
                    }
                  />
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
        <p className="text-xs text-muted-foreground">
          {t('customizeNavigation.app.uninstallHint')}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          disabled={disabled}
          onClick={onUninstall}
        >
          {t('customizeNavigation.uninstall')}
        </Button>
      </div>
    </div>
  );
}
