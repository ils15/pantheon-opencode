import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'
import { sidebar } from './scripts/page-map.mjs'

const preview = process.env.WIKI_PREVIEW === '1'

export default defineConfig({
  site: 'https://ils15.github.io',
  base: process.env.WIKI_BASE ?? '/pantheon-opencode',
  // Straight quotes and `--option` stay as they are written.
  markdown: { smartypants: false },
  integrations: [
    starlight({
      title: 'Pantheon',
      logo: {
        light: '../docs/assets/brand/pantheon-mark-light.svg',
        dark: '../docs/assets/brand/pantheon-mark-dark.svg',
      },
      favicon: '/favicon.svg',
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/ils15/pantheon-opencode' },
      ],
      defaultLocale: 'root',
      locales: {
        root: { label: 'English', lang: 'en' },
        'pt-br': { label: 'Português', lang: 'pt-BR' },
      },
      components: { Hero: './src/components/NoHero.astro' },
      customCss: [
        '@fontsource-variable/inter',
        '@fontsource-variable/plus-jakarta-sans',
        '@fontsource-variable/jetbrains-mono',
        './src/styles/pantheon.css',
      ],
      expressiveCode: {
        themes: ['github-dark', 'github-light'],
        defaultProps: { frame: 'none', wrap: true },
        styleOverrides: {
          borderRadius: '10px',
          borderColor: 'var(--sl-color-hairline)',
          codeBackground: 'var(--pt-raised)',
          codeFontSize: '0.875rem',
        },
      },
      sidebar: sidebar({ preview }),
    }),
  ],
})
