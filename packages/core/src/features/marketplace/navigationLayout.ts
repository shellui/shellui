import { CUSTOM_KEY_PREFIX, GROUP_KEY_PREFIX, OVERLAY_LIMITS } from '@shellui/sdk';
import type { NavigationGroup } from '../config/types';
import { resolveLocalizedString } from '../layouts/utils';
import { isFixedEntry, type NavigationEntry } from './mergeNavigation';

/**
 * The navigation editor's model: what the sidebar shows, as a list of top-level items and
 * sections. Every function is pure and returns a new layout (or the same one for a no-op), so
 * the drag and drop and keyboard moves are testable without a DOM.
 */
export type LayoutBlock =
  { kind: 'item'; path: string } | { kind: 'section'; key: string; title: string; items: string[] };

export interface NavigationLayout {
  blocks: LayoutBlock[];
  /** Custom item titles by path. */
  titles: Record<string, string>;
  /** Shell config sections the person removed. */
  deleted: string[];
}

/** The overlay fields a layout writes. */
export interface LayoutFields {
  order: string[];
  titles: Record<string, string>;
  sections: { id: string; title: string; paths: string[] }[];
  deletedSectionIds: string[];
}

export type MoveTarget = { section: string | null; index: number };

export function isCustomSection(key: string): boolean {
  return key.startsWith(CUSTOM_KEY_PREFIX);
}

export function layoutFromNavigation(
  navigation: readonly NavigationEntry[],
  titles: Record<string, string> = {},
  deleted: readonly string[] = [],
  language = 'en',
): NavigationLayout {
  const blocks = navigation
    .filter((entry) => !isFixedEntry(entry))
    .map((entry): LayoutBlock => {
      if ('items' in entry && Array.isArray(entry.items)) {
        const group = entry as NavigationGroup;
        return {
          kind: 'section',
          key: group.key ?? `${GROUP_KEY_PREFIX}${group.items[0]?.path ?? 'section'}`,
          title: resolveLocalizedString(group.title, language),
          items: group.items.map((item) => item.path),
        };
      }
      return { kind: 'item', path: (entry as { path: string }).path };
    });
  return { blocks, titles, deleted: [...deleted] };
}

function without(blocks: LayoutBlock[], path: string): LayoutBlock[] {
  return blocks
    .filter((block) => block.kind !== 'item' || block.path !== path)
    .map((block) =>
      block.kind === 'section' && block.items.includes(path)
        ? { ...block, items: block.items.filter((item) => item !== path) }
        : block,
    );
}

function clamp(index: number, length: number): number {
  return Math.max(0, Math.min(index, length));
}

/** Move an item to `index` of a section, or of the top level when `section` is null. */
export function moveItem(
  layout: NavigationLayout,
  path: string,
  target: MoveTarget,
): NavigationLayout {
  const exists = layout.blocks.some(
    (block) =>
      (block.kind === 'item' && block.path === path) ||
      (block.kind === 'section' && block.items.includes(path)),
  );
  if (!exists) return layout;
  if (target.section !== null) {
    const known = layout.blocks.some(
      (block) => block.kind === 'section' && block.key === target.section,
    );
    if (!known) return layout;
  }
  const blocks = without(layout.blocks, path);
  if (target.section === null) {
    blocks.splice(clamp(target.index, blocks.length), 0, { kind: 'item', path });
  } else {
    const at = blocks.findIndex(
      (block) => block.kind === 'section' && block.key === target.section,
    );
    const section = blocks[at] as Extract<LayoutBlock, { kind: 'section' }>;
    const items = [...section.items];
    items.splice(clamp(target.index, items.length), 0, path);
    blocks[at] = { ...section, items };
  }
  return { ...layout, blocks };
}

export function blockId(block: LayoutBlock): string {
  return block.kind === 'item' ? block.path : block.key;
}

/** Index of `beforeId` in `ids` once `moved` is taken out, or the end when it is absent. */
function indexBefore(ids: readonly string[], moved: string, beforeId: string | null): number {
  const rest = ids.filter((id) => id !== moved);
  const at = beforeId === null ? -1 : rest.indexOf(beforeId);
  return at < 0 ? rest.length : at;
}

/**
 * Drop an item before `beforeId` in a section (`container`) or at the top level (null), or at
 * the end when `beforeId` is null. This is what a drag and drop means, whatever the old position.
 */
export function moveBefore(
  layout: NavigationLayout,
  path: string,
  container: string | null,
  beforeId: string | null,
): NavigationLayout {
  const holder =
    container === null
      ? layout.blocks.map(blockId)
      : ((
          layout.blocks.find((block) => block.kind === 'section' && block.key === container) as
            Extract<LayoutBlock, { kind: 'section' }> | undefined
        )?.items ?? []);
  return moveItem(layout, path, { section: container, index: indexBefore(holder, path, beforeId) });
}

export function moveSectionBefore(
  layout: NavigationLayout,
  key: string,
  beforeId: string | null,
): NavigationLayout {
  return moveSection(layout, key, indexBefore(layout.blocks.map(blockId), key, beforeId));
}

/** Move a section to `index` among the top-level blocks. */
export function moveSection(
  layout: NavigationLayout,
  key: string,
  index: number,
): NavigationLayout {
  const from = layout.blocks.findIndex((block) => block.kind === 'section' && block.key === key);
  if (from < 0) return layout;
  const blocks = [...layout.blocks];
  const [block] = blocks.splice(from, 1);
  blocks.splice(clamp(index, blocks.length), 0, block);
  return { ...layout, blocks };
}

/** Keyboard alternative to dragging: one step up or down in the same list. */
export function step(
  layout: NavigationLayout,
  id: string,
  direction: 'up' | 'down',
): NavigationLayout {
  const delta = direction === 'up' ? -1 : 1;
  const sectionAt = layout.blocks.findIndex(
    (block) => block.kind === 'section' && block.key === id,
  );
  if (sectionAt >= 0) {
    const next = sectionAt + delta;
    return next < 0 || next >= layout.blocks.length ? layout : moveSection(layout, id, next);
  }
  const topAt = layout.blocks.findIndex((block) => block.kind === 'item' && block.path === id);
  if (topAt >= 0) {
    const next = topAt + delta;
    if (next < 0 || next >= layout.blocks.length) return layout;
    return moveItem(layout, id, { section: null, index: next });
  }
  const holder = layout.blocks.find(
    (block): block is Extract<LayoutBlock, { kind: 'section' }> =>
      block.kind === 'section' && block.items.includes(id),
  );
  if (!holder) return layout;
  const next = holder.items.indexOf(id) + delta;
  if (next < 0 || next >= holder.items.length) return layout;
  return moveItem(layout, id, { section: holder.key, index: next });
}

/**
 * Rename an item or a section. Blank text clears an item title (back to the default) and leaves
 * a section name as it is.
 */
export function setTitle(
  layout: NavigationLayout,
  key: string,
  title: string | null,
): NavigationLayout {
  const text = (title ?? '').trim();
  const section = layout.blocks.find((block) => block.kind === 'section' && block.key === key);
  if (section) {
    if (!text) return layout;
    const name = text.slice(0, OVERLAY_LIMITS.maxSectionTitleLength);
    return {
      ...layout,
      blocks: layout.blocks.map((block) => (block === section ? { ...block, title: name } : block)),
    };
  }
  const titles = { ...layout.titles };
  if (text) titles[key] = text.slice(0, OVERLAY_LIMITS.maxTitleLength);
  else delete titles[key];
  return { ...layout, titles };
}

/** Add a section at the end. A taken `id` changes nothing. */
export function addSection(layout: NavigationLayout, id: string, title: string): NavigationLayout {
  const key = `${CUSTOM_KEY_PREFIX}${id}`;
  if (layout.blocks.some((block) => block.kind === 'section' && block.key === key)) return layout;
  const name = title.trim().slice(0, OVERLAY_LIMITS.maxSectionTitleLength) || id;
  return {
    ...layout,
    blocks: [...layout.blocks, { kind: 'section', key, title: name, items: [] }],
  };
}

/** Delete a section. Its items move to the top level, in place. A config section is remembered. */
export function removeSection(layout: NavigationLayout, key: string): NavigationLayout {
  if (!layout.blocks.some((block) => block.kind === 'section' && block.key === key)) return layout;
  const blocks = layout.blocks.flatMap((block): LayoutBlock[] =>
    block.kind === 'section' && block.key === key
      ? block.items.map((path) => ({ kind: 'item', path }))
      : [block],
  );
  const deleted = isCustomSection(key) ? layout.deleted : [...new Set([...layout.deleted, key])];
  return { ...layout, blocks, deleted };
}

/** A section id that no section in the layout uses. */
export function nextSectionId(layout: NavigationLayout): string {
  const used = new Set(
    layout.blocks.flatMap((block) => (block.kind === 'section' ? [block.key] : [])),
  );
  for (let n = 1; ; n += 1) {
    if (!used.has(`${CUSTOM_KEY_PREFIX}section-${n}`)) return `section-${n}`;
  }
}

function sameBlock(a: LayoutBlock | undefined, b: LayoutBlock): boolean {
  return (
    a?.kind === 'section' &&
    b.kind === 'section' &&
    a.title === b.title &&
    a.items.length === b.items.length &&
    a.items.every((path, index) => path === b.items[index])
  );
}

/**
 * The overlay fields a layout writes. Pass the layout the config alone gives (`baseline`) and
 * only the sections the person created or changed are written, so a later change to an
 * untouched config section still reaches them. A path is written in one section only.
 */
export function layoutToFields(
  layout: NavigationLayout,
  baseline?: NavigationLayout,
): LayoutFields {
  const original = new Map(
    (baseline?.blocks ?? []).flatMap((block) =>
      block.kind === 'section' ? [[block.key, block] as const] : [],
    ),
  );
  const seen = new Set<string>();
  const sections = layout.blocks.flatMap((block) => {
    if (block.kind !== 'section') return [];
    const paths = block.items.filter((path) => !seen.has(path) && seen.add(path));
    const section = { id: block.key, title: block.title, paths };
    const untouched =
      baseline && !isCustomSection(block.key) && sameBlock(original.get(block.key), block);
    return untouched ? [] : [section];
  });
  return {
    order: layout.blocks.map(blockId),
    titles: layout.titles,
    sections,
    deletedSectionIds: layout.deleted,
  };
}
