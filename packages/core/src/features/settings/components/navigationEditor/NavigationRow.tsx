import type { ReactNode } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../../components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../../components/ui/dropdown-menu';
import { Switch } from '../../../../components/ui/switch';
import { EditableTitle } from './EditableTitle';

export interface RowAction {
  key: string;
  label: string;
  onSelect: () => void;
  separatorBefore?: boolean;
}

interface NavigationRowProps {
  id: string;
  /** The title shown now, and the default one when no custom title is set. */
  title: string;
  custom: boolean;
  path: string;
  hidden: boolean;
  disabled: boolean;
  badge?: string;
  actions: RowAction[];
  validateTitle: (text: string) => string | null;
  onTitle: (title: string | null) => void;
  onHidden: (hidden: boolean) => void;
  /** Extra content under the row, such as the permissions of an installed app. */
  children?: ReactNode;
}

/** The row of one item. Only the handle starts a drag. Restyle through the `data-slot` hooks. */
export function NavigationRow({
  id,
  title,
  custom,
  path,
  hidden,
  disabled,
  badge,
  actions,
  validateTitle,
  onTitle,
  onHidden,
  children,
}: NavigationRowProps) {
  const { t } = useTranslation('settings');
  const sortable = useSortable({ id, disabled });
  const style = {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
  };
  return (
    <li
      ref={sortable.setNodeRef}
      style={style}
      data-slot="nav-editor-row"
      className={`flex flex-col bg-card ${sortable.isDragging ? 'opacity-40' : ''}`}
    >
      <div className="group/row flex min-h-12 items-center gap-3 px-3 py-1.5 hover:bg-muted/50 focus-within:bg-muted/50">
        <Button
          ref={sortable.setActivatorNodeRef}
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-label={t('customizeNavigation.reorder', { name: title })}
          className="size-8 shrink-0 cursor-grab touch-none p-0 text-foreground/70 hover:text-foreground active:cursor-grabbing [@media(pointer:coarse)]:size-11"
          {...sortable.attributes}
          {...sortable.listeners}
        >
          <span aria-hidden="true">⠿</span>
        </Button>
        <EditableTitle
          value={title}
          custom={custom}
          label={t('customizeNavigation.itemTitle', { name: title })}
          resetLabel={t('customizeNavigation.resetTitle')}
          disabled={disabled}
          validate={validateTitle}
          onCommit={onTitle}
        />
        <span className="hidden max-w-32 truncate font-mono text-xs text-muted-foreground sm:inline">
          {path}
        </span>
        {badge ? (
          <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            {badge}
          </span>
        ) : null}
        <Switch
          checked={!hidden}
          disabled={disabled}
          aria-label={t('customizeNavigation.visibleFor', { name: title })}
          onCheckedChange={(visible) => onHidden(!visible)}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="size-8 p-0 text-foreground/70 hover:text-foreground [@media(pointer:coarse)]:size-11"
              disabled={disabled}
              aria-label={t('customizeNavigation.actionsFor', { name: title })}
            >
              <span aria-hidden="true">⋯</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {actions.map((action) => (
              <div key={action.key}>
                {action.separatorBefore ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem onSelect={action.onSelect}>{action.label}</DropdownMenuItem>
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {children}
    </li>
  );
}
