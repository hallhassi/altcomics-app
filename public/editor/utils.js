(() => {
  const MAX_HISTORY = 50;
  const INPUT_SELECTOR = 'p';
  const CLASS_ITEM_SELECTOR = '.userclass, .newclass';
  const CLIPBOARD_MIME = 'application/x-altcomics-clip';
  const IMG_SRC_START = /^https?:\/\/\S+\.(?:png|pnj|jpg|jpeg|jfif|gif|webp|bmp|avif|ico|apng)(?:[?#]\S*)?/i;
  const IMAGE_EXT_RE = /\.(?:png|pnj|jpg|jpeg|jfif|gif|webp|bmp|avif|ico|apng)$/i;
  const TEXT_EXT_RE = /\.(?:txt|md|markdown|csv|json|xml|yaml|yml|log|html?|css|js|ts|py)$/i;
  const COLOR_SCHEME_STORAGE_KEY = 'altcomics-color-scheme';
  const VIEW_MODES = ['book', 'layout', 'spread', 'page'];
  const ZOOM_HIGH_RES_THRESHOLD = 1.05;
  const PUBLISH_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
  const RESERVED_PUBLISH_SLUGS = new Set([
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

  const inertUtilDoc = document.implementation.createHTMLDocument('');

  function isImageFile(file) {
    if (!file) return false;
    const type = (file.type || '').split(';')[0].trim().toLowerCase();
    if (type === 'image/svg+xml' || /\.svg$/i.test(file.name || '')) return false;
    if (type.startsWith('image/')) return true;
    return IMAGE_EXT_RE.test(file.name || '');
  }

  function isTextFile(file) {
    if (!file) return false;
    if (
      file.type &&
      (file.type.startsWith('text/') ||
        file.type === 'application/json' ||
        file.type === 'application/xml')
    ) {
      return true;
    }
    return TEXT_EXT_RE.test(file.name || '');
  }

  function readFileAsText(file) {
    if (typeof file.text === 'function') return file.text();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsText(file);
    });
  }

  function extractImageUrlsFromDataTransfer(dt) {
    if (!dt) return [];

    const uriList = dt.getData('text/uri-list') || dt.getData('text/plain') || '';
    const fromUri = uriList
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const m = line.match(IMG_SRC_START);
        return m ? m[0] : null;
      })
      .filter(Boolean);
    if (fromUri.length > 0) return fromUri;

    const html = dt.getData('text/html');
    if (html) {
      const temp = inertUtilDoc.createElement('div');
      temp.innerHTML = html;
      const fromHtml = Array.from(temp.querySelectorAll('img[src]'))
        .map((img) => img.getAttribute('src') || '')
        .filter((src) => IMG_SRC_START.test(src));
      if (fromHtml.length > 0) return fromHtml;
    }

    return [];
  }

  function getPageInsertionRef(page, x, y, excludeEl = null) {
    const children = Array.from(page.children).filter((c) => c !== excludeEl);
    if (children.length === 0) return null;

    const rects = children.map((el) => ({ el, r: el.getBoundingClientRect() }));
    for (let i = 0; i < rects.length; i++) {
      const { el, r } = rects[i];
      if (y < r.top) return el;

      const hasRowSibling = rects.some(
        (other, j) => j !== i && other.r.top < r.bottom && other.r.bottom > r.top
      );

      if (hasRowSibling) {
        if (y <= r.bottom && x < r.left + r.width / 2) return el;
      } else if (y < r.top + r.height / 2) {
        return el;
      }
    }
    return null;
  }

  function isContentEmpty(el) {
    const cleaned = (el.textContent || '').replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '').trim();
    if (cleaned.length > 0) return false;
    if (el.querySelector('img, video, audio, iframe, object, embed, hr, table')) return false;
    return true;
  }

  function placeCaret(el, at) {
    const range = document.createRange();
    if (at === 'end') {
      range.selectNodeContents(el);
      range.collapse(false);
    } else {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let firstText = null;
      let node;
      while ((node = walker.nextNode())) {
        if ((node.nodeValue || '').length > 0) {
          firstText = node;
          break;
        }
      }
      if (firstText) range.setStart(firstText, 0);
      else range.setStart(el, 0);
      range.collapse(true);
    }
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function insertPlainTextAtSelection(text) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(text);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function insertLineBreakAtCaret(containerEl) {
    if (!containerEl) return false;
    if (typeof document.execCommand === 'function') {
      try {
        if (document.execCommand('insertLineBreak')) return true;
      } catch (_) {}
    }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!containerEl.contains(range.startContainer)) return false;
    range.deleteContents();
    const br = document.createElement('br');
    range.insertNode(br);
    const nextRange = document.createRange();
    nextRange.setStartAfter(br);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    containerEl.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function removeLeadingText(root, charCount) {
    let remaining = charCount;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);

    for (const node of nodes) {
      if (remaining <= 0) break;
      const val = node.nodeValue || '';
      const trimmedLead = val.length - val.trimStart().length;
      if (trimmedLead === val.length) {
        node.nodeValue = '';
        continue;
      }
      const take = Math.min(remaining, val.length - trimmedLead);
      node.nodeValue = val.slice(0, trimmedLead) + val.slice(trimmedLead + take);
      remaining -= take;
    }
  }

  function writeClipToDataTransfer(dt, clipId, clip) {
    if (!dt) return;
    dt.setData(CLIPBOARD_MIME, clipId);
    if (clip.type === 'multi' && Array.isArray(clip.items)) {
      const plain = clip.items
        .map((item) => {
          if (item.type === 'img' && (item.r2Url || item.src)) return item.r2Url || item.src;
          if (item.type === 'input' && item.text) return item.text;
          if (item.type === 'class' && item.css) return item.css;
          return '';
        })
        .filter(Boolean)
        .join('\n');
      dt.setData('text/plain', plain);
    } else if (clip.type === 'img' && (clip.r2Url || clip.src)) {
      dt.setData('text/plain', clip.r2Url || clip.src);
    } else if (clip.type === 'input' && clip.text) {
      dt.setData('text/plain', clip.text);
    } else if (clip.type === 'class' && clip.css) {
      dt.setData('text/plain', clip.css);
    } else {
      dt.setData('text/plain', '');
    }
  }

  function deriveR2KeyFromUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      const path = parsed.pathname.replace(/^\/+/, '');
      const segments = path.split('/');
      if (
        segments.length === 2 &&
        /^[a-zA-Z0-9_\-]{1,128}$/.test(segments[0]) &&
        /^[a-zA-Z0-9_\-]{1,128}\.[a-z0-9]{2,5}$/.test(segments[1])
      ) {
        return path;
      }
    } catch (_) {}
    return '';
  }

  function extractRawR2UrlFromSrc(rawSrc) {
    if (!rawSrc || typeof rawSrc !== 'string') return '';
    try {
      const parsed = new URL(rawSrc, window.location.origin);
      if (parsed.protocol !== 'https:') return '';
      const cgiPrefix = '/cdn-cgi/image/';
      if (parsed.pathname.startsWith(cgiPrefix)) {
        const rest = parsed.pathname.slice(cgiPrefix.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx > 0) {
          const innerPath = rest.slice(slashIdx + 1).replace(/^\/+/, '');
          if (deriveR2KeyFromUrl(`${parsed.origin}/${innerPath}`)) {
            return `${parsed.origin}/${innerPath}`;
          }
        }
      }
      if (deriveR2KeyFromUrl(parsed.href)) {
        return `${parsed.origin}${parsed.pathname}`;
      }
    } catch (_) {}
    return '';
  }

  function extractFilenameFromUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) return '';
    try {
      const parsed = new URL(trimmed, window.location.href);
      const segments = parsed.pathname.split('/').filter(Boolean);
      const last = segments.length > 0 ? segments[segments.length - 1] : '';
      return last ? decodeURIComponent(last) : '';
    } catch (_) {
      const cleaned = trimmed.split(/[?#]/)[0];
      const segments = cleaned.split('/').filter(Boolean);
      const last = segments.length > 0 ? segments[segments.length - 1] : '';
      try {
        return last ? decodeURIComponent(last) : '';
      } catch (__) {
        return last;
      }
    }
  }

  function getImgFilename(img) {
    if (!img || img.tagName !== 'IMG') return '';
    const explicit = (img.dataset.filename || '').trim();
    if (explicit) return explicit;
    const alt = (img.alt || '').trim();
    if (alt) return alt;
    return extractFilenameFromUrl(img.dataset.r2Url || img.getAttribute('src') || img.src || '');
  }

  function imagesMatch(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.dataset.r2Key && b.dataset.r2Key && a.dataset.r2Key === b.dataset.r2Key) return true;
    if (a.dataset.r2Url && b.dataset.r2Url && a.dataset.r2Url === b.dataset.r2Url) return true;
    if (a.dataset.imgId && b.dataset.imgId && a.dataset.imgId === b.dataset.imgId) return true;
    const srcA = a.dataset.r2Url || a.dataset.lazySrc || a.getAttribute('src') || '';
    const srcB = b.dataset.r2Url || b.dataset.lazySrc || b.getAttribute('src') || '';
    return Boolean(srcA && srcB && !srcA.startsWith('blob:') && srcA === srcB);
  }

  function buildImgLookupIndex(container) {
    const byR2Key = new Map();
    const byR2Url = new Map();
    const byImgId = new Map();
    const bySrc = new Map();
    const imgs = container ? Array.from(container.querySelectorAll('img')) : [];
    const add = (img) => {
      if (!img || img.tagName !== 'IMG') return;
      if (img.dataset.r2Key) byR2Key.set(img.dataset.r2Key, img);
      if (img.dataset.r2Url) byR2Url.set(img.dataset.r2Url, img);
      if (img.dataset.imgId) byImgId.set(img.dataset.imgId, img);
      const src = img.dataset.r2Url || img.dataset.lazySrc || img.getAttribute('src') || '';
      if (src && !src.startsWith('blob:')) bySrc.set(src, img);
    };
    imgs.forEach(add);
    return {
      find(probe) {
        if (!probe) return null;
        const ds = probe.dataset || {};
        if (ds.r2Key && byR2Key.has(ds.r2Key)) return byR2Key.get(ds.r2Key);
        if (ds.r2Url && byR2Url.has(ds.r2Url)) return byR2Url.get(ds.r2Url);
        if (ds.imgId && byImgId.has(ds.imgId)) return byImgId.get(ds.imgId);
        const src =
          ds.r2Url ||
          ds.lazySrc ||
          (typeof probe.getAttribute === 'function' ? probe.getAttribute('src') : '') ||
          '';
        if (src && !src.startsWith('blob:') && bySrc.has(src)) return bySrc.get(src);
        return null;
      },
      add,
    };
  }

  function removeMatchingImgs(container, img) {
    Array.from(container.querySelectorAll('img')).forEach((el) => {
      if (imagesMatch(el, img)) {
        const parentGroup = el.parentElement;
        el.remove();
        if (
          parentGroup &&
          parentGroup.classList &&
          parentGroup.classList.contains('storage-group') &&
          parentGroup.querySelectorAll('img').length === 0
        ) {
          parentGroup.remove();
        }
      }
    });
  }

  function findMatchingImg(container, img) {
    return (
      Array.from(container.querySelectorAll('img')).find((el) => imagesMatch(el, img)) || null
    );
  }

  function createDivButton(className, text = '', attrs = {}) {
    const el = document.createElement('div');
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    if (className) el.className = className;
    if (text) el.textContent = text;
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    }
    Object.defineProperty(el, 'disabled', {
      get() {
        return el.classList.contains('disabled');
      },
      set(val) {
        const flag = Boolean(val);
        el.classList.toggle('disabled', flag);
        el.setAttribute('aria-disabled', flag ? 'true' : 'false');
      },
      configurable: true,
    });
    el.addEventListener(
      'click',
      (ev) => {
        if (el.disabled) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
        if (ev.detail > 0) {
          queueMicrotask(() => {
            if (document.activeElement === el) el.blur();
          });
        }
      },
      true
    );
    el.addEventListener('keydown', (ev) => {
      if (el.disabled) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        ev.stopPropagation();
        el.click();
      }
    });
    return el;
  }

  function splitCssSelectors(selList) {
    const out = [];
    let cur = '';
    let paren = 0;
    let bracket = 0;
    for (let i = 0; i < selList.length; i++) {
      const ch = selList[i];
      if (ch === '(') paren++;
      else if (ch === ')' && paren > 0) paren--;
      else if (ch === '[') bracket++;
      else if (ch === ']' && bracket > 0) bracket--;
      if (ch === ',' && paren === 0 && bracket === 0) {
        if (cur.trim()) out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  const PAGE_NUMBER_CLASS = 'page-number';
  const PAGE_NUMBER_DEFAULT_CSS =
    'page::after {\n' +
    '  content: counter(book-page);\n' +
    '  position: absolute;\n' +
    '  bottom: 2.5%;\n' +
    '  left: 50%;\n' +
    '  transform: translateX(-50%);\n' +
    '  z-index: 2;\n' +
    '  pointer-events: none;\n' +
    '  font-size: 12px;\n' +
    '  line-height: 1;\n' +
    '}';

  const TARGET_TYPE_ORDER = ['book', 'group', 'spread', 'page', 'img', 'p'];
  const TARGET_TYPE_LEVEL = {
    book: 0,
    group: 1,
    spread: 2,
    page: 2,
    img: 3,
    p: 3,
  };

  function getNotClassName(cls) {
    return cls ? `not-${cls}` : '';
  }

  function readEditableCssText(el) {
    if (!el) return '';
    const pieces = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        pieces.push(node.nodeValue || '');
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === 'BR') {
        pieces.push('\n');
        return;
      }
      const isBlock = tag === 'DIV' || tag === 'P' || tag === 'LI';
      if (isBlock && pieces.length > 0 && !pieces[pieces.length - 1].endsWith('\n')) {
        pieces.push('\n');
      }
      for (const child of Array.from(node.childNodes)) {
        walk(child);
      }
      if (isBlock && pieces.length > 0 && !pieces[pieces.length - 1].endsWith('\n')) {
        pieces.push('\n');
      }
    };
    walk(el);
    return pieces
      .join('')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();
  }

  function normalizeCssDeclarations(rawBody) {
    const cleaned = String(rawBody || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();
    if (!cleaned) return '';
    const lines = cleaned.split('\n');
    if (lines.length <= 1) return cleaned;
    return lines
      .map((line) => {
        const t = line.trim();
        if (!t) return '';
        if (t.includes(':') && !/[;{},]$/.test(t) && !t.startsWith('/*') && !t.endsWith('*/')) {
          return `${t};`;
        }
        return t;
      })
      .filter(Boolean)
      .join('\n');
  }

  function parseClassRuleBlocks(rawCss) {
    const raw = String(rawCss || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();
    if (!raw) return { topDecls: [], blocks: [] };
    if (!raw.includes('{')) {
      return { topDecls: [normalizeCssDeclarations(raw)], blocks: [] };
    }

    const topDecls = [];
    const blocks = [];
    let i = 0;
    const len = raw.length;
    while (i < len) {
      const braceIdx = raw.indexOf('{', i);
      if (braceIdx === -1) {
        const tail = normalizeCssDeclarations(raw.slice(i));
        if (tail) topDecls.push(tail);
        break;
      }
      const closeIdx = raw.indexOf('}', braceIdx + 1);
      if (closeIdx === -1) {
        const tail = normalizeCssDeclarations(raw.slice(i));
        if (tail) topDecls.push(tail);
        break;
      }
      const beforeBrace = raw.slice(i, braceIdx);
      const body = normalizeCssDeclarations(raw.slice(braceIdx + 1, closeIdx));
      const lastSemi = beforeBrace.lastIndexOf(';');
      let selectorPart = beforeBrace;
      if (lastSemi !== -1) {
        const plainPart = normalizeCssDeclarations(beforeBrace.slice(0, lastSemi + 1));
        if (plainPart) topDecls.push(plainPart);
        selectorPart = beforeBrace.slice(lastSemi + 1);
      }
      const selectors = splitCssSelectors(selectorPart);
      if (selectors.length > 0 && body) {
        blocks.push({ selectors, body });
      }
      i = closeIdx + 1;
    }
    return { topDecls, blocks };
  }

  function parseSingleTargetSelector(rawSel) {
    const sel = String(rawSel || '').trim();
    if (!sel) return null;
    if (sel.includes('&') || sel.startsWith(':')) {
      return {
        raw: sel,
        targetType: 'any',
        level: 3,
        domBase: '',
        suffix: '',
        rest: '',
        special: true,
      };
    }

    // Split leading compound selector from any descendant/combinator remainder
    let splitIdx = -1;
    let paren = 0;
    let bracket = 0;
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (ch === '(') paren++;
      else if (ch === ')' && paren > 0) paren--;
      else if (ch === '[') bracket++;
      else if (ch === ']' && bracket > 0) bracket--;
      else if (paren === 0 && bracket === 0 && (ch === ' ' || ch === '>' || ch === '+' || ch === '~')) {
        splitIdx = i;
        break;
      }
    }

    const head = splitIdx === -1 ? sel : sel.slice(0, splitIdx).trim();
    const rest = splitIdx === -1 ? '' : sel.slice(splitIdx);

    const headMatch = head.match(/^(\.?[a-zA-Z*][a-zA-Z0-9_-]*)(.*)$/);
    if (!headMatch) {
      return {
        raw: sel,
        targetType: 'any',
        level: 3,
        domBase: head,
        suffix: '',
        rest,
        special: false,
      };
    }

    const rawToken = headMatch[1];
    const tokenLower = rawToken.toLowerCase();
    const tailAfterToken = headMatch[2] || '';

    // Separate pseudo-elements (::after, ::before) so class/:not() attaches before them
    const pseudoElIdx = tailAfterToken.indexOf('::');
    const prePseudo = pseudoElIdx === -1 ? tailAfterToken : tailAfterToken.slice(0, pseudoElIdx);
    const pseudoEl = pseudoElIdx === -1 ? '' : tailAfterToken.slice(pseudoElIdx);

    let targetType = 'any';
    let level = 3;
    let domBase = rawToken;

    if (tokenLower === 'book' || tokenLower === '.book') {
      targetType = 'book';
      level = 0;
      domBase = '.book';
    } else if (
      tokenLower === 'group' ||
      tokenLower === '.group' ||
      tokenLower === 'signature' ||
      tokenLower === '.signature'
    ) {
      targetType = 'group';
      level = 1;
      domBase = '.signature:not(.newsignature):not(.ungrouped)';
    } else if (tokenLower === 'spread' || tokenLower === '.spread') {
      targetType = 'spread';
      level = 2;
      domBase = '.page:not(.ghost)';
    } else if (tokenLower === 'page' || tokenLower === '.page') {
      targetType = 'page';
      level = 2;
      domBase = '.page:not(.ghost)';
    } else if (tokenLower === 'img') {
      targetType = 'img';
      level = 3;
      domBase = 'img';
    } else if (tokenLower === 'p') {
      targetType = 'p';
      level = 3;
      domBase = 'p';
    }

    return {
      raw: sel,
      targetType,
      level,
      domBase: domBase + prePseudo,
      pseudoEl,
      rest,
      special: false,
    };
  }

  function getClassTargetInfo(rawCss) {
    const { blocks } = parseClassRuleBlocks(rawCss);
    const found = new Set();
    for (const block of blocks) {
      for (const sel of block.selectors) {
        const parsed = parseSingleTargetSelector(sel);
        if (parsed && parsed.targetType && parsed.targetType !== 'any') {
          found.add(parsed.targetType);
        }
      }
    }
    const targets = TARGET_TYPE_ORDER.filter((t) => found.has(t));
    if (targets.length === 0) {
      return {
        targets: [],
        groupLabel: 'other',
        minLevel: 0,
        maxLevel: 3,
      };
    }
    const levels = targets.map((t) => TARGET_TYPE_LEVEL[t]);
    return {
      targets,
      groupLabel: targets.join(', '),
      minLevel: Math.min(...levels),
      maxLevel: Math.max(...levels),
    };
  }

  function compileCascadingSelectorsForTarget(cls, parsed) {
    const notCls = getNotClassName(cls);
    const { special, raw, level, domBase, pseudoEl, rest } = parsed;
    if (special) {
      if (raw.includes('&')) return [raw.replace(/&/g, `.${cls}`)];
      if (raw.startsWith(':')) return [`.${cls}${raw}`];
      return [`.${cls} ${raw}`];
    }

    const tail = `${pseudoEl}${rest}`;
    const notSelf = `:where(${domBase}:not(.${notCls}))${tail}`;
    const cls2 = `${cls}.${cls}`;
    const cls3 = `${cls}.${cls}.${cls}`;
    const cls4 = `${cls}.${cls}.${cls}.${cls}`;

    if (level === 0) {
      return [`:where(${domBase}).${cls}${tail}`];
    }
    if (level === 1) {
      return [
        `:where(.book).${cls} > ${notSelf}`,
        `:where(${domBase}).${cls2}${tail}`,
      ];
    }
    if (level === 2) {
      return [
        `:where(.book).${cls} > :where(.signature:not(.${notCls})) > ${notSelf}`,
        `:where(.book).${cls} > ${notSelf}`,
        `:where(.signature).${cls2} > ${notSelf}`,
        `:where(${domBase}).${cls3}${tail}`,
      ];
    }
    // Level 3 (img, p, or custom subpage selector): deeper application has higher specificity
    if (parsed.targetType === 'img' || parsed.targetType === 'p') {
      return [
        `:where(.book).${cls} > :where(.signature:not(.${notCls})) > :where(.page:not(.${notCls})) > ${notSelf}`,
        `:where(.book).${cls} > :where(.page:not(.${notCls})) > ${notSelf}`,
        `:where(.signature).${cls2} > :where(.page:not(.${notCls})) > ${notSelf}`,
        `:where(.page).${cls3} > ${notSelf}`,
        `:where(${domBase}).${cls4}${tail}`,
      ];
    }
    return [
      `.${cls} ${raw}`,
      `${domBase}.${cls}${tail}`,
    ];
  }

  function compileUserClassCss(cls, rawCss) {
    const raw = String(rawCss || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();
    if (!cls || !raw) return '';
    if (!raw.includes('{')) {
      return `.${cls} {\n${normalizeCssDeclarations(raw)}\n}`;
    }

    const { topDecls, blocks } = parseClassRuleBlocks(raw);
    const outRules = [];

    for (const block of blocks) {
      const scoped = [];
      const seen = new Set();
      for (const sel of block.selectors) {
        const parsed = parseSingleTargetSelector(sel);
        if (!parsed) continue;
        for (const compiledSel of compileCascadingSelectorsForTarget(cls, parsed)) {
          if (compiledSel && !seen.has(compiledSel)) {
            seen.add(compiledSel);
            scoped.push(compiledSel);
          }
        }
      }
      if (scoped.length > 0 && block.body) {
        outRules.push(`${scoped.join(',\n')} {\n${block.body}\n}`);
      }
    }

    if (topDecls.length > 0) {
      outRules.unshift(`.${cls} {\n${topDecls.join('\n')}\n}`);
    }
    return outRules.join('\n');
  }

  function extractShortCssValues(decls) {
    return String(decls || '')
      .split(/[\n;]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const colonIdx = part.indexOf(':');
        if (colonIdx === -1) return part;
        const after = part.slice(colonIdx + 1).trim();
        return after || part;
      });
  }

  function extractCssKeyValuePairs(decls) {
    const pairs = [];
    const parts = String(decls || '')
      .split(/[\n;]+/)
      .map((part) => part.trim())
      .filter(Boolean);
    for (const part of parts) {
      const colonIdx = part.indexOf(':');
      if (colonIdx === -1) {
        pairs.push({ key: '', value: part });
      } else {
        pairs.push({
          key: part.slice(0, colonIdx).trim(),
          value: part.slice(colonIdx + 1).trim(),
        });
      }
    }
    return pairs;
  }

  function parseClassEditableParts(fullCss) {
    const raw = String(fullCss || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();
    if (!raw) {
      return { selectorPrefix: '', pairs: [{ key: '', value: '' }] };
    }
    if (raw.includes('{')) {
      const { topDecls, blocks } = parseClassRuleBlocks(raw);
      const selectors = [];
      const pairs = [];
      for (const d of topDecls) {
        pairs.push(...extractCssKeyValuePairs(d));
      }
      for (const block of blocks) {
        for (const s of block.selectors) {
          if (s && !selectors.includes(s)) selectors.push(s);
        }
        pairs.push(...extractCssKeyValuePairs(block.body));
      }
      return {
        selectorPrefix: selectors.join(', '),
        pairs: pairs.length > 0 ? pairs : [{ key: '', value: '' }],
      };
    }
    const pairs = extractCssKeyValuePairs(raw);
    return {
      selectorPrefix: '',
      pairs: pairs.length > 0 ? pairs : [{ key: '', value: '' }],
    };
  }

  function buildClassCssFromEditableParts(selectorPrefix, pairs) {
    const decls = [];
    for (const p of pairs || []) {
      const k = String((p && p.key) || '').trim();
      const v = String((p && p.value) || '').trim();
      if (!k || !v) continue;
      decls.push(`${k}: ${v};`);
    }
    if (decls.length === 0) return '';
    const sel = String(selectorPrefix || '').trim();
    if (sel) {
      return `${sel} {\n${decls.join('\n')}\n}`;
    }
    return decls.join('\n');
  }

  function shortenClassCss(fullCss) {
    const raw = String(fullCss || '').trim();
    if (!raw) return '';
    if (/counter\(\s*book-page\s*\)/i.test(raw)) {
      return 'numbers';
    }
    if (raw.includes('{')) {
      const { topDecls, blocks } = parseClassRuleBlocks(raw);
      const vals = [];
      for (const d of topDecls) {
        vals.push(...extractShortCssValues(d));
      }
      for (const block of blocks) {
        vals.push(...extractShortCssValues(block.body));
      }
      return vals.join('\n') || raw;
    }
    const parts = extractShortCssValues(raw);
    return parts.join('\n') || raw;
  }

  function stripTransientClasses(root) {
    const transient = [
      'preselected',
      'droppable',
      'moving',
      'currentspread',
      'currentpage',
      'currentsubpage',
      'currentoverlay',
      'before-first-anchor',
      'unused',
      'class-out-of-scope',
      'class-match-highlight',
      'class-mode-applied',
      'class-mode-active',
      'storage-shelf-hidden',
    ];
    if (root && root.classList) {
      root.classList.remove(...transient);
    }
    root
      .querySelectorAll(transient.map((c) => '.' + c).join(', '))
      .forEach((el) => {
        el.classList.remove(...transient);
      });
  }

  function formatStorageGb(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '-';
    if (bytes <= 0) return '0';
    const gb = bytes / 1_000_000_000;
    if (gb < 0.01) return gb.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    return gb.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.editorUtils = {
    MAX_HISTORY,
    INPUT_SELECTOR,
    CLASS_ITEM_SELECTOR,
    CLIPBOARD_MIME,
    IMG_SRC_START,
    IMAGE_EXT_RE,
    TEXT_EXT_RE,
    COLOR_SCHEME_STORAGE_KEY,
    VIEW_MODES,
    ZOOM_HIGH_RES_THRESHOLD,
    PUBLISH_SLUG_RE,
    RESERVED_PUBLISH_SLUGS,
    PAGE_NUMBER_CLASS,
    PAGE_NUMBER_DEFAULT_CSS,
    TARGET_TYPE_ORDER,
    TARGET_TYPE_LEVEL,
    getNotClassName,
    readEditableCssText,
    normalizeCssDeclarations,
    parseClassRuleBlocks,
    parseSingleTargetSelector,
    getClassTargetInfo,
    isImageFile,
    isTextFile,
    readFileAsText,
    extractImageUrlsFromDataTransfer,
    getPageInsertionRef,
    isContentEmpty,
    placeCaret,
    insertPlainTextAtSelection,
    insertLineBreakAtCaret,
    removeLeadingText,
    writeClipToDataTransfer,
    deriveR2KeyFromUrl,
    extractRawR2UrlFromSrc,
    extractFilenameFromUrl,
    getImgFilename,
    imagesMatch,
    buildImgLookupIndex,
    removeMatchingImgs,
    findMatchingImg,
    createDivButton,
    splitCssSelectors,
    compileUserClassCss,
    extractShortCssValues,
    extractCssKeyValuePairs,
    parseClassEditableParts,
    buildClassCssFromEditableParts,
    shortenClassCss,
    stripTransientClasses,
    formatStorageGb,
  };
})();
