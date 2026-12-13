// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://website.inkwall.dev',
  integrations: [sitemap()],
  markdown: {
    // Light and dark code colours; global.css picks one with the page's
    // colour scheme.
    shikiConfig: {
      themes: { light: 'github-light', dark: 'github-dark' },
    },
  },
  // Scripts go out as files, never inline, so the Content-Security-Policy
  // in public/_headers can allow scripts from the site itself only.
  vite: { build: { assetsInlineLimit: 0 } },
  // Fully static: Cloudflare Pages serves dist/ as is.
  output: 'static',
  trailingSlash: 'ignore',
});
