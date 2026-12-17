import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const CONTENT_DIR = path.join(ROOT_DIR, 'content');
export const BOOKS_DIR = path.join(CONTENT_DIR, 'books');
export const OUT_DIR = path.join(ROOT_DIR, '_site');

export const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export const RESERVED_SLUGS = new Set([
  'index',
  '404',
  'style',
  'editor',
  'db',
  'pdf',
  'firebase',
  'firebase-applet-config',
  'cname',
]);

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function stripScriptTags(html) {
  return String(html || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
}

export function renderTopLevelHtml(
  scheme = 'light',
  { includeIndexLink = true, indexHref = './', extraClass = '' } = {}
) {
  const isDark = scheme === 'dark';
  const cls = extraClass ? `toplevel ${extraClass}` : 'toplevel';
  const label = isDark ? '☀︎' : '☾';
  const ariaLabel = isDark ? 'Light mode' : 'Dark mode';
  const title = isDark ? 'Light' : 'Dark';
  const indexAnchor = includeIndexLink
    ? `\n        <a class="indexlink" href="${escapeHtml(indexHref)}">index</a>`
    : '';

  return `<div class="${cls}">
      <div class="toplevelbuttons">${indexAnchor}
        <button type="button" class="darkmode" aria-label="${ariaLabel}" title="${title}">${label}</button>
      </div>
    </div>`;
}

function renderPublishedRuntimeScript() {
  return `<script>
      (() => {
        const meta = document.querySelector('meta[name="color-scheme"]');
        const btn = document.querySelector('.toplevel .darkmode');
        if (meta && btn) {
          const syncBtn = () => {
            const isDark = meta.content.trim().toLowerCase() === 'dark';
            btn.textContent = isDark ? '☀︎' : '☾';
            btn.setAttribute('aria-label', isDark ? 'Light mode' : 'Dark mode');
            btn.title = isDark ? 'Light' : 'Dark';
          };
          syncBtn();
          btn.addEventListener('click', () => {
            const isDark = meta.content.trim().toLowerCase() === 'dark';
            const next = isDark ? 'light' : 'dark';
            meta.content = next;
            try {
              localStorage.setItem('altcomics-color-scheme', next);
            } catch (_) {}
            syncBtn();
          });
        }
        document.addEventListener(
          'error',
          (e) => {
            const img = e.target;
            if (!(img instanceof HTMLImageElement)) return;
            const rawUrl = img.dataset.r2Url;
            if (!rawUrl || img.dataset.r2RawFallback === '1') return;
            const cur = img.getAttribute('src') || '';
            if (cur.includes('/cdn-cgi/image/') && cur !== rawUrl) {
              img.dataset.r2RawFallback = '1';
              img.src = rawUrl;
            }
          },
          true
        );
      })();
    </script>`;
}

export function renderPublishedBookPage({
  slug,
  title,
  bookHtml,
  classesCss,
  colorScheme,
  indexHref = './',
}) {
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const safeTitle = escapeHtml(title || slug);
  const safeCss = String(classesCss || '').replace(/<\/style/gi, '<\\/style');
  const safeBookHtml = stripScriptTags(bookHtml);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle} - altcomics</title>
    <meta name="color-scheme" content="${scheme}" />
    <script>
      (() => {
        try {
          const saved = localStorage.getItem('altcomics-color-scheme');
          if (saved === 'dark' || saved === 'light') {
            const meta = document.querySelector('meta[name="color-scheme"]');
            if (meta) meta.content = saved;
          }
        } catch (_) {}
      })();
    </script>
    <link rel="stylesheet" href="./style.css" />
    <style id="user-classes-style">${safeCss}</style>
  </head>
  <body class="share-preview">
    ${renderTopLevelHtml(scheme, { includeIndexLink: true, indexHref })}
    <div class="books">${safeBookHtml}</div>
    ${renderPublishedRuntimeScript()}
  </body>
</html>
`;
}

export function readBookBySlug(slug) {
  if (!SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug.toLowerCase())) return null;
  const srcPath = path.resolve(BOOKS_DIR, `${slug}.json`);
  if (!srcPath.startsWith(BOOKS_DIR + path.sep)) return null;
  if (!fs.existsSync(srcPath)) return null;
  const data = JSON.parse(fs.readFileSync(srcPath, 'utf8'));
  return {
    slug,
    title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : slug,
    bookHtml: typeof data.bookHtml === 'string' ? data.bookHtml : '',
    classesCss: typeof data.classesCss === 'string' ? data.classesCss : '',
    colorScheme: data.colorScheme === 'dark' ? 'dark' : 'light',
  };
}

export function replaceMarkerBlock(source, startMarker, endMarker, replacement) {
  const startIdx = source.indexOf(startMarker);
  const endIdx = source.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return source;
  return (
    source.slice(0, startIdx + startMarker.length) +
    '\n' +
    replacement.trimEnd() +
    '\n' +
    source.slice(endIdx)
  );
}

export function applyIndexTemplate(indexTemplate) {
  let out = indexTemplate;
  const indexContentPath = path.join(CONTENT_DIR, 'index.html');
  if (fs.existsSync(indexContentPath)) {
    const siteFragment = stripScriptTags(fs.readFileSync(indexContentPath, 'utf8'));
    out = replaceMarkerBlock(
      out,
      '<!-- SITE_CONTENT_START -->',
      '<!-- SITE_CONTENT_END -->',
      siteFragment
    );
  }
  out = replaceMarkerBlock(
    out,
    '<!-- SITE_TOPLEVEL_START -->',
    '<!-- SITE_TOPLEVEL_END -->',
    renderTopLevelHtml('light', { includeIndexLink: false, extraClass: 'site-toplevel' })
  );
  return out;
}

export function listPublishedBooks() {
  if (!fs.existsSync(BOOKS_DIR)) return [];
  const files = fs.readdirSync(BOOKS_DIR).filter((name) => name.endsWith('.json')).sort();
  const books = [];
  for (const fileName of files) {
    const slug = fileName.slice(0, -'.json'.length);
    const book = readBookBySlug(slug);
    if (!book) {
      console.warn(`Skipping invalid or reserved book slug: ${fileName}`);
      continue;
    }
    books.push(book);
  }
  return books;
}

export function buildPublishedBooksInto(destDir, { indexHref = './' } = {}) {
  let builtBooks = 0;
  const resolvedDest = path.resolve(destDir);
  const books = listPublishedBooks();
  for (const book of books) {
    const outPath = path.resolve(resolvedDest, `${book.slug}.html`);
    if (!outPath.startsWith(resolvedDest + path.sep)) {
      throw new Error(`Refusing to write path outside output dir: ${book.slug}`);
    }

    const html = renderPublishedBookPage({ ...book, indexHref });
    fs.writeFileSync(outPath, html, 'utf8');
    builtBooks++;
  }
  fs.writeFileSync(
    path.resolve(resolvedDest, 'published-books.json'),
    JSON.stringify({ books }),
    'utf8'
  );
  return builtBooks;
}

function copyDirContents(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirContents(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function buildSite() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  copyDirContents(PUBLIC_DIR, OUT_DIR);

  const cnamePath = path.join(ROOT_DIR, 'CNAME');
  if (fs.existsSync(cnamePath)) {
    fs.copyFileSync(cnamePath, path.join(OUT_DIR, 'CNAME'));
  }

  const indexTemplate = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), applyIndexTemplate(indexTemplate), 'utf8');

  const builtBooks = buildPublishedBooksInto(OUT_DIR, { indexHref: './' });
  console.log(`Built _site/ with index.html and ${builtBooks} book(s).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  buildSite();
}
