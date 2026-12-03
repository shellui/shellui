import { Link, useLocation } from 'react-router';
import { useContext, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { shellui } from '@shellui/sdk';
import type { NavigationItem, NavigationGroup } from '../../config/types';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuAction,
} from '../../../components/ui/sidebar';
import { AppBarTooltip } from '../../../components/ui/tooltip';
import { NavigationContext, type LibraryApp } from '../../marketplace/NavigationProvider';
import { getActivePathPrefix, getNavPathPrefix, flattenNavigationItems } from '../utils';
import { getExternalFaviconUrl } from './sidebarUtils';
import { ExternalLinkIcon, NavIcon, PinOffIcon } from './SidebarIcons';

const isGroup = (item: NavigationItem | NavigationGroup): item is NavigationGroup => {
  return 'title' in item && 'items' in item;
};

export function NavigationContent({
  navigation,
  activeScope,
  trailing,
}: {
  navigation: (NavigationItem | NavigationGroup)[];
  /** Every item in the sidebar. The current route is picked from all of them, so only one is selected. */
  activeScope?: (NavigationItem | NavigationGroup)[];
  /** Appended as the last item in the final menu so spacing matches the stack (e.g. avatar). */
  trailing?: ReactNode;
}) {
  const location = useLocation();
  const { t, i18n } = useTranslation();
  const currentLanguage = i18n.language || 'en';

  const resolveLocalizedString = (
    value: string | { en: string; fr: string; [key: string]: string },
    lang: string,
  ): string => {
    if (typeof value === 'string') return value;
    return value[lang] || value.en || value.fr || Object.values(value)[0] || '';
  };

  const marketplace = useContext(NavigationContext);
  const pinnedApps = useMemo(
    () =>
      new Map<string, LibraryApp>(
        (marketplace?.libraryApps ?? []).filter((app) => app.pinned).map((app) => [app.path, app]),
      ),
    [marketplace?.libraryApps],
  );

  const unpin = (app: LibraryApp) => {
    const setPinned = marketplace?.setAppPinned;
    if (!setPinned) return;
    void setPinned(app.id, false).then((result) => {
      if (!result.ok) return;
      shellui.toast({
        title: t('marketplace.unpinned', { name: app.name }),
        action: {
          label: t('marketplace.undo'),
          onClick: () => {
            void setPinned(app.id, true);
          },
        },
      });
    });
  };

  const flatItems = useMemo(
    () => flattenNavigationItems(activeScope ?? navigation),
    [activeScope, navigation],
  );
  const activePathPrefix = useMemo(
    () => getActivePathPrefix(location.pathname, flatItems),
    [location.pathname, flatItems],
  );

  // Chunk consecutive top-level items into one SidebarGroup so spacing matches
  // items inside titled groups (one group padding, not one per item).
  const sections = useMemo(() => {
    const result: Array<
      { type: 'group'; group: NavigationGroup } | { type: 'items'; items: NavigationItem[] }
    > = [];

    for (const item of navigation) {
      if (isGroup(item)) {
        result.push({ type: 'group', group: item });
        continue;
      }
      const last = result[result.length - 1];
      if (last?.type === 'items') {
        last.items.push(item);
      } else {
        result.push({ type: 'items', items: [item] });
      }
    }

    return result;
  }, [navigation]);

  const renderNavItem = (navItem: NavigationItem) => {
    const pathPrefix = getNavPathPrefix(navItem);
    const isOverlay = navItem.openIn === 'modal' || navItem.openIn === 'drawer';
    const isExternal = navItem.openIn === 'external';
    const isActive = !isOverlay && !isExternal && pathPrefix === activePathPrefix;
    const itemLabel = resolveLocalizedString(navItem.label, currentLanguage);
    const faviconUrl = isExternal && !navItem.icon ? getExternalFaviconUrl(navItem.url) : null;
    const iconSrc = navItem.icon ?? faviconUrl ?? null;
    const iconEl = (
      <NavIcon
        src={iconSrc}
        className="shellui-nav-icon"
      />
    );
    const externalIcon = isExternal ? (
      <>
        <ExternalLinkIcon className="shellui-nav-external ml-auto size-3.5 shrink-0 opacity-70" />
        <span className="sr-only">{t('shellChrome.externalLink')}</span>
      </>
    ) : null;
    const content = (
      <>
        {iconEl}
        <span className="truncate">{itemLabel}</span>
        {externalIcon}
      </>
    );
    const linkOrTrigger =
      navItem.openIn === 'modal' ? (
        <button
          type="button"
          onClick={() => shellui.openModal(navItem.url)}
          className="flex items-center gap-2 w-full cursor-pointer text-left"
        >
          {content}
        </button>
      ) : navItem.openIn === 'drawer' ? (
        <button
          type="button"
          onClick={() => shellui.openDrawer({ url: navItem.url, position: navItem.drawerPosition })}
          className="flex items-center gap-2 w-full cursor-pointer text-left"
        >
          {content}
        </button>
      ) : navItem.openIn === 'external' ? (
        <a
          href={navItem.url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 w-full"
        >
          {content}
        </a>
      ) : (
        <Link
          to={pathPrefix}
          className="flex items-center gap-2 w-full"
        >
          {content}
        </Link>
      );
    const pinnedApp = pinnedApps.get(navItem.path);
    return (
      <>
        <SidebarMenuButton
          asChild
          isActive={isActive}
          aria-current={isActive ? 'page' : undefined}
          tooltip={itemLabel}
          // Leaves room between the label and the Unpin button of a pinned app.
          className="shellui-nav-row w-full group-has-data-[sidebar=menu-action]/menu-item:pr-10"
        >
          {linkOrTrigger}
        </SidebarMenuButton>
        {pinnedApp ? (
          <AppBarTooltip
            label={t('marketplace.unpin')}
            side="top"
          >
            <SidebarMenuAction
              showOnHover
              className="right-1.5"
              aria-label={t('marketplace.unpinApp', { name: pinnedApp.name })}
              onClick={() => unpin(pinnedApp)}
            >
              <PinOffIcon />
            </SidebarMenuAction>
          </AppBarTooltip>
        ) : null}
      </>
    );
  };

  const trailingItem = trailing ? (
    <SidebarMenuItem key="__trailing">{trailing}</SidebarMenuItem>
  ) : null;

  if (sections.length === 0 && trailingItem) {
    return (
      <SidebarGroup className="mt-0 px-2 py-0">
        <SidebarGroupContent>
          <SidebarMenu className="gap-0.5">{trailingItem}</SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  }

  return (
    <>
      {sections.map((section, sectionIndex) => {
        const isLastSection = sectionIndex === sections.length - 1;
        const menuTrailing = isLastSection ? trailingItem : null;

        if (section.type === 'group') {
          const groupTitle = resolveLocalizedString(section.group.title, currentLanguage);
          return (
            <SidebarGroup
              key={`group-${groupTitle}-${sectionIndex}`}
              className="mt-0 px-2 py-0"
            >
              <SidebarGroupLabel className="shellui-nav-label">{groupTitle}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-0.5">
                  {section.group.items.map((navItem) => (
                    <SidebarMenuItem key={navItem.path}>{renderNavItem(navItem)}</SidebarMenuItem>
                  ))}
                  {menuTrailing}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        }

        return (
          <SidebarGroup
            key={`items-${section.items.map((i) => i.path).join('-')}-${sectionIndex}`}
            className="mt-0 px-2 py-0"
          >
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {section.items.map((navItem) => (
                  <SidebarMenuItem key={navItem.path}>{renderNavItem(navItem)}</SidebarMenuItem>
                ))}
                {menuTrailing}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        );
      })}
    </>
  );
}
