import { useTranslation } from 'react-i18next';
import type { AppCapability, InstalledAppRecordShape } from '@shellui/sdk';
import { Button } from '../../../../components/ui/button';
import { Switch } from '../../../../components/ui/switch';

const TOGGLEABLE: AppCapability[] = ['ui', 'navigate', 'storage', 'ai'];

interface AppPermissionsProps {
  app: InstalledAppRecordShape;
  name: string;
  disabled: boolean;
  onUninstall: () => void;
  onCapabilities: (capabilities: string[]) => void;
}

/** Origin, uninstall and capability switches of one installed app. */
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
      className="flex flex-col gap-3 border-t border-border pt-3"
      data-slot="nav-editor-app"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{app.origin}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onUninstall}
        >
          {t('customizeNavigation.uninstall')}
        </Button>
      </div>
      {app.thirdParty ? (
        <div className="flex flex-col gap-2">
          {TOGGLEABLE.map((capability) => {
            const capabilityLabel = tCommon(`marketplace.capability.${capability}`);
            return (
              <label
                key={capability}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span>{capabilityLabel}</span>
                <Switch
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
            );
          })}
          <p className="text-xs text-muted-foreground">{t('customizeNavigation.hostOnly')}</p>
        </div>
      ) : null}
    </div>
  );
}
