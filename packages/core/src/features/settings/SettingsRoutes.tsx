import {
  PaintbrushIcon,
  GlobeIcon,
  SettingsIcon,
  CodeIcon,
  ShieldIcon,
  FileTextIcon,
  PackageIcon,
  RefreshDoubleIcon,
  HardDriveIcon,
  SparklesIcon,
  McpAgentsIcon,
  StoreIcon,
} from './SettingsIcons';
import { Appearance } from './components/Appearance';
import { LanguageAndRegion } from './components/LanguageAndRegion';
import { UpdateApp } from './components/UpdateApp';
import { Advanced } from './components/Advanced';
import { Develop } from './components/Develop';
import { DataPrivacy } from './components/DataPrivacy';
import { ServiceWorker } from './components/ServiceWorker';
import { LegalDocumentsPanel } from './components/LegalDocumentsPanel';
import { Storage } from './components/Storage';
import { Ai } from './components/Ai';
import { McpAgents } from './components/McpAgents';
import { CustomizeNavigation } from './components/navigationEditor/NavigationEditor';
import { MarketplaceApps } from './components/MarketplaceApps';
import { isTauri } from '../../service-worker/register';

export const createSettingsRoutes = (t: (key: string) => string) => [
  {
    name: t('routes.appearance'),
    icon: PaintbrushIcon,
    path: 'appearance',
    element: <Appearance />,
  },
  {
    name: t('routes.languageAndRegion'),
    icon: GlobeIcon,
    path: 'language-and-region',
    element: <LanguageAndRegion />,
  },
  {
    name: t('routes.dataPrivacy'),
    icon: ShieldIcon,
    path: 'data-privacy',
    element: <DataPrivacy />,
  },
  {
    name: t('routes.ai'),
    icon: SparklesIcon,
    path: 'ai',
    element: <Ai />,
  },
  {
    name: t('routes.mcpAgents'),
    icon: McpAgentsIcon,
    path: 'mcp-agents',
    element: <McpAgents />,
  },
  {
    name: t('routes.storage'),
    icon: HardDriveIcon,
    path: 'storage',
    element: <Storage />,
  },
  {
    name: t('routes.navigation'),
    icon: PackageIcon,
    path: 'navigation',
    element: <CustomizeNavigation />,
  },
  {
    name: t('routes.marketplace'),
    icon: StoreIcon,
    path: 'marketplace',
    element: <MarketplaceApps />,
  },
  {
    name: t('routes.updateApp'),
    icon: RefreshDoubleIcon,
    path: 'update-app',
    element: <UpdateApp />,
  },
  {
    name: t('routes.advanced'),
    icon: SettingsIcon,
    path: 'advanced',
    element: <Advanced />,
  },
  {
    name: t('routes.legalDocuments'),
    icon: FileTextIcon,
    path: 'legal-documents',
    element: <LegalDocumentsPanel />,
  },
  {
    name: t('routes.develop'),
    icon: CodeIcon,
    path: 'developpers',
    element: <Develop />,
  },
  ...(isTauri()
    ? []
    : [
        {
          name: t('routes.serviceWorker'),
          icon: PackageIcon,
          path: 'service-worker',
          element: <ServiceWorker />,
        },
      ]),
];
