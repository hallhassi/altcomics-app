(() => {
  const MAX_HISTORY = 50;
  const INPUT_SELECTOR = 'p';
  const CLASS_ITEM_SELECTOR = '.userclass, .newclass';
  const CLIPBOARD_MIME = 'application/x-altcomics-clip';
  const IMG_SRC_START = /^https?:\/\/\S+\.(?:png|pnj|jpg|jpeg|jfif|gif|webp|bmp|avif|ico|apng)(?:[?#]\S*)?/i;
  const IMAGE_EXT_RE = /\.(?:png|pnj|jpg|jpeg|jfif|gif|webp|bmp|avif|ico|apng)$/i;
  const TEXT_EXT_RE = /\.(?:txt|md|markdown|csv|json|xml|yaml|yml|log|html?|css|js|ts|py)$/i;
  const COLOR_SCHEME_STORAGE_KEY = 'altcomics-color-scheme';
  const VIEW_MODES = ['book', 'spread', 'page'];
  const ZOOM_HIGH_RES_THRESHOLD = 1.05;
  const PUBLISH_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
  const RESERVED_PUBLISH_SLUGS = new Set([
    'index',
    '404',
    'edit',
    'reader',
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

  function isSafeHttpUrl(raw) {
    if (!raw || typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    if (!trimmed) return false;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch (_) {
      return false;
    }
  }

  function deriveExternalGalleryPairFromUrl(rawUrl) {
    if (!isSafeHttpUrl(rawUrl)) return null;
    const trimmed = rawUrl.trim();
    // Match common 300w thumbnail markers (e.g. /300w/, -300w.jpg, _300w.webp, w=300, width=300)
    const match300w = /([/_=-])300w(?=[/._?#&-]|$)/i;
    if (match300w.test(trimmed)) {
      const upgraded = trimmed.replace(match300w, '$13000w');
      if (upgraded !== trimmed && isSafeHttpUrl(upgraded)) {
        return { extThumb: trimmed, extFull: upgraded };
      }
    }
    const match3000w = /([/_=-])3000w(?=[/._?#&-]|$)/i;
    if (match3000w.test(trimmed)) {
      const thumb = trimmed.replace(match3000w, '$1300w');
      if (thumb !== trimmed && isSafeHttpUrl(thumb)) {
        return { extThumb: thumb, extFull: trimmed };
      }
    }
    return null;
  }

  function parseSrcsetCandidates(srcsetValue) {
    if (!srcsetValue || typeof srcsetValue !== 'string') return [];
    const out = [];
    for (const part of srcsetValue.split(',')) {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) continue;
      const url = tokens[0];
      if (!isSafeHttpUrl(url)) continue;
      const desc = tokens[1] || '';
      const wMatch = /^(\d+(?:\.\d+)?)w$/i.exec(desc);
      const xMatch = /^(\d+(?:\.\d+)?)x$/i.exec(desc);
      const weight = wMatch ? Number(wMatch[1]) : xMatch ? Number(xMatch[1]) * 1000 : 0;
      out.push({ url, weight });
    }
    out.sort((a, b) => a.weight - b.weight);
    return out;
  }

  function extractExternalGalleryImagesFromDataTransfer(dt) {
    if (!dt || typeof dt.getData !== 'function') return [];
    const html = dt.getData('text/html') || '';
    const imgEntries = [];
    const seenUrls = new Set();

    const pushEntry = ({ rawFull, rawThumb, rawSource, alt = '', filename = '' }) => {
      let fullUrl = isSafeHttpUrl(rawFull) ? rawFull.trim() : '';
      let thumbUrl = isSafeHttpUrl(rawThumb) ? rawThumb.trim() : '';

      // If only a 300w URL was provided (or both full & thumb point to 300w), upgrade full to 3000w
      const pairFromFull = fullUrl ? deriveExternalGalleryPairFromUrl(fullUrl) : null;
      const pairFromThumb = thumbUrl ? deriveExternalGalleryPairFromUrl(thumbUrl) : null;

      if (pairFromFull && (!thumbUrl || thumbUrl === fullUrl)) {
        thumbUrl = pairFromFull.extThumb;
        fullUrl = pairFromFull.extFull;
      } else if (pairFromThumb && (!fullUrl || fullUrl === thumbUrl)) {
        thumbUrl = pairFromThumb.extThumb;
        fullUrl = pairFromThumb.extFull;
      }

      if (!fullUrl && !thumbUrl) return;
      const extFull = fullUrl || thumbUrl;
      const extThumb = thumbUrl || extFull;
      const dedupeKey = `${extThumb}|${extFull}`;
      if (seenUrls.has(dedupeKey)) return;
      seenUrls.add(dedupeKey);

      const extSource = (rawSource || 'kevin').trim() || 'kevin';
      const cleanAlt = String(alt || '').trim();
      const cleanFilename = (
        String(filename || '').trim() ||
        cleanAlt ||
        extractFilenameFromUrl(extFull) ||
        ''
      ).trim();

      imgEntries.push({
        kind: 'img',
        type: 'ext-gallery',
        extThumb,
        extFull,
        extSource,
        src: extFull,
        alt: cleanAlt,
        filename: cleanFilename,
        mirrorToR2: false,
      });
    };

    if (html) {
      const temp = inertUtilDoc.createElement('div');
      temp.innerHTML = html;
      const seenEls = new Set();

      const collectImg = (img, fallbackSource, forceCollect = false) => {
        if (!img || img.tagName !== 'IMG' || seenEls.has(img)) return;

        const attrFull = (
          img.getAttribute('data-full-src') ||
          img.getAttribute('data-ext-full') ||
          ''
        ).trim();
        const attrThumb = (
          img.getAttribute('data-thumb-src') ||
          img.getAttribute('data-ext-thumb') ||
          ''
        ).trim();
        const attrSrc = (img.getAttribute('src') || '').trim();

        const srcsetList = [
          ...parseSrcsetCandidates(img.getAttribute('srcset') || ''),
          ...(img.parentElement && img.parentElement.tagName === 'PICTURE'
            ? Array.from(img.parentElement.querySelectorAll('source[srcset]')).flatMap((s) =>
                parseSrcsetCandidates(s.getAttribute('srcset') || '')
              )
            : []),
        ].sort((a, b) => a.weight - b.weight);

        const parentLink = img.closest ? img.closest('a[href]') : null;
        const linkHref =
          parentLink && isSafeHttpUrl(parentLink.getAttribute('href') || '')
            ? parentLink.getAttribute('href').trim()
            : '';
        const linkIsImage =
          linkHref &&
          (IMG_SRC_START.test(linkHref) || /3000w/i.test(linkHref));

        const hasExplicitGalleryAttrs = Boolean(
          forceCollect || attrFull || attrThumb || img.getAttribute('data-ext-source')
        );
        const hasSrcsetPair = srcsetList.length >= 2 && srcsetList[0].url !== srcsetList[srcsetList.length - 1].url;
        const hasLinkUpgrade = Boolean(linkIsImage && attrSrc && linkHref !== attrSrc);
        const has300wUrl = Boolean(
          deriveExternalGalleryPairFromUrl(attrSrc) ||
            deriveExternalGalleryPairFromUrl(attrThumb) ||
            deriveExternalGalleryPairFromUrl(attrFull)
        );

        if (!hasExplicitGalleryAttrs && !hasSrcsetPair && !hasLinkUpgrade && !has300wUrl) {
          return;
        }
        seenEls.add(img);

        let rawFull =
          attrFull ||
          (hasSrcsetPair ? srcsetList[srcsetList.length - 1].url : '') ||
          (hasLinkUpgrade ? linkHref : '') ||
          attrSrc;
        let rawThumb =
          attrThumb ||
          (hasSrcsetPair ? srcsetList[0].url : '') ||
          (attrSrc && attrSrc !== rawFull ? attrSrc : '') ||
          '';

        pushEntry({
          rawFull,
          rawThumb,
          rawSource: img.getAttribute('data-ext-source') || fallbackSource || 'kevin',
          alt: img.getAttribute('alt') || '',
          filename: img.getAttribute('data-filename') || '',
        });
      };

      const containers = Array.from(temp.querySelectorAll('[data-external-gallery]'));
      for (const container of containers) {
        const containerSource =
          (container.getAttribute('data-external-gallery') || '').trim() || 'kevin';
        if (container.tagName === 'IMG') {
          collectImg(container, containerSource, true);
        } else {
          container.querySelectorAll('img').forEach((img) => collectImg(img, containerSource, true));
        }
      }

      temp.querySelectorAll('img').forEach((img) => {
        const parentGallery = img.closest ? img.closest('[data-external-gallery]') : null;
        const source =
          (parentGallery && (parentGallery.getAttribute('data-external-gallery') || '').trim()) ||
          'kevin';
        collectImg(img, source, false);
      });

      if (imgEntries.length > 0) return imgEntries;
    }

    // Also check plain URL / URI-list paste of 300w/3000w gallery URLs
    const uriList = dt.getData('text/uri-list') || dt.getData('text/plain') || '';
    if (uriList && /3000?w/i.test(uriList)) {
      const lines = uriList
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));
      for (const line of lines) {
        const pair = deriveExternalGalleryPairFromUrl(line);
        if (pair) {
          pushEntry({
            rawFull: pair.extFull,
            rawThumb: pair.extThumb,
            rawSource: 'kevin',
          });
        }
      }
    }

    return imgEntries;
  }

  const DATA_IMAGE_URL_RE = /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9.=+-]+)*,/i;
  const IMAGE_PATH_EXT_RE =
    /\.(?:png|pnj|jpg|jpeg|jfif|gif|webp|bmp|avif|ico|apng|tif|tiff|heic|heif|svg|jxl)(?:[:!][a-z0-9_-]+)?$/i;
  const IMAGE_QUERY_FORMAT_RE =
    /(?:^|[?&])(?:format|fm|f|ext|type|output|imgtype)=(?:png|pnj|jpg|jpeg|jfif|gif|webp|bmp|avif|ico|apng|tif|tiff|heic|heif|svg|jxl)(?:&|$)/i;

  function isDataImageUrl(raw) {
    if (!raw || typeof raw !== 'string') return false;
    return DATA_IMAGE_URL_RE.test(raw.trim());
  }

  function decodeBasicHtmlEntities(str) {
    return String(str || '')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>');
  }

  function normalizeCandidateUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = decodeBasicHtmlEntities(raw).trim();
    if (!s) return '';

    // Unwrap matching quotes, backticks, or angle brackets (e.g. <https://...>, "https://...")
    let changed = true;
    while (changed && s.length >= 2) {
      changed = false;
      const first = s[0];
      const last = s[s.length - 1];
      if (
        (first === '<' && last === '>') ||
        (first === '"' && last === '"') ||
        (first === "'" && last === "'") ||
        (first === '`' && last === '`')
      ) {
        s = s.slice(1, -1).trim();
        changed = true;
      }
    }
    if (!s || /\s/.test(s)) return '';

    if (isDataImageUrl(s)) return s;

    if (s.startsWith('//') && s.length > 2 && !s.startsWith('///')) {
      s = `https:${s}`;
    } else if (/^www\.[a-z0-9.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(s)) {
      s = `https://${s}`;
    }

    if (!isSafeHttpUrl(s)) return '';
    try {
      const parsed = new URL(s);
      if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
        return '';
      }
      return parsed.href;
    } catch (_) {
      return '';
    }
  }

  function isLikelyImageUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    if (isDataImageUrl(trimmed)) return true;
    if (!isSafeHttpUrl(trimmed)) return false;
    if (deriveExternalGalleryPairFromUrl(trimmed)) return true;
    try {
      const parsed = new URL(trimmed);
      let decodedPath = parsed.pathname || '';
      try {
        decodedPath = decodeURIComponent(decodedPath);
      } catch (_) {}
      if (IMAGE_PATH_EXT_RE.test(decodedPath)) return true;
      if (IMAGE_QUERY_FORMAT_RE.test(parsed.search || '')) return true;
      return false;
    } catch (_) {
      return false;
    }
  }

  function makeImageCandidate(url, { explicitImage = false, alt = '' } = {}) {
    const normalized = normalizeCandidateUrl(url);
    if (!normalized) return null;
    if (isDataImageUrl(normalized)) {
      return {
        url: normalized,
        kind: 'data',
        explicitImage: true,
        needsProbe: false,
        alt: alt || '',
      };
    }
    const pair = deriveExternalGalleryPairFromUrl(normalized);
    const likely = Boolean(explicitImage || pair || isLikelyImageUrl(normalized));
    return {
      url: pair ? pair.extFull : normalized,
      extThumb: pair ? pair.extThumb : null,
      extFull: pair ? pair.extFull : null,
      extSource: pair ? 'kevin' : null,
      kind: 'http',
      explicitImage: likely,
      needsProbe: !likely,
      alt: alt || '',
    };
  }

  function extractHtmlImgCandidates(rawHtml) {
    if (!rawHtml || typeof rawHtml !== 'string' || !/<img\b/i.test(rawHtml)) return [];
    const results = [];
    const seen = new Set();
    const imgTagRe = /<img\b([^>]*?)\/?>/gi;
    let m;
    while ((m = imgTagRe.exec(rawHtml)) !== null) {
      const attrs = m[1] || '';
      const readAttr = (name) => {
        const re = new RegExp(
          `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`,
          'i'
        );
        const am = attrs.match(re);
        return am ? decodeBasicHtmlEntities(am[1] ?? am[2] ?? am[3] ?? '').trim() : '';
      };
      const alt = readAttr('alt');
      let bestUrl = '';
      const srcset = readAttr('srcset') || readAttr('data-srcset');
      if (srcset) {
        const candidates = parseSrcsetCandidates(srcset);
        if (candidates.length > 0) {
          candidates.sort((a, b) => b.weight - a.weight);
          bestUrl = candidates[0].url;
        }
      }
      if (!bestUrl) {
        bestUrl =
          readAttr('data-full-src') ||
          readAttr('data-orig-src') ||
          readAttr('data-src') ||
          readAttr('src');
      }
      const cand = makeImageCandidate(bestUrl, { explicitImage: true, alt });
      if (cand && !seen.has(cand.url)) {
        seen.add(cand.url);
        results.push(cand);
      }
    }
    return results;
  }

  function parseImageUrlCandidate(rawLine) {
    if (!rawLine || typeof rawLine !== 'string') return [];
    const s = rawLine.trim();
    if (!s) return [];

    // 1. Data URL (data:image/...)
    if (isDataImageUrl(s) && !/\s/.test(s)) {
      const c = makeImageCandidate(s, { explicitImage: true });
      return c ? [c] : [];
    }

    // 2. HTML snippet containing <img> tag(s) (with no unrelated text outside tags)
    if (/<img\b/i.test(s)) {
      const strippedText = s
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .trim();
      if (!strippedText) {
        const htmlCands = extractHtmlImgCandidates(s);
        if (htmlCands.length > 0) return htmlCands;
      }
    }

    // 3. Markdown image: ![alt](url "optional title") or ![alt](<url>)
    const mdImg = s.match(/^!\[([^\]]*)\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)$/);
    if (mdImg) {
      const c = makeImageCandidate(mdImg[2], { explicitImage: true, alt: mdImg[1] || '' });
      return c ? [c] : [];
    }

    // 4. BBCode image: [img]url[/img] or [img=...]url[/img]
    const bbImg = s.match(/^\[img(?:=[^\]]*)?\]\s*([\s\S]+?)\s*\[\/img\]$/i);
    if (bbImg) {
      const c = makeImageCandidate(bbImg[1], { explicitImage: true });
      return c ? [c] : [];
    }

    // 5. CSS url(...) or background-image: url(...);
    const cssUrl = s.match(/^(?:background(?:-image)?\s*:\s*)?url\(\s*([^)]+?)\s*\)\s*;?$/i);
    if (cssUrl) {
      const c = makeImageCandidate(cssUrl[1], { explicitImage: true });
      return c ? [c] : [];
    }

    // 6. Markdown link: [label](url)
    const mdLink = s.match(/^\[([^\]]*)\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)$/);
    if (mdLink) {
      const c = makeImageCandidate(mdLink[2], { explicitImage: false, alt: mdLink[1] || '' });
      return c ? [c] : [];
    }

    // 7. Plain, quoted, bracketed, protocol-relative, or www. single URL
    const direct = makeImageCandidate(s, { explicitImage: false });
    return direct ? [direct] : [];
  }

  function extractImageCandidatesFromText(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];
    const trimmed = rawText.trim();
    if (!trimmed) return [];

    // First try the whole input as a single formatted block (covers multi-line <img> tags or data URLs)
    const whole = parseImageUrlCandidate(trimmed);
    if (whole.length > 0) return whole;

    // Otherwise check line-by-line: only treat as image URLs if EVERY non-empty line is a URL candidate
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    if (lines.length === 0) return [];

    const all = [];
    for (const line of lines) {
      const cands = parseImageUrlCandidate(line);
      if (cands.length === 0) return [];
      all.push(...cands);
    }
    return all;
  }

  function extractImageUrlsFromDataTransfer(dt) {
    if (!dt) return [];

    const uriList = dt.getData('text/uri-list') || dt.getData('text/plain') || '';
    const textCands = extractImageCandidatesFromText(uriList).filter((c) => c.explicitImage);
    if (textCands.length > 0) {
      return textCands.map((c) => c.url);
    }

    const html = dt.getData('text/html');
    if (html) {
      const htmlCands = extractHtmlImgCandidates(html);
      if (htmlCands.length > 0) {
        return htmlCands.map((c) => c.url);
      }
      const temp = inertUtilDoc.createElement('div');
      temp.innerHTML = html;
      const fromHtml = Array.from(temp.querySelectorAll('img[src]'))
        .map((img) => normalizeCandidateUrl(img.getAttribute('src') || ''))
        .filter(Boolean);
      if (fromHtml.length > 0) return fromHtml;
    }

    return [];
  }

  function getPageInsertionRef(page, x, y, excludeEl = null) {
    const children = Array.from(page.children).filter(
      (c) => c !== excludeEl && !(c.classList && c.classList.contains('blank-page-ui'))
    );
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
          if (item.type === 'img' && (item.extFull || item.r2Url || item.src)) {
            return item.extFull || item.r2Url || item.src;
          }
          if (item.type === 'input' && item.text) return item.text;
          if (item.type === 'class' && item.css) return item.css;
          return '';
        })
        .filter(Boolean)
        .join('\n');
      dt.setData('text/plain', plain);
    } else if (clip.type === 'img' && (clip.extFull || clip.r2Url || clip.src)) {
      dt.setData('text/plain', clip.extFull || clip.r2Url || clip.src);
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

  function isExternalGalleryImg(img) {
    if (!img || img.tagName !== 'IMG') return false;
    const ds = img.dataset || {};
    return Boolean(ds.extSource || ds.extFull || ds.extThumb);
  }

  function isExternalGalleryStorageItem(el) {
    if (!el) return false;
    if (el.tagName === 'IMG') return isExternalGalleryImg(el);
    if (el.classList && el.classList.contains('storage-group')) {
      if (el.dataset && el.dataset.extSource) return true;
      const imgs = el.querySelectorAll ? Array.from(el.querySelectorAll('img')) : [];
      return imgs.length > 0 && imgs.some((img) => isExternalGalleryImg(img));
    }
    return false;
  }

  function resolveImgExtKey(img) {
    if (!img) return '';
    const ds = img.dataset || {};
    if (typeof ds.extFull === 'string' && ds.extFull.trim()) return ds.extFull.trim();
    if (typeof ds.extThumb === 'string' && ds.extThumb.trim()) return ds.extThumb.trim();
    return '';
  }

  function resolveImgR2Key(img) {
    if (!img) return '';
    const ds = img.dataset || {};
    if (ds.extFull || ds.extThumb || ds.extSource) return '';
    if (typeof ds.r2Key === 'string' && ds.r2Key.trim()) {
      return ds.r2Key.trim().replace(/^\/+/, '');
    }
    const rawFromR2Url =
      typeof ds.r2Url === 'string' && ds.r2Url.trim()
        ? extractRawR2UrlFromSrc(ds.r2Url) || ds.r2Url.trim()
        : '';
    if (rawFromR2Url) {
      const derived = deriveR2KeyFromUrl(rawFromR2Url);
      if (derived) return derived;
    }
    const rawAttrSrc =
      (typeof ds.lazySrc === 'string' && ds.lazySrc) ||
      (typeof img.getAttribute === 'function' ? img.getAttribute('src') : '') ||
      (typeof img.src === 'string' ? img.src : '') ||
      '';
    if (rawAttrSrc && !rawAttrSrc.startsWith('blob:') && !rawAttrSrc.startsWith('data:')) {
      const normalized = extractRawR2UrlFromSrc(rawAttrSrc);
      if (normalized) return deriveR2KeyFromUrl(normalized);
    }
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
    return extractFilenameFromUrl(
      img.dataset.extFull || img.dataset.r2Url || img.getAttribute('src') || img.src || ''
    );
  }

  function imagesMatch(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    const extA = resolveImgExtKey(a);
    const extB = resolveImgExtKey(b);
    if (extA && extB && extA === extB) return true;
    if (a.dataset.extThumb && b.dataset.extThumb && a.dataset.extThumb === b.dataset.extThumb) {
      return true;
    }
    const keyA = resolveImgR2Key(a);
    const keyB = resolveImgR2Key(b);
    if (keyA && keyB && keyA === keyB) return true;
    if (a.dataset.r2Url && b.dataset.r2Url && a.dataset.r2Url === b.dataset.r2Url) return true;
    if (a.dataset.imgId && b.dataset.imgId && a.dataset.imgId === b.dataset.imgId) return true;
    const srcA = a.dataset.extFull || a.dataset.r2Url || a.dataset.lazySrc || a.getAttribute('src') || '';
    const srcB = b.dataset.extFull || b.dataset.r2Url || b.dataset.lazySrc || b.getAttribute('src') || '';
    return Boolean(srcA && srcB && !srcA.startsWith('blob:') && srcA === srcB);
  }

  function buildImgLookupIndex(container) {
    const byExtKey = new Map();
    const byR2Key = new Map();
    const byR2Url = new Map();
    const byImgId = new Map();
    const bySrc = new Map();
    const imgs = container ? Array.from(container.querySelectorAll('img')) : [];
    const add = (img) => {
      if (!img || img.tagName !== 'IMG') return;
      if (img.dataset.extFull) byExtKey.set(img.dataset.extFull, img);
      if (img.dataset.extThumb) byExtKey.set(img.dataset.extThumb, img);
      const r2Key = resolveImgR2Key(img);
      if (r2Key) byR2Key.set(r2Key, img);
      if (img.dataset.r2Url) byR2Url.set(img.dataset.r2Url, img);
      if (img.dataset.imgId) byImgId.set(img.dataset.imgId, img);
      const src =
        img.dataset.extFull || img.dataset.r2Url || img.dataset.lazySrc || img.getAttribute('src') || '';
      if (src && !src.startsWith('blob:')) bySrc.set(src, img);
    };
    imgs.forEach(add);
    return {
      find(probe) {
        if (!probe) return null;
        const ds = probe.dataset || {};
        if (ds.extFull && byExtKey.has(ds.extFull)) return byExtKey.get(ds.extFull);
        if (ds.extThumb && byExtKey.has(ds.extThumb)) return byExtKey.get(ds.extThumb);
        const probeKey = resolveImgR2Key(probe);
        if (probeKey && byR2Key.has(probeKey)) return byR2Key.get(probeKey);
        if (ds.r2Url && byR2Url.has(ds.r2Url)) return byR2Url.get(ds.r2Url);
        if (ds.imgId && byImgId.has(ds.imgId)) return byImgId.get(ds.imgId);
        const src =
          ds.extFull ||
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
    '  --pn-start: 0;\n' +
    '  --pn-stop: 0;\n' +
    '}';

  function isPageNumberCss(rawCss) {
    return Boolean(rawCss && /counter\(\s*book-page\s*\)/i.test(String(rawCss)));
  }

  function computePageNumberTransform(leftVal) {
    const raw = String(leftVal || '').trim();
    if (!raw) return 'translateX(-50%)';
    const pctMatch = raw.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))%$/);
    if (pctMatch) {
      const n = parseFloat(pctMatch[1]);
      if (!Number.isFinite(n) || n === 0) return 'translateX(0%)';
      return `translateX(${Number((-n).toFixed(4))}%)`;
    }
    if (/^0(?:[a-z%]+)?$/i.test(raw)) {
      return 'translateX(0%)';
    }
    const calcPctMatch = raw.match(/^calc\(\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))%/i);
    if (calcPctMatch) {
      const n = parseFloat(calcPctMatch[1]);
      if (Number.isFinite(n)) {
        return `translateX(${n === 0 ? 0 : Number((-n).toFixed(4))}%)`;
      }
    }
    return 'translateX(0%)';
  }

  function parseNonNegativePageInt(raw, fallback = 0) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return fallback;
    if (!/^\d+$/.test(trimmed)) return fallback;
    const n = parseInt(trimmed, 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }

  const PAGE_NUMBER_CORE_PROPS = new Set(['font-size', 'bottom', 'left']);
  const PAGE_NUMBER_INTERNAL_PROPS = new Set([
    'content',
    'position',
    'transform',
    'pointer-events',
    '--pn-start',
    '--pn-stop',
  ]);

  function parsePageNumberConfig(rawCss) {
    const defaults = {
      start: 0,
      stop: 0,
      fontSize: '12px',
      bottom: '2.5%',
      left: '50%',
      transform: 'translateX(-50%)',
      extraPairs: [],
    };
    const raw = String(rawCss || '').trim();
    if (!raw) return defaults;
    const { pairs } = parseClassEditableParts(raw);
    const out = { ...defaults, extraPairs: [] };
    for (const p of pairs) {
      const origKey = String((p && p.key) || '').trim();
      const k = origKey.toLowerCase();
      const v = String((p && p.value) || '').trim();
      if (!k || !v) continue;
      if (k === '--pn-start') {
        out.start = parseNonNegativePageInt(v, 0);
      } else if (k === '--pn-stop') {
        out.stop = parseNonNegativePageInt(v, 0);
      } else if (k === 'font-size') {
        out.fontSize = v;
      } else if (k === 'bottom') {
        out.bottom = v;
      } else if (k === 'left') {
        out.left = v;
      } else if (PAGE_NUMBER_INTERNAL_PROPS.has(k)) {
        continue;
      } else if (k === 'z-index' && v === '2') {
        continue;
      } else if (k === 'line-height' && v === '1') {
        continue;
      } else {
        out.extraPairs.push({ key: origKey, value: v });
      }
    }
    out.transform = computePageNumberTransform(out.left);
    return out;
  }

  function buildPageNumberCss({
    start = 0,
    stop = 0,
    fontSize = '12px',
    bottom = '2.5%',
    left = '50%',
    extraPairs = [],
  } = {}) {
    const safeStart = parseNonNegativePageInt(start, 0);
    const safeStop = parseNonNegativePageInt(stop, 0);
    const safeFontSize = String(fontSize || '').trim() || '12px';
    const safeBottom = String(bottom || '').trim() || '2.5%';
    const safeLeft = String(left || '').trim() || '50%';
    const safeTransform = computePageNumberTransform(safeLeft);
    const cleanExtras = [];
    let hasCustomZIndex = false;
    let hasCustomLineHeight = false;
    for (const pair of Array.isArray(extraPairs) ? extraPairs : []) {
      const k = String((pair && pair.key) || '').trim();
      const v = String((pair && pair.value) || '').trim();
      if (!k || !v) continue;
      const lower = k.toLowerCase();
      if (PAGE_NUMBER_INTERNAL_PROPS.has(lower) || PAGE_NUMBER_CORE_PROPS.has(lower)) continue;
      if (lower === 'z-index') hasCustomZIndex = true;
      if (lower === 'line-height') hasCustomLineHeight = true;
      cleanExtras.push(`  ${k}: ${v};`);
    }
    const lines = [
      'page::after {',
      '  content: counter(book-page);',
      '  position: absolute;',
      `  bottom: ${safeBottom};`,
      `  left: ${safeLeft};`,
      `  transform: ${safeTransform};`,
    ];
    if (!hasCustomZIndex) lines.push('  z-index: 2;');
    lines.push('  pointer-events: none;');
    lines.push(`  font-size: ${safeFontSize};`);
    if (!hasCustomLineHeight) lines.push('  line-height: 1;');
    for (const extraLine of cleanExtras) {
      lines.push(extraLine);
    }
    lines.push(`  --pn-start: ${safeStart};`);
    lines.push(`  --pn-stop: ${safeStop};`);
    lines.push('}');
    return lines.join('\n');
  }

  const THRESHOLD_CLASS = 'threshold';
  const THRESHOLD_MIN = 0;
  const THRESHOLD_MAX = 256;
  const THRESHOLD_DEFAULT_VALUE = 128;

  function clampThresholdValue(raw, fallback = THRESHOLD_DEFAULT_VALUE) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed || !/^-?\d+$/.test(trimmed)) return fallback;
    const n = parseInt(trimmed, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(THRESHOLD_MIN, Math.min(THRESHOLD_MAX, n));
  }

  function getThresholdFilterId(value) {
    const v = clampThresholdValue(value, THRESHOLD_DEFAULT_VALUE);
    return `svg-threshold-${v}`;
  }

  function buildThresholdTableValues(value) {
    const v = clampThresholdValue(value, THRESHOLD_DEFAULT_VALUE);
    if (v <= 0) return '1';
    if (v >= 256) return '0';
    return `${'0 '.repeat(v)}${'1 '.repeat(256 - v).trimEnd()}`;
  }

  function buildThresholdSvgFilterMarkup(value) {
    const v = clampThresholdValue(value, THRESHOLD_DEFAULT_VALUE);
    const id = getThresholdFilterId(v);
    const table = buildThresholdTableValues(v);
    return (
      `<filter id="${id}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">` +
      `<feColorMatrix type="saturate" values="0"/>` +
      `<feComponentTransfer>` +
      `<feFuncR type="discrete" tableValues="${table}"/>` +
      `<feFuncG type="discrete" tableValues="${table}"/>` +
      `<feFuncB type="discrete" tableValues="${table}"/>` +
      `</feComponentTransfer>` +
      `</filter>`
    );
  }

  function isThresholdCss(rawCss) {
    const raw = String(rawCss || '').trim();
    if (!raw) return false;
    return /(?:^|[;{\s])--threshold\s*:/i.test(raw) || /url\(\s*['"]?#svg-threshold-\d+['"]?\s*\)/i.test(raw);
  }

  function parseThresholdConfig(rawCss) {
    const raw = String(rawCss || '').trim();
    if (!raw) return { value: THRESHOLD_DEFAULT_VALUE };
    const varMatch = raw.match(/--threshold\s*:\s*(-?\d+)/i);
    if (varMatch) {
      return { value: clampThresholdValue(varMatch[1], THRESHOLD_DEFAULT_VALUE) };
    }
    const urlMatch = raw.match(/#svg-threshold-(\d+)/i);
    if (urlMatch) {
      return { value: clampThresholdValue(urlMatch[1], THRESHOLD_DEFAULT_VALUE) };
    }
    const propMatch = raw.match(/(?:^|[;{\s])threshold\s*:\s*(-?\d+)/i);
    if (propMatch) {
      return { value: clampThresholdValue(propMatch[1], THRESHOLD_DEFAULT_VALUE) };
    }
    return { value: THRESHOLD_DEFAULT_VALUE };
  }

  function buildThresholdCss(value = THRESHOLD_DEFAULT_VALUE) {
    const v = clampThresholdValue(value, THRESHOLD_DEFAULT_VALUE);
    const id = getThresholdFilterId(v);
    return `--threshold: ${v};\nfilter: url(#${id});`;
  }

  const THRESHOLD_DEFAULT_CSS = buildThresholdCss(THRESHOLD_DEFAULT_VALUE);

  const TARGET_TYPE_ORDER = ['book', 'group', 'spread', 'page', 'child'];
  const TARGET_TYPE_LEVEL = {
    book: 0,
    group: 1,
    spread: 2,
    page: 2,
    child: 3,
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
    } else if (
      tokenLower === 'img' ||
      tokenLower === 'p' ||
      tokenLower === 'child' ||
      tokenLower === '*'
    ) {
      targetType = 'child';
      level = 3;
      domBase = ':is(img, p, h1, h2, h3, h4, h5, h6, blockquote)';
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
    const raw = String(rawCss || '').trim();
    if (!raw || !raw.includes('{')) {
      return {
        targets: ['child'],
        groupLabel: 'child',
        minLevel: 3,
        maxLevel: 3,
      };
    }
    const { topDecls, blocks } = parseClassRuleBlocks(raw);
    const found = new Set();
    if (topDecls.length > 0) found.add('child');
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
        targets: ['child'],
        groupLabel: 'child',
        minLevel: 3,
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

  const NORMAL_PAGE_CONTAINER_COND = ':not(.start-spread)';
  const SPREAD_PAGE_CONTAINER_COND = '.start-spread';

  function splitCssValueTokens(rawVal) {
    const tokens = [];
    let cur = '';
    let paren = 0;
    for (let i = 0; i < rawVal.length; i++) {
      const ch = rawVal[i];
      if (ch === '(') {
        paren++;
        cur += ch;
      } else if (ch === ')') {
        if (paren > 0) paren--;
        cur += ch;
      } else if (/\s/.test(ch) && paren === 0) {
        if (cur) {
          tokens.push(cur);
          cur = '';
        }
      } else {
        cur += ch;
      }
    }
    if (cur) tokens.push(cur);
    return tokens;
  }

  function formatSpreadMarginVal(rawToken, { vertical = false } = {}) {
    const t = String(rawToken || '').trim();
    if (!t || /^auto$/i.test(t) || /^[-+]?0(?:\.0+)?(?:%|px|em|rem|vw|vh|in|cm|mm|pt|pc|ch|ex)?$/i.test(t)) {
      return '0px';
    }
    if (vertical && /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)%$/.test(t)) {
      return `calc(${t} * 8.5 / 11)`;
    }
    return t;
  }

  function buildSpreadMarginVarDecls({ top, right, bottom, left, important = '' }) {
    const decls = [];
    if (top !== undefined) {
      decls.push(`--img-margin-top: ${formatSpreadMarginVal(top, { vertical: true })}${important};`);
    }
    if (right !== undefined) {
      decls.push(`--img-margin-right: ${formatSpreadMarginVal(right)}${important};`);
    }
    if (bottom !== undefined) {
      decls.push(
        `--img-margin-bottom: ${formatSpreadMarginVal(bottom, { vertical: true })}${important};`
      );
    }
    if (left !== undefined) {
      decls.push(`--img-margin-left: ${formatSpreadMarginVal(left)}${important};`);
    }
    return decls;
  }

  function parseMarginShorthandBox(rawVal) {
    let val = String(rawVal || '').trim();
    if (!val) return null;
    let important = '';
    const impMatch = val.match(/\s*!important\s*$/i);
    if (impMatch) {
      important = ' !important';
      val = val.slice(0, impMatch.index).trim();
    }
    const tokens = splitCssValueTokens(val);
    if (tokens.length === 0) return null;
    if (tokens.length === 1) {
      return { top: tokens[0], right: tokens[0], bottom: tokens[0], left: tokens[0], important };
    }
    if (tokens.length === 2) {
      return { top: tokens[0], right: tokens[1], bottom: tokens[0], left: tokens[1], important };
    }
    if (tokens.length === 3) {
      return { top: tokens[0], right: tokens[1], bottom: tokens[2], left: tokens[1], important };
    }
    return { top: tokens[0], right: tokens[1], bottom: tokens[2], left: tokens[3], important };
  }

  function parseSingleMarginValue(rawVal) {
    let val = String(rawVal || '').trim();
    if (!val) return null;
    let important = '';
    const impMatch = val.match(/\s*!important\s*$/i);
    if (impMatch) {
      important = ' !important';
      val = val.slice(0, impMatch.index).trim();
    }
    return val ? { val, important } : null;
  }

  function parseMirroredMarginValue(rawVal) {
    const parsed = parseMarginShorthandBox(rawVal);
    if (!parsed) return null;
    const { top, right: outer, bottom, left: inner, important } = parsed;
    const tokens = splitCssValueTokens(
      String(rawVal || '')
        .replace(/\s*!important\s*$/i, '')
        .trim()
    );
    if (tokens.length === 1) {
      return {
        rightDecl: `margin: ${tokens[0]}${important};`,
        leftDecl: null,
        rightBox: { top, right: outer, bottom, left: inner },
        leftBox: null,
        important,
      };
    }
    if (tokens.length === 2) {
      return {
        rightDecl: `margin: ${tokens[0]} ${tokens[1]}${important};`,
        leftDecl: null,
        rightBox: { top, right: outer, bottom, left: inner },
        leftBox: null,
        important,
      };
    }
    if (tokens.length === 3) {
      return {
        rightDecl: `margin: ${tokens[0]} ${tokens[1]} ${tokens[2]}${important};`,
        leftDecl: null,
        rightBox: { top, right: outer, bottom, left: inner },
        leftBox: null,
        important,
      };
    }
    const rightDecl = `margin: ${top} ${outer} ${bottom} ${inner}${important};`;
    const isMirrored = outer !== inner;
    const leftDecl = isMirrored ? `margin: ${top} ${inner} ${bottom} ${outer}${important};` : null;
    return {
      rightDecl,
      leftDecl,
      rightBox: { top, right: outer, bottom, left: inner },
      leftBox: isMirrored ? { top, right: inner, bottom, left: outer } : null,
      important,
    };
  }

  function isDynamicColorValue(rawVal) {
    const v = String(rawVal || '')
      .replace(/\s*!important\s*$/i, '')
      .trim()
      .toLowerCase();
    return (
      !v ||
      v === 'inherit' ||
      v === 'initial' ||
      v === 'unset' ||
      v === 'revert' ||
      v === 'revert-layer' ||
      v === 'currentcolor' ||
      v === 'canvastext' ||
      v === 'canvas' ||
      v.startsWith('light-dark(')
    );
  }

  function extractImportantSuffix(rawVal) {
    const str = String(rawVal || '').trim();
    const hasImportant = /\s*!important\s*$/i.test(str);
    return {
      val: str.replace(/\s*!important\s*$/i, '').trim(),
      important: hasImportant ? ' !important' : '',
    };
  }

  function isHorizontalCenterObjectPosition(rawVal) {
    const { val } = extractImportantSuffix(rawVal);
    if (!val) return false;
    const tokens = splitCssValueTokens(val.toLowerCase());
    if (tokens.length === 0) return false;
    const isFiftyPct = (t) => /^50(?:\.0+)?%$/.test(t);
    const isVertKw = (t) => t === 'top' || t === 'bottom';
    if (tokens.length === 1) {
      return tokens[0] === 'center' || isFiftyPct(tokens[0]);
    }
    if (tokens.length === 2) {
      const [a, b] = tokens;
      if (a === 'center' || isFiftyPct(a)) return true;
      if (isVertKw(a) && b === 'center') return true;
      return false;
    }
    if (tokens.length === 3) {
      const [a, b, c] = tokens;
      if (a === 'center' && isVertKw(b)) return true;
      if (isVertKw(a) && c === 'center') return true;
    }
    return false;
  }

  function buildSpreadFitVarDecl(rawVal) {
    const { val, important } = extractImportantSuffix(rawVal);
    if (!val) return '';
    return val.toLowerCase() === 'contain'
      ? `--img-fit-contain: var(--_sp-on, )${important};`
      : `--img-fit-contain: initial${important};`;
  }

  function buildSpreadPosCenterVarDecl(rawVal) {
    const { val, important } = extractImportantSuffix(rawVal);
    if (!val) return '';
    return isHorizontalCenterObjectPosition(val)
      ? `--img-pos-center: var(--_sp-on, )${important};`
      : `--img-pos-center: initial${important};`;
  }

  function expandClassDeclarations(
    rawBody,
    { allowColorSchemeOverride = false, allowSpreadMarginVars = false, allowSpreadImgVars = false } = {}
  ) {
    const cleaned = normalizeCssDeclarations(rawBody);
    if (!cleaned) return { baseBody: '', leftBody: '', imgOnlyBody: '', explicitColor: '' };

    const parts = [];
    let cur = '';
    let paren = 0;
    let quote = '';
    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (quote) {
        cur += ch;
        if (ch === quote && cleaned[i - 1] !== '\\') quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
      } else if (ch === '(') {
        paren++;
        cur += ch;
      } else if (ch === ')') {
        if (paren > 0) paren--;
        cur += ch;
      } else if ((ch === ';' || ch === '\n') && paren === 0) {
        if (cur.trim()) parts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur.trim());

    const baseDecls = [];
    const leftDecls = [];
    const imgOnlyDecls = [];
    let explicitColor = '';
    let hasExplicitColorScheme = false;
    let hasExplicitForcedColorAdjust = false;

    for (const part of parts) {
      const colonIdx = part.indexOf(':');
      if (colonIdx === -1) {
        baseDecls.push(part);
        continue;
      }
      const prop = part.slice(0, colonIdx).trim();
      const val = part.slice(colonIdx + 1).trim();
      const lower = prop.toLowerCase();
      if (lower === 'm') {
        const expanded = parseMirroredMarginValue(val);
        if (expanded) {
          baseDecls.push(expanded.rightDecl);
          if (allowSpreadMarginVars && expanded.rightBox) {
            baseDecls.push(
              ...buildSpreadMarginVarDecls({ ...expanded.rightBox, important: expanded.important })
            );
          }
          if (expanded.leftDecl) {
            leftDecls.push(expanded.leftDecl);
            if (allowSpreadMarginVars && expanded.leftBox) {
              leftDecls.push(
                ...buildSpreadMarginVarDecls({ ...expanded.leftBox, important: expanded.important })
              );
            }
          }
        }
      } else {
        if (lower === 'color' && !isDynamicColorValue(val)) {
          explicitColor = val;
        } else if (lower === 'color-scheme') {
          hasExplicitColorScheme = true;
        } else if (lower === 'forced-color-adjust') {
          hasExplicitForcedColorAdjust = true;
        } else if (lower === 'object-position' || lower === 'object-fit') {
          imgOnlyDecls.push(`${prop}: ${val};`);
          const toggleDecl =
            lower === 'object-fit'
              ? buildSpreadFitVarDecl(val)
              : buildSpreadPosCenterVarDecl(val);
          if (toggleDecl) imgOnlyDecls.push(toggleDecl);
        }
        baseDecls.push(`${prop}: ${val};`);
        if (allowSpreadImgVars && (lower === 'object-position' || lower === 'object-fit')) {
          const toggleDecl =
            lower === 'object-fit'
              ? buildSpreadFitVarDecl(val)
              : buildSpreadPosCenterVarDecl(val);
          if (toggleDecl) baseDecls.push(toggleDecl);
        }
        if (allowSpreadMarginVars) {
          if (lower === 'margin') {
            const box = parseMarginShorthandBox(val);
            if (box) baseDecls.push(...buildSpreadMarginVarDecls(box));
          } else if (lower === 'margin-top' || lower === 'margin-block-start') {
            const p = parseSingleMarginValue(val);
            if (p) baseDecls.push(...buildSpreadMarginVarDecls({ top: p.val, important: p.important }));
          } else if (lower === 'margin-right' || lower === 'margin-inline-end') {
            const p = parseSingleMarginValue(val);
            if (p) baseDecls.push(...buildSpreadMarginVarDecls({ right: p.val, important: p.important }));
          } else if (lower === 'margin-bottom' || lower === 'margin-block-end') {
            const p = parseSingleMarginValue(val);
            if (p) baseDecls.push(...buildSpreadMarginVarDecls({ bottom: p.val, important: p.important }));
          } else if (lower === 'margin-left' || lower === 'margin-inline-start') {
            const p = parseSingleMarginValue(val);
            if (p) baseDecls.push(...buildSpreadMarginVarDecls({ left: p.val, important: p.important }));
          } else if (lower === 'margin-inline') {
            const p = parseSingleMarginValue(val);
            if (p) {
              const toks = splitCssValueTokens(p.val);
              if (toks.length === 1) {
                baseDecls.push(
                  ...buildSpreadMarginVarDecls({ left: toks[0], right: toks[0], important: p.important })
                );
              } else if (toks.length >= 2) {
                baseDecls.push(
                  ...buildSpreadMarginVarDecls({ left: toks[0], right: toks[1], important: p.important })
                );
              }
            }
          } else if (lower === 'margin-block') {
            const p = parseSingleMarginValue(val);
            if (p) {
              const toks = splitCssValueTokens(p.val);
              if (toks.length === 1) {
                baseDecls.push(
                  ...buildSpreadMarginVarDecls({ top: toks[0], bottom: toks[0], important: p.important })
                );
              } else if (toks.length >= 2) {
                baseDecls.push(
                  ...buildSpreadMarginVarDecls({ top: toks[0], bottom: toks[1], important: p.important })
                );
              }
            }
          }
        }
      }
    }

    if (explicitColor) {
      if (allowColorSchemeOverride && !hasExplicitColorScheme) {
        baseDecls.push('color-scheme: only light;');
      }
      if (!hasExplicitForcedColorAdjust) {
        baseDecls.push('forced-color-adjust: none;');
      }
    }

    return {
      baseBody: baseDecls.join('\n'),
      leftBody: leftDecls.join('\n'),
      imgOnlyBody: imgOnlyDecls.join('\n'),
      explicitColor,
    };
  }

  function compileCascadingSelectorsForTarget(
    cls,
    parsed,
    { leftPageOnly = false, bookScope = '' } = {}
  ) {
    const notCls = getNotClassName(cls);
    const { special, raw, level, domBase, pseudoEl, rest } = parsed;
    const bookSel = bookScope ? `.book${bookScope}` : '.book';
    const bookPrefix = bookScope ? `:where(${bookSel}) ` : '';

    if (special) {
      let baseList;
      if (raw.includes('&')) baseList = [raw.replace(/&/g, `.${cls}`)];
      else if (raw.startsWith(':')) baseList = [`.${cls}${raw}`];
      else baseList = [`.${cls} ${raw}`];
      if (!leftPageOnly) {
        if (!bookScope) return baseList;
        const scopedSpecial = [];
        for (const s of baseList) {
          if (s.startsWith(`.${cls}:`)) {
            scopedSpecial.push(`:where(${bookSel})${s}`);
          }
          scopedSpecial.push(`${bookPrefix}${s}`);
        }
        return scopedSpecial;
      }
      const out = [];
      for (const s of baseList) {
        if (bookScope) {
          out.push(
            `:where(${bookSel}${NORMAL_PAGE_CONTAINER_COND}) > :where(.page:nth-child(even)) ${s}`,
            `${bookPrefix}:where(.signature${NORMAL_PAGE_CONTAINER_COND}) > :where(.page:nth-child(even)) ${s}`,
            `:where(${bookSel}${SPREAD_PAGE_CONTAINER_COND}) > :where(.page:nth-child(odd)) ${s}`,
            `${bookPrefix}:where(.signature${SPREAD_PAGE_CONTAINER_COND}) > :where(.page:nth-child(odd)) ${s}`
          );
        } else {
          out.push(
            `:where(:is(.signature, .book)${NORMAL_PAGE_CONTAINER_COND}) > :where(.page:nth-child(even)) ${s}`,
            `:where(:is(.signature, .book)${SPREAD_PAGE_CONTAINER_COND}) > :where(.page:nth-child(odd)) ${s}`
          );
        }
      }
      return out;
    }

    const tail = `${pseudoEl}${rest}`;
    const notSelf = `:where(${domBase}:not(.${notCls}))${tail}`;
    const cls2 = `${cls}.${cls}`;
    const cls3 = `${cls}.${cls}.${cls}`;
    const cls4 = `${cls}.${cls}.${cls}.${cls}`;

    if (level === 0) {
      if (leftPageOnly) return [];
      const lvl0Base = domBase === '.book' && bookScope ? bookSel : domBase;
      return [`:where(${lvl0Base}).${cls}${tail}`];
    }
    if (level === 1) {
      return leftPageOnly
        ? []
        : [
            `:where(${bookSel}).${cls} > ${notSelf}`,
            `${bookPrefix}:where(${domBase}).${cls2}${tail}`,
          ];
    }
    if (level === 2) {
      if (!leftPageOnly) {
        return [
          `:where(${bookSel}).${cls} > :where(.signature:not(.${notCls})) > ${notSelf}`,
          `:where(${bookSel}).${cls} > ${notSelf}`,
          `${bookPrefix}:where(.signature).${cls2} > ${notSelf}`,
          `${bookPrefix}:where(${domBase}).${cls3}${tail}`,
        ];
      }
      const variants = [
        { cond: NORMAL_PAGE_CONTAINER_COND, nth: ':nth-child(even)' },
        { cond: SPREAD_PAGE_CONTAINER_COND, nth: ':nth-child(odd)' },
      ];
      const out = [];
      for (const { cond, nth } of variants) {
        const leftNotSelf = `:where(${domBase}:not(.${notCls})${nth})${tail}`;
        out.push(
          `:where(${bookSel}).${cls} > :where(.signature:not(.${notCls})${cond}) > ${leftNotSelf}`,
          `:where(${bookSel}${cond}).${cls} > ${leftNotSelf}`,
          `${bookPrefix}:where(.signature${cond}).${cls2} > ${leftNotSelf}`
        );
        if (bookScope) {
          out.push(
            `:where(${bookSel}${cond}) > :where(${domBase}${nth}).${cls3}${tail}`,
            `${bookPrefix}:where(.signature${cond}) > :where(${domBase}${nth}).${cls3}${tail}`
          );
        } else {
          out.push(
            `:where(:is(.signature, .book)${cond}) > :where(${domBase}${nth}).${cls3}${tail}`
          );
        }
      }
      return out;
    }
    // Level 3 (page children: img/p, disregarding element type): deeper application has higher specificity
    if (
      parsed.targetType === 'child' ||
      parsed.targetType === 'img' ||
      parsed.targetType === 'p'
    ) {
      if (!leftPageOnly) {
        return [
          `:where(${bookSel}).${cls} > :where(.signature:not(.${notCls})) > :where(.page:not(.${notCls})) > ${notSelf}`,
          `:where(${bookSel}).${cls} > :where(.page:not(.${notCls})) > ${notSelf}`,
          `${bookPrefix}:where(.signature).${cls2} > :where(.page:not(.${notCls})) > ${notSelf}`,
          `${bookPrefix}:where(.page).${cls3} > ${notSelf}`,
          `${bookPrefix}:where(${domBase}).${cls4}${tail}`,
        ];
      }
      const variants = [
        { cond: NORMAL_PAGE_CONTAINER_COND, nth: ':nth-child(even)' },
        { cond: SPREAD_PAGE_CONTAINER_COND, nth: ':nth-child(odd)' },
      ];
      const out = [];
      for (const { cond, nth } of variants) {
        out.push(
          `:where(${bookSel}).${cls} > :where(.signature:not(.${notCls})${cond}) > :where(.page:not(.${notCls})${nth}) > ${notSelf}`,
          `:where(${bookSel}${cond}).${cls} > :where(.page:not(.${notCls})${nth}) > ${notSelf}`,
          `${bookPrefix}:where(.signature${cond}).${cls2} > :where(.page:not(.${notCls})${nth}) > ${notSelf}`
        );
        if (bookScope) {
          out.push(
            `:where(${bookSel}${cond}) > :where(.page${nth}).${cls3} > ${notSelf}`,
            `${bookPrefix}:where(.signature${cond}) > :where(.page${nth}).${cls3} > ${notSelf}`,
            `:where(${bookSel}${cond}) > :where(.page${nth}) > :where(${domBase}).${cls4}${tail}`,
            `${bookPrefix}:where(.signature${cond}) > :where(.page${nth}) > :where(${domBase}).${cls4}${tail}`
          );
        } else {
          out.push(
            `:where(:is(.signature, .book)${cond}) > :where(.page${nth}).${cls3} > ${notSelf}`,
            `:where(:is(.signature, .book)${cond}) > :where(.page${nth}) > :where(${domBase}).${cls4}${tail}`
          );
        }
      }
      return out;
    }
    if (!leftPageOnly) {
      return [
        `${bookPrefix}.${cls} ${raw}`,
        `${bookPrefix}${domBase}.${cls}${tail}`,
      ];
    }
    const variants = [
      { cond: NORMAL_PAGE_CONTAINER_COND, nth: ':nth-child(even)' },
      { cond: SPREAD_PAGE_CONTAINER_COND, nth: ':nth-child(odd)' },
    ];
    const out = [];
    for (const { cond, nth } of variants) {
      if (bookScope) {
        out.push(
          `:where(${bookSel}${cond}) > :where(.page${nth}).${cls} ${raw}`,
          `${bookPrefix}:where(.signature${cond}) > :where(.page${nth}).${cls} ${raw}`,
          `:where(${bookSel}${cond}) > :where(.page${nth}) .${cls} ${raw}`,
          `${bookPrefix}:where(.signature${cond}) > :where(.page${nth}) .${cls} ${raw}`,
          `:where(${bookSel}${cond}) > :where(.page${nth}) ${domBase}.${cls}${tail}`,
          `${bookPrefix}:where(.signature${cond}) > :where(.page${nth}) ${domBase}.${cls}${tail}`
        );
      } else {
        out.push(
          `:where(:is(.signature, .book)${cond}) > :where(.page${nth}).${cls} ${raw}`,
          `:where(:is(.signature, .book)${cond}) > :where(.page${nth}) .${cls} ${raw}`,
          `:where(:is(.signature, .book)${cond}) > :where(.page${nth}) ${domBase}.${cls}${tail}`
        );
      }
    }
    return out;
  }

  const DEFAULT_CHILD_TARGET_PARSED = {
    raw: 'child',
    targetType: 'child',
    level: 3,
    domBase: ':is(img, p, h1, h2, h3, h4, h5, h6, blockquote)',
    pseudoEl: '',
    rest: '',
    special: false,
  };

  const DEFAULT_PAGE_TARGET_PARSED = {
    raw: 'page',
    targetType: 'page',
    level: 2,
    domBase: '.page:not(.ghost)',
    pseudoEl: '',
    rest: '',
    special: false,
  };

  const DEFAULT_IMG_TARGET_PARSED = {
    raw: 'img',
    targetType: 'img',
    level: 3,
    domBase: 'img',
    pseudoEl: '',
    rest: '',
    special: false,
  };

  function compilePageTextColorOverrideRule(cls, explicitColor, { bookScope = '' } = {}) {
    if (!cls || !explicitColor) return '';
    const pageSels = compileCascadingSelectorsForTarget(cls, DEFAULT_PAGE_TARGET_PARSED, {
      bookScope,
    });
    if (pageSels.length === 0) return '';
    return `${pageSels.join(',\n')} {\n--page-text-color: ${explicitColor};\n--page-color-scheme: only light;\n--page-forced-color-adjust: none;\n}`;
  }

  function compileUserClassCss(cls, rawCss, { bookScope = '' } = {}) {
    const raw = String(rawCss || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();
    if (!cls || !raw) return '';
    if (!raw.includes('{')) {
      const { baseBody, leftBody, explicitColor } = expandClassDeclarations(raw, {
        allowColorSchemeOverride: true,
        allowSpreadMarginVars: true,
        allowSpreadImgVars: true,
      });
      const rules = [];
      if (baseBody) {
        const baseSels = compileCascadingSelectorsForTarget(cls, DEFAULT_CHILD_TARGET_PARSED, {
          bookScope,
        });
        rules.push(`${baseSels.join(',\n')} {\n${baseBody}\n}`);
      }
      if (leftBody) {
        const leftSels = compileCascadingSelectorsForTarget(cls, DEFAULT_CHILD_TARGET_PARSED, {
          leftPageOnly: true,
          bookScope,
        });
        rules.push(`${leftSels.join(',\n')} {\n${leftBody}\n}`);
      }
      if (explicitColor) {
        const pageColorRule = compilePageTextColorOverrideRule(cls, explicitColor, { bookScope });
        if (pageColorRule) rules.push(pageColorRule);
      }
      return rules.join('\n');
    }

    const { topDecls, blocks } = parseClassRuleBlocks(raw);
    const outRules = [];

    for (const block of blocks) {
      const parsedSelectors = block.selectors
        .map((sel) => parseSingleTargetSelector(sel))
        .filter(Boolean);
      const allowColorSchemeOverride =
        parsedSelectors.length > 0 &&
        parsedSelectors.every((parsed) => parsed.level === 3 || Boolean(parsed.pseudoEl));
      const allowSpreadMarginVars =
        parsedSelectors.length > 0 &&
        parsedSelectors.every((parsed) => parsed.level === 3 && !parsed.pseudoEl);
      const allowSpreadImgVars =
        parsedSelectors.length > 0 &&
        parsedSelectors.every((parsed) => (parsed.level === 3 || parsed.special) && !parsed.pseudoEl);
      const { baseBody, leftBody, imgOnlyBody, explicitColor } = expandClassDeclarations(block.body, {
        allowColorSchemeOverride,
        allowSpreadMarginVars,
        allowSpreadImgVars,
      });
      const scoped = [];
      const seen = new Set();
      const leftScoped = [];
      const leftSeen = new Set();

      for (const parsed of parsedSelectors) {
        for (const compiledSel of compileCascadingSelectorsForTarget(cls, parsed, { bookScope })) {
          if (compiledSel && !seen.has(compiledSel)) {
            seen.add(compiledSel);
            scoped.push(compiledSel);
          }
        }
        if (leftBody) {
          for (const leftSel of compileCascadingSelectorsForTarget(cls, parsed, {
            leftPageOnly: true,
            bookScope,
          })) {
            if (leftSel && !leftSeen.has(leftSel)) {
              leftSeen.add(leftSel);
              leftScoped.push(leftSel);
            }
          }
        }
      }
      if (scoped.length > 0 && baseBody) {
        outRules.push(`${scoped.join(',\n')} {\n${baseBody}\n}`);
      }
      if (leftScoped.length > 0 && leftBody) {
        outRules.push(`${leftScoped.join(',\n')} {\n${leftBody}\n}`);
      }
      if (
        imgOnlyBody &&
        parsedSelectors.some(
          (p) =>
            !p.special &&
            !p.pseudoEl &&
            !p.rest &&
            (p.targetType === 'book' ||
              p.targetType === 'group' ||
              p.targetType === 'page' ||
              p.targetType === 'spread')
        )
      ) {
        const imgSels = compileCascadingSelectorsForTarget(cls, DEFAULT_IMG_TARGET_PARSED, {
          bookScope,
        });
        if (imgSels.length > 0) {
          outRules.push(`${imgSels.join(',\n')} {\n${imgOnlyBody}\n}`);
        }
      }
      if (
        explicitColor &&
        parsedSelectors.some((p) => !p.pseudoEl && (p.targetType === 'book' || p.targetType === 'group' || p.targetType === 'page' || p.targetType === 'spread'))
      ) {
        const pageColorRule = compilePageTextColorOverrideRule(cls, explicitColor, { bookScope });
        if (pageColorRule) outRules.push(pageColorRule);
      }
    }

    if (topDecls.length > 0) {
      const { baseBody, leftBody, explicitColor } = expandClassDeclarations(topDecls.join('\n'), {
        allowColorSchemeOverride: true,
        allowSpreadMarginVars: true,
        allowSpreadImgVars: true,
      });
      const topRules = [];
      if (baseBody) {
        const baseSels = compileCascadingSelectorsForTarget(cls, DEFAULT_CHILD_TARGET_PARSED, {
          bookScope,
        });
        topRules.push(`${baseSels.join(',\n')} {\n${baseBody}\n}`);
      }
      if (leftBody) {
        const leftSels = compileCascadingSelectorsForTarget(cls, DEFAULT_CHILD_TARGET_PARSED, {
          leftPageOnly: true,
          bookScope,
        });
        topRules.push(`${leftSels.join(',\n')} {\n${leftBody}\n}`);
      }
      if (explicitColor) {
        const pageColorRule = compilePageTextColorOverrideRule(cls, explicitColor, { bookScope });
        if (pageColorRule) topRules.push(pageColorRule);
      }
      if (topRules.length > 0) {
        outRules.unshift(...topRules);
      }
    }
    if (isPageNumberCss(raw)) {
      const pnCfg = parsePageNumberConfig(raw);
      const bookSel = bookScope ? `.book${bookScope}` : '.book';
      const bookCond = `${bookSel}:is(.${cls}, :has(.${cls}))`;
      outRules.push(
        `${bookCond} {\n  counter-reset: book-page ${pnCfg.start > 0 ? -pnCfg.start : 0};\n  --pn-start: ${pnCfg.start};\n  --pn-stop: ${pnCfg.stop};\n}`
      );
      if (pnCfg.start > 0) {
        outRules.push(
          `:where(${bookCond}) > :where(.signature:not(.newsignature):not(.pending-new-sig):only-of-type) > :where(.page:not(.ghost)):nth-child(-n + ${pnCfg.start})::after,\n` +
            `:where(${bookCond}) > :where(.page:not(.ghost)):nth-child(-n + ${pnCfg.start})::after {\n  content: none !important;\n}`
        );
      }
      if (pnCfg.stop > 0) {
        outRules.push(
          `:where(${bookCond}) > :where(.signature:not(.newsignature):not(.pending-new-sig):only-of-type) > :where(.page:not(.ghost)):nth-last-child(-n + ${pnCfg.stop})::after,\n` +
            `:where(${bookCond}) > :where(.page:not(.ghost)):nth-last-child(-n + ${pnCfg.stop})::after {\n  content: none !important;\n}`
        );
      }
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
    if (isThresholdCss(raw)) {
      return 'threshold';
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

  const MARGIN_POSITION_PROPS = new Set([
    'm',
    'margin',
    'margin-top',
    'margin-right',
    'margin-bottom',
    'margin-left',
    'margin-inline',
    'margin-inline-start',
    'margin-inline-end',
    'margin-block',
    'margin-block-start',
    'margin-block-end',
    'position',
    'top',
    'right',
    'bottom',
    'left',
    'inset',
    'inset-inline',
    'inset-block',
  ]);

  const MARGIN_WRAPPER_SELECTORS = new Set(['img', 'p', 'child', '*', ':is(img, p)', 'page']);

  function isMarginPositionClassCss(rawCss) {
    const raw = String(rawCss || '').trim();
    if (!raw) return false;
    if (/counter\(\s*book-page\s*\)/i.test(raw)) return false;
    const { selectorPrefix, pairs } = parseClassEditableParts(raw);
    if (selectorPrefix) {
      const sels = splitCssSelectors(selectorPrefix);
      if (
        sels.length === 0 ||
        !sels.every((s) => MARGIN_WRAPPER_SELECTORS.has(String(s || '').trim().toLowerCase()))
      ) {
        return false;
      }
    }
    const validPairs = (pairs || []).filter((p) => p && (p.key || p.value));
    if (validPairs.length === 0) return false;
    return validPairs.every((p) => {
      const k = String(p.key || '').trim().toLowerCase();
      return Boolean(k && MARGIN_POSITION_PROPS.has(k));
    });
  }

  function stripImportantSuffix(rawVal) {
    return String(rawVal || '')
      .replace(/\s*!important\s*$/i, '')
      .trim();
  }

  function extractMarginBoxValues(rawCss) {
    const { pairs } = parseClassEditableParts(rawCss);
    const slots = [null, null, null, null];
    let mirrored = false;

    const assignBox = (rawVal) => {
      const cleaned = stripImportantSuffix(rawVal);
      const tokens = splitCssValueTokens(cleaned);
      if (tokens.length === 1) {
        slots[0] = tokens[0];
        slots[1] = tokens[0];
        slots[2] = tokens[0];
        slots[3] = tokens[0];
      } else if (tokens.length === 2) {
        slots[0] = tokens[0];
        slots[1] = tokens[1];
        slots[2] = tokens[0];
        slots[3] = tokens[1];
      } else if (tokens.length === 3) {
        slots[0] = tokens[0];
        slots[1] = tokens[1];
        slots[2] = tokens[2];
        slots[3] = tokens[1];
      } else if (tokens.length >= 4) {
        slots[0] = tokens[0];
        slots[1] = tokens[1];
        slots[2] = tokens[2];
        slots[3] = tokens[3];
      }
    };

    for (const pair of pairs || []) {
      const k = String((pair && pair.key) || '').trim().toLowerCase();
      const v = stripImportantSuffix((pair && pair.value) || '');
      if (!k || !v) continue;
      if (k === 'm') {
        mirrored = true;
        assignBox(v);
      } else if (k === 'margin' || k === 'inset') {
        assignBox(v);
      } else if (k === 'margin-top' || k === 'top') {
        slots[0] = v;
      } else if (k === 'margin-right' || k === 'margin-inline-end' || k === 'right') {
        slots[1] = v;
      } else if (k === 'margin-bottom' || k === 'bottom') {
        slots[2] = v;
      } else if (k === 'margin-left' || k === 'margin-inline-start' || k === 'left') {
        slots[3] = v;
      } else if (k === 'margin-block' || k === 'inset-block') {
        const tokens = splitCssValueTokens(v);
        if (tokens.length === 1) {
          slots[0] = tokens[0];
          slots[2] = tokens[0];
        } else if (tokens.length >= 2) {
          slots[0] = tokens[0];
          slots[2] = tokens[1];
        }
      } else if (k === 'margin-inline' || k === 'inset-inline') {
        const tokens = splitCssValueTokens(v);
        if (tokens.length === 1) {
          slots[1] = tokens[0];
          slots[3] = tokens[0];
        } else if (tokens.length >= 2) {
          slots[3] = tokens[0];
          slots[1] = tokens[1];
        }
      }
    }

    return {
      values: slots.map((s) => (s === null ? '0' : s)),
      mirrored,
    };
  }

  function buildMarginClassCss(values, { mirrored = true } = {}) {
    const raw = [0, 1, 2, 3].map((i) => String((values && values[i]) || '').trim());
    if (raw.every((v) => !v)) return '';
    const [t, o, b, i] = raw.map((v) => v || '0');
    const prop = mirrored && o !== i ? 'm' : 'margin';
    if (t === o && o === b && b === i) {
      return `${prop}: ${t};`;
    }
    if (t === b && o === i) {
      return `${prop}: ${t} ${o};`;
    }
    if (o === i) {
      return `${prop}: ${t} ${o} ${b};`;
    }
    return `${prop}: ${t} ${o} ${b} ${i};`;
  }

  function stripTransientClasses(root) {
    const transient = [
      'preselected',
      'droppable',
      'moving',
      'cut-pending',
      'currentspread',
      'currentpage',
      'currentsubpage',
      'currentoverlay',
      'before-first-anchor',
      'unused',
      'class-out-of-scope',
      'class-match-highlight',
      'class-color-active',
      'class-mode-applied',
      'class-mode-active',
      'margin-backed-hidden',
      'margin-edit-preview',
      'threshold-backed-hidden',
      'threshold-edit-preview',
      'userclass-edit-preview',
      'storage-shelf-hidden',
      'shelf-hidden',
      'css-invalid',
      'page-number-out-of-range',
    ];
    const cleanNode = (el) => {
      if (!el || !el.classList) return;
      el.classList.remove(...transient);
      if (el.style) {
        el.style.removeProperty('--class-ring-shadow');
        el.style.removeProperty('--class-color');
        if (el.getAttribute && el.getAttribute('style') === '') {
          el.removeAttribute('style');
        }
      }
    };
    cleanNode(root);
    if (root && root.querySelectorAll) {
      root
        .querySelectorAll(
          transient.map((c) => '.' + c).join(', ') + ', [style*="--class-ring-shadow"], [style*="--class-color"]'
        )
        .forEach(cleanNode);
    }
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
    isPageNumberCss,
    computePageNumberTransform,
    parsePageNumberConfig,
    buildPageNumberCss,
    THRESHOLD_CLASS,
    THRESHOLD_MIN,
    THRESHOLD_MAX,
    THRESHOLD_DEFAULT_VALUE,
    THRESHOLD_DEFAULT_CSS,
    clampThresholdValue,
    getThresholdFilterId,
    buildThresholdTableValues,
    buildThresholdSvgFilterMarkup,
    isThresholdCss,
    parseThresholdConfig,
    buildThresholdCss,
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
    isSafeHttpUrl,
    isDataImageUrl,
    normalizeCandidateUrl,
    isLikelyImageUrl,
    extractHtmlImgCandidates,
    parseImageUrlCandidate,
    extractImageCandidatesFromText,
    extractExternalGalleryImagesFromDataTransfer,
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
    isExternalGalleryImg,
    isExternalGalleryStorageItem,
    resolveImgExtKey,
    resolveImgR2Key,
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
    isMarginPositionClassCss,
    extractMarginBoxValues,
    buildMarginClassCss,
    stripTransientClasses,
    formatStorageGb,
    normalizeBookOriginals,
    resolveOriginalsHref,
    dedupeBookTitle,
  };

  function dedupeBookTitle(rawTitle, existingTitles = []) {
    const clean = String(rawTitle || '')
      .replace(/[\r\n\u2028\u2029]+/g, ' ')
      .trim()
      .slice(0, 200);
    if (!clean) return '';
    const used = new Set();
    if (existingTitles) {
      for (const item of existingTitles) {
        const norm = String(item || '')
          .replace(/[\r\n\u2028\u2029]+/g, ' ')
          .trim()
          .toLowerCase();
        if (norm) used.add(norm);
      }
    }
    if (!used.has(clean.toLowerCase())) return clean;
    const suffixMatch = /^(.*?)\s+(\d+)$/.exec(clean);
    const base = suffixMatch && suffixMatch[1].trim() ? suffixMatch[1].trim() : clean;
    let n = suffixMatch && suffixMatch[2] ? Math.max(2, parseInt(suffixMatch[2], 10) + 1) : 2;
    let candidate = `${base} ${n}`;
    while (used.has(candidate.toLowerCase())) {
      n += 1;
      candidate = `${base} ${n}`;
    }
    return candidate.slice(0, 200);
  }

  function normalizeBookOriginals(rawVal) {
    const val = String(rawVal || '')
      .replace(/[\r\n\u2028\u2029]+/g, ' ')
      .trim()
      .slice(0, 300);
    if (!val) return '';
    try {
      const baseOrigin =
        typeof window !== 'undefined' && window.location && window.location.origin
          ? window.location.origin
          : 'https://example.invalid';
      const parsed = new URL(val, baseOrigin);
      const shareParam = (parsed.searchParams.get('share') || '').trim();
      if (/^[a-zA-Z0-9_-]{6,128}$/.test(shareParam)) {
        return `?share=${shareParam}`;
      }
    } catch (_) {}
    const match = val.match(/(?:^|[?&])share=([a-zA-Z0-9_-]{6,128})(?:$|[&#])/);
    if (match && match[1]) {
      return `?share=${match[1]}`;
    }
    if (/^[a-zA-Z0-9_-]{12,128}$/.test(val)) {
      return `?share=${val}`;
    }
    return val;
  }

  function resolveOriginalsHref(rawVal, locationLike) {
    const val = normalizeBookOriginals(rawVal);
    if (!val) return '';
    const loc = locationLike || (typeof window !== 'undefined' ? window.location : null);
    const origin = loc && loc.origin ? loc.origin : '';
    const pathname = loc && typeof loc.pathname === 'string' ? loc.pathname : '/';
    if (/^\?share=[a-zA-Z0-9_-]{6,128}$/.test(val)) {
      return origin ? `${origin}${pathname}${val}` : val;
    }
    if (/^\/[a-zA-Z0-9_-]{1,64}(?:\?.*)?$/.test(val)) {
      return origin ? `${origin}${val}` : val;
    }
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch (_) {}
    return '';
  }
})();
