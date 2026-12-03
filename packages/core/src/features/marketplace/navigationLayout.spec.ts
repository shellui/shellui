import { describe, expect, it } from 'vitest';
import type { NavigationGroup, NavigationItem } from '../config/types';
import { mergeNavigationOverlay, type NavigationEntry } from './mergeNavigation';
import {
  addSection,
  layoutFromNavigation,
  layoutToFields,
  moveBefore,
  moveItem,
  moveSectionBefore,
  moveSection,
  nextSectionId,
  removeSection,
  setTitle,
  step,
  type NavigationLayout,
} from './navigationLayout';
import { emptyNavigationOverlay } from './overlay';

const item = (path: string, extra: Partial<NavigationItem> = {}): NavigationItem => ({
  label: path,
  path,
  url: `https://app.example/${path}`,
  ...extra,
});
const group = (title: string, ...paths: string[]): NavigationGroup => ({
  title,
  items: paths.map((path) => item(path)),
});

const NAV: NavigationEntry[] = [
  item('home'),
  group('Main', 'a', 'b', 'c'),
  group('Tools', 'x'),
  { ...group('Footer', 'docs'), position: 'end' },
];

const layout = (): NavigationLayout => {
  const merged = mergeNavigationOverlay(NAV, emptyNavigationOverlay());
  return layoutFromNavigation(merged);
};
const shape = (value: NavigationLayout) =>
  value.blocks.map((block) => (block.kind === 'item' ? block.path : [block.key, ...block.items]));
const last = <T>(list: T[]): T => list[list.length - 1];
const KEYS = { main: 'group:main', tools: 'group:tools' };

describe('navigation layout reducer', () => {
  it('reads the merged navigation with stable section keys', () => {
    expect(shape(layout())).toEqual(['home', [KEYS.main, 'a', 'b', 'c'], [KEYS.tools, 'x']]);
  });

  it('reorders inside a section, across sections, and to the top level', () => {
    expect(shape(moveItem(layout(), 'c', { section: KEYS.main, index: 0 }))[1]).toEqual([
      KEYS.main,
      'c',
      'a',
      'b',
    ]);
    const across = shape(moveItem(layout(), 'b', { section: KEYS.tools, index: 1 }));
    expect(across[1]).toEqual([KEYS.main, 'a', 'c']);
    expect(across[2]).toEqual([KEYS.tools, 'x', 'b']);
    expect(shape(moveItem(layout(), 'a', { section: null, index: 0 }))[0]).toBe('a');
  });

  it('refuses unknown items and sections, and clamps the index', () => {
    const base = layout();
    expect(moveItem(base, 'nope', { section: null, index: 0 })).toBe(base);
    expect(moveItem(base, 'a', { section: 'custom:gone', index: 0 })).toBe(base);
    expect(shape(moveItem(base, 'a', { section: KEYS.tools, index: 99 }))[2]).toEqual([
      KEYS.tools,
      'x',
      'a',
    ]);
  });

  it('drops an item before a target, whatever its old position', () => {
    // Dragging down in the same list: the target index shifts once the item is lifted out.
    expect(shape(moveBefore(layout(), 'a', KEYS.main, 'c'))[1]).toEqual([KEYS.main, 'b', 'a', 'c']);
    expect(shape(moveBefore(layout(), 'a', KEYS.main, null))[1]).toEqual([
      KEYS.main,
      'b',
      'c',
      'a',
    ]);
    expect(shape(moveBefore(layout(), 'x', null, 'home'))[0]).toBe('x');
    expect(shape(moveBefore(layout(), 'a', KEYS.tools, 'x'))[2]).toEqual([KEYS.tools, 'a', 'x']);
  });

  it('drops a section before a block or at the end', () => {
    expect(shape(moveSectionBefore(layout(), KEYS.tools, 'home'))[0]).toEqual([KEYS.tools, 'x']);
    expect(last(shape(moveSectionBefore(layout(), KEYS.main, null)))).toEqual([
      KEYS.main,
      'a',
      'b',
      'c',
    ]);
  });

  it('moves a section among the top-level blocks', () => {
    expect(shape(moveSection(layout(), KEYS.tools, 0))[0]).toEqual([KEYS.tools, 'x']);
    const base = layout();
    expect(moveSection(base, 'nope', 0)).toBe(base);
  });

  it('steps with the keyboard inside the same list and stops at the ends', () => {
    expect(shape(step(layout(), 'b', 'up'))[1]).toEqual([KEYS.main, 'b', 'a', 'c']);
    expect(shape(step(layout(), 'b', 'down'))[1]).toEqual([KEYS.main, 'a', 'c', 'b']);
    expect(shape(step(layout(), KEYS.tools, 'up'))[1]).toEqual([KEYS.tools, 'x']);
    expect(shape(step(layout(), 'home', 'down'))[0]).toEqual([KEYS.main, 'a', 'b', 'c']);
    const base = layout();
    expect(step(base, 'a', 'up')).toBe(base);
    expect(step(base, 'x', 'down')).toBe(base);
    expect(step(base, 'home', 'up')).toBe(base);
    expect(step(base, KEYS.tools, 'down')).toBe(base);
  });

  it('keeps sections pinned to the end out of the editable layout', () => {
    expect(shape(layout()).flat()).not.toContain('docs');
  });

  it('adds, titles and removes a custom section', () => {
    const added = addSection(layout(), nextSectionId(layout()), '  Work  ');
    expect(last(shape(added))).toEqual(['custom:section-1']);
    expect((last(added.blocks) as { title: string }).title).toBe('Work');
    expect(nextSectionId(added)).toBe('section-2');
    expect(addSection(added, 'section-1', 'Again')).toBe(added);

    const filled = moveItem(added, 'a', { section: 'custom:section-1', index: 0 });
    const removed = removeSection(filled, 'custom:section-1');
    expect(last(shape(removed))).toBe('a');
    expect(removed.deleted).toEqual([]);
  });

  it('remembers a removed config section and moves its items to the top level', () => {
    const removed = removeSection(layout(), KEYS.tools);
    expect(removed.deleted).toEqual([KEYS.tools]);
    expect(last(shape(removed))).toBe('x');
    expect(removeSection(removed, KEYS.tools)).toBe(removed);
  });

  it('renames items (cleared by blank text) and sections (kept by blank text)', () => {
    const named = setTitle(layout(), 'a', ' Alpha ');
    expect(named.titles.a).toBe('Alpha');
    expect(setTitle(named, 'a', '   ').titles.a).toBeUndefined();
    expect(setTitle(named, 'a', null).titles.a).toBeUndefined();
    expect(setTitle(layout(), 'a', 'x'.repeat(500)).titles.a).toHaveLength(40);
    const renamed = setTitle(layout(), KEYS.main, 'Primary');
    expect((renamed.blocks[1] as { title: string }).title).toBe('Primary');
    expect(setTitle(renamed, KEYS.main, '  ')).toBe(renamed);
    expect(
      (setTitle(layout(), KEYS.main, 'y'.repeat(99)).blocks[1] as { title: string }).title,
    ).toHaveLength(32);
  });

  it('writes overlay fields that merge back into the same layout', () => {
    let edited = addSection(layout(), 'work', 'Work');
    edited = moveItem(edited, 'b', { section: 'custom:work', index: 0 });
    edited = moveItem(edited, 'x', { section: KEYS.main, index: 1 });
    edited = moveSection(edited, 'custom:work', 0);
    edited = setTitle(setTitle(edited, 'a', 'Alpha'), KEYS.main, 'Primary');
    const fields = layoutToFields(edited);
    expect(fields.order).toEqual(['custom:work', 'home', KEYS.main, KEYS.tools]);
    expect(fields.sections[0]).toEqual({ id: 'custom:work', title: 'Work', paths: ['b'] });

    const merged = mergeNavigationOverlay(NAV, { ...emptyNavigationOverlay(), ...fields });
    expect(shape(layoutFromNavigation(merged, fields.titles))).toEqual(shape(edited));
    const main = merged.find(
      (entry) => 'key' in entry && entry.key === KEYS.main,
    ) as NavigationGroup;
    expect(main.title).toBe('Primary');
    expect(main.items[0].label).toBe('Alpha');
    // The footer section is untouched and still pinned to the end of the sidebar.
    const footer = merged.find((entry) => 'key' in entry && entry.key === 'group:footer');
    expect((footer as NavigationGroup).items.map((i) => i.path)).toEqual(['docs']);
    expect((footer as NavigationGroup).position).toBe('end');
  });

  it('shows a removed config section as top-level items after a merge', () => {
    const fields = layoutToFields(removeSection(layout(), KEYS.tools));
    const merged = mergeNavigationOverlay(NAV, {
      ...emptyNavigationOverlay(),
      ...fields,
      sections: fields.sections,
    });
    expect(merged.some((entry) => 'key' in entry && entry.key === KEYS.tools)).toBe(false);
    expect(merged.some((entry) => 'path' in entry && entry.path === 'x')).toBe(true);
  });
});
