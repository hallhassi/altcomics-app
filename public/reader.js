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
      img.setAttribute('loading', 'eager');
      img.loading = 'eager';
      if (!img.getAttribute('decoding')) {
        img.setAttribute('decoding', 'async');
      }
      img.draggable = false;
      img.setAttribute('draggable', 'false');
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
    if (book) {
      const descEl = book.querySelector(':scope > .book-description');
      const descText =
        (book.dataset && book.dataset.bookDescription ? book.dataset.bookDescription : '') ||
        (descEl ? descEl.textContent : '');
      const cleanDesc = String(descText || '')
        .replace(/\r\n?|\u2028|\u2029/g, '\n')
        .trim();
      if (cleanDesc) {
        book.dataset.bookDescription = cleanDesc;
      } else {
        delete book.dataset.bookDescription;
      }
      if (descEl) {
        descEl.remove();
      }
    }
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

  function upgradeSingleImageImmediately(img) {
    if (!(img instanceof HTMLImageElement)) return;
    if (img.dataset.highResLoaded === '1') return;

    const curSrc = img.getAttribute('src') || '';
    const rawUrl = normalizeRawR2Url(img.dataset.r2Url || curSrc);
    let highResUrl = '';
    if (rawUrl) {
      if (!img.dataset.r2Url) img.dataset.r2Url = rawUrl;
      highResUrl =
        img.dataset.r2RawFallback === '1'
          ? rawUrl
          : formatPublishedImageUrl(rawUrl, { highRes: true });
    } else if (img.dataset.extFull) {
      highResUrl = img.dataset.extFull;
    }

    if (!highResUrl || curSrc === highResUrl) {
      img.dataset.highResLoaded = '1';
      delete img.dataset.highResLoading;
      return;
    }

    delete img.dataset.highResLoading;
    img.dataset.highResLoaded = '1';
    img.src = highResUrl;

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

    // 5. Right-click / long-press: synchronously switch img.src to high-res before the browser
    // reads it for "Open image in new tab", "Save image as...", or "Copy image address".
    const handleContextUpgrade = (target) => {
      if (!(target instanceof HTMLImageElement) || !root.contains(target)) return;
      upgradeSingleImageImmediately(target);
    };

    root.addEventListener(
      'mousedown',
      (e) => {
        if (e.button === 2 || (e.button === 0 && e.ctrlKey)) handleContextUpgrade(e.target);
      },
      { passive: true, capture: true }
    );
    root.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button === 2 || (e.button === 0 && e.ctrlKey)) handleContextUpgrade(e.target);
      },
      { passive: true, capture: true }
    );
    root.addEventListener(
      'contextmenu',
      (e) => {
        handleContextUpgrade(e.target);
      },
      { passive: true, capture: true }
    );

    let longPressTimer = null;
    let longPressStartX = 0;
    let longPressStartY = 0;
    const cancelLongPress = () => {
      if (longPressTimer !== null) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };
    root.addEventListener(
      'touchstart',
      (e) => {
        cancelLongPress();
        if (!e.touches || e.touches.length !== 1) return;
        const target = e.target;
        if (!(target instanceof HTMLImageElement) || !root.contains(target)) return;
        longPressStartX = e.touches[0].clientX;
        longPressStartY = e.touches[0].clientY;
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          upgradeSingleImageImmediately(target);
        }, 220);
      },
      { passive: true, capture: true }
    );
    root.addEventListener(
      'touchmove',
      (e) => {
        if (longPressTimer === null) return;
        if (!e.touches || e.touches.length !== 1) {
          cancelLongPress();
          return;
        }
        const dx = e.touches[0].clientX - longPressStartX;
        const dy = e.touches[0].clientY - longPressStartY;
        if (Math.hypot(dx, dy) > 10) cancelLongPress();
      },
      { passive: true, capture: true }
    );
    root.addEventListener('touchend', cancelLongPress, { passive: true, capture: true });
    root.addEventListener('touchcancel', cancelLongPress, { passive: true, capture: true });

    // If page opened already zoomed in, upgrade visible images immediately
    if (isZoomedIn()) {
      scheduleViewportUpgradeCheck();
    }
  }

  installErrorFallback();

  // Triple-tap anywhere on screen (outside edit mode and interactive controls) opens /?edit
  let tripleTapInstalled = false;
  function installTripleTapToEdit() {
    if (tripleTapInstalled || typeof document === 'undefined' || typeof window === 'undefined') return;
    if (window.__ALTCOMICS_MODE__ === 'edit') return;
    tripleTapInstalled = true;

    const MAX_TAP_INTERVAL_MS = 450;
    const MAX_TAP_HOLD_MS = 320;
    const MAX_TAP_MOVE_PX = 18;
    const MAX_TAP_DIST_PX = 80;
    const IGNORE_SELECTOR = 'a, button, input, textarea, select, [role="button"], .pwa-ios-modal';

    const activePointers = new Map();
    let maxConcurrentPointers = 0;
    let tapHistory = [];

    document.addEventListener(
      'pointerdown',
      (e) => {
        if (window.__ALTCOMICS_MODE__ === 'edit') return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        activePointers.set(e.pointerId, {
          x: e.clientX,
          y: e.clientY,
          t: Date.now(),
          target: e.target,
        });
        if (activePointers.size > maxConcurrentPointers) {
          maxConcurrentPointers = activePointers.size;
        }
      },
      { passive: true, capture: true }
    );

    const handlePointerEnd = (e, cancelled) => {
      const start = activePointers.get(e.pointerId);
      activePointers.delete(e.pointerId);
      const wasMultiTouch = maxConcurrentPointers > 1;
      if (activePointers.size === 0) {
        maxConcurrentPointers = 0;
      }

      if (cancelled || wasMultiTouch || !start) {
        if (wasMultiTouch) tapHistory = [];
        return;
      }
      if (window.__ALTCOMICS_MODE__ === 'edit') return;

      const targetEl = e.target instanceof Element ? e.target : null;
      if (targetEl && targetEl.closest(IGNORE_SELECTOR)) {
        tapHistory = [];
        return;
      }

      const now = Date.now();
      const dt = now - start.t;
      const moveDist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (dt > MAX_TAP_HOLD_MS || moveDist > MAX_TAP_MOVE_PX) {
        tapHistory = [];
        return;
      }

      const prev = tapHistory.length > 0 ? tapHistory[tapHistory.length - 1] : null;
      if (
        prev &&
        (now - prev.t > MAX_TAP_INTERVAL_MS ||
          Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > MAX_TAP_DIST_PX)
      ) {
        tapHistory = [];
      }

      tapHistory.push({ t: now, x: e.clientX, y: e.clientY });
      if (tapHistory.length >= 3) {
        tapHistory = [];
        window.location.href = `${window.location.origin}/?edit`;
      }
    };

    document.addEventListener('pointerup', (e) => handlePointerEnd(e, false), {
      passive: true,
      capture: true,
    });
    document.addEventListener('pointercancel', (e) => handlePointerEnd(e, true), {
      passive: true,
      capture: true,
    });
  }

  // PWA install prompt controller (handles beforeinstallprompt, standalone detection, and iOS guide)
  function createPwaInstallController() {
    let deferredPrompt = null;
    let isInstalled = false;
    let iosModalEl = null;
    const listeners = new Set();

    const detectStandalone = () =>
      typeof window !== 'undefined' &&
      ((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
        window.navigator.standalone === true);

    const detectIOS = () =>
      typeof navigator !== 'undefined' &&
      /iphone|ipad|ipod/i.test(navigator.userAgent || '') &&
      !(window.MSStream);

    isInstalled = detectStandalone();
    const isIOS = detectIOS();

    const notify = () => {
      for (const fn of listeners) {
        try {
          fn();
        } catch (_) {}
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;
        notify();
      });

      window.addEventListener('appinstalled', () => {
        isInstalled = true;
        deferredPrompt = null;
        closeIOSGuide();
        notify();
      });
    }

    const closeIOSGuide = () => {
      if (iosModalEl && iosModalEl.parentNode) {
        iosModalEl.parentNode.removeChild(iosModalEl);
      }
      iosModalEl = null;
    };

    const openIOSGuide = () => {
      if (typeof document === 'undefined') return;
      closeIOSGuide();
      const overlay = document.createElement('div');
      overlay.className = 'pwa-ios-modal';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', 'Install app on iOS');
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,0.55);';

      const card = document.createElement('div');
      card.style.cssText =
        'max-width:320px;width:100%;padding:18px;background:Canvas;color:CanvasText;border:1px solid rgba(128,128,128,0.5);font-family:monospace;font-size:13px;line-height:1.6;';

      const title = document.createElement('p');
      title.textContent = 'save altcomics as an app';
      title.style.cssText = 'margin:0 0 10px;font-weight:bold;';

      const steps = document.createElement('p');
      steps.textContent = '1. tap share in safari. 2. tap "add to home screen".';
      steps.style.cssText = 'margin:0 0 14px;';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = 'close';
      closeBtn.style.cssText =
        'font:inherit;color:inherit;background:transparent;border:1px solid currentColor;padding:5px 12px;cursor:pointer;';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeIOSGuide();
      });

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeIOSGuide();
      });

      card.append(title, steps, closeBtn);
      overlay.appendChild(card);
      document.body.appendChild(overlay);
      iosModalEl = overlay;
    };

    const promptInstall = async () => {
      if (isInstalled) return false;
      if (deferredPrompt) {
        const promptEvent = deferredPrompt;
        deferredPrompt = null;
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice.catch(() => ({ outcome: 'dismissed' }));
        if (choice && choice.outcome === 'accepted') {
          isInstalled = true;
        }
        notify();
        return Boolean(choice && choice.outcome === 'accepted');
      }
      if (isIOS) {
        openIOSGuide();
        return true;
      }
      return false;
    };

    const canShow = () => !isInstalled && (Boolean(deferredPrompt) || isIOS);

    const wireButton = (btn) => {
      if (!btn) return () => {};
      const sync = () => {
        const visible = canShow();
        btn.hidden = !visible;
        btn.style.display = visible ? '' : 'none';
      };
      const onClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        void promptInstall();
      };
      btn.addEventListener('click', onClick);
      listeners.add(sync);
      sync();
      return () => {
        btn.removeEventListener('click', onClick);
        listeners.delete(sync);
      };
    };

    return {
      canShow,
      isInstalled: () => isInstalled,
      isIOS: () => isIOS,
      promptInstall,
      openIOSGuide,
      closeIOSGuide,
      wireButton,
    };
  }

  const pwa = createPwaInstallController();
  installTripleTapToEdit();

  function buildReaderThresholdTableValues(v) {
    const clamped = Math.max(0, Math.min(256, v));
    if (clamped <= 0) return '1';
    if (clamped >= 256) return '0';
    return `${'0 '.repeat(clamped)}${'1 '.repeat(256 - clamped).trimEnd()}`;
  }

  function syncThresholdSvgFilters(cssText) {
    if (typeof document === 'undefined' || !document.body) return;
    const raw = String(cssText || '');
    const values = new Set();
    const re = /svg-threshold-(\d+)/g;
    let match;
    while ((match = re.exec(raw))) {
      const n = parseInt(match[1], 10);
      if (Number.isFinite(n) && n >= 0 && n <= 256) {
        values.add(n);
      }
    }
    let svg = document.getElementById('threshold-svg-filters');
    if (values.size === 0) {
      if (svg) svg.remove();
      return;
    }
    const SVG_NS = 'http://www.w3.org/2000/svg';
    if (!svg) {
      svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('id', 'threshold-svg-filters');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.style.cssText =
        'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;';
      document.body.appendChild(svg);
    }
    const wantedIds = new Set();
    for (const v of values) {
      const id = `svg-threshold-${v}`;
      wantedIds.add(id);
      if (svg.querySelector(`#${id}`)) continue;
      const filter = document.createElementNS(SVG_NS, 'filter');
      filter.setAttribute('id', id);
      filter.setAttribute('x', '0%');
      filter.setAttribute('y', '0%');
      filter.setAttribute('width', '100%');
      filter.setAttribute('height', '100%');
      filter.setAttribute('color-interpolation-filters', 'sRGB');

      const sat = document.createElementNS(SVG_NS, 'feColorMatrix');
      sat.setAttribute('type', 'saturate');
      sat.setAttribute('values', '0');

      const transfer = document.createElementNS(SVG_NS, 'feComponentTransfer');
      const table = buildReaderThresholdTableValues(v);
      for (const tag of ['feFuncR', 'feFuncG', 'feFuncB']) {
        const fn = document.createElementNS(SVG_NS, tag);
        fn.setAttribute('type', 'discrete');
        fn.setAttribute('tableValues', table);
        transfer.appendChild(fn);
      }
      filter.append(sat, transfer);
      svg.appendChild(filter);
    }
    Array.from(svg.children).forEach((child) => {
      if (!wantedIds.has(child.id)) child.remove();
    });
  }

  const ICON_SVG_NS = 'http://www.w3.org/2000/svg';
  const SHARED_LUCIDE_SHAPES = {
    undo: [
      ['path', { d: 'M3 7v6h6' }],
      ['path', { d: 'M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13' }],
    ],
    redo: [
      ['path', { d: 'M21 7v6h-6' }],
      ['path', { d: 'M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7' }],
    ],
    clipboard: [
      ['rect', { width: '8', height: '4', x: '8', y: '2', rx: '1', ry: '1' }],
      ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' }],
    ],
    'clipboard-minus': [
      ['rect', { width: '8', height: '4', x: '8', y: '2', rx: '1', ry: '1' }],
      ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' }],
      ['path', { d: 'M9 14h6' }],
    ],
    'clipboard-plus': [
      ['rect', { width: '8', height: '4', x: '8', y: '2', rx: '1', ry: '1' }],
      ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' }],
      ['path', { d: 'M9 14h6' }],
      ['path', { d: 'M12 17v-6' }],
    ],
    trash: [
      ['path', { d: 'M3 6h18' }],
      ['path', { d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }],
      ['path', { d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' }],
    ],
    sun: [
      ['circle', { cx: '12', cy: '12', r: '4' }],
      ['path', { d: 'M12 2v2' }],
      ['path', { d: 'M12 20v2' }],
      ['path', { d: 'm4.93 4.93 1.41 1.41' }],
      ['path', { d: 'm17.66 17.66 1.41 1.41' }],
      ['path', { d: 'M2 12h2' }],
      ['path', { d: 'M20 12h2' }],
      ['path', { d: 'm6.34 17.66-1.41 1.41' }],
      ['path', { d: 'm19.07 4.93-1.41 1.41' }],
    ],
    moon: [
      ['path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' }],
    ],
    share: [
      ['path', { d: 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8' }],
      ['polyline', { points: '16 6 12 2 8 6' }],
      ['line', { x1: '12', x2: '12', y1: '2', y2: '15' }],
    ],
    download: [
      ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
      ['polyline', { points: '7 10 12 15 17 10' }],
      ['line', { x1: '12', x2: '12', y1: '15', y2: '3' }],
    ],
    check: [
      ['path', { d: 'M20 6 9 17l-5-5' }],
    ],
    house: [
      ['path', { d: 'M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8' }],
      ['path', { d: 'M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }],
    ],
  };

  function createLucideIcon(name) {
    const svg = document.createElementNS(ICON_SVG_NS, 'svg');
    svg.setAttribute('class', 'lucide-icon');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const shapes = SHARED_LUCIDE_SHAPES[name] || [];
    for (const [tag, attrs] of shapes) {
      const node = document.createElementNS(ICON_SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, v);
      }
      svg.appendChild(node);
    }
    return svg;
  }

  function setButtonIcon(btn, iconName) {
    if (!btn) return;
    btn.replaceChildren(createLucideIcon(iconName));
  }

  function syncReaderPageNumberBounds(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const books = root.classList && root.classList.contains('book')
      ? [root]
      : Array.from(root.querySelectorAll('.book'));
    for (const bookEl of books) {
      const cs = getComputedStyle(bookEl);
      const start = Math.max(0, parseInt(cs.getPropertyValue('--pn-start').trim(), 10) || 0);
      const stop = Math.max(0, parseInt(cs.getPropertyValue('--pn-stop').trim(), 10) || 0);
      const pages = Array.from(bookEl.querySelectorAll('.page:not(.ghost)')).filter((p) => {
        const sig = p.closest('.signature');
        return !sig || (!sig.classList.contains('newsignature') && !sig.classList.contains('pending-new-sig'));
      });
      const total = pages.length;
      pages.forEach((p, idx) => {
        const outOfRange = (start > 0 && idx < start) || (stop > 0 && idx >= total - stop);
        p.classList.toggle('page-number-out-of-range', outOfRange);
      });
    }
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.pwa = pwa;
  window.BookApp.icons = {
    createLucideIcon,
    setButtonIcon,
  };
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
    syncThresholdSvgFilters,
    syncReaderPageNumberBounds,
  };

  // Auto-attach for static published pages (body.share-preview with pre-rendered .books)
  const autoInit = () => {
    if (document.body && document.body.classList.contains('share-preview')) {
      const styleEl = document.getElementById('user-classes-style');
      if (styleEl) syncThresholdSvgFilters(styleEl.textContent || '');
      const booksEl = document.querySelector('.books');
      if (booksEl) {
        syncReaderPageNumberBounds(booksEl);
        if (booksEl.querySelector('img')) {
          attachZoomHighResLoader(booksEl);
        }
      }
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit, { once: true });
  } else {
    autoInit();
  }
})();
