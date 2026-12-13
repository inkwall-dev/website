// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { satteri } from '@astrojs/markdown-satteri';
import { hangingIndent, reading } from './src/lib/markdown.mjs';

export default defineConfig({
  site: 'https://website.inkwall.dev',
  integrations: [sitemap()],
  markdown: {
    // Heading anchors, callouts, stacking tables and code block headers.
    processor: satteri({ hastPlugins: [reading] }),
    // Light and dark code colours; global.css picks one with the page's
    // colour scheme.
    shikiConfig: {
      themes: { light: 'github-light', dark: 'github-dark' },
      // Long lines wrap (with a hanging indent, src/lib/markdown.mjs)
      // rather than scroll sideways.
      wrap: true,
      transformers: [hangingIndent],
    },
  },
  // Scripts go out as files, never inline, so the Content-Security-Policy
  // in public/_headers can allow scripts from the site itself only.
  vite: { build: { assetsInlineLimit: 0 } },
  // Fully static: Cloudflare Pages serves dist/ as is.
  output: 'static',
  trailingSlash: 'ignore',
});
