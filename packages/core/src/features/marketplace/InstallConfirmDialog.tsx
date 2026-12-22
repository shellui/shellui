import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppCapability } from '@shellui/sdk';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog';
import { Button } from '../../components/ui/button';
import type { InstallSummary } from './installApp';

const CAPABILITY_ORDER: AppCapability[] = [
  'theme',
  'locale',
  'ui',
  'navigate',
  'storage',
  'ai',
  'app-token',
  'app-storage',
  'auth',
];

export function InstallConfirmDialog({
  summary,
  onConfirm,
  onCancel,
}: {
  summary: InstallSummary | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const appTokenTitleId = useId();
  const sharesIdentity = summary?.capabilities.includes('app-token') ?? false;
  const capabilities = (summary?.capabilities ?? [])
    .slice()
    .sort((a, b) => CAPABILITY_ORDER.indexOf(a) - CAPABILITY_ORDER.indexOf(b))
    .map((capability) => t(`marketplace.capability.${capability}`))
    .join(', ');

  return (
    <AlertDialog
      open={summary !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('marketplace.installTitle', { name: summary?.name ?? '' })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t('marketplace.installBody', {
              name: summary?.name ?? '',
              origin: summary?.origin ?? '',
            })}{' '}
            {t('marketplace.installWhere')} {t('marketplace.notShellui')}{' '}
            {t('marketplace.capabilities', { list: capabilities })}
            {summary?.deniedPrivileged ? ` ${t('marketplace.hostOnly')}` : ''}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {sharesIdentity ? (
          <section
            aria-labelledby={appTokenTitleId}
            className="rounded-md border p-3 text-sm"
            data-testid="install-app-token-disclosure"
          >
            <h3
              id={appTokenTitleId}
              className="font-medium"
            >
              {t('marketplace.appTokenTitle')}
            </h3>
            <p className="mt-1 text-muted-foreground">{t('marketplace.appTokenBody')}</p>
          </section>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel
            type="button"
            variant="outline"
            onClick={onCancel}
          >
            {t('marketplace.cancel')}
          </AlertDialogCancel>
          <Button
            type="button"
            onClick={onConfirm}
          >
            {t('marketplace.install')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
