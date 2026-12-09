// @ts-check
// Note: type annotations allow type checking and IDEs autocompletion

const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');
const lightCodeTheme = require('prism-react-renderer').themes.github;
const darkCodeTheme = require('prism-react-renderer').themes.vsDark;
const {MANIFEST_PATH} = require('./services');
const remarkServiceLinks = require('./plugins/remark-service-links');
const {assignGeneratedImage} = require('./og/front-matter');

/**
 * Service docs (identity, storage, hosting, email, ai) live in their own repos.
 * `scripts/fetch-service-docs.js` resolves them and writes a manifest. When the
 * manifest is missing, for example after a fresh clone, run the fetch here so
 * `docusaurus start` and `docusaurus build` work on their own.
 */
function loadServiceManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    execFileSync(process.execPath, [path.join(__dirname, 'scripts/fetch-service-docs.js')], {
      stdio: 'inherit',
    });
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  for (const service of manifest.services) {
    if (!fs.existsSync(service.docsPath)) {
      throw new Error(
        `Docs for ${service.id} are missing at ${service.docsPath}. Run \`pnpm docs:fetch\` again.`,
      );
    }
  }
  return manifest;
}

/**
 * Service sidebars are generated data files. Refuse anything that still looks
 * like remote sidebar code.
 * @param {{id: string, sidebarPath?: string, sidebarId?: string}} service
 */
function assertDataSidebar(service) {
  if (typeof service.sidebarPath !== 'string' || !fs.existsSync(service.sidebarPath)) {
    throw new Error(`Missing generated sidebar for ${service.id}. Run \`pnpm docs:fetch\`.`);
  }
  if (typeof service.sidebarId !== 'string' || !service.sidebarId) {
    throw new Error(`Missing sidebar id for ${service.id}. Run \`pnpm docs:fetch\`.`);
  }
  const text = fs.readFileSync(service.sidebarPath, 'utf8');
  if (
    !text.startsWith('module.exports = {') ||
    /=>|\brequire\s*\(|\beval\s*\(|\bFunction\s*\(/.test(text)
  ) {
    throw new Error(`Refusing to load sidebar for ${service.id}. Run \`pnpm docs:fetch\`.`);
  }
}

const serviceManifest = loadServiceManifest();
const services = serviceManifest.services.map((service) => {
  assertDataSidebar(service);
  return service;
});

/**
 * Matches every path under a service's route prefix, for example `/identity/scim`.
 * @param {{routeBasePath: string}} service
 */
function serviceActiveRegex(service) {
  return `^/${service.routeBasePath}(/|$)`;
}

// Matches every path that is not part of a service, so the "Shellui" navbar
// item is active on the main docs only.
const mainDocsActiveRegex =
  services.length > 0
    ? `^/(?!(${services.map((service) => service.routeBasePath).join('|')})(/|$))`
    : '^/';

const hostRoutes = Object.fromEntries(
  services.map((service) => [service.legacyHost, `/${service.routeBasePath}`]),
);

const servicePlugins = services.map((service) => {
  const ref = service.mode === 'remote' && service.ref ? service.ref : 'main';
  return [
    '@docusaurus/plugin-content-docs',
    /** @type {import('@docusaurus/plugin-content-docs').Options} */
    ({
      id: service.id,
      path: service.docsPath,
      routeBasePath: service.routeBasePath,
      sidebarPath: service.sidebarPath,
      // Edits always target main, even when the build pinned a tag or commit.
      editUrl: ({docPath}) => `https://github.com/${service.repo}/edit/main/docs/${docPath}`,
      beforeDefaultRemarkPlugins: [
        [
          remarkServiceLinks,
          {docsPath: service.docsPath, repo: service.repo, ref, hostRoutes},
        ],
      ],
    }),
  ];
});

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'Shellui',
  tagline: 'A lightweight microfrontend shell to ship apps faster',
  favicon: 'img/favicon.ico',
  headTags: [
    {
      tagName: 'link',
      attributes: {
        rel: 'icon',
        type: 'image/png',
        sizes: '32x32',
        href: '/img/favicon-32x32.png',
      },
    },
    {
      tagName: 'link',
      attributes: {
        rel: 'icon',
        type: 'image/png',
        sizes: '16x16',
        href: '/img/favicon-16x16.png',
      },
    },
    {
      tagName: 'link',
      attributes: {
        rel: 'apple-touch-icon',
        sizes: '180x180',
        href: '/img/apple-touch-icon.png',
      },
    },
  ],

  // Set the production url of your site here
  url: 'https://docs.shellui.com',
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: '/',

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: 'shellui', // Usually your GitHub org/user name.
  projectName: 'shellui', // Usually your repo name.

  // Broken links fail the build, including links inside service docs and
  // links between the main docs and service docs.
  onBrokenLinks: 'throw',
  // Two docs instances must never claim the same URL.
  onDuplicateRoutes: 'throw',
  markdown: {
    parseFrontMatter: async (params) => {
      const result = await params.defaultParseFrontMatter(params);
      assignGeneratedImage(result.frontMatter, params.filePath);
      return result;
    },
    hooks: {
      onBrokenMarkdownLinks: 'warn',
    },
  },

  clientModules: [
    require.resolve('./src/shellui-init.js'),
  ],

  // Even if you don't use internalization, you can use this field to set useful
  // metadata like html lang. For example, if your site is Chinese, you may want
  // to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          path: '../../docs',
          routeBasePath: '/',
          sidebarPath: require.resolve('./sidebars.js'),
          // Please change this to your repo.
          // Remove this to remove the "edit this page" links.
          editUrl: 'https://github.com/shellui/shellui/tree/main/',
        },
        blog: false,
        theme: {
          customCss: require.resolve('./src/css/custom.css'),
        },
      }),
    ],
  ],

  plugins: [...servicePlugins, require.resolve('./og/plugin.js')],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      image: 'img/og/default.png',
      colorMode: {
        defaultMode: 'light',
        disableSwitch: false,
        respectPrefersColorScheme: true,
      },
      navbar: {
        title: '',
        hideOnScroll: false,
        logo: {
          alt: 'Shellui documentation',
          src: 'img/shellui_documentation_logo.png',
          href: '/',
          height: 28,
          width: 257,
        },
        items: [
          {
            to: '/',
            label: 'Shellui',
            position: 'right',
            // Active on every main docs page, not on service pages.
            activeBaseRegex: mainDocsActiveRegex,
          },
          ...(services.length > 0
            ? [
                {
                  // See src/theme/NavbarItem/ServicesDropdownNavbarItem.js. The label
                  // becomes the current service's name while a service page is open.
                  type: 'custom-servicesDropdown',
                  label: 'Services',
                  position: 'right',
                  items: services.map((service) => ({
                    type: 'docSidebar',
                    docsPluginId: service.id,
                    sidebarId: service.sidebarId,
                    label: service.label,
                    activeBaseRegex: serviceActiveRegex(service),
                  })),
                },
              ]
            : []),
          {
            // Rendered by the swizzled src/theme/SearchBar, on desktop and mobile.
            type: 'search',
            position: 'right',
          },
          {
            href: 'https://shellui.com',
            label: 'Shellui.com',
            position: 'left',
            className: 'navbar__mobile-only-link',
          },
          {
            href: 'https://github.com/shellui',
            label: 'GitHub',
            position: 'left',
            className: 'navbar__mobile-only-link',
          },
        ],
      },
      footer: {
        style: 'light',
        copyright: `© ${new Date().getFullYear()} Shellui. All rights reserved.`,
      },
      prism: {
        theme: lightCodeTheme,
        darkTheme: darkCodeTheme,
      },
    }),
};

module.exports = config;


