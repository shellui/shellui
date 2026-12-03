import type { ReactNode } from 'react';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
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
import { EditableTitle } from './EditableTitle';

interface NavigationSectionProps {
  id: string;
  title: string;
  itemIds: string[];
  disabled: boolean;
  validateTitle: (text: string) => string | null;
  onTitle: (title: string | null) => void;
  onMove: (direction: 'up' | 'down') => void;
  onDelete: () => void;
  children: ReactNode;
}

/** A bordered group: a header with the section title and menu, then its rows. */
export function NavigationSection({
  id,
  title,
  itemIds,
  disabled,
  validateTitle,
  onTitle,
  onMove,
  onDelete,
  children,
}: NavigationSectionProps) {
  const { t } = useTranslation('settings');
  const sortable = useSortable({ id, disabled });
  const style = {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
  };
  return (
    <section
      ref={sortable.setNodeRef}
      style={style}
      data-slot="nav-editor-section"
      data-section-id={id}
      className={`overflow-hidden rounded-xl border border-border bg-card dark:border-foreground/20 ${sortable.isDragging ? 'opacity-40' : ''}`}
    >
      <header className="flex h-11 items-center gap-2 bg-muted/50 px-3">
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
          custom={false}
          label={t('customizeNavigation.sectionTitle', { name: title })}
          resetLabel=""
          disabled={disabled}
          validate={validateTitle}
          onCommit={onTitle}
        />
        <span className="text-xs tabular-nums text-muted-foreground">
          {t('customizeNavigation.itemCount', { count: itemIds.length })}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="size-8 p-0 text-foreground/70 hover:text-foreground [@media(pointer:coarse)]:size-11"
              disabled={disabled}
              aria-label={t('customizeNavigation.sectionActions', { name: title })}
            >
              <span aria-hidden="true">⋯</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onMove('up')}>
              {t('customizeNavigation.moveUpShort')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onMove('down')}>
              {t('customizeNavigation.moveDownShort')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onDelete}>
              {t('customizeNavigation.deleteSection')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <SortableContext
        items={itemIds}
        strategy={verticalListSortingStrategy}
      >
        <ul className="divide-y divide-border dark:divide-foreground/15">{children}</ul>
      </SortableContext>
      {itemIds.length === 0 ? (
        <p className="m-3 flex h-12 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
          {t('customizeNavigation.dropHere')}
        </p>
      ) : null}
    </section>
  );
}
