import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { OVERLAY_LIMITS, shellui } from '@shellui/sdk';
import { Button } from '../../../../components/ui/button';
import { Switch } from '../../../../components/ui/switch';
import { useConfig } from '../../../config/useConfig';
import type { NavigationItem } from '../../../config/types';
import { flattenNavigationItems, resolveLocalizedString } from '../../../layouts/utils';
import { isFixedEntry } from '../../../marketplace/mergeNavigation';
import { useNavigation } from '../../../marketplace/NavigationProvider';
import {
  addSection,
  blockId,
  layoutFromNavigation,
  layoutToFields,
  moveItem,
  moveSection,
  nextSectionId,
  removeSection,
  setTitle,
  step,
  type LayoutBlock,
  type NavigationLayout,
} from '../../../marketplace/navigationLayout';
import { LockIcon } from '../../SettingsIcons';
import { AppPermissions } from './AppPermissions';
import { NavigationRow, type RowAction } from './NavigationRow';
import { NavigationSection } from './NavigationSection';

const UNDO_DEPTH = 10;
/** Names that would pass an item off as the shell. Locked item labels are added to these. */
const SHELL_LABELS = ['settings', 'admin', 'login', 'marketplace'];

type Section = Extract<LayoutBlock, { kind: 'section' }>;

/**
 * Settings, Navigation. The editor keeps no copy of the structure: it reads the merged
 * navigation, applies one pure change from `navigationLayout`, and saves through the provider,
 * which updates the sidebar at once and tells the other shell documents.
 */
export function CustomizeNavigation() {
  const { t, i18n } = useTranslation('settings');
  const { config } = useConfig();
  const nav = useNavigation();
  const {
    customizationEnabled,
    installedApps,
    layoutReady,
    layoutLoadFailed,
    retryLayoutLoad,
    unsavedRemovals,
    syncsAcrossDevices,
  } = nav;
  const lang = i18n.language || 'en';
  const navigation = useMemo(() => config.navigation ?? [], [config.navigation]);
  const layout = useMemo(
    () => layoutFromNavigation(navigation, nav.navigationTitles, nav.deletedSectionIds, lang),
    [navigation, nav.navigationTitles, nav.deletedSectionIds, lang],
  );
  const baseline = useMemo(
    () => layoutFromNavigation(nav.defaultNavigation, {}, [], lang),
    [nav.defaultNavigation, lang],
  );
  const serialize = useCallback(
    (value: NavigationLayout) => JSON.stringify(layoutToFields(value, baseline)),
    [baseline],
  );
  const fixed = useMemo(
    () => flattenNavigationItems(navigation.filter(isFixedEntry)),
    [navigation],
  );
  const items = useMemo(
    () => new Map(flattenNavigationItems(navigation).map((item) => [item.path, item])),
    [navigation],
  );

  const [draft, setDraft] = useState<NavigationLayout | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const history = useRef<NavigationLayout[]>([]);
  /** The section just added, so it scrolls into view and takes focus once it is listed. */
  const addedSection = useRef<string | null>(null);
  const view = draft ?? layout;
  const busy = !layoutReady;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const save = useCallback(
    async (next: NavigationLayout) => {
      setStatus('saving');
      const result = await nav.saveNavigationLayout(layoutToFields(next, baseline));
      setStatus(result.ok ? 'saved' : 'failed');
    },
    [baseline, nav],
  );

  /** Apply one change: remember the layout for undo, then save. */
  const apply = useCallback(
    (next: NavigationLayout) => {
      if (serialize(next) === serialize(layout)) return;
      history.current = [...history.current.slice(-(UNDO_DEPTH - 1)), layout];
      void save(next);
    },
    [layout, save, serialize],
  );

  const undo = useCallback(() => {
    const previous = history.current.pop();
    if (previous) void save(previous);
  }, [save]);

  useEffect(() => {
    const key = addedSection.current;
    if (!key || !layout.blocks.some((block) => block.kind === 'section' && block.key === key))
      return;
    addedSection.current = null;
    const field = document.querySelector<HTMLInputElement>(`[data-section-id="${key}"] input`);
    field?.scrollIntoView({ block: 'center' });
    field?.focus();
    field?.select();
  }, [layout]);

  useEffect(() => {
    if (status !== 'saved') return;
    const timer = setTimeout(() => setStatus('idle'), 2000);
    return () => clearTimeout(timer);
  }, [status]);

  if (!customizationEnabled) {
    return <p className="text-sm text-muted-foreground">{t('customizeNavigation.disabled')}</p>;
  }

  const labelOf = (item: NavigationItem) => resolveLocalizedString(item.label, lang) || item.path;
  const reserved = new Set([
    ...SHELL_LABELS,
    ...fixed.filter((i) => i.locked).map((i) => labelOf(i).toLowerCase()),
  ]);
  const validate = (limit: number) => (text: string) => {
    if (text.length > limit) return t('customizeNavigation.tooLong', { count: limit });
    return reserved.has(text.toLowerCase()) ? t('customizeNavigation.reserved') : null;
  };
  const sectionCount = view.blocks.filter((block) => block.kind === 'section').length;

  const sectionOf = (id: string): string | null =>
    view.blocks.find((b): b is Section => b.kind === 'section' && b.items.includes(id))?.key ??
    null;

  const onDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
    setDraft(layout);
  };

  /** Move an item into the list it hovers, so it can be dropped between sections. */
  const onDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over || !draft) return;
    const id = String(active.id);
    const overId = String(over.id);
    if (draft.blocks.some((b) => b.kind === 'section' && b.key === id) || id === overId) return;
    const overSection = draft.blocks.find(
      (b): b is Section => b.kind === 'section' && b.key === overId,
    );
    const from = sectionOf(id);
    if (overSection) {
      if (from !== overSection.key) {
        setDraft(
          moveItem(draft, id, { section: overSection.key, index: overSection.items.length }),
        );
      }
      return;
    }
    const container = sectionOf(overId);
    if (container !== from) {
      const list = container
        ? (draft.blocks.find((b) => b.kind === 'section' && b.key === container) as Section).items
        : draft.blocks.map(blockId);
      setDraft(moveItem(draft, id, { section: container, index: list.indexOf(overId) }));
    }
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    let next = draft ?? layout;
    if (over && active.id !== over.id) {
      const id = String(active.id);
      const overId = String(over.id);
      const isSection = next.blocks.some((b) => b.kind === 'section' && b.key === id);
      if (isSection) {
        next = moveSection(next, id, next.blocks.map(blockId).indexOf(overId));
      } else {
        const container = sectionOf(id);
        const list = container
          ? (next.blocks.find((b) => b.kind === 'section' && b.key === container) as Section).items
          : next.blocks.map(blockId);
        if (list.includes(overId))
          next = moveItem(next, id, { section: container, index: list.indexOf(overId) });
      }
    }
    setActiveId(null);
    setDraft(null);
    apply(next);
  };

  const cancelDrag = () => {
    setActiveId(null);
    setDraft(null);
  };

  const confirmDelete = (section: Section) => {
    const remove = () => apply(removeSection(layout, section.key));
    if (section.items.length === 0) return remove();
    shellui.dialog({
      title: t('customizeNavigation.deleteSectionConfirm.title', { name: section.title }),
      description: t('customizeNavigation.deleteSectionConfirm.description', {
        count: section.items.length,
      }),
      mode: 'delete',
      okLabel: t('customizeNavigation.deleteSection'),
      cancelLabel: t('customizeNavigation.resetConfirm.cancel'),
      onOk: remove,
    });
  };

  const confirmUninstall = (appId: string, name: string) => {
    shellui.dialog({
      title: t('customizeNavigation.uninstallConfirm.title', { name }),
      description: t('customizeNavigation.uninstallConfirm.description', { name }),
      mode: 'delete',
      okLabel: t('customizeNavigation.uninstall'),
      cancelLabel: t('customizeNavigation.resetConfirm.cancel'),
      onOk: () => void nav.uninstallApp(appId),
    });
  };

  const renderItem = (path: string, container: string | null) => {
    const item = items.get(path);
    if (!item) return null;
    const installed = installedApps.find((app) => app.path === path);
    const custom = nav.navigationTitles[path];
    const title = installed ? (custom ?? installed.name) : labelOf(item);
    const actions: RowAction[] = [
      {
        key: 'up',
        label: t('customizeNavigation.moveUpShort'),
        onSelect: () => apply(step(layout, path, 'up')),
      },
      {
        key: 'down',
        label: t('customizeNavigation.moveDownShort'),
        onSelect: () => apply(step(layout, path, 'down')),
      },
      ...layout.blocks
        .filter((b): b is Section => b.kind === 'section' && b.key !== container)
        .map((b) => ({
          key: b.key,
          label: t('customizeNavigation.moveToSection', { name: b.title }),
          onSelect: () => apply(moveItem(layout, path, { section: b.key, index: b.items.length })),
        })),
      ...(container
        ? [
            {
              key: 'top',
              label: t('customizeNavigation.moveToTop'),
              onSelect: () =>
                apply(moveItem(layout, path, { section: null, index: layout.blocks.length })),
            },
          ]
        : []),
      ...(installed
        ? [
            {
              key: 'uninstall',
              label: t('customizeNavigation.uninstall'),
              separatorBefore: true,
              onSelect: () => confirmUninstall(installed.id, title),
            },
          ]
        : []),
    ];
    return (
      <NavigationRow
        key={path}
        id={path}
        title={title}
        custom={Boolean(custom)}
        path={path}
        hidden={item.hidden === true}
        disabled={busy}
        badge={installed ? t('customizeNavigation.thirdParty') : undefined}
        actions={actions}
        validateTitle={validate(OVERLAY_LIMITS.maxTitleLength)}
        onTitle={(next) => apply(setTitle(layout, path, next))}
        onHidden={(hidden) => void nav.setNavigationItemHidden(path, hidden)}
      >
        {installed ? (
          <AppPermissions
            app={installed}
            name={title}
            disabled={busy}
            onUninstall={() => confirmUninstall(installed.id, title)}
            onCapabilities={(caps) => void nav.setAppCapabilities(installed.id, caps)}
          />
        ) : null}
      </NavigationRow>
    );
  };

  const resetCopy = syncsAcrossDevices ? 'resetConfirm' : 'resetConfirmDevice';
  const statusText = {
    idle: '',
    saving: t('customizeNavigation.saving'),
    saved: t('customizeNavigation.saved'),
    failed: t('customizeNavigation.notSaved'),
  }[status];

  return (
    <div
      className="flex max-w-2xl flex-col gap-6"
      onKeyDown={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key === 'z' &&
          !(event.target instanceof HTMLInputElement)
        ) {
          event.preventDefault();
          undo();
        }
      }}
    >
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{t('customizeNavigation.description')}</p>
        {layoutLoadFailed ? (
          <div
            role="status"
            className="flex items-center gap-3 text-sm text-destructive"
          >
            <span>{t('customizeNavigation.loadFailed')}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={retryLayoutLoad}
            >
              {t('customizeNavigation.retry')}
            </Button>
          </div>
        ) : busy ? (
          <p
            role="status"
            className="text-sm text-muted-foreground"
          >
            {t('customizeNavigation.loading')}
          </p>
        ) : null}
        {unsavedRemovals ? (
          <p
            role="status"
            className="text-sm text-destructive"
          >
            {t('customizeNavigation.notSavedYet')}
          </p>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || sectionCount >= OVERLAY_LIMITS.maxSections}
            onClick={() => {
              const key = nextSectionId(layout);
              addedSection.current = key;
              apply(addSection(layout, key, t('customizeNavigation.newSection')));
            }}
          >
            {t('customizeNavigation.addSection')}
          </Button>
          <div className="flex items-center gap-2">
            <span
              aria-live="polite"
              className="text-xs text-foreground/70"
            >
              {statusText}
              {status === 'failed' ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => void save(layout)}
                >
                  {t('customizeNavigation.retry')}
                </Button>
              ) : null}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={history.current.length === 0}
              onClick={undo}
            >
              {t('customizeNavigation.undo')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                shellui.dialog({
                  title: t(`customizeNavigation.${resetCopy}.title`),
                  description: t(`customizeNavigation.${resetCopy}.description`),
                  mode: 'delete',
                  okLabel: t(`customizeNavigation.${resetCopy}.confirm`),
                  cancelLabel: t(`customizeNavigation.${resetCopy}.cancel`),
                  onOk: () => {
                    history.current = [];
                    void nav.resetNavigation();
                  },
                });
              }}
            >
              {t('customizeNavigation.reset')}
            </Button>
          </div>
        </div>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{
          screenReaderInstructions: { draggable: t('customizeNavigation.dragInstructions') },
        }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={cancelDrag}
      >
        <SortableContext
          items={view.blocks.map(blockId)}
          strategy={verticalListSortingStrategy}
        >
          <div className="flex flex-col gap-4">
            {view.blocks.map((block) =>
              block.kind === 'item' ? (
                <ul
                  key={block.path}
                  className="overflow-hidden rounded-xl border border-border dark:border-foreground/20"
                >
                  {renderItem(block.path, null)}
                </ul>
              ) : (
                <NavigationSection
                  key={block.key}
                  id={block.key}
                  title={block.title}
                  itemIds={block.items}
                  disabled={busy}
                  validateTitle={validate(OVERLAY_LIMITS.maxSectionTitleLength)}
                  onTitle={(next) => apply(setTitle(layout, block.key, next))}
                  onMove={(direction) => apply(step(layout, block.key, direction))}
                  onDelete={() => confirmDelete(block)}
                >
                  {block.items.map((path) => renderItem(path, block.key))}
                </NavigationSection>
              ),
            )}
          </div>
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {activeId ? (
            <div className="rounded-lg border border-border bg-card px-3 py-3 text-sm shadow-sm">
              {items.has(activeId)
                ? labelOf(items.get(activeId) as NavigationItem)
                : (
                    view.blocks.find((b) => b.kind === 'section' && b.key === activeId) as
                      Section | undefined
                  )?.title}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {fixed.length > 0 ? (
        <section className="overflow-hidden rounded-xl border border-border bg-card dark:border-foreground/20">
          <h3 className="flex h-11 items-center bg-muted/50 px-3 text-sm font-semibold">
            {t('customizeNavigation.bottom')}
          </h3>
          <ul className="divide-y divide-border dark:divide-foreground/15">
            {fixed.map((item) => (
              <li
                key={item.path}
                className="flex min-h-12 items-center gap-3 px-3 py-1.5"
              >
                <span className="flex-1 truncate text-sm">{labelOf(item)}</span>
                {item.locked ? (
                  <span
                    title={t('customizeNavigation.lockedHint')}
                    aria-description={t('customizeNavigation.lockedHint')}
                    className="flex items-center gap-1 text-xs text-muted-foreground"
                  >
                    <LockIcon />
                    {t('customizeNavigation.locked')}
                  </span>
                ) : (
                  <Switch
                    checked={!item.hidden}
                    disabled={busy}
                    aria-label={t('customizeNavigation.visibleFor', { name: labelOf(item) })}
                    onCheckedChange={(visible) =>
                      void nav.setNavigationItemHidden(item.path, !visible)
                    }
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
