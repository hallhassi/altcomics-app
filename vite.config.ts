import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {
  applyIndexTemplate,
  buildPublishedBooksInto,
  listPublishedBooks,
  readBookBySlug,
  renderPublishedBookPage,
} from './scripts/build-site.mjs';

export default defineConfig(() => {
  return {
    plugins: [
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'altcomics',
          short_name: 'altcomics',
          description: 'altcomics',
          theme_color: '#111111',
          background_color: '#111111',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          navigateFallbackDenylist: [/^\/cdn-cgi\//, /^\/published-books\.json$/],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      {
        name: 'altcomics-content-pages',
        transformIndexHtml(html: string): string {
          return applyIndexTemplate(html);
        },
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (req.method !== 'GET' && req.method !== 'HEAD') {
              next();
              return;
            }
            const pathname = (req.url || '').split('?')[0];
            if (pathname === '/published-books.json') {
              const payload = JSON.stringify({books: listPublishedBooks()});
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(req.method === 'HEAD' ? undefined : payload);
              return;
            }
            const match = /^\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})\.html$/.exec(pathname);
            if (!match) {
              next();
              return;
            }
            const book = readBookBySlug(match[1]);
            if (!book) {
              next();
              return;
            }
            const html = renderPublishedBookPage({...book, indexHref: './?home'});
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(req.method === 'HEAD' ? undefined : html);
          });
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          if (fs.existsSync(distDir)) {
            buildPublishedBooksInto(distDir, {indexHref: './?home'});
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Prevent /@vite/client from falling back to localhost:3000 (which triggers Chrome's Local Network Access prompt).
      ws: {clientPort: 443},
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
