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
  'reader',
  'manifest',
  'sw',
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
  return String(html || '')
    .replace(/<(script|iframe|object|embed|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|link|meta|base)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(href|src|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*'|javascript:[^\s>]+)/gi, '');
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
      <div class="toplevelbuttons">
        <button type="button" class="darkmode" aria-label="${ariaLabel}" title="${title}">${label}</button>${indexAnchor}
      </div>
    </div>`;
}

function normalizeRawR2Url(url) {
  if (typeof url !== 'string') return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return '';
    const cgiPrefix = '/cdn-cgi/image/';
    if (parsed.pathname.startsWith(cgiPrefix)) {
      const rest = parsed.pathname.slice(cgiPrefix.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx > 0) {
        const innerPath = rest.slice(slashIdx + 1).replace(/^\/+/, '');
        if (innerPath) return `${parsed.origin}/${innerPath}${parsed.search}`;
      }
    }
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch (_) {
    return '';
  }
}

function formatPublishedImageUrl(url, spread = false) {
  const raw = normalizeRawR2Url(url);
  if (!raw) return url;
  try {
    const parsed = new URL(raw);
    if (parsed.hostname.endsWith('.r2.dev')) return raw;
    const cleanPath = parsed.pathname.replace(/^\/+/, '');
    if (!cleanPath) return raw;
    const width = spread ? 1600 : 800;
    return `${parsed.origin}/cdn-cgi/image/width=${width},format=auto/${cleanPath}${parsed.search}`;
  } catch (_) {
    return url;
  }
}

export function applyPublishedImageTransformsToHtml(html) {
  return String(html || '').replace(/<img\b[^>]*>/gi, (tag) => {
    const classMatch = tag.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const cls = classMatch ? classMatch[1] || classMatch[2] || '' : '';
    const isSpread = /\bspread-(?:left|right)\b/i.test(cls);

    const r2Match = tag.match(/\bdata-r2-url\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rawCandidate = (r2Match && (r2Match[1] || r2Match[2])) || (srcMatch && (srcMatch[1] || srcMatch[2])) || '';
    if (!rawCandidate) return tag;

    const isCdnOrR2 = Boolean(r2Match) || rawCandidate.includes('/cdn-cgi/image/');
    if (!isCdnOrR2) return tag;

    const transformed = formatPublishedImageUrl(rawCandidate, isSpread);
    if (!transformed) return tag;

    let updated = tag;
    if (srcMatch) {
      updated = updated.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i, `src="${escapeHtml(transformed)}"`);
    } else {
      updated = updated.replace(/\/?>$/, ` src="${escapeHtml(transformed)}"$&`);
    }
    if (/\bloading\s*=/i.test(updated)) {
      updated = updated.replace(/\bloading\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, 'loading="eager"');
    } else {
      updated = updated.replace(/\/?>$/, ' loading="eager"$&');
    }
    return updated;
  });
}

export function renderPublishedBookPage({
  slug,
  title,
  description = '',
  bookHtml,
  classesCss,
  colorScheme,
  indexHref = './',
}) {
  void indexHref;
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const safeTitle = escapeHtml(title || slug);
  const safeCss = String(classesCss || '').replace(/<\/style/gi, '<\\/style');
  const safeBookHtml = applyPublishedImageTransformsToHtml(stripScriptTags(bookHtml));
  const cleanDesc = String(description || '').trim();
  const extraDescHtml =
    cleanDesc && !/class\s*=\s*["'][^"']*\bbook-description\b/i.test(safeBookHtml)
      ? `<div class="book-description">${escapeHtml(cleanDesc)}</div>`
      : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle} - altcomics</title>
    <meta name="color-scheme" content="${scheme}" />
    <meta name="theme-color" content="#111111" media="(prefers-color-scheme: dark)" />
    <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="altcomics" />
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="apple-touch-icon" href="./apple-touch-icon.png" />
    <link rel="icon" type="image/svg+xml" href="./icon.svg" />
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
    <div class="books">${safeBookHtml}${extraDescHtml}</div>
    <script src="./reader.js"></script>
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
    description: typeof data.description === 'string' ? data.description.trim() : '',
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

export function applyIndexTemplate(indexTemplate, { injectStaticManifest = false } = {}) {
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
  if (injectStaticManifest && !/rel=["']manifest["']/i.test(out)) {
    out = out.replace('</head>', '    <link rel="manifest" href="./manifest.webmanifest" />\n  </head>');
  }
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
  fs.writeFileSync(
    path.join(OUT_DIR, 'index.html'),
    applyIndexTemplate(indexTemplate, { injectStaticManifest: true }),
    'utf8'
  );

  const builtBooks = buildPublishedBooksInto(OUT_DIR, { indexHref: './' });
  console.log(`Built _site/ with index.html and ${builtBooks} book(s).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  buildSite();
}
