(() => {
  const DEFAULT_WIDTH = 800;
  const SPREAD_WIDTH = 1600;
  const ZOOM_SCALE_THRESHOLD = 1.05;
  const PINCH_SCALE_THRESHOLD = 1.04;
  const HIT_PADDING_PX = 48;
  const INPUT_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, blockquote';

  const highResPreloads = new Map();
  const attachedRoots = new WeakSet();
  let errorFallbackInstalled = false;

  function isSafeHttpsUrl(value) {
    if (typeof value !== 'string') return false;
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  function isSafeUrl(val) {
    const trimmed = String(val || '').trim();
    if (!trimmed) return true;
    return /^(https?:|\/|\.\.?\/)/i.test(trimmed);
  }

  function normalizeRawR2Url(url) {
    if (!isSafeHttpsUrl(url)) return '';
    try {
      const parsed = new URL(url);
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

  function isSpreadImage(img) {
    return Boolean(
      img &&
        img.classList &&
        (img.classList.contains('spread-left') || img.classList.contains('spread-right'))
    );
  }

  function formatPublishedImageUrl(url, { spread = false, highRes = false } = {}) {
    const raw = normalizeRawR2Url(url);
    if (!raw) return url;
    try {
      const parsed = new URL(raw);
      if (parsed.hostname.endsWith('.r2.dev')) return raw;
      const cleanPath = parsed.pathname.replace(/^\/+/, '');
      if (!cleanPath) return raw;
      const options = highRes
        ? 'format=auto'
        : `width=${spread ? SPREAD_WIDTH : DEFAULT_WIDTH},format=auto`;
      return `${parsed.origin}/cdn-cgi/image/${options}/${cleanPath}${parsed.search}`;
    } catch (_) {
      return url;
    }
  }

  function isTransformableImage(img, curSrc) {
    if (!img) return false;
    if (img.dataset && img.dataset.r2Url) return true;
    if (typeof curSrc === 'string' && curSrc.includes('/cdn-cgi/image/')) return true;
    return false;
  }

  function applyPublishedImageUrls(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('img').forEach((img) => {
      const curSrc = img.getAttribute('src') || '';
      if (isTransformableImage(img, curSrc)) {
        const rawUrl = normalizeRawR2Url(img.dataset.r2Url || curSrc);
        if (rawUrl) {
          img.dataset.r2Url = rawUrl;
          if (img.dataset.highResLoaded !== '1') {
            const targetSrc = formatPublishedImageUrl(rawUrl, {
              spread: isSpreadImage(img),
              highRes: false,
            });
            if (targetSrc && curSrc !== targetSrc) {
              img.setAttribute('src', targetSrc);
            }
          }
        }
      } else if (!curSrc && (img.dataset.extFull || img.dataset.extThumb)) {
        img.setAttribute('src', img.dataset.extFull || img.dataset.extThumb);
      }
      if (!img.getAttribute('decoding')) {
        img.setAttribute('decoding', 'async');
      }
      img.draggable = false;
      img.removeAttribute('draggable');
    });
  }

  function installErrorFallback() {
    if (errorFallbackInstalled || typeof document === 'undefined') return;
    errorFallbackInstalled = true;
    document.addEventListener(
      'error',
      (e) => {
        const img = e.target;
        if (!(img instanceof HTMLImageElement)) return;
        const cur = img.getAttribute('src') || '';
        const rawUrl = img.dataset.r2Url || normalizeRawR2Url(cur);
        if (!rawUrl || img.dataset.r2RawFallback === '1') return;
        if (cur.includes('/cdn-cgi/image/') && cur !== rawUrl) {
          img.dataset.r2RawFallback = '1';
          img.src = rawUrl;
        }
      },
      true
    );
  }

  function restoreSignatureGroups(root, doc) {
    const book = root.querySelector('.book');
    if (!book || book.querySelector(':scope > .signature')) return;
    const pages = Array.from(book.querySelectorAll(':scope > .page:not(.ghost)'));
    if (!pages.some((p) => p.dataset.signatureStart === '1')) return;
    const sigs = [];
    let currentSig = null;
    for (const p of pages) {
      const startsSig = p.dataset.signatureStart === '1';
      if (!currentSig || startsSig) {
        currentSig = doc.createElement('div');
        const extra = [];
        if (startsSig && p.dataset.signatureStartSpread === '1') {
          extra.push('start-spread');
        } else if (!startsSig && sigs.length === 0 && book.classList.contains('start-spread')) {
          extra.push('start-spread');
        }
        if (startsSig && p.dataset.signatureClass) {
          extra.push(
            ...p.dataset.signatureClass
              .split(/\s+/)
              .map((c) => c.trim())
              .filter(Boolean)
          );
        }
        currentSig.className = ['signature', ...extra].join(' ');
        sigs.push(currentSig);
      }
      delete p.dataset.signatureStart;
      delete p.dataset.signatureStartSpread;
      delete p.dataset.signatureClass;
      currentSig.appendChild(p);
    }
    book.classList.remove('start-spread');
    book.append(...sigs);
  }

  function sanitizeBookFragment(rawHtml) {
    const doc = new DOMParser().parseFromString(String(rawHtml || ''), 'text/html');
    doc
      .querySelectorAll('script, iframe, object, embed, link, meta, base, form, style')
      .forEach((n) => n.remove());
    doc.body.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'srcdoc') {
          el.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && !isSafeUrl(attr.value)) {
          el.removeAttribute(attr.name);
        }
      }
    });

    const book = doc.body.querySelector('.book');
    if (book) {
      book.classList.remove('newbook');
      book.classList.add('currentbook');
      book
        .querySelectorAll(':scope > .book-meta, :scope > .new, :scope > .url, :scope > .publish, .page.ghost')
        .forEach((n) => n.remove());
      book
        .querySelectorAll(
          '.selected, .preselected, .writeable, .droppable, .moving, .currentspread, .currentpage, .currentsubpage, .class-match-highlight'
        )
        .forEach((el) => {
          el.classList.remove(
            'selected',
            'preselected',
            'writeable',
            'droppable',
            'moving',
            'currentspread',
            'currentpage',
            'currentsubpage',
            'class-match-highlight'
          );
        });
      book.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
        el.contentEditable = 'false';
      });
    }

    restoreSignatureGroups(doc.body, doc);
    applyPublishedImageUrls(doc.body);

    const frag = document.createDocumentFragment();
    while (doc.body.firstChild) {
      frag.appendChild(document.adoptNode(doc.body.firstChild));
    }
    return frag;
  }

  function preloadImageUrl(url) {
    let promise = highResPreloads.get(url);
    if (promise) return promise;
    promise = new Promise((resolve, reject) => {
      const loader = new Image();
      loader.decoding = 'async';
      loader.onload = () => {
        if (typeof loader.decode === 'function') {
          loader.decode().then(() => resolve(url), () => resolve(url));
        } else {
          resolve(url);
        }
      };
      loader.onerror = () => {
        highResPreloads.delete(url);
        reject(new Error('High-res preload failed'));
      };
      loader.src = url;
    });
    highResPreloads.set(url, promise);
    return promise;
  }

  function findSpreadPartner(img) {
    if (!isSpreadImage(img)) return null;
    const page = img.closest('.page');
    if (!page) return null;
    const rawUrl = img.dataset.r2Url || normalizeRawR2Url(img.getAttribute('src') || '');
    const sibling = img.classList.contains('spread-left')
      ? page.nextElementSibling
      : page.previousElementSibling;
    if (!sibling || !sibling.classList || !sibling.classList.contains('page')) return null;
    const expectedClass = img.classList.contains('spread-left') ? 'spread-right' : 'spread-left';
    const candidate = sibling.querySelector(`img.${expectedClass}`);
    if (!candidate) return null;
    if (rawUrl) {
      const candidateRaw =
        candidate.dataset.r2Url || normalizeRawR2Url(candidate.getAttribute('src') || '');
      if (candidateRaw && candidateRaw !== rawUrl) return null;
    }
    return candidate;
  }

  function upgradeSingleImageToHighRes(img) {
    if (!(img instanceof HTMLImageElement)) return;
    if (img.dataset.highResLoaded === '1' || img.dataset.highResLoading === '1') return;

    const curSrc = img.getAttribute('src') || '';
    const rawUrl = normalizeRawR2Url(img.dataset.r2Url || curSrc);
    if (!rawUrl) return;
    if (!img.dataset.r2Url) img.dataset.r2Url = rawUrl;

    const highResUrl = formatPublishedImageUrl(rawUrl, { highRes: true });
    if (!highResUrl || curSrc === highResUrl) {
      img.dataset.highResLoaded = '1';
      return;
    }

    img.dataset.highResLoading = '1';
    preloadImageUrl(highResUrl)
      .then(() => {
        if (!img.isConnected) {
          delete img.dataset.highResLoading;
          return;
        }
        img.src = highResUrl;
        img.dataset.highResLoaded = '1';
        delete img.dataset.highResLoading;
      })
      .catch(() => {
        delete img.dataset.highResLoading;
      });
  }

  function upgradeImageToHighRes(img) {
    if (!(img instanceof HTMLImageElement)) return;
    upgradeSingleImageToHighRes(img);
    const partner = findSpreadPartner(img);
    if (partner) upgradeSingleImageToHighRes(partner);
  }

  function attachZoomHighResLoader(rootEl) {
    installErrorFallback();
    const root = rootEl || document.querySelector('.books') || document.body;
    if (!root || attachedRoots.has(root)) return;
    attachedRoots.add(root);

    applyPublishedImageUrls(root);

    const baseDpr =
      typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;

    const getVisualViewportRect = () => {
      const vv = window.visualViewport;
      if (vv && typeof vv.width === 'number' && typeof vv.height === 'number') {
        return {
          left: vv.offsetLeft || 0,
          top: vv.offsetTop || 0,
          right: (vv.offsetLeft || 0) + vv.width,
          bottom: (vv.offsetTop || 0) + vv.height,
          scale: typeof vv.scale === 'number' ? vv.scale : 1,
        };
      }
      const w = window.innerWidth || 1024;
      const h = window.innerHeight || 768;
      return { left: 0, top: 0, right: w, bottom: h, scale: 1 };
    };

    const isZoomedIn = () => {
      const vvScale =
        window.visualViewport && typeof window.visualViewport.scale === 'number'
          ? window.visualViewport.scale
          : 1;
      const dprRatio =
        typeof window.devicePixelRatio === 'number' && baseDpr > 0
          ? window.devicePixelRatio / baseDpr
          : 1;
      return vvScale > ZOOM_SCALE_THRESHOLD || dprRatio > ZOOM_SCALE_THRESHOLD;
    };

    const upgradeImagesIntersectingRect = (rect, padding = 0) => {
      const imgs = root.querySelectorAll('img');
      for (const img of imgs) {
        if (img.dataset.highResLoaded === '1' || img.dataset.highResLoading === '1') continue;
        const r = img.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (
          r.right >= rect.left - padding &&
          r.left <= rect.right + padding &&
          r.bottom >= rect.top - padding &&
          r.top <= rect.bottom + padding
        ) {
          upgradeImageToHighRes(img);
        }
      }
    };

    const upgradeImagesNearPoint = (clientX, clientY, extraRect = null) => {
      const matched = new Set();

      if (
        Number.isFinite(clientX) &&
        Number.isFinite(clientY) &&
        typeof document.elementsFromPoint === 'function'
      ) {
        const hitEls = document.elementsFromPoint(clientX, clientY);
        for (const el of hitEls) {
          if (!root.contains(el)) continue;
          if (el instanceof HTMLImageElement) {
            matched.add(el);
          } else {
            const page = el.closest && el.closest('.page');
            if (page && root.contains(page)) {
              page.querySelectorAll('img').forEach((img) => matched.add(img));
            }
          }
        }
      }

      if (Number.isFinite(clientX) && Number.isFinite(clientY)) {
        const imgs = root.querySelectorAll('img');
        for (const img of imgs) {
          const r = img.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          if (
            clientX >= r.left - HIT_PADDING_PX &&
            clientX <= r.right + HIT_PADDING_PX &&
            clientY >= r.top - HIT_PADDING_PX &&
            clientY <= r.bottom + HIT_PADDING_PX
          ) {
            matched.add(img);
          }
        }
      }

      if (extraRect) {
        upgradeImagesIntersectingRect(extraRect, HIT_PADDING_PX);
      }

      if (matched.size > 0) {
        for (const img of matched) {
          upgradeImageToHighRes(img);
        }
      } else {
        // Fallback: upgrade images currently visible in viewport
        upgradeImagesIntersectingRect(getVisualViewportRect(), HIT_PADDING_PX);
      }
    };

    let viewportRafId = null;
    const scheduleViewportUpgradeCheck = () => {
      if (viewportRafId !== null) return;
      viewportRafId = window.requestAnimationFrame(() => {
        viewportRafId = null;
        if (!isZoomedIn()) return;
        upgradeImagesIntersectingRect(getVisualViewportRect(), HIT_PADDING_PX);
      });
    };

    // 1. Touch pinch zoom detection
    let pinchStartDist = 0;
    const getTouchMetrics = (touches) => {
      const t0 = touches[0];
      const t1 = touches[1];
      const dx = t1.clientX - t0.clientX;
      const dy = t1.clientY - t0.clientY;
      return {
        dist: Math.hypot(dx, dy),
        midX: (t0.clientX + t1.clientX) / 2,
        midY: (t0.clientY + t1.clientY) / 2,
        rect: {
          left: Math.min(t0.clientX, t1.clientX),
          right: Math.max(t0.clientX, t1.clientX),
          top: Math.min(t0.clientY, t1.clientY),
          bottom: Math.max(t0.clientY, t1.clientY),
        },
      };
    };

    document.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches && e.touches.length >= 2) {
          pinchStartDist = getTouchMetrics(e.touches).dist;
        }
      },
      { passive: true, capture: true }
    );

    document.addEventListener(
      'touchmove',
      (e) => {
        if (!e.touches || e.touches.length < 2) return;
        const m = getTouchMetrics(e.touches);
        if (pinchStartDist <= 0) {
          pinchStartDist = m.dist;
          return;
        }
        if (m.dist > pinchStartDist * PINCH_SCALE_THRESHOLD) {
          upgradeImagesNearPoint(m.midX, m.midY, m.rect);
        }
      },
      { passive: true, capture: true }
    );

    const resetPinch = (e) => {
      if (!e.touches || e.touches.length < 2) {
        pinchStartDist = 0;
      }
      scheduleViewportUpgradeCheck();
    };
    document.addEventListener('touchend', resetPinch, { passive: true, capture: true });
    document.addEventListener('touchcancel', resetPinch, { passive: true, capture: true });

    // 2. Trackpad / wheel zoom detection (ctrlKey for trackpad pinch & Ctrl+wheel, metaKey for Cmd+wheel)
    document.addEventListener(
      'wheel',
      (e) => {
        if ((e.ctrlKey || e.metaKey) && e.deltaY < 0) {
          upgradeImagesNearPoint(e.clientX, e.clientY);
        }
      },
      { passive: true, capture: true }
    );

    // 3. Safari gesture zoom detection (macOS trackpad & iOS touch pinch)
    document.addEventListener(
      'gesturechange',
      (e) => {
        if (typeof e.scale === 'number' && e.scale > 1.02) {
          const hasPoint =
            typeof e.clientX === 'number' &&
            typeof e.clientY === 'number' &&
            (e.clientX !== 0 || e.clientY !== 0);
          if (hasPoint) {
            upgradeImagesNearPoint(e.clientX, e.clientY);
          } else {
            upgradeImagesIntersectingRect(getVisualViewportRect(), HIT_PADDING_PX);
          }
        }
      },
      { passive: true, capture: true }
    );

    // 4. Native visualViewport zoom/pan & browser zoom detection
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', scheduleViewportUpgradeCheck, { passive: true });
      window.visualViewport.addEventListener('scroll', scheduleViewportUpgradeCheck, { passive: true });
    }
    window.addEventListener('resize', scheduleViewportUpgradeCheck, { passive: true });
    window.addEventListener('scroll', scheduleViewportUpgradeCheck, { passive: true });

    // If page opened already zoomed in, upgrade visible images immediately
    if (isZoomedIn()) {
      scheduleViewportUpgradeCheck();
    }
  }

  installErrorFallback();

  window.BookApp = window.BookApp || {};
  window.BookApp.reader = {
    DEFAULT_WIDTH,
    SPREAD_WIDTH,
    normalizeRawR2Url,
    isSpreadImage,
    formatPublishedImageUrl,
    applyPublishedImageUrls,
    sanitizeBookFragment,
    upgradeImageToHighRes,
    attachZoomHighResLoader,
  };

  // Auto-attach for static published pages (body.share-preview with pre-rendered .books)
  const autoInit = () => {
    if (document.body && document.body.classList.contains('share-preview')) {
      const booksEl = document.querySelector('.books');
      if (booksEl && booksEl.querySelector('img')) {
        attachZoomHighResLoader(booksEl);
      }
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit, { once: true });
  } else {
    autoInit();
  }
})();
