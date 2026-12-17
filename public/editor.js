(() => {
  const { EditorStorage, exportPagesToPdf, cloud } = window.BookApp;
  const shareParam = new URLSearchParams(window.location.search).get('share');
  const isSharePreview = Boolean(shareParam);
  const host = window.location.hostname;
  const isDevHost = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app');

  const MAX_HISTORY = 50;
  const INPUT_SELECTOR = '.input';
  const CLASS_ITEM_SELECTOR = '.userclass, .newclass';
  const CLIPBOARD_MIME = 'application/x-altcomics-clip';
  const IMG_SRC_START = /^https?:\/\/\S+\.(?:png|pnj|jpg|jpeg|jfif|gif|webp|bmp|avif|ico|apng)(?:[?#]\S*)?/i;
  const IMAGE_EXT_RE = /\.(?:png|pnj|jpg|jpeg|jfif|gif|webp|bmp|avif|ico|apng)$/i;
  const TEXT_EXT_RE = /\.(?:txt|md|markdown|csv|json|xml|yaml|yml|log|html?|css|js|ts|py)$/i;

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
      const temp = inertDoc.createElement('div');
      temp.innerHTML = html;
      const fromHtml = Array.from(temp.querySelectorAll('img[src]'))
        .map((img) => img.getAttribute('src') || '')
        .filter((src) => IMG_SRC_START.test(src));
      if (fromHtml.length > 0) return fromHtml;
    }

    return [];
  }

  function getHalfAtPoint(el, x, y, useHorizontal = false) {
    const r =
      el && el.classList && el.classList.contains('signature')
        ? getSignatureRect(el) || el.getBoundingClientRect()
        : el.getBoundingClientRect();
    return useHorizontal
      ? x < r.left + r.width / 2 ? 'before' : 'after'
      : y < r.top + r.height / 2 ? 'before' : 'after';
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

  const storage = new EditorStorage();
  const inertDoc = document.implementation.createHTMLDocument('');

  const trayUnloadTimers = new WeakMap();
  const trayObservedImgs = new WeakSet();
  const trayImageObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              const img = entry.target;
              if (!(img instanceof HTMLImageElement)) continue;
              const pendingUnload = trayUnloadTimers.get(img);
              if (entry.isIntersecting) {
                if (pendingUnload) {
                  clearTimeout(pendingUnload);
                  trayUnloadTimers.delete(img);
                }
                if (img.dataset.r2Url || img.dataset.imgId) {
                  storage.hydrateImage(img, true);
                } else if (img.dataset.lazySrc && img.getAttribute('src') !== img.dataset.lazySrc) {
                  img.src = img.dataset.lazySrc;
                }
              } else if (
                !pendingUnload &&
                (img.dataset.r2Url || img.dataset.imgId || img.dataset.lazySrc)
              ) {
                const timer = setTimeout(() => {
                  trayUnloadTimers.delete(img);
                  if (img.hasAttribute('src')) {
                    img.removeAttribute('src');
                  }
                }, 500);
                trayUnloadTimers.set(img, timer);
              }
            }
          },
          { rootMargin: '450px 0px' }
        )
      : null;

  function observeTrayImage(img) {
    if (!img || img.tagName !== 'IMG') return;
    img.decoding = 'async';
    img.loading = 'lazy';
    if (trayImageObserver) {
      if (!trayObservedImgs.has(img)) {
        trayObservedImgs.add(img);
        trayImageObserver.observe(img);
      }
    } else {
      storage.hydrateImage(img, true);
    }
  }

  function observeTrayImages(root) {
    if (!root) return;
    root.querySelectorAll('img').forEach((img) => observeTrayImage(img));
  }

  function hydrateVisibleTrayImages(root) {
    if (!root) return;
    const vh = window.innerHeight || 900;
    const margin = 450;
    root.querySelectorAll('img').forEach((img) => {
      observeTrayImage(img);
      const r = img.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom >= -margin && r.top <= vh + margin) {
        if (img.dataset.r2Url || img.dataset.imgId) {
          storage.hydrateImage(img, true);
        } else if (img.dataset.lazySrc && img.getAttribute('src') !== img.dataset.lazySrc) {
          img.src = img.dataset.lazySrc;
        }
      }
    });
  }

  function unloadTrayImages(root) {
    if (!root) return;
    root.querySelectorAll('img').forEach((img) => {
      const pendingUnload = trayUnloadTimers.get(img);
      if (pendingUnload) {
        clearTimeout(pendingUnload);
        trayUnloadTimers.delete(img);
      }
      if (img.dataset.r2Url || img.dataset.imgId || img.dataset.lazySrc) {
        if (img.hasAttribute('src')) img.removeAttribute('src');
      }
    });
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

  function parseHtmlForLiveDom(html, useThumb = false) {
    const effectiveThumb = Boolean(useThumb || storage.preferThumbnails);
    const inertDiv = inertDoc.createElement('div');
    inertDiv.innerHTML = html || '';
    inertDiv.querySelectorAll('img[data-r2-url]').forEach((img) => {
      const normalized = extractRawR2UrlFromSrc(img.dataset.r2Url);
      if (normalized && normalized !== img.dataset.r2Url) {
        img.dataset.r2Url = normalized;
      }
    });
    inertDiv.querySelectorAll('img:not([data-r2-url])').forEach((img) => {
      const rawSrc = img.getAttribute('src') || '';
      const recoveredR2 = extractRawR2UrlFromSrc(rawSrc);
      if (recoveredR2) img.dataset.r2Url = recoveredR2;
    });
    inertDiv.querySelectorAll('img[data-r2-url]:not([data-r2-key])').forEach((img) => {
      const derivedKey = deriveR2KeyFromUrl(img.dataset.r2Url);
      if (derivedKey) img.dataset.r2Key = derivedKey;
    });
    if (useThumb) {
      // Tray thumbnails (storage/trash) load strictly on-demand via IntersectionObserver
      inertDiv.querySelectorAll('img').forEach((img) => {
        img.decoding = 'async';
        img.loading = 'lazy';
        if (img.dataset.r2Url || img.dataset.imgId) {
          img.removeAttribute('src');
        } else {
          const rawSrc = img.getAttribute('src') || '';
          if (rawSrc && !rawSrc.startsWith('blob:')) {
            img.dataset.lazySrc = rawSrc;
            img.removeAttribute('src');
          }
        }
      });
    } else {
      inertDiv.querySelectorAll('img[data-img-id]').forEach((img) => {
        const cached = effectiveThumb
          ? storage.getCachedThumbnailUrl(img.dataset.imgId)
          : storage.getCachedBlobUrl(img.dataset.imgId);
        if (cached) {
          img.setAttribute('src', cached);
        } else if (img.dataset.r2Url) {
          const r2Cached = storage.getCachedR2Url(img.dataset.r2Url, effectiveThumb);
          if (r2Cached) img.setAttribute('src', r2Cached);
          else img.removeAttribute('src');
        } else {
          const rawSrc = img.getAttribute('src') || '';
          if (!rawSrc || rawSrc.startsWith('blob:')) img.removeAttribute('src');
        }
      });
      inertDiv.querySelectorAll('img[data-r2-url]:not([data-img-id])').forEach((img) => {
        const r2Cached = storage.getCachedR2Url(img.dataset.r2Url, effectiveThumb);
        if (r2Cached) {
          img.setAttribute('src', r2Cached);
        } else {
          img.removeAttribute('src');
        }
      });
    }
    const frag = document.createDocumentFragment();
    while (inertDiv.firstChild) {
      frag.appendChild(document.adoptNode(inertDiv.firstChild));
    }
    return frag;
  }

  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const currentSrc = img.getAttribute('src') || '';
      const rawUrl = img.dataset.r2Url || extractRawR2UrlFromSrc(currentSrc);
      if (!rawUrl) return;
      if (!img.dataset.r2Url) img.dataset.r2Url = rawUrl;
      if (currentSrc.startsWith('blob:') && img.dataset.r2BlobFallback !== '1') {
        img.dataset.r2BlobFallback = '1';
        img.src =
          img.dataset.r2RawFallback === '1' ? rawUrl : storage.getDisplayUrl(rawUrl);
        return;
      }
      if (img.dataset.r2RawFallback === '1') return;
      if (currentSrc.includes('/cdn-cgi/image/') && currentSrc !== rawUrl) {
        img.dataset.r2RawFallback = '1';
        img.src = rawUrl;
      }
    },
    true
  );

  let colorSchemeMeta = document.head.querySelector('meta[name="color-scheme"]');
  if (!colorSchemeMeta) {
    colorSchemeMeta = document.createElement('meta');
    colorSchemeMeta.name = 'color-scheme';
    colorSchemeMeta.content = 'light';
    document.head.appendChild(colorSchemeMeta);
  }

  let userClassesStyle = document.getElementById('user-classes-style');
  if (!userClassesStyle) {
    userClassesStyle = document.createElement('style');
    userClassesStyle.id = 'user-classes-style';
    document.head.appendChild(userClassesStyle);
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
        }
      },
      true
    );
    el.addEventListener('keydown', (ev) => {
      if (el.disabled) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        el.click();
      }
    });
    return el;
  }

  const topLevel = document.createElement('div');
  topLevel.className = 'toplevel';
  topLevel.tabIndex = -1;

  const menuToggleBtn = createDivButton('menu-toggle', '☰', {
    'aria-label': 'Menu',
    'aria-expanded': 'false',
  });

  const topLevelButtons = document.createElement('div');
  topLevelButtons.className = 'toplevelbuttons';

  const indexLink = document.createElement('a');
  indexLink.className = 'indexlink';
  indexLink.href = isDevHost ? './?home' : './';
  indexLink.textContent = 'index';

  const pdfBtn = createDivButton('pdf', 'save as pdf');

  const darkModeBtn = createDivButton('darkmode');

  const shareBtn = createDivButton('share', 'share');
  shareBtn.style.display = 'none';

  const publishBtn = createDivButton('publish', 'publish');
  publishBtn.style.display = 'none';

  const publishForm = document.createElement('form');
  publishForm.className = 'publish-form';

  const publishSlugInput = document.createElement('input');
  publishSlugInput.type = 'text';
  publishSlugInput.className = 'publish-slug';
  publishSlugInput.placeholder = 'slug';
  publishSlugInput.spellcheck = false;
  publishSlugInput.autocomplete = 'off';
  publishSlugInput.setAttribute('aria-label', 'Publish URL slug');

  const publishSubmitBtn = createDivButton('publish-go', 'ok');
  publishSubmitBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (publishSubmitBtn.disabled) return;
    if (typeof publishForm.requestSubmit === 'function') {
      publishForm.requestSubmit();
    } else {
      publishForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    }
  });

  publishForm.append(publishSlugInput, publishSubmitBtn);

  const authBtn = createDivButton('authbtn', '...');
  authBtn.disabled = true;

  const undoBtn = createDivButton('tool-btn undobtn', 'undo');
  undoBtn.disabled = true;

  const redoBtn = createDivButton('tool-btn redobtn', 'redo');
  redoBtn.disabled = true;

  const addItemBtn = createDivButton('tool-btn add-item-btn', 'new', {
    'aria-label': 'Add item',
  });

  const pasteControl = document.createElement('div');
  pasteControl.className = 'paste-control';

  const pasteBeforeMenu = document.createElement('div');
  pasteBeforeMenu.className = 'paste-before-menu';

  const pasteBeforeBtn = createDivButton('tool-btn pastebeforebtn', 'paste before');
  pasteBeforeBtn.disabled = true;
  pasteBeforeMenu.appendChild(pasteBeforeBtn);

  const pasteBtn = createDivButton('tool-btn pastebtn', 'paste', {
    'aria-label': 'Paste (long press for paste before)',
  });
  pasteBtn.disabled = true;

  pasteControl.append(pasteBeforeMenu, pasteBtn);

  const selectionActions = document.createElement('div');
  selectionActions.className = 'selection-actions';

  const ctrlBtn = createDivButton('mod-btn ctrl-btn', 'ctrl', {
    'aria-pressed': 'false',
    'aria-label': 'Toggle Ctrl multi-select',
  });
  const shiftBtn = createDivButton('mod-btn shift-btn', 'shift', {
    'aria-pressed': 'false',
    'aria-label': 'Toggle Shift range-select',
  });

  const selectBtn = createDivButton('tool-btn select-btn', 'select all', {
    'aria-label': 'Select all',
  });

  const cutBtn = createDivButton('tool-btn cutbtn', 'cut');
  const copyBtn = createDivButton('tool-btn copybtn', 'copy');
  const deleteBtn = createDivButton('tool-btn deletebtn', 'delete');
  const groupBtn = createDivButton('tool-btn groupbtn', 'group');
  const ungroupBtn = createDivButton('tool-btn ungroupbtn', 'ungroup');
  const seeAllClassBtn = createDivButton('tool-btn seeallbtn', 'see all');

  selectionActions.append(
    ctrlBtn,
    shiftBtn,
    groupBtn,
    ungroupBtn,
    seeAllClassBtn
  );

  const menuWrap = document.createElement('div');
  menuWrap.className = 'menu-wrap';

  const locationSwitcher = document.createElement('div');
  locationSwitcher.className = 'location-switcher';

  const homeBtn = createDivButton('location-option homebutton', 'home', { 'aria-pressed': 'true' });
  const storageBtn = createDivButton('location-option storagebutton', 'storage', { 'aria-pressed': 'false' });
  const trashBtn = createDivButton('location-option trashbutton', 'trash', { 'aria-pressed': 'false' });
  const publishedBtn = createDivButton('location-option publishedbutton', 'published', { 'aria-pressed': 'false' });
  locationSwitcher.append(homeBtn, storageBtn, trashBtn, publishedBtn);

  const backupsBtn = createDivButton('backupsbutton', 'backups', { 'aria-pressed': 'false' });
  backupsBtn.style.display = 'none';

  const sharesBtn = createDivButton('sharesbutton', 'shares', { 'aria-pressed': 'false' });
  sharesBtn.style.display = 'none';

  const addDrawer = document.createElement('div');
  addDrawer.className = 'add-drawer';
  addDrawer.tabIndex = -1;

  const addToggle = document.createElement('div');
  addToggle.className = 'add-toggle';
  addToggle.setAttribute('role', 'button');
  addToggle.textContent = 'upload';

  const addBody = document.createElement('div');
  addBody.className = 'add-body';

  const addTextBtn = document.createElement('div');
  addTextBtn.className = 'add-option addtext';
  addTextBtn.setAttribute('role', 'button');
  addTextBtn.textContent = 'text';

  const addImageBtn = document.createElement('div');
  addImageBtn.className = 'add-option addimage';
  addImageBtn.setAttribute('role', 'button');
  addImageBtn.textContent = 'image';

  addBody.append(addTextBtn, addImageBtn);
  addDrawer.append(addToggle, addBody);

  const imageFileInput = document.createElement('input');
  imageFileInput.type = 'file';
  imageFileInput.accept = 'image/*';
  imageFileInput.multiple = true;
  imageFileInput.style.display = 'none';

  const spreadBtn = document.createElement('div');
  spreadBtn.className = 'spreadtoggle disabled';
  spreadBtn.setAttribute('role', 'button');
  spreadBtn.textContent = 'spread';

  const pageNumbersBtn = document.createElement('div');
  pageNumbersBtn.className = 'pagenumbers disabled';
  pageNumbersBtn.setAttribute('role', 'button');
  pageNumbersBtn.textContent = 'numbers';

  const classesContainer = document.createElement('div');
  classesContainer.className = 'classes';

  const classesDrawer = document.createElement('div');
  classesDrawer.className = 'classes-drawer';
  classesDrawer.tabIndex = -1;

  const classesToggle = document.createElement('div');
  classesToggle.className = 'classes-toggle';
  classesToggle.setAttribute('role', 'button');
  classesToggle.textContent = 'classes';

  const classesBody = document.createElement('div');
  classesBody.className = 'classes-body';
  classesBody.append(spreadBtn, pageNumbersBtn, classesContainer);
  classesDrawer.append(classesToggle, classesBody);

  const r2Stats = createDivButton('r2', 'stats');
  r2Stats.style.display = 'none';

  const r2Tooltip = document.createElement('div');
  r2Tooltip.className = 'r2-tooltip';
  r2Tooltip.setAttribute('role', 'tooltip');

  const toolsContainer = document.createElement('div');
  toolsContainer.className = 'tools';

  if (isSharePreview) {
    document.body.classList.add('share-preview');
    topLevelButtons.append(indexLink, darkModeBtn);
    topLevel.append(topLevelButtons);
  } else {
    document.body.classList.add('mode-book');
    topLevelButtons.append(
      indexLink,
      darkModeBtn,
      shareBtn,
      publishBtn,
      publishForm,
      sharesBtn,
      backupsBtn,
      pdfBtn,
      r2Stats,
      authBtn
    );
    menuWrap.append(menuToggleBtn, topLevelButtons);
    topLevel.append(menuWrap);
    toolsContainer.append(
      undoBtn,
      redoBtn,
      addItemBtn,
      selectBtn,
      deleteBtn,
      pasteControl,
      copyBtn,
      cutBtn,
      selectionActions,
      addDrawer,
      classesDrawer
    );
  }

  const booksContainer = document.createElement('div');
  booksContainer.className = 'books';

  const storageContainer = document.createElement('div');
  storageContainer.className = 'storage';

  const storageClassView = document.createElement('div');
  storageClassView.className = 'storage-class-view';

  const trashContainer = document.createElement('div');
  trashContainer.className = 'trash';

  const emptyTrashBtn = createDivButton('emptytrash', 'empty trash');
  trashContainer.appendChild(emptyTrashBtn);

  const backupsContainer = document.createElement('div');
  backupsContainer.className = 'backups';

  const backupsHeader = document.createElement('div');
  backupsHeader.className = 'backups-header';

  const saveBackupNowBtn = createDivButton('', 'save backup');
  const closeBackupsBtn = createDivButton('', 'close');

  backupsHeader.append(saveBackupNowBtn, closeBackupsBtn);

  const backupsList = document.createElement('div');
  backupsList.className = 'backups-list';
  backupsContainer.append(backupsHeader, backupsList);

  const sharesContainer = document.createElement('div');
  sharesContainer.className = 'shares';

  const sharesHeader = document.createElement('div');
  sharesHeader.className = 'shares-header';

  const importAllSharesGroupsBtn = createDivButton('', 'import all as groups');
  importAllSharesGroupsBtn.disabled = true;
  const importAllSharesBooksBtn = createDivButton('', 'import all as books');
  importAllSharesBooksBtn.disabled = true;
  const closeSharesBtn = createDivButton('', 'close');
  sharesHeader.append(importAllSharesGroupsBtn, importAllSharesBooksBtn, closeSharesBtn);

  const sharesUrlForm = document.createElement('form');
  sharesUrlForm.className = 'shares-url-form';

  const sharesUrlInput = document.createElement('input');
  sharesUrlInput.type = 'text';
  sharesUrlInput.className = 'shares-url-input';
  sharesUrlInput.placeholder = 'paste share url or id';
  sharesUrlInput.spellcheck = false;
  sharesUrlInput.autocomplete = 'off';
  sharesUrlInput.setAttribute('aria-label', 'Share link or ID');

  const importUrlAsGroupBtn = createDivButton('', 'import as group');
  const importUrlAsBookBtn = createDivButton('', 'import as book');
  sharesUrlForm.append(sharesUrlInput, importUrlAsGroupBtn, importUrlAsBookBtn);

  const sharesStatus = document.createElement('div');
  sharesStatus.className = 'shares-status';

  const sharesList = document.createElement('div');
  sharesList.className = 'shares-list';
  sharesContainer.append(sharesHeader, sharesUrlForm, sharesStatus, sharesList);

  if (isSharePreview) {
    document.body.prepend(
      topLevel,
      toolsContainer,
      booksContainer,
      storageContainer,
      storageClassView,
      trashContainer
    );
  } else {
    document.body.prepend(
      locationSwitcher,
      topLevel,
      toolsContainer,
      booksContainer,
      storageContainer,
      storageClassView,
      trashContainer,
      backupsContainer,
      sharesContainer
    );
    document.body.appendChild(r2Tooltip);
    document.body.appendChild(imageFileInput);
  }

  // Editor state
  let selectedEl = null;
  let selectedEls = [];
  let selectionAnchor = null;
  let selectionFocus = null;
  let selectedHalf = 'after';
  let selectedInsertBefore = null;
  let preselectedEl = null;
  let preselectedEls = [];
  let stickyShift = false;
  let stickyCtrl = false;
  let storageClassFilter = null;
  const classResultSourceMap = new WeakMap();

  function syncModifierButtonsUI() {
    shiftBtn.setAttribute('aria-pressed', stickyShift ? 'true' : 'false');
    ctrlBtn.setAttribute('aria-pressed', stickyCtrl ? 'true' : 'false');
  }

  function isEffectiveShift(e) {
    return Boolean((e && e.shiftKey) || stickyShift);
  }

  function isEffectiveMod(e) {
    return Boolean((e && (e.metaKey || e.ctrlKey)) || stickyCtrl);
  }
  let writableEl = null;
  let droppableEl = null;
  let droppableEls = [];
  let draggedEl = null;
  let draggedEls = [];
  let pendingDragEl = null;
  let dragHandleEl = null;
  let isBeforeFirst = false;

  let clipboardPool = {};
  let currentClipboardId = null;
  let lastSystemClipId = null;
  let history = [];
  let historyIndex = 0;
  let saveTimer = null;
  let cloudSyncTimer = null;
  let isApplyingCloudState = false;
  let localBootDone = false;
  let syncedUid = null;
  let syncingUid = null;
  let pdfExporting = false;
  let shareBusy = false;

  const COLOR_SCHEME_STORAGE_KEY = 'altcomics-color-scheme';
  const VIEW_MODES = ['book', 'group', 'elements', 'page'];
  let viewMode = 'book';
  const ZOOM_HIGH_RES_THRESHOLD = 1.05;
  let baseDevicePixelRatio =
    typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;
  let zoomCheckTimer = null;

  function getViewportZoomScale() {
    const vvScale =
      window.visualViewport && typeof window.visualViewport.scale === 'number'
        ? window.visualViewport.scale
        : 1;
    const dprRatio =
      baseDevicePixelRatio > 0 && typeof window.devicePixelRatio === 'number'
        ? window.devicePixelRatio / baseDevicePixelRatio
        : 1;
    return Math.max(vvScale, dprRatio);
  }

  function setLowResMode(enabled) {
    const next = Boolean(enabled) && !isSharePreview;
    if (storage.preferThumbnails === next) return;
    storage.setPreferThumbnails(next);
    storage.hydrateImages(booksContainer);
  }

  function syncZoomLowResMode() {
    if (isSharePreview) return;
    const highRes = (viewMode === 'page' || viewMode === 'elements') && getViewportZoomScale() > ZOOM_HIGH_RES_THRESHOLD;
    setLowResMode(!highRes);
  }

  function scheduleZoomCheck(delay = 80) {
    if (isSharePreview) return;
    if (zoomCheckTimer) clearTimeout(zoomCheckTimer);
    zoomCheckTimer = setTimeout(() => {
      zoomCheckTimer = null;
      syncZoomLowResMode();
    }, delay);
  }

  if (!isSharePreview) {
    storage.setPreferThumbnails(true);
    syncZoomLowResMode();
  }

  function closePasteBeforeMenu() {
    pasteControl.classList.remove('before-open');
  }

  function openTopMenu() {
    if (isSharePreview) return;
    closePasteBeforeMenu();
    closeAddDrawer();
    closeClassesDrawer();
    locationSwitcher.classList.remove('open');
    topLevel.classList.add('menu-open');
    menuToggleBtn.setAttribute('aria-expanded', 'true');
  }

  function closeTopMenu() {
    if (!topLevel.classList.contains('menu-open')) return;
    closePublishPrompt();
    const active = document.activeElement;
    if (active && topLevel.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    topLevel.classList.remove('menu-open');
    menuToggleBtn.setAttribute('aria-expanded', 'false');
  }

  function openAddDrawer(shouldFocus = true) {
    if (isSharePreview) return;
    closePasteBeforeMenu();
    closeClassesDrawer();
    closeTopMenu();
    addDrawer.classList.add('open');
    if (shouldFocus) addDrawer.focus({ preventScroll: true });
  }

  function closeAddDrawer() {
    if (!addDrawer.classList.contains('open')) return;
    const active = document.activeElement;
    if (active && addDrawer.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    addDrawer.classList.remove('open');
  }

  function openClassesDrawer(shouldFocus = true) {
    if (isSharePreview) return;
    closePasteBeforeMenu();
    closeAddDrawer();
    closeTopMenu();
    classesDrawer.classList.add('open');
    syncSpreadToggleUI();
    syncPageNumbersToggleUI();
    syncClassSelectionUI();
    if (shouldFocus) classesDrawer.focus({ preventScroll: true });
  }

  function closeClassesDrawer() {
    if (!classesDrawer.classList.contains('open')) return;
    const active = document.activeElement;
    if (active && classesDrawer.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    classesDrawer.classList.remove('open');
  }

  function syncHistoryButtonsUI() {
    if (isSharePreview) return;
    undoBtn.disabled = historyIndex <= 0;
    redoBtn.disabled = historyIndex >= history.length - 1;
  }

  function canGroupSelection() {
    if (isSharePreview || selectedEls.length === 0) return false;
    if (
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter')
    ) {
      if (selectedEls.length < 2) return false;
      return selectedEls.every(
        (el) =>
          el.parentElement === storageContainer &&
          (el.tagName === 'IMG' || el.classList.contains('storage-group'))
      );
    }
    if (!isOverlayOpen() && isGroupMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return false;
      const valid = selectedEls.every(
        (el) =>
          curBook.contains(el) &&
          (isGroupedSignature(el) || isUngroupedPage(el)) &&
          !el.classList.contains('pending-new-sig')
      );
      if (!valid) return false;
      const hasUngrouped = selectedEls.some((el) => isUngroupedPage(el));
      if (hasUngrouped) return true;
      return selectedEls.length >= 2;
    }
    return false;
  }

  function canUngroupSelection() {
    if (isSharePreview || selectedEls.length === 0) return false;
    if (
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter')
    ) {
      const allStorageTop = selectedEls.every(
        (el) =>
          el.parentElement === storageContainer &&
          (el.tagName === 'IMG' || el.classList.contains('storage-group'))
      );
      return allStorageTop && selectedEls.some((el) => el.classList.contains('storage-group'));
    }
    if (!isOverlayOpen() && isGroupMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return false;
      const valid = selectedEls.every(
        (el) =>
          curBook.contains(el) &&
          (isGroupedSignature(el) || isUngroupedPage(el)) &&
          !el.classList.contains('pending-new-sig')
      );
      return valid && selectedEls.some((el) => isGroupedSignature(el));
    }
    return false;
  }

  function syncSelectionActionsUI() {
    if (isSharePreview) return;
    const hasSel = selectedEls.length > 0;
    document.body.classList.toggle('has-selection', hasSel);
    const hasClassSel =
      hasSel &&
      selectedEls.every(
        (el) => el.classList.contains('userclass') && classesContainer.contains(el) && el.dataset.className
      );
    document.body.classList.toggle('has-class-selection', hasClassSel);
    document.body.classList.toggle('has-groupable-selection', canGroupSelection());
    document.body.classList.toggle('has-ungroupable-selection', canUngroupSelection());
    if (!hasSel) {
      if (stickyShift || stickyCtrl) {
        stickyShift = false;
        stickyCtrl = false;
        syncModifierButtonsUI();
      }
    }
    const hasClip =
      Boolean(currentClipboardId && clipboardPool[currentClipboardId]) &&
      !document.body.classList.contains('trash-open') &&
      !document.body.classList.contains('backups-open') &&
      !document.body.classList.contains('shares-open');
    document.body.classList.toggle('has-clipboard', hasClip);
    pasteBtn.disabled = !hasClip;
    pasteBeforeBtn.disabled = !hasClip;
    if (!hasClip) closePasteBeforeMenu();
    const effectiveTargets = getEffectiveActionTargets().targets;
    copyBtn.disabled = effectiveTargets.length === 0;
    const canDel = canDeleteSelectedElement();
    cutBtn.disabled = !canDel;
    deleteBtn.disabled = !canDel;
  }

  function getSavedColorScheme() {
    try {
      const saved = localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (_) {}
    return null;
  }

  function setColorScheme(scheme, persist = false) {
    const mode = scheme === 'dark' ? 'dark' : 'light';
    colorSchemeMeta.content = mode;
    darkModeBtn.textContent = mode === 'dark' ? '☀︎' : '☾';
    darkModeBtn.setAttribute('aria-label', mode === 'dark' ? 'Light mode' : 'Dark mode');
    darkModeBtn.title = mode === 'dark' ? 'Light' : 'Dark';
    if (persist) {
      try {
        localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, mode);
      } catch (_) {}
    }
  }
  setColorScheme(getSavedColorScheme() || colorSchemeMeta.content.trim().toLowerCase());

  function pruneClipboardPool() {
    const referenced = new Set();
    if (currentClipboardId) referenced.add(currentClipboardId);
    if (lastSystemClipId) referenced.add(lastSystemClipId);
    for (const snap of history) {
      if (snap && snap.clipboardId) referenced.add(snap.clipboardId);
    }
    for (const id of Object.keys(clipboardPool)) {
      if (!referenced.has(id)) delete clipboardPool[id];
    }
  }

  function saveToDB() {
    pruneClipboardPool();
    return storage.saveState({
      history,
      historyIndex,
      clipboardPool,
      colorScheme: colorSchemeMeta.content,
    });
  }

  let isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  let pendingCloudSync = false;
  let reconnectSyncRunning = false;
  const CLOUD_DIRTY_AT_STORAGE_KEY = 'altcomics-cloud-dirty-at';

  function getLocalCloudDirtyAt() {
    try {
      const raw = localStorage.getItem(CLOUD_DIRTY_AT_STORAGE_KEY);
      const num = raw ? Number(raw) : 0;
      return Number.isFinite(num) && num > 0 ? num : 0;
    } catch (_) {
      return 0;
    }
  }

  function markLocalCloudDirty() {
    if (isSharePreview || isApplyingCloudState) return;
    try {
      localStorage.setItem(CLOUD_DIRTY_AT_STORAGE_KEY, String(Date.now()));
    } catch (_) {}
  }

  function clearLocalCloudDirty() {
    try {
      localStorage.removeItem(CLOUD_DIRTY_AT_STORAGE_KEY);
    } catch (_) {}
  }

  function setOfflineState(offline) {
    const next = Boolean(offline);
    const changed = next !== isOffline;
    isOffline = next;
    document.body.classList.toggle('offline', isOffline);
    if (!shareBusy) shareBtn.disabled = isOffline;
    if (isOffline && r2Stats.style.display !== 'none') {
      setR2TooltipText('offline');
    }
    return changed;
  }

  function buildCurrentWorkspacePayload() {
    return {
      booksHtml: getCleanBooksHTML(),
      classesHtml: getCleanClassesHTML(),
      storageHtml: getCleanStorageHTML(),
      trashHtml: getCleanTrashHTML(),
      colorScheme: colorSchemeMeta.content,
    };
  }

  function flushCloudSync() {
    if (cloudSyncTimer) {
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = null;
    }
    const currentUser = cloud ? cloud.getCurrentUser() : null;
    if (isSharePreview || isApplyingCloudState || !currentUser || syncedUid !== currentUser.uid) {
      return;
    }
    if (isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      pendingCloudSync = true;
      setOfflineState(true);
      return;
    }
    const syncStartedAt = Date.now();
    const payload = buildCurrentWorkspacePayload();
    return cloud
      .saveWorkspace(payload)
      .then((didSave) => {
        pendingCloudSync = false;
        if (getLocalCloudDirtyAt() <= syncStartedAt) {
          clearLocalCloudDirty();
        }
        if (isOffline) setOfflineState(false);
        if (didSave && isLocalWorkspaceMeaningful() && typeof cloud.maybeSaveAutoRevision === 'function') {
          cloud.maybeSaveAutoRevision(payload).catch(() => {});
        }
      })
      .catch((err) => {
        const code = err && err.code;
        if (
          (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          code === 'unavailable' ||
          code === 'failed-precondition'
        ) {
          pendingCloudSync = true;
          setOfflineState(true);
        }
      });
  }

  function scheduleCloudSync(immediate = false) {
    const currentUser = cloud ? cloud.getCurrentUser() : null;
    if (isSharePreview || isApplyingCloudState || !currentUser || syncedUid !== currentUser.uid) {
      return;
    }
    if (isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      pendingCloudSync = true;
      setOfflineState(true);
      return;
    }
    if (cloudSyncTimer) clearTimeout(cloudSyncTimer);
    if (immediate) {
      cloudSyncTimer = null;
      flushCloudSync();
      return;
    }
    cloudSyncTimer = setTimeout(() => {
      cloudSyncTimer = null;
      flushCloudSync();
    }, 500);
  }

  function scheduleSaveToDB() {
    markLocalCloudDirty();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveToDB().catch(() => {});
    }, 150);
    scheduleCloudSync();
  }

  function setClipboard(data) {
    if (!data) {
      currentClipboardId = null;
      syncSelectionActionsUI();
      return null;
    }
    const id = 'clip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    clipboardPool[id] = data;
    currentClipboardId = id;
    syncSelectionActionsUI();
    return id;
  }

  function consumeCutClipboard(clipId, clip) {
    if (!clip || !clip.isCut) return;
    if (currentClipboardId === clipId) setClipboard(null);
  }

  // DOM factories & queries
  function createInputDiv() {
    const input = document.createElement('div');
    input.className = 'input';
    input.contentEditable = 'false';
    return input;
  }

  function createPage() {
    const page = document.createElement('div');
    page.className = 'page';
    return page;
  }

  function migrateLegacyBookUrl(bookEl) {
    if (!bookEl) return;
    const legacyUrl = bookEl.querySelector(':scope > .url');
    if (legacyUrl) {
      const legacySlug = (legacyUrl.textContent || '')
        .replace(/[\r\n]+/g, '')
        .trim()
        .replace(/^\/+/, '')
        .replace(/\.html?$/i, '');
      if (legacySlug && !bookEl.dataset.publishSlug) {
        bookEl.dataset.publishSlug = legacySlug;
      }
      legacyUrl.remove();
    }
    bookEl.querySelectorAll(':scope > .publish').forEach((btn) => btn.remove());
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

  function createImgElement(entry, useThumb = false) {
    const img = document.createElement('img');
    img.draggable = false;
    img.decoding = 'async';
    if (useThumb) img.loading = 'lazy';
    if (entry.alt) img.alt = entry.alt;
    if (entry.filename && String(entry.filename).trim()) {
      img.dataset.filename = String(entry.filename).trim();
    }
    if (entry.r2Url) img.dataset.r2Url = entry.r2Url;
    if (entry.r2Key) img.dataset.r2Key = entry.r2Key;
    if (entry.imgId) img.dataset.imgId = entry.imgId;

    if (useThumb) {
      if (!entry.r2Url && !entry.imgId && entry.src && !String(entry.src).startsWith('blob:')) {
        img.dataset.lazySrc = entry.src;
      }
      observeTrayImage(img);
      return img;
    }

    const effectiveThumb = Boolean(storage.preferThumbnails);
    if (entry.imgId) {
      const cached = effectiveThumb
        ? storage.getCachedThumbnailUrl(entry.imgId)
        : entry.url || storage.getCachedBlobUrl(entry.imgId);
      if (cached) {
        img.src = cached;
      } else {
        storage.hydrateImage(img, false);
      }
    } else if (entry.r2Url) {
      storage.hydrateImage(img, false);
    } else if (entry.src) {
      img.src = entry.src;
      if (entry.mirrorToR2 && /^https?:\/\//i.test(entry.src)) {
        mirrorExternalImgToR2(img, entry.src);
      }
    }
    return img;
  }

  function mirrorExternalImgToR2(img, src) {
    storage.uploadUrlToR2(src).then((remote) => {
      if (!remote || !img.isConnected || img.dataset.r2Url) return;
      img.dataset.r2Url = remote.r2Url;
      img.dataset.r2Key = remote.r2Key;
      img.src = storage.getDisplayUrl(remote.r2Url);
      syncStorageFromBooks();
      if (history.length > 0 && historyIndex >= 0 && historyIndex < history.length) {
        history[historyIndex] = makeSnapshot();
      }
      scheduleSaveToDB();
      scheduleCloudSync();
    });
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

  function cloneImgForTray(img, useThumb = false) {
    return createImgElement(
      {
        imgId: img.dataset.imgId || null,
        r2Url: img.dataset.r2Url || null,
        r2Key: img.dataset.r2Key || null,
        src: img.dataset.imgId
          ? null
          : img.dataset.r2Url || img.dataset.lazySrc || img.getAttribute('src') || img.src || '',
        alt: img.alt || '',
        filename: img.dataset.filename || '',
      },
      useThumb
    );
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

  function ensureImgsInStorage(imgList) {
    if (isSharePreview || !Array.isArray(imgList) || imgList.length === 0) return;
    const storageIdx = buildImgLookupIndex(storageContainer);
    const trashIdx = buildImgLookupIndex(trashContainer);
    const frag = document.createDocumentFragment();
    let added = 0;

    for (const img of imgList) {
      if (!img || img.tagName !== 'IMG') continue;
      const existing = storageIdx.find(img);
      if (existing) {
        if (img.dataset.r2Url && !existing.dataset.r2Url) {
          existing.dataset.r2Url = img.dataset.r2Url;
          storageIdx.add(existing);
        }
        if (img.dataset.r2Key && !existing.dataset.r2Key) {
          existing.dataset.r2Key = img.dataset.r2Key;
          storageIdx.add(existing);
        }
      } else {
        const cloned = cloneImgForTray(img, true);
        frag.appendChild(cloned);
        storageIdx.add(cloned);
        added++;
      }
      const trashed = trashIdx.find(img);
      if (trashed) trashed.remove();
    }
    if (added > 0) {
      storageContainer.appendChild(frag);
    }
  }

  function syncStorageFromBooks() {
    if (isSharePreview) return;
    const bookImgs = Array.from(booksContainer.querySelectorAll('img'));
    ensureImgsInStorage(bookImgs);
    const trashImgs = Array.from(trashContainer.querySelectorAll(':scope > img'));
    if (trashImgs.length > 0) {
      const storageIdx = buildImgLookupIndex(storageContainer);
      for (const tImg of trashImgs) {
        if (storageIdx.find(tImg)) tImg.remove();
      }
    }
  }

  function moveImgsToTrash(imgList) {
    if (!Array.isArray(imgList) || imgList.length === 0) return;
    for (const img of imgList) {
      if (!img || img.tagName !== 'IMG') continue;
      Array.from(booksContainer.querySelectorAll('img')).forEach((bookImg) => {
        if (imagesMatch(bookImg, img)) bookImg.remove();
      });
      removeMatchingImgs(storageContainer, img);
      if (!findMatchingImg(trashContainer, img)) {
        trashContainer.appendChild(cloneImgForTray(img, true));
      }
    }
  }

  function createElementFromEntry(entry) {
    if (entry.kind === 'text') {
      const input = createInputDiv();
      input.textContent = entry.text || '';
      return input;
    }
    return createImgElement(entry);
  }

  const BOOK_SYSTEM_CLASSES = new Set([
    'book',
    'newbook',
    'currentbook',
    'published',
    'selected',
    'preselected',
    'writeable',
    'droppable',
    'moving',
  ]);

  const SIGNATURE_SYSTEM_CLASSES = new Set([
    'signature',
    'newsignature',
    'pending-new-sig',
    'ungrouped',
    'start-spread',
    'currentsignature',
    'selected',
    'preselected',
    'writeable',
    'droppable',
    'moving',
  ]);

  function getCustomClasses(el, systemSet) {
    if (!el || !el.classList) return [];
    return Array.from(el.classList).filter((c) => !systemSet.has(c));
  }

  function isGroupedSignature(el) {
    return Boolean(
      el &&
        el.classList &&
        el.classList.contains('signature') &&
        !el.classList.contains('newsignature') &&
        !el.classList.contains('ungrouped')
    );
  }

  function isUngroupedSignature(el) {
    return Boolean(
      el &&
        el.classList &&
        el.classList.contains('signature') &&
        !el.classList.contains('newsignature') &&
        el.classList.contains('ungrouped')
    );
  }

  function isUngroupedPage(el) {
    if (!el || !el.classList || !el.classList.contains('page') || el.classList.contains('ghost')) {
      return false;
    }
    const parentSig = el.closest && el.closest('.signature');
    return isUngroupedSignature(parentSig);
  }

  function getStorageTopLevelItems() {
    return Array.from(storageContainer.children).filter(
      (el) => el.tagName === 'IMG' || el.classList.contains('storage-group')
    );
  }

  function getBooks() {
    return Array.from(booksContainer.querySelectorAll(':scope > .book'));
  }

  function getSignatures(bookEl) {
    if (!bookEl) return [];
    return Array.from(bookEl.querySelectorAll(':scope > .signature'));
  }

  function getRealSignatures(bookEl) {
    return getSignatures(bookEl).filter((s) => !s.classList.contains('newsignature'));
  }

  function getGroupViewItems(bookEl) {
    if (!bookEl) return [];
    const items = [];
    for (const sig of getRealSignatures(bookEl)) {
      if (isUngroupedSignature(sig)) {
        items.push(...getRealPages(sig));
      } else {
        items.push(sig);
      }
    }
    return items;
  }

  function getGroupViewSpreadUnits(bookEl) {
    if (!bookEl) return [];
    const units = [];
    for (const sig of getRealSignatures(bookEl)) {
      if (isUngroupedSignature(sig)) {
        const spreads = getVisualSpreads(sig);
        for (const pair of spreads) {
          if (pair.length > 0) {
            units.push({ kind: 'spread', pages: pair, items: pair, anchor: pair[0] });
          }
        }
      } else {
        units.push({ kind: 'group', el: sig, pages: getRealPages(sig), items: [sig], anchor: sig });
      }
    }
    return units;
  }

  function normalizeAdjacentUngroupedSignatures(bookEl) {
    if (!bookEl) return;
    const realSigs = getRealSignatures(bookEl);
    let prevUngrouped = null;
    for (const sig of realSigs) {
      if (isUngroupedSignature(sig)) {
        const pages = getRealPages(sig);
        if (pages.length === 0) {
          sig.remove();
          continue;
        }
        if (
          prevUngrouped &&
          !sig.classList.contains('start-spread') &&
          getCustomClasses(sig, SIGNATURE_SYSTEM_CLASSES).length === 0
        ) {
          for (const p of pages) prevUngrouped.appendChild(p);
          sig.remove();
        } else {
          prevUngrouped = sig;
        }
      } else {
        prevUngrouped = null;
      }
    }
  }

  function getAllSignatures() {
    return getBooks().flatMap((b) => getSignatures(b));
  }

  function getAllRealSignatures() {
    return getBooks().flatMap((b) => getRealSignatures(b));
  }

  function resolveOwnerSignature(el) {
    if (!el) return null;
    if (el.classList && el.classList.contains('signature')) return el;
    return el.closest ? el.closest('.signature') : null;
  }

  function resolveOwnerBook(el) {
    if (!el) return null;
    if (el.classList && el.classList.contains('book')) return el;
    return el.closest ? el.closest('.book') : null;
  }

  function getRealPages(containerEl) {
    if (!containerEl) return [];
    return Array.from(containerEl.querySelectorAll('.page:not(.ghost)'));
  }

  function getBookPages(bookEl) {
    if (!bookEl) return [];
    const sigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));
    if (sigs.length > 0) {
      return sigs.flatMap((s) => getRealPages(s));
    }
    return Array.from(bookEl.querySelectorAll(':scope > .page:not(.ghost)'));
  }

  function syncBookPageLayout(bookEl = null) {
    const books = bookEl ? [bookEl] : getBooks();
    for (const b of books) {
      const sigs = getRealSignatures(b).filter((s) => !s.classList.contains('pending-new-sig'));
      const allPages = [];
      let prevPageCol = null;

      if (sigs.length > 0) {
        sigs.forEach((sig, sigIdx) => {
          const sigPages = getRealPages(sig);
          const startsAsSpread = sig.classList.contains('start-spread');
          sigPages.forEach((p, pIdx) => {
            let col = 1;
            let forceCol = null;
            let pairedRight = false;

            if (sigIdx === 0 && pIdx === 0) {
              if (startsAsSpread) {
                col = 1;
                forceCol = 1;
              } else {
                col = 2;
                forceCol = 2;
              }
            } else if (pIdx === 0 && startsAsSpread) {
              col = 1;
              forceCol = 1;
            } else if (prevPageCol === 1) {
              col = 2;
              pairedRight = true;
            } else {
              col = 1;
            }

            p.dataset.bookCol = String(col);
            if (forceCol) p.dataset.bookForceCol = String(forceCol);
            else delete p.dataset.bookForceCol;

            if (pairedRight) p.dataset.bookSide = 'right';
            else delete p.dataset.bookSide;

            delete p.dataset.bookFirst;
            prevPageCol = col;
            allPages.push(p);
          });
        });
      } else {
        const directPages = Array.from(b.querySelectorAll(':scope > .page:not(.ghost)'));
        directPages.forEach((p, idx) => {
          let col = 1;
          let forceCol = null;
          let pairedRight = false;
          if (idx === 0) {
            if (p.dataset.bookForceCol === '1' || b.classList.contains('start-spread')) {
              col = 1;
              forceCol = 1;
            } else {
              col = 2;
              forceCol = 2;
            }
          } else if (p.dataset.bookForceCol === '1') {
            col = 1;
            forceCol = 1;
          } else if (prevPageCol === 1) {
            col = 2;
            pairedRight = true;
          } else {
            col = 1;
          }
          p.dataset.bookCol = String(col);
          if (forceCol) p.dataset.bookForceCol = String(forceCol);
          else delete p.dataset.bookForceCol;
          if (pairedRight) p.dataset.bookSide = 'right';
          else delete p.dataset.bookSide;
          delete p.dataset.bookFirst;
          prevPageCol = col;
          allPages.push(p);
        });
      }

      const len = allPages.length;
      for (let i = 0; i < len; i++) {
        const p = allPages[i];
        if (i < 2 || i >= len - 2) p.dataset.bookEdge = '1';
        else delete p.dataset.bookEdge;
      }

      getSignatures(b).forEach((s) => delete s.dataset.bookCover);
      b.querySelectorAll('.page[data-book-cover]').forEach((p) => delete p.dataset.bookCover);
      if (sigs.length > 0) {
        sigs[0].dataset.bookCover = '1';
        const firstSigPages = getRealPages(sigs[0]);
        if (firstSigPages.length > 0) {
          firstSigPages[0].dataset.bookCover = '1';
        }
      } else if (allPages.length > 0) {
        allPages[0].dataset.bookCover = '1';
      }

      const spreadGroups = getVisualSpreads(b);
      for (const group of spreadGroups) {
        if (group.length === 1) {
          group[0].dataset.spreadPos = 'solo';
        } else if (group.length >= 2) {
          group[0].dataset.spreadPos = 'left';
          group[1].dataset.spreadPos = 'right';
        }
      }
    }
  }

  function getVisualSpreads(containerEl) {
    if (!containerEl) return [];
    const pages = containerEl.classList.contains('book')
      ? getBookPages(containerEl)
      : getRealPages(containerEl);
    if (pages.length === 0) return [];
    const groups = [];
    for (let i = 0; i < pages.length; ) {
      const p = pages[i];
      const col = p.dataset.bookCol || (i === 0 ? '2' : i % 2 === 1 ? '1' : '2');
      if (col === '1' && i + 1 < pages.length) {
        const next = pages[i + 1];
        const nextCol = next.dataset.bookCol || '2';
        const nextForcesNewRow = next.dataset.bookForceCol === '1';
        if (nextCol === '2' && !nextForcesNewRow) {
          groups.push([p, next]);
          i += 2;
          continue;
        }
      }
      groups.push([p]);
      i += 1;
    }
    return groups;
  }

  function getSpreadPagesForPage(pageEl) {
    if (!pageEl || !pageEl.classList || !pageEl.classList.contains('page')) return [];
    const bookEl = pageEl.closest('.book');
    if (!bookEl) return [pageEl];
    const spreads = getVisualSpreads(bookEl);
    return spreads.find((g) => g.includes(pageEl)) || [pageEl];
  }

  function getBookSubpageItems(bookEl) {
    if (!bookEl) return [];
    return getBookPages(bookEl).flatMap((p) =>
      Array.from(p.children).filter(
        (c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))
      )
    );
  }

  function getViewportVisualGroups(containerEl) {
    if (!containerEl) return [];
    if (isPageMode()) {
      return getBookPages(containerEl).map((p) => [p]);
    }
    return getVisualSpreads(containerEl);
  }

  function getVisualSpreadRect(pages) {
    if (!pages || pages.length === 0) return null;
    const r0 = pages[0].getBoundingClientRect();
    if (pages.length === 1) return r0;
    const r1 = pages[1].getBoundingClientRect();
    const left = Math.min(r0.left, r1.left);
    const right = Math.max(r0.right, r1.right);
    const top = Math.min(r0.top, r1.top);
    const bottom = Math.max(r0.bottom, r1.bottom);
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  }

  function getSignatureRect(sigEl) {
    if (!sigEl) return null;
    const ownRect = sigEl.getBoundingClientRect();
    if (ownRect.width > 0 || ownRect.height > 0) return ownRect;
    const pages = getRealPages(sigEl);
    if (pages.length === 0) return null;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const p of pages) {
      const r = p.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) continue;
      if (r.left < left) left = r.left;
      if (r.right > right) right = r.right;
      if (r.top < top) top = r.top;
      if (r.bottom > bottom) bottom = r.bottom;
    }
    if (!Number.isFinite(left)) return null;
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  }

  function getSignatureAndPageAtPoint(bookEl, x, y) {
    if (!bookEl) return null;
    const sigs = getRealSignatures(bookEl);
    if (sigs.length === 0) return null;

    for (const sigEl of sigs) {
      if (sigEl.classList.contains('pending-new-sig')) {
        const sr = sigEl.getBoundingClientRect();
        if (sr.width > 0 && sr.height > 0 && isPointInRect(x, y, sr)) {
          return { sigEl, pageEl: null };
        }
        continue;
      }
      for (const pageEl of getRealPages(sigEl)) {
        const pr = pageEl.getBoundingClientRect();
        if (pr.width > 0 && pr.height > 0 && isPointInRect(x, y, pr)) {
          return { sigEl, pageEl };
        }
      }
    }

    let best = null;
    let bestDist = Infinity;
    for (const sigEl of sigs) {
      if (sigEl.classList.contains('pending-new-sig')) {
        const sr = sigEl.getBoundingClientRect();
        if (sr.height <= 0) continue;
        const dy = y < sr.top ? sr.top - y : y > sr.bottom ? y - sr.bottom : 0;
        const dx = x < sr.left ? sr.left - x : x > sr.right ? x - sr.right : 0;
        const dist = dy * 10 + dx;
        if (dist < bestDist) {
          bestDist = dist;
          best = { sigEl, pageEl: null };
        }
        continue;
      }
      for (const pageEl of getRealPages(sigEl)) {
        const pr = pageEl.getBoundingClientRect();
        if (pr.height <= 0) continue;
        const dy = y < pr.top ? pr.top - y : y > pr.bottom ? y - pr.bottom : 0;
        const dx = x < pr.left ? pr.left - x : x > pr.right ? x - pr.right : 0;
        const dist = dy * 10 + dx;
        if (dist < bestDist) {
          bestDist = dist;
          best = { sigEl, pageEl };
        }
      }
    }
    return best;
  }

  function migrateLegacyPageNumbers(root) {
    if (!root) return;
    if (root.classList && root.classList.contains('page')) {
      if (root.dataset.noPageNumber === '1') {
        root.classList.add('no-page-number');
      }
      delete root.dataset.noPageNumber;
      delete root.dataset.pageNumber;
    }
    if (root.querySelectorAll) {
      root.querySelectorAll('.page[data-no-page-number]').forEach((p) => {
        if (p.dataset.noPageNumber === '1') {
          p.classList.add('no-page-number');
        }
        delete p.dataset.noPageNumber;
      });
      root.querySelectorAll('.page[data-page-number]').forEach((p) => {
        delete p.dataset.pageNumber;
      });
    }
  }

  function getSelectedPageNumberTargets() {
    const pages = [];
    const seen = new Set();
    const addPage = (p) => {
      if (p && p.classList.contains('page') && !p.classList.contains('ghost') && !seen.has(p)) {
        seen.add(p);
        pages.push(p);
      }
    };

    for (const el of getSelectedElementsInDomOrder()) {
      if (el.classList.contains('book') && booksContainer.contains(el)) {
        getBookPages(el).forEach(addPage);
      } else if (el.classList.contains('signature') && !el.classList.contains('newsignature') && booksContainer.contains(el)) {
        getRealPages(el).forEach(addPage);
      } else if (el.classList.contains('page') && !el.classList.contains('ghost') && booksContainer.contains(el)) {
        addPage(el);
      } else if (booksContainer.contains(el)) {
        const parentPage = el.closest && el.closest('.page:not(.ghost)');
        if (parentPage) addPage(parentPage);
      }
    }

    const pagesByBook = new Map();
    const eligible = [];
    for (const p of pages) {
      const ownerBook = p.closest('.book');
      if (!ownerBook) continue;
      let bookPages = pagesByBook.get(ownerBook);
      if (!bookPages) {
        bookPages = getBookPages(ownerBook);
        pagesByBook.set(ownerBook, bookPages);
      }
      const idx = bookPages.indexOf(p);
      if (idx >= 2 && idx < bookPages.length - 2) {
        eligible.push(p);
      }
    }
    return eligible;
  }

  function syncPageNumbersToggleUI() {
    if (isSharePreview) return;
    const targets = getSelectedPageNumberTargets();
    if (targets.length === 0) {
      pageNumbersBtn.classList.remove('selected');
      pageNumbersBtn.classList.add('disabled');
      return;
    }

    const anyShown = targets.some((p) => !p.classList.contains('no-page-number'));
    pageNumbersBtn.classList.remove('disabled');
    pageNumbersBtn.classList.toggle('selected', anyShown);
  }

  function syncSpreadToggleUI() {
    if (isSharePreview) return;
    if (!arePagesInView()) {
      spreadBtn.classList.remove('selected');
      spreadBtn.classList.add('disabled');
      return;
    }
    const orderedSelection = getSelectedElementsInDomOrder().filter((el) =>
      booksContainer.contains(el)
    );
    let hasEligible = false;
    let allSpread = true;
    for (const el of orderedSelection) {
      if (el.classList.contains('page') && !el.classList.contains('ghost')) {
        hasEligible = true;
        if (!el.querySelector(':scope > img.spread-left, :scope > img.spread-right')) {
          allSpread = false;
        }
      } else if (
        el.tagName === 'IMG' &&
        el.parentElement &&
        el.parentElement.classList.contains('page') &&
        !el.parentElement.classList.contains('ghost')
      ) {
        hasEligible = true;
        if (!el.classList.contains('spread-left') && !el.classList.contains('spread-right')) {
          allSpread = false;
        }
      } else {
        allSpread = false;
      }
    }
    if (!hasEligible) {
      spreadBtn.classList.remove('selected');
      spreadBtn.classList.add('disabled');
      return;
    }
    spreadBtn.classList.remove('disabled');
    spreadBtn.classList.toggle('selected', allSpread);
  }

  function layoutPages(sigEl, realPages) {
    const pages = realPages.length > 0 ? realPages : [createPage()];
    migrateLegacyBookUrl(sigEl);
    sigEl.replaceChildren(...pages);
    migrateLegacyPageNumbers(sigEl);
  }

  function cloneSpreadImageHalf(srcImg, sideClass) {
    const clone = srcImg.cloneNode(true);
    clone.classList.remove(
      'selected',
      'preselected',
      'writeable',
      'droppable',
      'moving',
      'currentspread',
      'currentpage',
      'currentsubpage',
      'spread-left',
      'spread-right'
    );
    if (sideClass) clone.classList.add(sideClass);
    clone.draggable = false;
    return clone;
  }

  function applySpreadImageToPages(realPages, imgEl) {
    if (!realPages || realPages.length === 0 || !imgEl) return [];

    imgEl.classList.remove('spread-left', 'spread-right');
    if (realPages.length >= 2) {
      const [leftPage, rightPage] = realPages;
      const replacedImgs = [];
      for (const p of [leftPage, rightPage]) {
        p.querySelectorAll(':scope > img.spread-left, :scope > img.spread-right').forEach((prev) => {
          if (prev !== imgEl) {
            replacedImgs.push(prev);
            prev.remove();
          }
        });
      }
      imgEl.classList.add('spread-left');
      imgEl.draggable = false;
      leftPage.prepend(imgEl);
      const rightImg = cloneSpreadImageHalf(imgEl, 'spread-right');
      rightPage.prepend(rightImg);
      if (replacedImgs.length > 0) ensureImgsInStorage(replacedImgs);
      return [imgEl, rightImg];
    }

    const singlePage = realPages[0];
    imgEl.draggable = false;
    singlePage.prepend(imgEl);
    return [imgEl];
  }

  function migrateLegacySpreadImages(root = booksContainer) {
    let changed = false;
    const spreads =
      root.classList && root.classList.contains('spread')
        ? [root]
        : Array.from(root.querySelectorAll('.spread'));
    for (const spread of spreads) {
      const directImgs = Array.from(spread.querySelectorAll(':scope > img'));
      if (directImgs.length === 0) continue;
      changed = true;
      const realPages = Array.from(spread.querySelectorAll(':scope > .page:not(.ghost)'));
      for (const img of directImgs) {
        applySpreadImageToPages(realPages, img);
      }
    }
    return changed;
  }

  function migrateLegacySpreadsToPages(root = booksContainer) {
    let changed = false;
    const containers = [];
    if (root.classList && (root.classList.contains('signature') || root.classList.contains('book'))) {
      if (root.querySelector(':scope > .spread, :scope > .new, :scope > .page.ghost')) {
        containers.push(root);
      }
    }
    root.querySelectorAll('.signature, .book').forEach((el) => {
      if (el.querySelector(':scope > .spread, :scope > .new, :scope > .page.ghost')) {
        containers.push(el);
      }
    });

    for (const container of containers) {
      if (
        container.classList.contains('book') &&
        container.querySelector(':scope > .signature')
      ) {
        container.querySelectorAll(':scope > .new').forEach((n) => {
          n.remove();
          changed = true;
        });
        continue;
      }
      const pages = [];
      for (const child of Array.from(container.children)) {
        if (child.classList.contains('spread')) {
          changed = true;
          const customClasses = Array.from(child.classList).filter(
            (c) => c !== 'spread' && c !== 'selected' && c !== 'preselected' && c !== 'droppable' && c !== 'moving'
          );
          const realPages = Array.from(child.querySelectorAll(':scope > .page:not(.ghost)'));
          for (const p of realPages) {
            for (const cls of customClasses) p.classList.add(cls);
            pages.push(p);
          }
        } else if (child.classList.contains('page')) {
          if (child.classList.contains('ghost')) {
            changed = true;
          } else {
            pages.push(child);
          }
        } else if (child.classList.contains('new')) {
          changed = true;
        }
      }
      if (changed) {
        container.replaceChildren(...(pages.length > 0 ? pages : [createPage()]));
      }
    }
    return changed;
  }

  function createSignature(isNewSignature = false) {
    const sigEl = document.createElement('div');
    sigEl.className = isNewSignature ? 'signature newsignature' : 'signature';
    layoutPages(sigEl, [createPage()]);
    return sigEl;
  }

  function createBook(withInitialSignature = false) {
    const bookEl = document.createElement('div');
    bookEl.className = 'book';
    if (withInitialSignature) {
      bookEl.appendChild(createSignature(false));
    }
    bookEl.appendChild(createSignature(true));
    return bookEl;
  }

  function isPristineEmptyPagesContainer(el) {
    const realPages = getRealPages(el);
    if (realPages.length !== 1 && realPages.length !== 2) {
      return false;
    }
    return realPages.every(
      (p) => p.children.length === 0 && (p.textContent || '').trim().length === 0
    );
  }

  function isPristineNewSignature(sigEl) {
    if (!sigEl || !sigEl.classList.contains('newsignature')) return false;
    return isPristineEmptyPagesContainer(sigEl);
  }

  function ensureTrailingSignature(bookEl) {
    if (!bookEl) return;
    const sigs = getSignatures(bookEl);
    sigs.forEach((s, idx) => {
      if (s.classList.contains('newsignature')) {
        const isLast = idx === sigs.length - 1;
        if (!isLast || !isPristineNewSignature(s)) {
          s.classList.remove('newsignature');
        }
      }
    });

    const updated = getSignatures(bookEl);
    const lastSig = updated[updated.length - 1];
    if (!lastSig || !lastSig.classList.contains('newsignature')) {
      bookEl.appendChild(createSignature(true));
    }
  }

  function ensureAllBooksValid() {
    getBooks().forEach((b) => ensureTrailingSignature(b));
    syncBookPageLayout();
  }

  function removeBookIfEmpty(bookEl) {
    if (bookEl && booksContainer.contains(bookEl) && getRealSignatures(bookEl).length === 0) {
      bookEl.remove();
      return true;
    }
    return false;
  }

  function migrateLegacyBooksStructure() {
    const existingBooks = getBooks();
    if (existingBooks.length === 0) return false;

    const hasLegacy = existingBooks.some((b) => !b.querySelector(':scope > .signature'));
    if (!hasLegacy) return false;

    const unpublishedSigs = [];
    const publishedBooks = [];
    const alreadyMigrated = [];

    for (const b of existingBooks) {
      if (b.querySelector(':scope > .signature')) {
        alreadyMigrated.push(b);
        continue;
      }

      const isLegacyNew = b.classList.contains('newbook') && !b.dataset.publishSlug && isPristineEmptyPagesContainer(b);
      if (isLegacyNew) continue;

      migrateLegacyBookUrl(b);
      const sigEl = document.createElement('div');
      const customClasses = getCustomClasses(b, BOOK_SYSTEM_CLASSES);
      sigEl.className = ['signature', ...customClasses].join(' ');
      if (b.classList.contains('currentbook')) {
        sigEl.classList.add('currentsignature');
      }
      if (b.dataset.shareId) {
        sigEl.dataset.shareId = b.dataset.shareId;
      }
      while (b.firstChild) {
        sigEl.appendChild(b.firstChild);
      }
      migrateLegacySpreadImages(sigEl);
      migrateLegacySpreadsToPages(sigEl);
      migrateLegacyPageNumbers(sigEl);

      const isPublished = b.classList.contains('published') || Boolean(b.dataset.publishSlug);
      if (isPublished) {
        const pubBook = document.createElement('div');
        pubBook.className = 'book published';
        if (b.dataset.publishSlug) pubBook.dataset.publishSlug = b.dataset.publishSlug;
        pubBook.appendChild(sigEl);
        pubBook.appendChild(createSignature(true));
        publishedBooks.push(pubBook);
      } else {
        unpublishedSigs.push(sigEl);
      }
    }

    const nextBooks = [];
    if (unpublishedSigs.length > 0) {
      const defaultBook = document.createElement('div');
      defaultBook.className = 'book';
      if (unpublishedSigs.some((s) => s.classList.contains('currentsignature'))) {
        defaultBook.classList.add('currentbook');
      }
      defaultBook.append(...unpublishedSigs, createSignature(true));
      nextBooks.push(defaultBook);
    }
    nextBooks.push(...alreadyMigrated, ...publishedBooks);

    if (nextBooks.length === 0) {
      nextBooks.push(createBook(true));
    }

    booksContainer.replaceChildren(...nextBooks);
    return true;
  }

  function isPublishedView() {
    return document.body.classList.contains('published-open');
  }

  function isBookVisibleInCurrentView(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return false;
    return isPublishedView()
      ? bookEl.classList.contains('published')
      : !bookEl.classList.contains('published');
  }

  function getVisibleBooks() {
    return getBooks().filter(isBookVisibleInCurrentView);
  }

  const modeMemory = {
    page: { bookEl: null, pageEl: null, subEl: null, viewportTop: null },
    elements: { bookEl: null, pageEl: null, subEl: null, viewportTop: null },
    group: { bookEl: null, itemEl: null, sigEl: null, scrollY: 0 },
    book: { bookEl: null, scrollLeft: 0, scrollY: 0 },
  };

  function isOverlayOpen() {
    return (
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('storage-open') ||
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open')
    );
  }

  function isPageMode() {
    return viewMode === 'page';
  }

  function isElementsMode() {
    return viewMode === 'elements' || viewMode === 'page';
  }

  function isSubpageMode() {
    return viewMode === 'elements' || viewMode === 'page';
  }

  function isPageOrSpreadMode() {
    return viewMode === 'elements' || viewMode === 'page';
  }

  function isGroupMode() {
    return viewMode === 'group';
  }

  function isSigMode() {
    return viewMode === 'group';
  }

  function isBookMode() {
    return viewMode === 'book';
  }

  function syncViewModeButtons() {
    const isPublished = document.body.classList.contains('published-open');
    const isTrash = document.body.classList.contains('trash-open');
    const isStorage = document.body.classList.contains('storage-open');
    const isHome = !isPublished && !isTrash && !isStorage;
    homeBtn.setAttribute('aria-pressed', isHome ? 'true' : 'false');
    publishedBtn.setAttribute('aria-pressed', isPublished ? 'true' : 'false');
    trashBtn.setAttribute('aria-pressed', isTrash ? 'true' : 'false');
    storageBtn.setAttribute('aria-pressed', isStorage ? 'true' : 'false');
    backupsBtn.setAttribute(
      'aria-pressed',
      document.body.classList.contains('backups-open') ? 'true' : 'false'
    );
    sharesBtn.setAttribute(
      'aria-pressed',
      document.body.classList.contains('shares-open') ? 'true' : 'false'
    );
    const textAllowed = arePagesInView();
    addTextBtn.classList.toggle('disabled', !textAllowed);
    addTextBtn.setAttribute('aria-disabled', textAllowed ? 'false' : 'true');
  }
  syncViewModeButtons();

  function arePagesInView() {
    return isPageOrSpreadMode() && !isOverlayOpen();
  }

  function getActiveSpreadsContainer() {
    if (!arePagesInView()) return null;
    return getCurrentBook();
  }

  function getCurrentSpreadPagesInView(containerEl = null) {
    const container = containerEl || getActiveSpreadsContainer();
    if (!container) return [];
    const spreads = getViewportVisualGroups(container);
    if (spreads.length === 0) return [];

    const vpH = window.innerHeight || 800;
    const refY = vpH / 2;
    let bestGroup = null;
    let bestDist = Infinity;

    for (const pages of spreads) {
      const r = getVisualSpreadRect(pages);
      if (!r || r.height <= 0) continue;
      const center = (r.top + r.bottom) / 2;
      const dist = Math.abs(center - refY);
      if (dist < bestDist) {
        bestDist = dist;
        bestGroup = pages;
      }
    }
    return bestGroup || [];
  }

  function getCurrentEditableSpreadPagesInView() {
    if (!arePagesInView()) return [];
    const bookEl = getCurrentBook();
    if (!bookEl) return [];
    return getCurrentSpreadPagesInView(bookEl);
  }

  let programmaticScrollUntil = 0;
  let viewportCurrentRaf = 0;

  function markProgrammaticScroll(ms = 200) {
    programmaticScrollUntil = Date.now() + ms;
  }

  function scrollSpreadPagesIntoViewInstant(pages) {
    if (!pages || pages.length === 0) return;
    const r = getVisualSpreadRect(pages);
    if (!r || r.height <= 0) return;
    const vpH = window.innerHeight || 800;
    const targetY = Math.max(0, window.scrollY + r.top + r.height / 2 - vpH / 2);
    markProgrammaticScroll();
    window.scrollTo({ top: targetY, behavior: 'instant' });
  }

  function scrollElementCenteredVerticalInstant(el) {
    if (!el) return;
    const r =
      el.classList && el.classList.contains('signature')
        ? getSignatureRect(el)
        : el.getBoundingClientRect();
    if (!r || r.height <= 0) return;
    const vpH = window.innerHeight || 800;
    const targetY = Math.max(0, window.scrollY + r.top + r.height / 2 - vpH / 2);
    markProgrammaticScroll();
    window.scrollTo({ top: targetY, behavior: 'instant' });
  }

  function scrollElementCenterToViewportYInstant(el, viewportY) {
    if (!el) return;
    const r =
      el.classList && el.classList.contains('signature')
        ? getSignatureRect(el)
        : el.getBoundingClientRect();
    if (!r || r.height <= 0) return;
    const targetY = Math.max(0, window.scrollY + r.top + r.height / 2 - viewportY);
    markProgrammaticScroll();
    window.scrollTo({ top: targetY, behavior: 'instant' });
  }

  function scrollBookCenteredHorizontalInstant(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return;
    markProgrammaticScroll();
    try {
      bookEl.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
    } catch (_) {
      try {
        bookEl.scrollIntoView({ inline: 'center', block: 'nearest' });
      } catch (__) {}
    }
  }

  function scrollAdjacentSpreadInstant(container, delta) {
    const spreads = getViewportVisualGroups(container).filter((pages) => {
      const r = getVisualSpreadRect(pages);
      return Boolean(r && r.height > 0);
    });
    if (spreads.length === 0) return;
    const currentPages = getCurrentSpreadPagesInView(container);
    const firstCur = currentPages[0] || null;
    const curIdx = firstCur ? spreads.findIndex((g) => g.includes(firstCur)) : 0;
    const safeCurIdx = curIdx >= 0 ? curIdx : 0;
    if (delta > 0 && safeCurIdx === 0) {
      const r0 = getVisualSpreadRect(spreads[0]);
      if (r0 && r0.top >= (window.innerHeight || 800) * 0.65) {
        scrollSpreadPagesIntoViewInstant(spreads[0]);
        return;
      }
    }
    const nextIdx = Math.max(0, Math.min(spreads.length - 1, safeCurIdx + delta));
    const nextPages = spreads[nextIdx];
    if (!nextPages) return;
    scrollSpreadPagesIntoViewInstant(nextPages);
  }

  function getBeforeFirstAnchors() {
    if (isOverlayOpen()) return [];
    if (isBookMode()) {
      const firstBook = getVisibleBooks()[0] || null;
      return firstBook ? [firstBook] : [];
    }
    const curBook = getCurrentBook();
    if (!curBook) return [];
    if (isGroupMode()) {
      const firstItem = getGroupViewItems(curBook)[0] || null;
      return firstItem ? [firstItem] : [];
    }
    if (isElementsMode()) {
      const firstItem = getBookSubpageItems(curBook)[0] || getBookPages(curBook)[0] || null;
      return firstItem ? [firstItem] : [];
    }
    return [];
  }

  function setBeforeFirst(enabled) {
    booksContainer.querySelectorAll('.before-first-anchor').forEach((el) => {
      el.classList.remove('before-first-anchor');
    });
    const next = Boolean(enabled) && !isOverlayOpen();
    if (!next) {
      isBeforeFirst = false;
      document.body.classList.remove('before-first');
      return false;
    }
    const anchors = getBeforeFirstAnchors();
    if (anchors.length === 0) {
      isBeforeFirst = false;
      document.body.classList.remove('before-first');
      return false;
    }
    isBeforeFirst = true;
    anchors.forEach((el) => el.classList.add('before-first-anchor'));
    document.body.classList.add('before-first');
    return true;
  }

  function addPageRelativeToSelectionOrView(position = 'after', count = 1, forceFirst = false) {
    let anchorPage = null;
    if (forceFirst) {
      const curBook = getCurrentBook();
      anchorPage = curBook ? getBookPages(curBook)[0] || null : null;
    }
    const ordered = getSelectedElementsInDomOrder().filter((el) => booksContainer.contains(el));
    if (!anchorPage && ordered.length > 0) {
      const refEl = position === 'before' ? ordered[0] : ordered[ordered.length - 1];
      if (refEl.classList.contains('page') && !refEl.classList.contains('ghost')) {
        anchorPage = refEl;
      } else if (refEl.closest) {
        anchorPage = refEl.closest('.page:not(.ghost)');
      }
    }
    if (!anchorPage && isGroupMode()) {
      const curBook = getCurrentBook();
      const curSpread = curBook ? getExplicitCurrentGroupSpread(curBook) : [];
      if (curSpread.length > 0) {
        anchorPage = position === 'before' ? curSpread[0] : curSpread[curSpread.length - 1];
      } else {
        const curItem = getCurrentGroupItem(curBook);
        if (curItem && isUngroupedPage(curItem)) anchorPage = curItem;
      }
    }
    if (!anchorPage && isElementsMode()) {
      anchorPage = getCurrentPage();
    }
    if (!anchorPage) {
      const viewPages = getCurrentEditableSpreadPagesInView();
      if (viewPages.length === 0) return;
      anchorPage = position === 'before' ? viewPages[0] : viewPages[viewPages.length - 1];
    }
    const sigEl = anchorPage && anchorPage.closest('.signature');
    if (!sigEl) return;

    const addCount = Math.max(1, count | 0);
    let createdPages = [];
    setWritable(null);
    setBeforeFirst(false);
    recordChange(
      () => {
        const realPages = getRealPages(sigEl);
        const idx = realPages.indexOf(anchorPage);
        const insertAt =
          idx === -1 ? realPages.length : position === 'before' ? idx : idx + 1;
        createdPages = Array.from({ length: addCount }, () => createPage());
        realPages.splice(insertAt, 0, ...createdPages);
        layoutPages(sigEl, realPages);
      },
      () => {
        if (createdPages.length > 0 && booksContainer.contains(createdPages[0])) {
          if (isGroupMode()) {
            setCurrentGroupItem(createdPages[0]);
            scrollElementCenteredVerticalInstant(createdPages[0]);
          } else {
            setCurrentPage(createdPages[0]);
            scrollSpreadPagesIntoViewInstant(getSpreadPagesForPage(createdPages[0]));
          }
        }
      }
    );
  }

  function getPendingNewSignatures(root = booksContainer) {
    return Array.from(root.querySelectorAll('.signature.pending-new-sig'));
  }

  function commitPendingNewSignatures(selectCommitted = false) {
    const pending = getPendingNewSignatures();
    if (pending.length === 0) return false;
    let firstCommitted = null;
    recordChange(() => {
      for (const sigEl of pending) {
        sigEl.classList.remove('pending-new-sig', 'newsignature');
        if (getRealPages(sigEl).length === 0) {
          layoutPages(sigEl, [createPage()]);
        }
        if (!firstCommitted) firstCommitted = sigEl;
      }
    });
    if (firstCommitted && booksContainer.contains(firstCommitted)) {
      setCurrentSignature(firstCommitted);
      if (selectCommitted) setSelected(firstCommitted);
    }
    return true;
  }

  function addPendingNewSignature(position = 'after', forceFirst = false) {
    const bookEl = getCurrentBook();
    if (!bookEl) return;
    commitPendingNewSignatures(false);
    setBeforeFirst(false);

    const orderedSigs = getSelectedElementsInDomOrder().filter(
      (el) =>
        el.classList.contains('signature') &&
        !el.classList.contains('newsignature') &&
        bookEl.contains(el)
    );
    const refSig = forceFirst
      ? getRealSignatures(bookEl)[0] || null
      : orderedSigs.length > 0
        ? position === 'before'
          ? orderedSigs[0]
          : orderedSigs[orderedSigs.length - 1]
        : getCurrentSignature(bookEl);

    let createdSig = null;
    recordChange(() => {
      const pendingSig = document.createElement('div');
      pendingSig.className = 'signature pending-new-sig';
      if (refSig && bookEl.contains(refSig)) {
        if (position === 'before') refSig.before(pendingSig);
        else refSig.after(pendingSig);
      } else {
        const trailing = bookEl.querySelector(':scope > .signature.newsignature');
        if (trailing) trailing.before(pendingSig);
        else bookEl.appendChild(pendingSig);
      }
      createdSig = pendingSig;
    });

    if (createdSig && booksContainer.contains(createdSig)) {
      setCurrentSignature(createdSig);
      setSelected(null);
      scrollElementCenteredVerticalInstant(createdSig);
    }
  }

  function addNewBookInBookMode(position = 'after', forceFirst = false) {
    commitPendingNewSignatures(false);
    setBeforeFirst(false);
    const orderedBooks = getSelectedElementsInDomOrder().filter(
      (el) => el.classList.contains('book') && booksContainer.contains(el)
    );
    const refBook = forceFirst
      ? getVisibleBooks()[0] || null
      : orderedBooks.length > 0
        ? position === 'before'
          ? orderedBooks[0]
          : orderedBooks[orderedBooks.length - 1]
        : getCurrentBook();
    let createdBook = null;
    recordChange(
      () => {
        createdBook = createBook(true);
        if (isPublishedView()) {
          createdBook.classList.add('published');
        }
        if (refBook && booksContainer.contains(refBook)) {
          if (position === 'before') refBook.before(createdBook);
          else refBook.after(createdBook);
        } else {
          booksContainer.appendChild(createdBook);
        }
      },
      () => {
        if (createdBook && booksContainer.contains(createdBook)) {
          setCurrentBook(createdBook);
          setSelected(null);
          scrollBookCenteredHorizontalInstant(createdBook);
        }
      }
    );
  }

  function getSelectedStorageImages() {
    if (!document.body.classList.contains('storage-open')) return [];
    const ordered = getSelectedElementsInDomOrder();
    const imgs = [];
    for (const el of ordered) {
      if (el.tagName === 'IMG' && storageContainer.contains(el)) {
        imgs.push(el);
      } else if (el.classList.contains('storage-group') && storageContainer.contains(el)) {
        el.querySelectorAll('img').forEach((img) => imgs.push(img));
      } else if (el.classList.contains('class-result-item') && storageClassView.contains(el)) {
        const src = classResultSourceMap.get(el);
        if (src && src.tagName === 'IMG') {
          imgs.push(src);
        } else if (src && src.querySelectorAll) {
          src.querySelectorAll('img').forEach((img) => {
            if (!img.classList.contains('spread-right')) imgs.push(img);
          });
        } else {
          const fallbackImg = el.querySelector('img');
          if (fallbackImg) imgs.push(fallbackImg);
        }
      }
    }
    return imgs;
  }

  function addStorageImagesAsNewLevel(imgs, position = 'after') {
    if (!imgs || imgs.length === 0) return false;
    const forceFirst = isBeforeFirst;
    const effectivePos = forceFirst ? 'before' : position;

    closeStorageClassFilter();
    document.body.classList.remove('storage-open');
    unloadTrayImages(storageContainer);
    syncViewModeButtons();
    setWritable(null);
    setBeforeFirst(false);

    const createdPages = imgs.map((img) => {
      const page = createPage();
      page.appendChild(cloneImgForTray(img, false));
      return page;
    });

    if (isBookMode()) {
      commitPendingNewSignatures(false);
      const refBook = forceFirst ? getVisibleBooks()[0] || null : getCurrentBook();
      let createdBook = null;
      recordChange(
        () => {
          createdBook = createBook(false);
          const firstSig = document.createElement('div');
          firstSig.className = 'signature';
          layoutPages(firstSig, createdPages);
          const trailing = createdBook.querySelector(':scope > .signature.newsignature');
          if (trailing) trailing.before(firstSig);
          else createdBook.appendChild(firstSig);
          if (isPublishedView()) {
            createdBook.classList.add('published');
          }
          if (refBook && booksContainer.contains(refBook)) {
            if (effectivePos === 'before') refBook.before(createdBook);
            else refBook.after(createdBook);
          } else {
            booksContainer.appendChild(createdBook);
          }
        },
        () => {
          if (createdBook && booksContainer.contains(createdBook)) {
            setCurrentBook(createdBook);
            setSelected(createdBook);
            scrollBookCenteredHorizontalInstant(createdBook);
          }
        }
      );
      return true;
    }

    if (isGroupMode()) {
      const bookEl = getCurrentBook();
      if (!bookEl) return false;
      commitPendingNewSignatures(false);
      const curItem = forceFirst ? getGroupViewItems(bookEl)[0] || null : getCurrentGroupItem(bookEl);
      const refSig = curItem
        ? curItem.classList.contains('signature')
          ? curItem
          : curItem.closest('.signature:not(.newsignature)')
        : getCurrentSignature(bookEl);
      let createdSig = null;
      recordChange(
        () => {
          createdSig = document.createElement('div');
          createdSig.className = 'signature';
          layoutPages(createdSig, createdPages);
          if (refSig && bookEl.contains(refSig)) {
            if (effectivePos === 'before') refSig.before(createdSig);
            else refSig.after(createdSig);
          } else {
            const trailing = bookEl.querySelector(':scope > .signature.newsignature');
            if (trailing) trailing.before(createdSig);
            else bookEl.appendChild(createdSig);
          }
        },
        () => {
          if (createdSig && booksContainer.contains(createdSig)) {
            setCurrentGroupItem(createdSig);
            setSelected(createdSig);
            scrollElementCenteredVerticalInstant(createdSig);
          }
        }
      );
      return true;
    }

    // elements mode: insert created pages (1 img per page) into current group
    const curBook = getCurrentBook();
    if (!curBook) return false;
    let anchorPage = forceFirst ? getBookPages(curBook)[0] || null : getCurrentPage(curBook);
    if (!anchorPage) {
      const pages = getBookPages(curBook);
      anchorPage = effectivePos === 'before' ? pages[0] || null : pages[pages.length - 1] || null;
    }
    const sigEl =
      (anchorPage && anchorPage.closest('.signature')) ||
      getCurrentSignature(curBook) ||
      getRealSignatures(curBook)[0] ||
      null;
    if (!sigEl) return false;

    recordChange(
      () => {
        const realPages = getRealPages(sigEl);
        const idx = anchorPage ? realPages.indexOf(anchorPage) : -1;
        const insertAt =
          idx === -1 ? realPages.length : effectivePos === 'before' ? idx : idx + 1;
        realPages.splice(insertAt, 0, ...createdPages);
        layoutPages(sigEl, realPages);
      },
      () => {
        if (createdPages.length > 0 && booksContainer.contains(createdPages[0])) {
          const firstImg = createdPages[0].querySelector(':scope > img');
          setCurrentPage(createdPages[0]);
          if (firstImg) setCurrentSubpage(firstImg);
          setSelectedMany(createdPages.map((p) => p.querySelector(':scope > img')).filter(Boolean));
          scrollSpreadPagesIntoViewInstant(getSpreadPagesForPage(createdPages[0]));
        }
      }
    );
    return true;
  }

  function addItemForCurrentMode(position = 'after') {
    if (isSharePreview) return;
    if (document.body.classList.contains('storage-open')) {
      const storageImgs = getSelectedStorageImages();
      if (storageImgs.length > 0) {
        addStorageImagesAsNewLevel(storageImgs, position);
      }
      return;
    }
    if (isOverlayOpen()) return;
    const forceFirst = isBeforeFirst;
    const effectivePos = forceFirst ? 'before' : position;
    if (isElementsMode()) {
      addPageRelativeToSelectionOrView(effectivePos, 1, forceFirst);
    } else if (isGroupMode()) {
      const curBook = getCurrentBook();
      const ordered = getSelectedElementsInDomOrder().filter((el) => curBook && curBook.contains(el));
      const refItem = forceFirst
        ? getGroupViewItems(curBook)[0] || null
        : ordered.length > 0
          ? effectivePos === 'before'
            ? ordered[0]
            : ordered[ordered.length - 1]
          : getCurrentGroupItem(curBook);
      if (refItem && isUngroupedPage(refItem)) {
        addPageRelativeToSelectionOrView(effectivePos, 1, forceFirst);
      } else {
        addPendingNewSignature(effectivePos, forceFirst);
      }
    } else if (isBookMode()) {
      addNewBookInBookMode(effectivePos, forceFirst);
    }
  }

  function getViewportAnchor(containerEl) {
    if (!containerEl) return null;
    const spreads = getViewportVisualGroups(containerEl);
    if (spreads.length === 0) return null;

    const refY = Math.min(window.innerHeight * 0.35, 240);
    let bestPages = null;
    let bestDist = Infinity;
    let bestTop = 0;

    for (const pages of spreads) {
      const r = getVisualSpreadRect(pages);
      if (!r || r.height <= 0) continue;
      if (r.top <= refY && r.bottom >= refY) {
        bestPages = pages;
        bestTop = r.top;
        break;
      }
      const dist = r.top > refY ? r.top - refY : refY - r.bottom;
      if (dist < bestDist) {
        bestDist = dist;
        bestPages = pages;
        bestTop = r.top;
      }
    }
    if (!bestPages || !bestPages[0]) return null;
    return { page: bestPages[0], viewportTop: bestTop };
  }

  function scrollPageToViewportTop(pageEl, viewportTop) {
    if (!pageEl) return false;
    const r = pageEl.getBoundingClientRect();
    if (r.height <= 0) return false;
    const targetY = Math.max(0, window.scrollY + r.top - viewportTop);
    markProgrammaticScroll();
    window.scrollTo({ top: targetY, behavior: 'instant' });
    return true;
  }

  function saveCurrentModeMemory() {
    if (isOverlayOpen()) return;
    const curBook = getCurrentBook();
    if (viewMode === 'elements' || viewMode === 'page') {
      const anchor = curBook ? getViewportAnchor(curBook) : null;
      const curPage = getCurrentPage(curBook) || (anchor ? anchor.page : null);
      const curSub = getCurrentSubpage(curBook, curPage);
      modeMemory[viewMode] = {
        bookEl: curBook,
        pageEl: curPage,
        subEl: curSub,
        viewportTop: anchor ? anchor.viewportTop : null,
      };
    } else if (viewMode === 'group') {
      const curItem =
        selectedEl &&
        booksContainer.contains(selectedEl) &&
        (isGroupedSignature(selectedEl) || isUngroupedPage(selectedEl))
          ? selectedEl
          : getCurrentGroupItem(curBook);
      const selSig =
        curItem && curItem.classList.contains('signature')
          ? curItem
          : (curItem && curItem.closest && curItem.closest('.signature:not(.newsignature)')) ||
            getCurrentSignature(curBook);
      modeMemory.group = {
        bookEl: curBook,
        itemEl: curItem,
        sigEl: selSig,
        scrollY: window.scrollY,
      };
    } else if (viewMode === 'book') {
      const selBook =
        selectedEl && selectedEl.classList.contains('book') && booksContainer.contains(selectedEl)
          ? selectedEl
          : curBook;
      modeMemory.book = {
        bookEl: selBook,
        scrollLeft: booksContainer.scrollLeft,
        scrollY: window.scrollY,
      };
    }
  }

  function scrollSpreadGroupToViewportY(pages, anchorViewportY = null) {
    if (!pages || pages.length === 0) return;
    if (typeof anchorViewportY === 'number' && Number.isFinite(anchorViewportY)) {
      const r = getVisualSpreadRect(pages);
      if (r && r.height > 0) {
        const targetY = Math.max(0, window.scrollY + r.top + r.height / 2 - anchorViewportY);
        markProgrammaticScroll();
        window.scrollTo({ top: targetY, behavior: 'instant' });
        return;
      }
    }
    scrollSpreadPagesIntoViewInstant(pages);
  }

  function setViewMode(nextMode, opts = {}) {
    if (!VIEW_MODES.includes(nextMode)) return;
    markProgrammaticScroll(240);
    closePublishPrompt();
    closePasteBeforeMenu();
    closeAddDrawer();
    closeClassesDrawer();
    closeStorageClassFilter();
    unloadTrayImages(storageContainer);
    unloadTrayImages(trashContainer);
    setBeforeFirst(false);
    setWritable(null);
    clearPreselected();
    const preservedClassSelection =
      selectedEls.length > 0 &&
      selectedEls.every(
        (el) => el.classList.contains('userclass') && classesContainer.contains(el) && el.dataset.className
      )
        ? [...selectedEls]
        : [];
    if (viewMode === 'group' && nextMode !== 'group') {
      commitPendingNewSignatures(false);
    }
    saveCurrentModeMemory();

    document.body.classList.remove(
      'trash-open',
      'storage-open',
      'backups-open',
      'shares-open',
      'mode-book',
      'mode-group',
      'mode-elements',
      'mode-page',
      'native-zoomed'
    );
    viewMode = nextMode;
    document.body.classList.add(`mode-${viewMode}`);
    document.body.classList.toggle('native-zoomed', isPageMode() && getViewportZoomScale() > 1.01);
    syncViewModeButtons();
    syncZoomLowResMode();

    const applyPostModeSelection = () => {
      if (preservedClassSelection.length > 0) {
        setSelectedMany(preservedClassSelection);
      } else {
        setSelected(null);
      }
      syncClassSelectionUI();
    };

    if (nextMode === 'elements' || nextMode === 'page') {
      if (opts.targetBook && booksContainer.contains(opts.targetBook)) {
        setCurrentBook(opts.targetBook, opts.targetSig || null);
      } else if (opts.targetSig && booksContainer.contains(opts.targetSig)) {
        setCurrentSignature(opts.targetSig);
      } else {
        setCurrentSignature();
      }
      applyPostModeSelection();

      const curBook = getCurrentBook();
      let resolvedPage =
        opts.targetPage && curBook && curBook.contains(opts.targetPage) ? opts.targetPage : null;
      if (!resolvedPage && opts.targetSig && curBook && curBook.contains(opts.targetSig)) {
        resolvedPage = getRealPages(opts.targetSig)[0] || null;
      }
      const mem = modeMemory[nextMode];
      if (
        !resolvedPage &&
        opts.useMemory &&
        mem &&
        mem.bookEl === curBook &&
        mem.pageEl &&
        curBook &&
        curBook.contains(mem.pageEl)
      ) {
        resolvedPage = mem.pageEl;
      }
      if (!resolvedPage && curBook) {
        resolvedPage = getCurrentPage(curBook) || getBookPages(curBook)[0] || null;
      }

      if (resolvedPage && curBook) {
        const ownerSig = resolvedPage.closest('.signature:not(.newsignature)');
        if (ownerSig && curBook.contains(ownerSig)) {
          setCurrentSignature(ownerSig);
        }
        setCurrentSpread(nextMode === 'page' ? [resolvedPage] : getSpreadPagesForPage(resolvedPage));
        setCurrentPage(resolvedPage);
        const targetSub =
          opts.targetSubpage && curBook.contains(opts.targetSubpage)
            ? opts.targetSubpage
            : getFirstSubpageOnPage(resolvedPage) || getCurrentSubpage(curBook, resolvedPage);
        setCurrentSubpage(targetSub);
      } else {
        setCurrentSpread([]);
        setCurrentPage(null);
        setCurrentSubpage(null);
      }
      syncSelectionActionsUI();

      const scrollToPageGroup = (pageEl) => {
        if (!pageEl || !curBook || !curBook.contains(pageEl)) return false;
        const groups = getViewportVisualGroups(curBook);
        const match = groups.find((g) => g.includes(pageEl));
        scrollSpreadGroupToViewportY(match || [pageEl], opts.anchorViewportY);
        return true;
      };

      if (opts.targetPage && scrollToPageGroup(opts.targetPage)) {
        return;
      }
      if (opts.targetSig && resolvedPage && scrollToPageGroup(resolvedPage)) {
        return;
      }
      if (
        opts.useMemory &&
        mem &&
        mem.bookEl === curBook &&
        mem.pageEl &&
        curBook &&
        curBook.contains(mem.pageEl) &&
        typeof mem.viewportTop === 'number'
      ) {
        if (scrollPageToViewportTop(mem.pageEl, mem.viewportTop)) {
          return;
        }
      }
      if (resolvedPage) scrollToPageGroup(resolvedPage);
      else {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      return;
    }

    if (nextMode === 'group') {
      let targetBook =
        opts.targetBook && booksContainer.contains(opts.targetBook) && isBookVisibleInCurrentView(opts.targetBook)
          ? opts.targetBook
          : null;
      if (
        !targetBook &&
        opts.useMemory &&
        modeMemory.group.bookEl &&
        isBookVisibleInCurrentView(modeMemory.group.bookEl)
      ) {
        targetBook = modeMemory.group.bookEl;
      }
      if (!targetBook) {
        targetBook = getCurrentBook();
      }

      let targetItem = null;
      if (opts.targetPage && targetBook && targetBook.contains(opts.targetPage) && isUngroupedPage(opts.targetPage)) {
        targetItem = opts.targetPage;
      } else if (opts.targetSig && targetBook && targetBook.contains(opts.targetSig)) {
        targetItem = isUngroupedSignature(opts.targetSig)
          ? (opts.targetPage && opts.targetSig.contains(opts.targetPage) ? opts.targetPage : getRealPages(opts.targetSig)[0]) || null
          : opts.targetSig;
      }
      if (
        !targetItem &&
        opts.useMemory &&
        modeMemory.group.bookEl === targetBook &&
        modeMemory.group.itemEl &&
        targetBook &&
        targetBook.contains(modeMemory.group.itemEl)
      ) {
        targetItem = modeMemory.group.itemEl;
      }
      if (!targetItem && targetBook) {
        targetItem = getCurrentGroupItem(targetBook);
      }

      setCurrentSpread([]);
      setCurrentSubpage(null);
      if (targetBook) {
        const targetSig =
          targetItem && targetItem.classList.contains('signature')
            ? targetItem
            : (targetItem && targetItem.closest && targetItem.closest('.signature:not(.newsignature)')) || null;
        setCurrentBook(targetBook, targetSig);
        if (targetItem) {
          setCurrentGroupItem(targetItem);
        } else {
          setCurrentPage(null);
        }
        applyPostModeSelection();
        if (opts.useMemory && modeMemory.group.bookEl === targetBook && !opts.targetSig && !opts.targetPage) {
          window.scrollTo({ top: modeMemory.group.scrollY || 0, behavior: 'instant' });
        } else if (targetItem) {
          if (typeof opts.anchorViewportY === 'number' && Number.isFinite(opts.anchorViewportY)) {
            scrollElementCenterToViewportYInstant(targetItem, opts.anchorViewportY);
          } else {
            scrollElementCenteredVerticalInstant(targetItem);
          }
        } else {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      } else {
        setCurrentPage(null);
        applyPostModeSelection();
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      return;
    }

    if (nextMode === 'book') {
      let targetBook =
        opts.targetBook && booksContainer.contains(opts.targetBook) && isBookVisibleInCurrentView(opts.targetBook)
          ? opts.targetBook
          : null;
      if (
        !targetBook &&
        opts.useMemory &&
        modeMemory.book.bookEl &&
        isBookVisibleInCurrentView(modeMemory.book.bookEl)
      ) {
        targetBook = modeMemory.book.bookEl;
      }
      if (!targetBook) {
        targetBook = getCurrentBook();
      }

      setCurrentSpread([]);
      setCurrentPage(null);
      setCurrentSubpage(null);
      if (targetBook) {
        setCurrentBook(targetBook);
        applyPostModeSelection();
        if (opts.useMemory && modeMemory.book.bookEl === targetBook) {
          booksContainer.scrollTo({ left: modeMemory.book.scrollLeft || 0, behavior: 'instant' });
          window.scrollTo({ top: modeMemory.book.scrollY || 0, behavior: 'instant' });
        } else {
          scrollBookCenteredHorizontalInstant(targetBook);
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      } else {
        applyPostModeSelection();
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    }
  }

  function cycleViewMode() {
    const idx = VIEW_MODES.indexOf(viewMode);
    const nextMode = VIEW_MODES[(idx + 1) % VIEW_MODES.length];
    setViewMode(nextMode, { useMemory: true });
  }

  function getPageAtPoint(bookEl, x, y) {
    if (!bookEl) return null;
    const visualGroups = getViewportVisualGroups(bookEl);
    for (const pages of visualGroups) {
      const r = getVisualSpreadRect(pages);
      if (!r || r.width === 0 || r.height === 0) continue;
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) {
        continue;
      }
      for (const p of pages) {
        if (isPointInRect(x, y, p.getBoundingClientRect())) return p;
      }
      return pages[0] || null;
    }
    return null;
  }

  function stepViewMode(direction, clientX = null, clientY = null, opts = {}) {
    const hasPoint = typeof clientX === 'number' && typeof clientY === 'number';
    const anchorViewportY =
      typeof opts.anchorViewportY === 'number'
        ? opts.anchorViewportY
        : hasPoint
          ? clientY
          : null;
    const curBook = getCurrentBook();

    if (direction > 0) {
      if (viewMode === 'book') {
        let targetBook = null;
        if (hasPoint) {
          const hit = getTargetAtPoint(clientX, clientY, { hasModifier: false, allowCycle: false });
          if (hit && hit.classList.contains('book')) targetBook = hit;
        }
        if (!targetBook && selectedEl && selectedEl.classList.contains('book')) {
          targetBook = selectedEl;
        }
        setViewMode('group', {
          targetBook: targetBook || curBook,
          anchorViewportY,
        });
        return true;
      }

      if (viewMode === 'group') {
        let targetSig = null;
        let targetPage = null;
        if (hasPoint && curBook) {
          const hit = getSignatureAndPageAtPoint(curBook, clientX, clientY);
          if (hit) {
            targetSig = hit.sigEl;
            targetPage = hit.pageEl;
          }
        }
        if (!targetSig && selectedEl && curBook && curBook.contains(selectedEl)) {
          if (selectedEl.classList.contains('page') && !selectedEl.classList.contains('ghost')) {
            targetPage = selectedEl;
            targetSig = selectedEl.closest('.signature:not(.newsignature)');
          } else if (
            selectedEl.classList.contains('signature') &&
            !selectedEl.classList.contains('newsignature')
          ) {
            targetSig = selectedEl;
          }
        }
        if (!targetSig && curBook) {
          const curItem = getCurrentGroupItem(curBook);
          if (curItem && curItem.classList.contains('page')) {
            targetPage = curItem;
            targetSig = curItem.closest('.signature:not(.newsignature)');
          } else if (curItem && curItem.classList.contains('signature')) {
            targetSig = curItem;
          } else {
            targetSig = getCurrentSignature(curBook);
          }
        }
        if (targetSig && targetSig.classList.contains('pending-new-sig')) {
          commitPendingNewSignatures(false);
        }
        setViewMode('elements', { targetBook: curBook, targetSig, targetPage, anchorViewportY });
        return true;
      }

      if (viewMode === 'elements') {
        const hitPage = hasPoint && curBook ? getPageAtPoint(curBook, clientX, clientY) : null;
        const selPage =
          selectedEl && selectedEl.closest ? selectedEl.closest('.page:not(.ghost)') : null;
        const refPage =
          hitPage || selPage || getCurrentPage(curBook) || getCurrentEditableSpreadPagesInView()[0] || null;
        const targetSubpage =
          selectedEl && curBook && curBook.contains(selectedEl) &&
          (selectedEl.tagName === 'IMG' || (selectedEl.matches && selectedEl.matches(INPUT_SELECTOR)))
            ? selectedEl
            : getCurrentSubpage(curBook, refPage);
        setViewMode('page', {
          targetBook: curBook,
          targetPage: refPage,
          targetSubpage,
          anchorViewportY,
        });
        return true;
      }

      return false;
    }

    // Zooming out (direction < 0)
    if (viewMode === 'page') {
      const hitPage = hasPoint && curBook ? getPageAtPoint(curBook, clientX, clientY) : null;
      const selPage =
        selectedEl && selectedEl.closest ? selectedEl.closest('.page:not(.ghost)') : null;
      const refPage =
        hitPage || selPage || getCurrentPage(curBook) || getCurrentEditableSpreadPagesInView()[0] || null;
      const targetSubpage =
        selectedEl && curBook && curBook.contains(selectedEl) &&
        (selectedEl.tagName === 'IMG' || (selectedEl.matches && selectedEl.matches(INPUT_SELECTOR)))
          ? selectedEl
          : getCurrentSubpage(curBook, refPage);
      setViewMode('elements', {
        targetBook: curBook,
        targetPage: refPage,
        targetSubpage,
        anchorViewportY,
      });
      return true;
    }

    if (viewMode === 'elements') {
      const hitPage = hasPoint && curBook ? getPageAtPoint(curBook, clientX, clientY) : null;
      const selPage =
        selectedEl && selectedEl.closest ? selectedEl.closest('.page:not(.ghost)') : null;
      const refPage =
        hitPage || selPage || getCurrentPage(curBook) || getCurrentEditableSpreadPagesInView()[0] || null;
      const targetSig =
        (refPage && refPage.closest('.signature:not(.newsignature)')) ||
        getCurrentSignature(curBook);
      setViewMode('group', {
        targetBook: curBook,
        targetSig,
        targetPage: refPage,
        anchorViewportY,
      });
      return true;
    }

    if (viewMode === 'group') {
      setViewMode('book', { targetBook: curBook });
      return true;
    }

    return false;
  }

  function buildFlattenedBookElement(
    bookEl,
    { includeSignatureMarkers = false, forPublish = false } = {}
  ) {
    if (!bookEl) return null;

    syncBookPageLayout(bookEl);
    const realSigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));
    const clonedPages = [];

    realSigs.forEach((sigEl) => {
      const sigCustomClasses = getCustomClasses(sigEl, SIGNATURE_SYSTEM_CLASSES);
      const startsAsSpread = sigEl.classList.contains('start-spread');
      let isFirstPageOfSig = true;

      for (const p of getRealPages(sigEl)) {
        const clone = p.cloneNode(true);
        clone.classList.remove(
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
        clone.removeAttribute('draggable');
        delete clone.dataset.bookFirst;
        delete clone.dataset.bookEdge;
        delete clone.dataset.bookCover;
        delete clone.dataset.spreadPos;
        stripTransientClasses(clone);
        migrateLegacyPageNumbers(clone);
        clone.querySelectorAll('.selected, .writeable, .currentsubpage').forEach((el) => {
          el.classList.remove('selected', 'writeable', 'currentsubpage');
        });
        clone.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
          el.contentEditable = 'false';
        });
        clone.querySelectorAll('img').forEach((img) => {
          img.draggable = false;
        });

        if (includeSignatureMarkers && isFirstPageOfSig) {
          clone.dataset.signatureStart = '1';
          if (startsAsSpread) {
            clone.dataset.signatureStartSpread = '1';
          }
          if (sigCustomClasses.length > 0) {
            clone.dataset.signatureClass = sigCustomClasses.join(' ');
          }
        }
        isFirstPageOfSig = false;
        clonedPages.push(clone);
      }
    });

    if (clonedPages.length === 0) return null;

    const bookCustomClasses = getCustomClasses(bookEl, BOOK_SYSTEM_CLASSES);
    const flatBook = document.createElement('div');
    flatBook.className = ['book', 'currentbook', ...bookCustomClasses].join(' ');
    if (realSigs[0] && realSigs[0].classList.contains('start-spread')) {
      flatBook.classList.add('start-spread');
    }
    flatBook.append(...clonedPages);

    if (forPublish) {
      migrateLegacyPageNumbers(flatBook);
      flatBook.querySelectorAll('img').forEach((img) => {
        if (img.dataset.r2Url) {
          img.setAttribute('src', storage.getDisplayUrl(img.dataset.r2Url));
        }
        delete img.dataset.imgId;
        delete img.dataset.r2Key;
        delete img.dataset.r2RawFallback;
        delete img.dataset.filename;
        img.removeAttribute('draggable');
      });
      flatBook.querySelectorAll(`${INPUT_SELECTOR}[data-filename-label]`).forEach((el) => {
        delete el.dataset.filenameLabel;
      });
    } else {
      storage.hydrateImages(flatBook);
    }

    return flatBook;
  }

  function getCurrentBook() {
    const visibleBooks = getVisibleBooks();
    if (visibleBooks.length === 0) return null;
    return visibleBooks.find((b) => b.classList.contains('currentbook')) || visibleBooks[0];
  }

  function getCurrentSignature(bookEl = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return null;
    const realSigs = getRealSignatures(targetBook);
    if (realSigs.length === 0) return null;
    return realSigs.find((s) => s.classList.contains('currentsignature')) || realSigs[0];
  }

  function setCurrentBook(bookEl = null, preferredSigEl = null) {
    const books = getBooks();
    let targetBook =
      bookEl && booksContainer.contains(bookEl) && isBookVisibleInCurrentView(bookEl)
        ? bookEl
        : getCurrentBook();

    if (targetBook && !isBookVisibleInCurrentView(targetBook)) targetBook = null;

    let targetSig = null;
    if (targetBook) {
      if (
        preferredSigEl &&
        targetBook.contains(preferredSigEl) &&
        !preferredSigEl.classList.contains('newsignature')
      ) {
        targetSig = preferredSigEl;
      } else {
        targetSig = getCurrentSignature(targetBook);
      }
    }

    books.forEach((b) => {
      const isCurBook = b === targetBook;
      b.classList.toggle('currentbook', isCurBook);

      const sigs = getSignatures(b);
      sigs.forEach((s) => {
        const isCurSig = isCurBook && s === targetSig;
        s.classList.toggle('currentsignature', isCurSig);
      });
    });

    syncClassSelectionUI();
    return targetBook;
  }

  function setCurrentSignature(sigEl = null) {
    if (sigEl && booksContainer.contains(sigEl) && !sigEl.classList.contains('newsignature')) {
      const parentBook = sigEl.closest('.book');
      if (parentBook && isBookVisibleInCurrentView(parentBook)) {
        setCurrentBook(parentBook, sigEl);
        return sigEl;
      }
    }
    const book = setCurrentBook();
    return book ? getCurrentSignature(book) : null;
  }

  function getExplicitCurrentGroupSpread(bookEl = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return [];
    return Array.from(
      targetBook.querySelectorAll('.signature.ungrouped > .page.currentspread:not(.ghost)')
    );
  }

  function getCurrentGroupItem(bookEl = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return null;
    const items = getGroupViewItems(targetBook);
    if (items.length === 0) return null;
    const curUngroupedPage = targetBook.querySelector('.signature.ungrouped > .page.currentpage:not(.ghost)');
    if (curUngroupedPage && items.includes(curUngroupedPage)) return curUngroupedPage;
    const curGroupSpread = getExplicitCurrentGroupSpread(targetBook);
    if (curGroupSpread.length > 0 && items.includes(curGroupSpread[0])) return curGroupSpread[0];
    const curGroupedSig = targetBook.querySelector('.signature.currentsignature:not(.newsignature):not(.ungrouped)');
    if (curGroupedSig && items.includes(curGroupedSig)) return curGroupedSig;
    const curSig = getCurrentSignature(targetBook);
    if (curSig) {
      if (isUngroupedSignature(curSig)) {
        const firstPage = getRealPages(curSig)[0];
        if (firstPage) return firstPage;
      } else if (items.includes(curSig)) {
        return curSig;
      }
    }
    return items[0];
  }

  function setCurrentGroupItem(itemEl) {
    if (!itemEl || !booksContainer.contains(itemEl)) return null;
    setCurrentSpread([]);
    if (isUngroupedPage(itemEl)) {
      const ownerSig = itemEl.closest('.signature:not(.newsignature)');
      if (ownerSig) setCurrentSignature(ownerSig);
      setCurrentPage(itemEl);
      return itemEl;
    }
    if (isGroupedSignature(itemEl)) {
      setCurrentPage(null);
      setCurrentSignature(itemEl);
      return itemEl;
    }
    if (isUngroupedSignature(itemEl)) {
      const firstPage = getRealPages(itemEl)[0] || null;
      if (firstPage) {
        setCurrentSignature(itemEl);
        setCurrentPage(firstPage);
        return firstPage;
      }
    }
    return null;
  }

  function getFirstSubpageOnPage(pageEl) {
    if (!pageEl) return null;
    for (const c of Array.from(pageEl.children)) {
      if (c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))) {
        return c;
      }
    }
    return null;
  }

  function getCurrentSpread(bookEl = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return [];
    const spreads = getViewportVisualGroups(targetBook);
    if (spreads.length === 0) return [];
    const curMarked = targetBook.querySelector('.page.currentspread:not(.ghost)');
    if (curMarked) {
      const match = spreads.find((g) => g.includes(curMarked));
      if (match) return match;
    }
    return spreads[0];
  }

  function setCurrentSpread(pages, exact = false) {
    booksContainer.querySelectorAll('.page.currentspread').forEach((p) => {
      p.classList.remove('currentspread');
    });
    const valid = (pages || []).filter(
      (p) => p && p.classList && p.classList.contains('page') && !p.classList.contains('ghost') && booksContainer.contains(p)
    );
    if (valid.length === 0) return [];
    const fullSpread = exact
      ? valid
      : isPageMode()
        ? [valid[0]]
        : getSpreadPagesForPage(valid[0]);
    fullSpread.forEach((p) => p.classList.add('currentspread'));
    const ownerSig = fullSpread[0].closest('.signature:not(.newsignature)');
    if (ownerSig && booksContainer.contains(ownerSig)) {
      setCurrentSignature(ownerSig);
    }
    return fullSpread;
  }

  function getExplicitCurrentPage(bookEl = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return null;
    return targetBook.querySelector('.page.currentpage:not(.ghost)');
  }

  function getCurrentPage(bookEl = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return null;
    const cur = getExplicitCurrentPage(targetBook);
    if (cur) return cur;
    const pages = getBookPages(targetBook);
    return pages[0] || null;
  }

  function setCurrentPage(pageEl) {
    booksContainer.querySelectorAll('.page.currentpage').forEach((p) => {
      p.classList.remove('currentpage');
    });
    if (
      !pageEl ||
      !pageEl.classList ||
      !pageEl.classList.contains('page') ||
      pageEl.classList.contains('ghost') ||
      !booksContainer.contains(pageEl)
    ) {
      return null;
    }
    pageEl.classList.add('currentpage');
    const ownerSig = pageEl.closest('.signature:not(.newsignature)');
    if (ownerSig && booksContainer.contains(ownerSig)) {
      setCurrentSignature(ownerSig);
    }
    return pageEl;
  }

  function getExplicitCurrentSubpage(bookEl = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return null;
    const cur = targetBook.querySelector('.page:not(.ghost) > .currentsubpage');
    if (cur && (cur.tagName === 'IMG' || (cur.matches && cur.matches(INPUT_SELECTOR)))) {
      return cur;
    }
    return null;
  }

  function getCurrentSubpage(bookEl = null, preferredPage = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return null;
    const cur = getExplicitCurrentSubpage(targetBook);
    if (cur) return cur;
    if (preferredPage && targetBook.contains(preferredPage)) {
      const onPage = getFirstSubpageOnPage(preferredPage);
      if (onPage) return onPage;
    }
    const items = getBookSubpageItems(targetBook);
    return items[0] || null;
  }

  function setCurrentSubpage(subEl) {
    booksContainer.querySelectorAll('.currentsubpage').forEach((el) => {
      el.classList.remove('currentsubpage');
    });
    if (
      !subEl ||
      !booksContainer.contains(subEl) ||
      !(subEl.tagName === 'IMG' || (subEl.matches && subEl.matches(INPUT_SELECTOR)))
    ) {
      return null;
    }
    const parentPage = subEl.closest('.page:not(.ghost)');
    if (!parentPage) return null;
    subEl.classList.add('currentsubpage');
    setCurrentSpread([parentPage]);
    setCurrentPage(parentPage);
    return subEl;
  }

  function syncCurrentFromViewportCenter() {
    if (
      isSharePreview ||
      isOverlayOpen() ||
      isTextInsertionMode() ||
      Date.now() < programmaticScrollUntil ||
      booksContainer.classList.contains('zooming')
    ) {
      return;
    }
    if (isBeforeFirst) {
      setBeforeFirst(false);
    }

    if (isBookMode()) {
      const books = getVisibleBooks();
      if (books.length === 0) return;
      const centerX = (window.innerWidth || 800) / 2;
      let bestBook = null;
      let bestDist = Infinity;
      for (const b of books) {
        const r = b.getBoundingClientRect();
        if (r.width <= 0 && r.height <= 0) continue;
        const dist = Math.abs((r.left + r.right) / 2 - centerX);
        if (dist < bestDist) {
          bestDist = dist;
          bestBook = b;
        }
      }
      if (bestBook && bestBook !== getCurrentBook()) {
        setCurrentBook(bestBook);
        syncSelectionActionsUI();
      }
      return;
    }

    const curBook = getCurrentBook();
    if (!curBook) return;
    const centerY = (window.innerHeight || 800) / 2;

    if (isGroupMode()) {
      const items = getGroupViewItems(curBook);
      if (items.length === 0) return;
      let bestItem = null;
      let bestDist = Infinity;
      for (const item of items) {
        const r = item.classList.contains('signature')
          ? getSignatureRect(item)
          : item.getBoundingClientRect();
        if (!r || r.height <= 0) continue;
        const dist = Math.abs((r.top + r.bottom) / 2 - centerY);
        if (dist < bestDist - 4) {
          bestDist = dist;
          bestItem = item;
        }
      }
      if (bestItem) {
        const curSpread = getExplicitCurrentGroupSpread(curBook);
        const alreadyInSpread = curSpread.length > 0 && curSpread.includes(bestItem);
        if (!alreadyInSpread && bestItem !== getCurrentGroupItem(curBook)) {
          setCurrentGroupItem(bestItem);
          syncSelectionActionsUI();
        }
      }
      return;
    }

    if (isElementsMode()) {
      const groups = getViewportVisualGroups(curBook);
      if (groups.length === 0) return;
      let bestGroup = null;
      let bestGroupDist = Infinity;
      for (const g of groups) {
        const r = getVisualSpreadRect(g);
        if (!r || r.height <= 0) continue;
        const dist = Math.abs((r.top + r.bottom) / 2 - centerY);
        if (dist < bestGroupDist - 4) {
          bestGroupDist = dist;
          bestGroup = g;
        }
      }
      if (!bestGroup || bestGroup.length === 0) return;

      const subEls = bestGroup.flatMap((p) =>
        Array.from(p.children).filter(
          (c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))
        )
      );
      if (subEls.length > 0) {
        let bestEl = null;
        let bestDy = Infinity;
        for (const el of subEls) {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 && r.height <= 0) continue;
          const dy = Math.abs((r.top + r.bottom) / 2 - centerY);
          if (dy < bestDy - 4) {
            bestDy = dy;
            bestEl = el;
          }
        }
        if (bestEl && bestEl !== getExplicitCurrentSubpage(curBook)) {
          setCurrentSubpage(bestEl);
          syncSelectionActionsUI();
        }
      } else {
        const curPage = getExplicitCurrentPage(curBook);
        if (getExplicitCurrentSubpage(curBook) || !curPage || !bestGroup.includes(curPage)) {
          setCurrentPage(bestGroup[0]);
          setCurrentSpread([]);
          setCurrentSubpage(null);
          syncSelectionActionsUI();
        }
      }
    }
  }

  function scheduleSyncCurrentFromViewport() {
    if (viewportCurrentRaf) return;
    viewportCurrentRaf = requestAnimationFrame(() => {
      viewportCurrentRaf = 0;
      syncCurrentFromViewportCenter();
    });
  }

  function scrollToSignatureInstant(sigEl) {
    if (!sigEl) return;
    setCurrentSignature(sigEl);
    if (isBookMode()) {
      const b = sigEl.closest('.book');
      if (b) scrollBookCenteredHorizontalInstant(b);
      return;
    }
    if (isSigMode()) {
      scrollElementCenteredVerticalInstant(sigEl);
      return;
    }
    const firstPage = getRealPages(sigEl)[0];
    if (firstPage) {
      scrollSpreadPagesIntoViewInstant([firstPage]);
    }
  }

  // User CSS classes
  function createNewClassDiv() {
    const div = document.createElement('div');
    div.className = 'newclass';
    div.contentEditable = 'false';
    return div;
  }

  function getUserClassElements() {
    return Array.from(classesContainer.querySelectorAll(':scope > .userclass'));
  }

  function generateUserClassName() {
    const existing = new Set(
      getUserClassElements()
        .map((el) => el.dataset.className)
        .filter(Boolean)
    );
    let n = 1;
    while (existing.has('ucls_' + n)) n++;
    return 'ucls_' + n;
  }

  function ensureNewClass() {
    const newClasses = Array.from(classesContainer.querySelectorAll(':scope > .newclass'));
    while (newClasses.length > 1) newClasses.pop().remove();
    const existing = classesContainer.querySelector(':scope > .newclass');
    if (!existing) {
      classesContainer.appendChild(createNewClassDiv());
    } else if (existing !== classesContainer.lastElementChild) {
      classesContainer.appendChild(existing);
    }
  }

  function shortenClassCss(fullCss) {
    const raw = String(fullCss || '').trim();
    if (!raw) return '';
    const parts = raw
      .split(/[\n;]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const colonIdx = part.indexOf(':');
        if (colonIdx === -1) return part;
        const after = part.slice(colonIdx + 1).trim();
        return after || part;
      });
    return parts.join('\n') || raw;
  }

  function getUserClassFullCss(el) {
    if (!el) return '';
    if (el === writableEl || el.classList.contains('writeable')) {
      return (el.textContent || '').trim();
    }
    if (typeof el.dataset.cssText === 'string') {
      return el.dataset.cssText.trim();
    }
    return (el.textContent || '').trim();
  }

  function expandUserClassEl(el) {
    if (!el || !el.classList.contains('userclass')) return;
    const full = getUserClassFullCss(el);
    el.dataset.cssText = full;
    el.textContent = full;
  }

  function collapseUserClassEl(el) {
    if (!el || !el.classList.contains('userclass')) return;
    if (el === writableEl || el.classList.contains('writeable')) return;
    const full =
      typeof el.dataset.cssText === 'string'
        ? el.dataset.cssText.trim()
        : (el.textContent || '').trim();
    el.dataset.cssText = full;
    el.textContent = shortenClassCss(full);
  }

  function getClassScopeRoots() {
    if (isBookMode() || isOverlayOpen()) {
      return getVisibleBooks();
    }
    const curBook = getCurrentBook();
    return curBook ? [curBook] : [];
  }

  function isClassUsedInRoots(cls, roots) {
    if (!cls || !roots || roots.length === 0) return false;
    const sel = '.' + CSS.escape(cls);
    return roots.some((root) => root && (root.classList.contains(cls) || Boolean(root.querySelector(sel))));
  }

  function getVisibleUserClassElements() {
    return getUserClassElements().filter((el) => !el.classList.contains('class-out-of-scope'));
  }

  function syncUserClassUnusedState() {
    const scopeRoots = getClassScopeRoots();
    const selectedSet = new Set(selectedEls);
    for (const el of getUserClassElements()) {
      const cls = el.dataset.className;
      const isUsedAnywhere = Boolean(cls && booksContainer.querySelector('.' + CSS.escape(cls)));
      el.classList.toggle('unused', !isUsedAnywhere);
      const isEditing = el === writableEl || el.classList.contains('writeable');
      const isSelected = selectedSet.has(el);
      const inScope = !isUsedAnywhere || isEditing || isSelected || isClassUsedInRoots(cls, scopeRoots);
      el.classList.toggle('class-out-of-scope', !inScope);
    }
  }

  function syncClassMatchHighlights() {
    booksContainer.querySelectorAll('.class-match-highlight').forEach((el) => {
      el.classList.remove('class-match-highlight');
    });
    if (isOverlayOpen()) return;
    const activeClassNames = [];
    const seen = new Set();
    for (const el of selectedEls) {
      if (el && el.classList.contains('userclass') && classesContainer.contains(el) && el.dataset.className) {
        if (!seen.has(el.dataset.className)) {
          seen.add(el.dataset.className);
          activeClassNames.push(el.dataset.className);
        }
      }
    }
    if (
      writableEl &&
      writableEl.classList.contains('userclass') &&
      classesContainer.contains(writableEl) &&
      writableEl.dataset.className &&
      !seen.has(writableEl.dataset.className)
    ) {
      activeClassNames.push(writableEl.dataset.className);
    }
    if (activeClassNames.length === 0) return;

    const selectors = activeClassNames.map((cls) => '.' + CSS.escape(cls));
    const matchesAnyClass = (node) =>
      Boolean(node && activeClassNames.some((cls) => node.classList && node.classList.contains(cls)));
    const containsAnyClass = (node) =>
      Boolean(node && (matchesAnyClass(node) || selectors.some((sel) => Boolean(node.querySelector(sel)))));

    if (isBookMode()) {
      for (const book of getVisibleBooks()) {
        if (containsAnyClass(book)) book.classList.add('class-match-highlight');
      }
      return;
    }

    const curBook = getCurrentBook();
    if (!curBook) return;

    if (isGroupMode()) {
      for (const item of getGroupViewItems(curBook)) {
        const ownerSig = isUngroupedPage(item) ? item.closest('.signature:not(.newsignature)') : null;
        if (containsAnyClass(item) || (ownerSig && matchesAnyClass(ownerSig))) {
          item.classList.add('class-match-highlight');
        }
      }
      return;
    }

    if (isElementsMode()) {
      if (matchesAnyClass(curBook)) {
        getBookPages(curBook).forEach((p) => p.classList.add('class-match-highlight'));
      }
      for (const sel of selectors) {
        curBook.querySelectorAll(sel).forEach((node) => {
          if (node.classList.contains('signature') && !node.classList.contains('newsignature')) {
            getRealPages(node).forEach((p) => p.classList.add('class-match-highlight'));
          } else if (
            (node.classList.contains('page') && !node.classList.contains('ghost')) ||
            node.tagName === 'IMG' ||
            (node.matches && node.matches(INPUT_SELECTOR))
          ) {
            node.classList.add('class-match-highlight');
          }
        });
      }
    }
  }

  function syncUserClassStyles() {
    const rules = [];
    for (const el of getUserClassElements()) {
      const cls = el.dataset.className;
      if (el === writableEl || el.classList.contains('writeable')) {
        el.dataset.cssText = (el.textContent || '').trim();
      } else if (typeof el.dataset.cssText !== 'string') {
        el.dataset.cssText = (el.textContent || '').trim();
        el.textContent = shortenClassCss(el.dataset.cssText);
      }
      const css = getUserClassFullCss(el);
      if (cls && css) rules.push(`.${cls} {\n${css}\n}`);
    }
    userClassesStyle.textContent = rules.join('\n\n');
    syncUserClassUnusedState();
    syncClassMatchHighlights();
  }

  function resolveClassTarget(el) {
    if (!el || isOverlayOpen()) return null;
    if (isBookMode()) {
      return el.classList.contains('book') && booksContainer.contains(el) ? el : null;
    }
    if (isGroupMode()) {
      if (isGroupedSignature(el) && booksContainer.contains(el)) return el;
      if (isUngroupedPage(el) && booksContainer.contains(el)) return el;
      return null;
    }
    if (
      (el.classList.contains('page') && !el.classList.contains('ghost')) ||
      el.tagName === 'IMG' ||
      el.matches(INPUT_SELECTOR)
    ) {
      return el;
    }
    return null;
  }

  function getPairedSpreadImg(imgEl) {
    if (!imgEl || imgEl.tagName !== 'IMG') return null;
    const isLeft = imgEl.classList.contains('spread-left');
    const isRight = imgEl.classList.contains('spread-right');
    if (!isLeft && !isRight) return null;
    const page = imgEl.parentElement;
    if (!page || !page.classList.contains('page') || page.classList.contains('ghost')) return null;
    const bookEl = page.closest('.book');
    if (!bookEl) return null;
    const spreads = getVisualSpreads(bookEl);
    for (const pair of spreads) {
      if (pair.length < 2) continue;
      if (isLeft && pair[0] === page) {
        const right = pair[1].querySelector(':scope > img.spread-right');
        if (right && imagesMatch(imgEl, right)) return right;
      } else if (isRight && pair[1] === page) {
        const left = pair[0].querySelector(':scope > img.spread-left');
        if (left && imagesMatch(imgEl, left)) return left;
      }
    }
    return null;
  }

  function expandClassTargets(list) {
    const seen = new Set();
    const targets = [];
    for (const el of list) {
      const t = resolveClassTarget(el);
      if (!t) continue;
      if (!seen.has(t)) {
        seen.add(t);
        targets.push(t);
      }
      const paired = getPairedSpreadImg(t);
      if (paired && !seen.has(paired)) {
        seen.add(paired);
        targets.push(paired);
      }
    }
    return targets;
  }

  function getSelectedClassTargets() {
    if (isOverlayOpen() || selectedEls.length === 0) return [];
    if (selectedEls.some((el) => classesContainer.contains(el))) return [];
    return expandClassTargets(selectedEls);
  }

  function syncClassSelectionUI() {
    const pills = getUserClassElements();
    const targets = getSelectedClassTargets();

    for (const pill of pills) {
      const cls = pill.dataset.className;
      if (targets.length > 0 && cls) {
        pill.classList.toggle('selected', targets.some((t) => t.classList.contains(cls)));
      } else {
        pill.classList.toggle('selected', selectedEls.includes(pill));
      }
    }
    syncUserClassUnusedState();
    syncClassMatchHighlights();
  }

  function removeUserClassEverywhere(className) {
    if (!className) return;
    const sel = '.' + CSS.escape(className);
    booksContainer.querySelectorAll(sel).forEach((el) => el.classList.remove(className));
  }

  function stripTransientClasses(root) {
    const transient = [
      'preselected',
      'droppable',
      'moving',
      'currentspread',
      'currentpage',
      'currentsubpage',
      'before-first-anchor',
      'unused',
      'class-out-of-scope',
      'class-match-highlight',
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

  function syncBookButtons() {
    syncBookPageLayout();
  }

  // Snapshots & Undo/Redo
  function getCleanBooksHTML() {
    const clone = inertDoc.importNode(booksContainer, true);
    stripTransientClasses(clone);
    migrateLegacyPageNumbers(clone);
    storage.dehydrateImages(clone);
    clone
      .querySelectorAll('.book > .url, .book > .publish, .signature > .url, .signature > .publish, .new')
      .forEach((n) => n.remove());
    clone.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    return clone.innerHTML;
  }

  function getCleanClassesHTML() {
    if (writableEl && writableEl.classList.contains('userclass') && classesContainer.contains(writableEl)) {
      writableEl.dataset.cssText = (writableEl.textContent || '').trim();
    }
    const clone = inertDoc.importNode(classesContainer, true);
    stripTransientClasses(clone);
    clone.querySelectorAll('.selected, .writeable').forEach((el) => {
      el.classList.remove('selected', 'writeable');
    });
    clone.querySelectorAll('.userclass').forEach((el) => {
      if (typeof el.dataset.cssText === 'string') {
        el.textContent = el.dataset.cssText;
        delete el.dataset.cssText;
      }
    });
    clone.querySelectorAll(CLASS_ITEM_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    return clone.innerHTML;
  }

  function sanitizeTrayImgClone(clone) {
    clone.classList.remove('selected', 'preselected', 'droppable', 'moving');
    clone.removeAttribute('draggable');
    clone.removeAttribute('loading');
    clone.removeAttribute('decoding');
    if (clone.dataset.r2Url && clone.dataset.r2Key) {
      if (deriveR2KeyFromUrl(clone.dataset.r2Url) === clone.dataset.r2Key) {
        delete clone.dataset.r2Key;
      }
    }
    if (clone.dataset.r2Url || clone.dataset.imgId) {
      clone.removeAttribute('src');
      delete clone.dataset.lazySrc;
    } else if (clone.dataset.lazySrc) {
      clone.setAttribute('src', clone.dataset.lazySrc);
      delete clone.dataset.lazySrc;
    } else {
      const s = clone.getAttribute('src') || '';
      if (s.startsWith('blob:')) clone.removeAttribute('src');
    }
    return clone;
  }

  function getCleanTrayHTML(container) {
    const temp = inertDoc.createElement('div');
    Array.from(container.children).forEach((child) => {
      if (child.tagName === 'IMG') {
        const clone = sanitizeTrayImgClone(inertDoc.importNode(child, true));
        temp.appendChild(clone);
      } else if (child.classList && child.classList.contains('storage-group')) {
        const imgs = Array.from(child.querySelectorAll('img'));
        if (imgs.length === 0) return;
        const groupClone = inertDoc.createElement('div');
        groupClone.className = 'storage-group';
        imgs.forEach((img) => {
          groupClone.appendChild(sanitizeTrayImgClone(inertDoc.importNode(img, true)));
        });
        temp.appendChild(groupClone);
      }
    });
    return temp.innerHTML;
  }

  function getCleanStorageHTML() {
    return getCleanTrayHTML(storageContainer);
  }

  function getCleanTrashHTML() {
    return getCleanTrayHTML(trashContainer);
  }

  function captureCurrentState() {
    const books = getBooks();
    const curBook = getCurrentBook();
    const bookIdx = curBook ? books.indexOf(curBook) : -1;
    const state = {
      viewMode,
      bookIdx,
      sigIdx: -1,
      groupModeKind: null,
      groupItemIdx: -1,
      groupSpreadPageIdxs: [],
      elementsKind: null,
      pageIdx: -1,
      subpageIdx: -1,
      spreadPageIdxs: [],
      beforeFirst: Boolean(isBeforeFirst),
    };
    if (!curBook) return state;

    const realSigs = getRealSignatures(curBook);
    const curSig = getCurrentSignature(curBook);
    state.sigIdx = curSig ? realSigs.indexOf(curSig) : -1;

    const bookPages = getBookPages(curBook);
    const groupItems = getGroupViewItems(curBook);

    const curGroupSpread = getExplicitCurrentGroupSpread(curBook);
    if (curGroupSpread.length > 0) {
      state.groupModeKind = 'spread';
      state.groupSpreadPageIdxs = curGroupSpread
        .map((p) => bookPages.indexOf(p))
        .filter((i) => i >= 0);
      state.groupItemIdx = groupItems.indexOf(curGroupSpread[0]);
    } else {
      const curGroupItem = getCurrentGroupItem(curBook);
      if (curGroupItem) {
        state.groupModeKind = isGroupedSignature(curGroupItem) ? 'group' : 'item';
        state.groupItemIdx = groupItems.indexOf(curGroupItem);
      }
    }

    const curSub = getExplicitCurrentSubpage(curBook);
    const curPage = getExplicitCurrentPage(curBook);
    const curSpreadMarked = Array.from(curBook.querySelectorAll('.page.currentspread:not(.ghost)'));

    if (curSub) {
      state.elementsKind = 'subpage';
      const subItems = getBookSubpageItems(curBook);
      state.subpageIdx = subItems.indexOf(curSub);
      const ownerPage = curSub.closest('.page:not(.ghost)');
      state.pageIdx = ownerPage ? bookPages.indexOf(ownerPage) : -1;
    } else if (curPage) {
      state.elementsKind = 'page';
      state.pageIdx = bookPages.indexOf(curPage);
    } else if (curSpreadMarked.length > 0) {
      state.elementsKind = 'spread';
      state.spreadPageIdxs = curSpreadMarked
        .map((p) => bookPages.indexOf(p))
        .filter((i) => i >= 0);
      state.pageIdx = state.spreadPageIdxs.length > 0 ? state.spreadPageIdxs[0] : -1;
    }

    return state;
  }

  function restoreCurrentState(cs) {
    if (!cs) return false;
    const allBooks = getBooks();
    let targetBook =
      typeof cs.bookIdx === 'number' &&
      cs.bookIdx >= 0 &&
      allBooks[cs.bookIdx] &&
      isBookVisibleInCurrentView(allBooks[cs.bookIdx])
        ? allBooks[cs.bookIdx]
        : null;
    if (!targetBook) targetBook = getCurrentBook();
    if (!targetBook) {
      setCurrentBook(null);
      setBeforeFirst(false);
      return true;
    }

    const realSigs = getRealSignatures(targetBook);
    const targetSig =
      typeof cs.sigIdx === 'number' && cs.sigIdx >= 0 && realSigs.length > 0
        ? realSigs[Math.max(0, Math.min(cs.sigIdx, realSigs.length - 1))]
        : null;
    setCurrentBook(targetBook, targetSig);

    const bookPages = getBookPages(targetBook);

    if (isBookMode()) {
      setCurrentSpread([]);
      setCurrentPage(null);
      setCurrentSubpage(null);
      markProgrammaticScroll(250);
      scrollBookCenteredHorizontalInstant(targetBook);
    } else if (isGroupMode()) {
      setCurrentSpread([]);
      setCurrentPage(null);
      setCurrentSubpage(null);
      const groupItems = getGroupViewItems(targetBook);
      if (
        cs.groupModeKind === 'spread' &&
        Array.isArray(cs.groupSpreadPageIdxs) &&
        cs.groupSpreadPageIdxs.length > 0 &&
        bookPages.length > 0
      ) {
        const resolved = [];
        for (const idx of cs.groupSpreadPageIdxs) {
          const p = bookPages[Math.max(0, Math.min(idx, bookPages.length - 1))];
          if (p && isUngroupedPage(p) && !resolved.includes(p)) resolved.push(p);
        }
        if (resolved.length > 0) {
          setCurrentSpread(resolved, true);
          markProgrammaticScroll(250);
          scrollSpreadPagesIntoViewInstant(resolved);
        } else if (groupItems.length > 0) {
          const fallbackIdx = Math.max(0, Math.min(cs.groupItemIdx >= 0 ? cs.groupItemIdx : 0, groupItems.length - 1));
          setCurrentGroupItem(groupItems[fallbackIdx]);
          markProgrammaticScroll(250);
          scrollElementCenteredVerticalInstant(groupItems[fallbackIdx]);
        }
      } else if (groupItems.length > 0) {
        const idx = cs.groupItemIdx >= 0 ? Math.max(0, Math.min(cs.groupItemIdx, groupItems.length - 1)) : 0;
        const item = groupItems[idx];
        if (item) {
          setCurrentGroupItem(item);
          markProgrammaticScroll(250);
          scrollElementCenteredVerticalInstant(item);
        }
      }
    } else if (isElementsMode()) {
      setCurrentSpread([]);
      setCurrentPage(null);
      setCurrentSubpage(null);
      const subItems = getBookSubpageItems(targetBook);
      if (cs.elementsKind === 'subpage' && subItems.length > 0 && cs.subpageIdx >= 0) {
        const sub = subItems[Math.max(0, Math.min(cs.subpageIdx, subItems.length - 1))];
        if (sub) {
          setCurrentSubpage(sub);
          const ownerPage = sub.closest('.page:not(.ghost)');
          markProgrammaticScroll(250);
          if (ownerPage) {
            scrollSpreadPagesIntoViewInstant(isPageMode() ? [ownerPage] : getSpreadPagesForPage(ownerPage));
          } else {
            scrollElementCenteredVerticalInstant(sub);
          }
        }
      } else if (cs.elementsKind === 'page' && bookPages.length > 0 && cs.pageIdx >= 0) {
        const p = bookPages[Math.max(0, Math.min(cs.pageIdx, bookPages.length - 1))];
        if (p) {
          setCurrentPage(p);
          markProgrammaticScroll(250);
          scrollSpreadPagesIntoViewInstant(isPageMode() ? [p] : getSpreadPagesForPage(p));
        }
      } else if (
        cs.elementsKind === 'spread' &&
        Array.isArray(cs.spreadPageIdxs) &&
        cs.spreadPageIdxs.length > 0 &&
        bookPages.length > 0
      ) {
        const resolved = [];
        for (const idx of cs.spreadPageIdxs) {
          const p = bookPages[Math.max(0, Math.min(idx, bookPages.length - 1))];
          if (p && !resolved.includes(p)) resolved.push(p);
        }
        if (resolved.length > 0) {
          setCurrentSpread(resolved, true);
          markProgrammaticScroll(250);
          scrollSpreadPagesIntoViewInstant(resolved);
        }
      } else if (bookPages.length > 0 && cs.pageIdx >= 0) {
        const p = bookPages[Math.max(0, Math.min(cs.pageIdx, bookPages.length - 1))];
        if (p) {
          setCurrentPage(p);
          const sub = getFirstSubpageOnPage(p);
          if (sub) setCurrentSubpage(sub);
          markProgrammaticScroll(250);
          scrollSpreadPagesIntoViewInstant(isPageMode() ? [p] : getSpreadPagesForPage(p));
        }
      } else {
        const curPage = getCurrentPage(targetBook);
        if (curPage) setCurrentPage(curPage);
        setCurrentSubpage(getCurrentSubpage(targetBook, curPage));
      }
    }

    setBeforeFirst(Boolean(cs.beforeFirst));
    return true;
  }

  function makeSnapshot() {
    return {
      html: getCleanBooksHTML(),
      classesHTML: getCleanClassesHTML(),
      storageHTML: getCleanStorageHTML(),
      trashHTML: getCleanTrashHTML(),
      clipboardId: currentClipboardId,
      currentState: captureCurrentState(),
    };
  }

  function recordChange(mutate, afterSync) {
    history[historyIndex] = makeSnapshot();
    history.splice(historyIndex + 1);

    mutate();

    ensureAllBooksValid();
    ensureNewClass();
    syncUserClassStyles();
    syncBookButtons();
    syncStorageFromBooks();
    if (afterSync) afterSync();
    syncClassSelectionUI();
    syncSpreadToggleUI();
    syncPageNumbersToggleUI();

    history.push(makeSnapshot());
    historyIndex++;

    if (history.length > MAX_HISTORY) {
      const excess = history.length - MAX_HISTORY;
      history.splice(0, excess);
      historyIndex = Math.max(0, historyIndex - excess);
      pruneClipboardPool();
      storage.gcOrphanedImages(document.body, history, clipboardPool, saveToDB);
    }
    syncHistoryButtonsUI();
    syncSelectionActionsUI();
    scheduleSaveToDB();
  }

  function applySnapshot(snap, runCleanupOnBooks = false) {
    booksContainer.replaceChildren(parseHtmlForLiveDom(snap.html || ''));
    stripTransientClasses(booksContainer);
    storage.hydrateImages(booksContainer);
    booksContainer.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });

    if (typeof snap.classesHTML === 'string') {
      classesContainer.innerHTML = snap.classesHTML;
    }
    stripTransientClasses(classesContainer);
    classesContainer.querySelectorAll(CLASS_ITEM_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
      if (el.classList.contains('userclass')) {
        const full = (el.dataset.cssText || el.textContent || '').trim();
        el.dataset.cssText = full;
        el.textContent = shortenClassCss(full);
      }
    });
    ensureNewClass();
    syncUserClassStyles();

    if (typeof snap.storageHTML === 'string') {
      const tempStorage = document.createElement('div');
      tempStorage.appendChild(parseHtmlForLiveDom(snap.storageHTML, true));
      stripTransientClasses(tempStorage);
      const storedItems = [];
      for (const child of Array.from(tempStorage.children)) {
        if (child.tagName === 'IMG') {
          child.draggable = false;
          storedItems.push(child);
        } else if (child.classList && child.classList.contains('storage-group')) {
          const imgs = Array.from(child.querySelectorAll('img'));
          if (imgs.length === 0) continue;
          imgs.forEach((img) => {
            img.draggable = false;
          });
          storedItems.push(child);
        }
      }
      storageContainer.replaceChildren(...storedItems);
      observeTrayImages(storageContainer);
      if (document.body.classList.contains('storage-open') && !document.body.classList.contains('storage-class-filter')) {
        requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
      }
    } else if (runCleanupOnBooks) {
      storageContainer.replaceChildren();
    }

    if (typeof snap.trashHTML === 'string') {
      const tempTrash = document.createElement('div');
      tempTrash.appendChild(parseHtmlForLiveDom(snap.trashHTML, true));
      stripTransientClasses(tempTrash);
      const trashedImgs = Array.from(tempTrash.querySelectorAll('img'));
      trashedImgs.forEach((img) => {
        img.draggable = false;
      });
      trashContainer.replaceChildren(emptyTrashBtn, ...trashedImgs);
      observeTrayImages(trashContainer);
      if (document.body.classList.contains('trash-open')) {
        requestAnimationFrame(() => hydrateVisibleTrayImages(trashContainer));
      }
    } else if (runCleanupOnBooks) {
      trashContainer.replaceChildren(emptyTrashBtn);
    }

    const migrated = migrateLegacyBooksStructure();
    const spreadImgMigrated = migrateLegacySpreadImages(booksContainer);
    const spreadUnwrapped = migrateLegacySpreadsToPages(booksContainer);
    if (runCleanupOnBooks || migrated || spreadImgMigrated || spreadUnwrapped) {
      ensureAllBooksValid();
    }
    getBooks().forEach((b) => {
      migrateLegacyBookUrl(b);
      if (b.dataset.publishSlug && !b.classList.contains('published')) {
        b.classList.add('published');
      }
      getSignatures(b).forEach((s) => {
        migrateLegacyBookUrl(s);
        migrateLegacyPageNumbers(s);
      });
    });
    booksContainer.querySelectorAll('.page img').forEach((img) => {
      img.draggable = false;
    });
    syncStorageFromBooks();

    currentClipboardId = snap.clipboardId || null;
    selectedEl = null;
    selectedEls = [];
    selectionAnchor = null;
    selectionFocus = null;
    syncBookButtons();

    const rawSelected = Array.from(booksContainer.querySelectorAll('.selected'))
      .concat(Array.from(storageContainer.querySelectorAll('.selected')))
      .concat(Array.from(trashContainer.querySelectorAll('.selected')));
    const restored = rawSelected.filter((el) => {
      if (!isManagedElement(el)) return false;
      if (booksContainer.contains(el)) {
        if (isBookMode()) {
          return el.classList.contains('book') && isBookVisibleInCurrentView(el);
        }
        if (isGroupMode()) {
          if (isGroupedSignature(el) || isUngroupedPage(el)) {
            const ownerBook = el.closest('.book');
            return Boolean(ownerBook && isBookVisibleInCurrentView(ownerBook));
          }
          return false;
        }
        if (isElementsMode()) {
          return el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR));
        }
        return !el.classList.contains('book') && !el.classList.contains('signature');
      }
      return true;
    });
    rawSelected.forEach((el) => {
      if (!restored.includes(el)) el.classList.remove('selected');
    });
    if (restored.length > 0) {
      applySelectedState(
        restored,
        restored[0],
        restored[restored.length - 1],
        'after',
        null
      );
    }

    if (!(snap && snap.currentState && restoreCurrentState(snap.currentState))) {
      setCurrentSignature();
      if (isGroupMode()) {
        const curItem = getCurrentGroupItem(getCurrentBook());
        if (curItem) setCurrentGroupItem(curItem);
      } else if (isElementsMode()) {
        const curPage = getCurrentPage();
        if (curPage) setCurrentPage(curPage);
        setCurrentSubpage(getCurrentSubpage(getCurrentBook(), curPage));
      }
    }
    syncClassSelectionUI();
    syncSpreadToggleUI();
    syncPageNumbersToggleUI();
    syncHistoryButtonsUI();
    syncSelectionActionsUI();

    selectedHalf = 'after';
    selectedInsertBefore = null;
    writableEl = booksContainer.querySelector('.writeable');
    preselectedEl = null;
    preselectedEls = [];
    droppableEl = null;
    droppableEls = [];
    draggedEl = null;
    draggedEls = [];
    pendingDragEl = null;
    dragHandleEl = null;
    return migrated || spreadImgMigrated || spreadUnwrapped;
  }

  function restoreHistory(index) {
    if (index < 0 || index >= history.length) return;
    historyIndex = index;
    applySnapshot(history[historyIndex]);
    syncHistoryButtonsUI();
    scheduleSaveToDB();
  }

  // Selection, writability & drag state
  function isManagedElement(el) {
    return Boolean(
      el &&
        (booksContainer.contains(el) ||
          el === storageContainer ||
          (el.parentElement === storageContainer &&
            (el.tagName === 'IMG' || (el.classList && el.classList.contains('storage-group')))) ||
          (el.classList && el.classList.contains('class-result-item') && storageClassView.contains(el)) ||
          (el.tagName === 'IMG' && trashContainer.contains(el)) ||
          (el.matches && el.matches(CLASS_ITEM_SELECTOR) && classesContainer.contains(el)))
    );
  }

  function getSelectionDomain(el) {
    if (!el || !isManagedElement(el)) return null;
    if (el === storageContainer || el.classList.contains('newclass')) {
      return { key: 'singleton', chain: [el] };
    }
    if (el.classList.contains('userclass') && classesContainer.contains(el)) {
      return { key: 'userclass', chain: getVisibleUserClassElements() };
    }
    if (
      el.parentElement === storageContainer &&
      (el.tagName === 'IMG' || el.classList.contains('storage-group'))
    ) {
      return {
        key: 'storage-item',
        chain: getStorageTopLevelItems(),
      };
    }
    if (el.classList.contains('class-result-item') && storageClassView.contains(el)) {
      return {
        key: 'class-result',
        chain: Array.from(storageClassView.querySelectorAll('.class-result-item')),
      };
    }
    if (el.tagName === 'IMG' && trashContainer.contains(el)) {
      return {
        key: 'trash-img',
        chain: Array.from(trashContainer.querySelectorAll(':scope > img')),
      };
    }
    if (el.classList.contains('book') && booksContainer.contains(el)) {
      return {
        key: 'book',
        chain: getVisibleBooks(),
      };
    }
    const parentBook = el.closest && el.closest('.book');
    if (!parentBook || !booksContainer.contains(parentBook)) {
      return { key: 'singleton', chain: [el] };
    }
    const bookIdx = getBooks().indexOf(parentBook);
    if (isGroupMode() && (isGroupedSignature(el) || isUngroupedPage(el))) {
      return {
        key: `book:${bookIdx}:group-item`,
        chain: getGroupViewItems(parentBook),
      };
    }
    if (el.classList.contains('signature') && !el.classList.contains('newsignature')) {
      return {
        key: `book:${bookIdx}:signature`,
        chain: getRealSignatures(parentBook),
      };
    }
    if (el.classList.contains('page') && !el.classList.contains('ghost')) {
      return { key: `book:${bookIdx}:page`, chain: getBookPages(parentBook) };
    }
    if (el.tagName === 'IMG') {
      return {
        key: `book:${bookIdx}:img`,
        chain: getBookPages(parentBook).flatMap((p) =>
          Array.from(p.children).filter((c) => c.tagName === 'IMG')
        ),
      };
    }
    if (el.matches && el.matches(INPUT_SELECTOR)) {
      return {
        key: `book:${bookIdx}:input`,
        chain: getBookPages(parentBook).flatMap((p) =>
          Array.from(p.children).filter((c) => c.matches && c.matches(INPUT_SELECTOR))
        ),
      };
    }
    return { key: 'singleton', chain: [el] };
  }

  function getSelectedElementsInDomOrder(list = selectedEls) {
    const valid = [];
    const seen = new Set();
    for (const el of list) {
      if (el && !seen.has(el) && isManagedElement(el)) {
        seen.add(el);
        valid.push(el);
      }
    }
    if (valid.length <= 1) return valid;

    const domain = getSelectionDomain(valid[0]);
    if (domain && domain.chain.length > 0) {
      const indexMap = new Map(domain.chain.map((node, i) => [node, i]));
      valid.sort((a, b) => {
        const ia = indexMap.has(a) ? indexMap.get(a) : Number.MAX_SAFE_INTEGER;
        const ib = indexMap.has(b) ? indexMap.get(b) : Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
        const pos = a.compareDocumentPosition(b);
        return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
    } else {
      valid.sort((a, b) => {
        const pos = a.compareDocumentPosition(b);
        return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
    }
    return valid;
  }

  let classClickCycle = { el: null, targets: [], nextAction: null };
  let lastToggleSpreadPages = null;

  function resetClassClickCycle() {
    classClickCycle = { el: null, targets: [], nextAction: null };
  }

  function sameElementList(a, b) {
    return a.length === b.length && a.every((el, i) => el === b[i]);
  }

  function applySelectedState(els, anchor = null, focus = null, half = 'after', insertBefore = null) {
    const nextEls = [];
    const nextSet = new Set();
    for (const el of els || []) {
      if (el && !nextSet.has(el) && isManagedElement(el)) {
        nextSet.add(el);
        nextEls.push(el);
      }
    }

    if (!sameElementList(selectedEls, nextEls)) {
      resetClassClickCycle();
    }
    if (lastToggleSpreadPages && !sameElementList(lastToggleSpreadPages, nextEls)) {
      lastToggleSpreadPages = null;
    }

    for (const prev of selectedEls) {
      if (!nextSet.has(prev)) {
        prev.classList.remove('selected');
        if (
          prev.matches &&
          (prev.matches(INPUT_SELECTOR) || prev.matches(CLASS_ITEM_SELECTOR)) &&
          prev !== writableEl
        ) {
          prev.contentEditable = 'false';
        }
      }
    }

    selectedEls = nextEls;
    if (nextEls.length > 0 && isBeforeFirst) {
      setBeforeFirst(false);
    }
    selectionAnchor = anchor && nextSet.has(anchor) ? anchor : nextEls[0] || null;
    selectionFocus = focus && nextSet.has(focus) ? focus : nextEls[nextEls.length - 1] || null;
    selectedEl = selectionFocus;
    selectedHalf = half;
    selectedInsertBefore = insertBefore;

    const isSingle = nextEls.length === 1;
    for (const el of nextEls) {
      el.classList.remove('preselected');
      if (preselectedEl === el) preselectedEl = null;
      el.classList.add('selected');
      if (el.matches && (el.matches(INPUT_SELECTOR) || el.matches(CLASS_ITEM_SELECTOR))) {
        if (isSingle) {
          el.contentEditable = 'true';
        } else if (el !== writableEl) {
          el.contentEditable = 'false';
        }
      }
    }
    preselectedEls = preselectedEls.filter((el) => !nextSet.has(el));

    if (selectedEl) {
      if (selectedEl.classList.contains('book')) {
        setCurrentBook(selectedEl);
      } else if (isGroupMode() && (isGroupedSignature(selectedEl) || isUngroupedPage(selectedEl))) {
        setCurrentGroupItem(selectedEl);
      } else if (selectedEl.classList.contains('signature') && !selectedEl.classList.contains('newsignature')) {
        setCurrentSignature(selectedEl);
      } else if (selectedEl.classList.contains('page') && !selectedEl.classList.contains('ghost')) {
        setCurrentPage(selectedEl);
      } else if (
        booksContainer.contains(selectedEl) &&
        (selectedEl.tagName === 'IMG' || (selectedEl.matches && selectedEl.matches(INPUT_SELECTOR)))
      ) {
        setCurrentSubpage(selectedEl);
      } else {
        const ownerSig = resolveOwnerSignature(selectedEl);
        if (ownerSig && !ownerSig.classList.contains('newsignature')) {
          setCurrentSignature(ownerSig);
        }
      }
    }

    syncClassSelectionUI();
    syncSpreadToggleUI();
    syncPageNumbersToggleUI();
    syncSelectionActionsUI();
  }

  function setSelected(el, half = 'after', insertBefore = null) {
    if (el && isManagedElement(el)) {
      applySelectedState([el], el, el, half, insertBefore);
    } else {
      applySelectedState([], null, null, half, insertBefore);
    }
  }

  function setSelectedMany(els, anchor = null, focus = null) {
    const ordered = getSelectedElementsInDomOrder(els || []);
    if (ordered.length === 0) {
      applySelectedState([], null, null, 'after', null);
      return;
    }
    const resolvedAnchor = anchor && ordered.includes(anchor) ? anchor : ordered[0];
    const resolvedFocus = focus && ordered.includes(focus) ? focus : ordered[ordered.length - 1];
    applySelectedState(ordered, resolvedAnchor, resolvedFocus, 'after', null);
  }

  function selectRangeTo(target, half = 'after', insertBefore = null, additive = false) {
    if (!target || !isManagedElement(target)) {
      setSelected(null);
      return;
    }
    const targetDomain = getSelectionDomain(target);
    const anchor =
      selectionAnchor && isManagedElement(selectionAnchor) ? selectionAnchor : selectedEl;
    const anchorDomain = anchor ? getSelectionDomain(anchor) : null;

    if (
      !anchor ||
      !targetDomain ||
      !anchorDomain ||
      targetDomain.key === 'singleton' ||
      targetDomain.key !== anchorDomain.key
    ) {
      setSelected(target, half, insertBefore);
      return;
    }

    const aIdx = targetDomain.chain.indexOf(anchor);
    const tIdx = targetDomain.chain.indexOf(target);
    if (aIdx === -1 || tIdx === -1) {
      setSelected(target, half, insertBefore);
      return;
    }

    const rangeSlice = targetDomain.chain.slice(Math.min(aIdx, tIdx), Math.max(aIdx, tIdx) + 1);
    let nextEls = rangeSlice;
    if (additive && selectedEls.length > 0) {
      const rangeSet = new Set(rangeSlice);
      const existingSet = new Set(selectedEls);
      nextEls = targetDomain.chain.filter((el) => rangeSet.has(el) || existingSet.has(el));
    }

    applySelectedState(nextEls, anchor, target, half, insertBefore);
  }

  function toggleSelectedItem(target, half = 'after', insertBefore = null) {
    if (!target || !isManagedElement(target)) {
      setSelected(null);
      return;
    }
    const targetDomain = getSelectionDomain(target);
    if (!targetDomain || targetDomain.key === 'singleton') {
      setSelected(target, half, insertBefore);
      return;
    }

    const existingValid = getSelectedElementsInDomOrder(selectedEls);
    const existingDomain = existingValid.length > 0 ? getSelectionDomain(existingValid[0]) : null;
    if (!existingDomain || existingDomain.key !== targetDomain.key) {
      setSelected(target, half, insertBefore);
      return;
    }

    if (existingValid.includes(target)) {
      const remaining = existingValid.filter((el) => el !== target);
      if (remaining.length === 0) {
        setSelected(null);
        return;
      }
      const nextAnchor = remaining.includes(selectionAnchor)
        ? selectionAnchor
        : remaining[remaining.length - 1];
      const nextFocus = remaining.includes(selectionFocus)
        ? selectionFocus
        : remaining[remaining.length - 1];
      applySelectedState(remaining, nextAnchor, nextFocus, half, insertBefore);
      return;
    }

    const existingSet = new Set(existingValid);
    const merged = targetDomain.chain.filter((el) => el === target || existingSet.has(el));
    applySelectedState(merged, target, target, half, insertBefore);
  }

  function handleItemClickSelection(target, e, half = 'after', insertBefore = null) {
    const isShift = isEffectiveShift(e);
    const isMod = isEffectiveMod(e);
    if (isShift) {
      selectRangeTo(target, half, insertBefore, isMod);
    } else if (isMod) {
      toggleSelectedItem(target, half, insertBefore);
    } else {
      setSelected(target, half, insertBefore);
    }
  }

  function setWritable(el, caretMode = false) {
    const prevWritable = writableEl;
    if (prevWritable && prevWritable !== el) {
      if (prevWritable.classList.contains('userclass')) {
        prevWritable.dataset.cssText = (prevWritable.textContent || '').trim();
      }
      prevWritable.classList.remove('writeable');
      if (
        (prevWritable.matches(INPUT_SELECTOR) || prevWritable.matches(CLASS_ITEM_SELECTOR)) &&
        !(selectedEls.length === 1 && selectedEls[0] === prevWritable)
      ) {
        prevWritable.contentEditable = 'false';
      }
    }

    writableEl = el;
    if (prevWritable && prevWritable !== el && prevWritable.classList.contains('userclass')) {
      collapseUserClassEl(prevWritable);
    }

    if (writableEl) {
      writableEl.classList.add('writeable');
      if (writableEl.classList.contains('userclass')) {
        expandUserClassEl(writableEl);
      }
      if (writableEl.matches(INPUT_SELECTOR) || writableEl.matches(CLASS_ITEM_SELECTOR)) {
        writableEl.contentEditable = 'true';
      }
      const ownerSig = resolveOwnerSignature(writableEl);
      if (ownerSig && !ownerSig.classList.contains('newsignature')) {
        setCurrentSignature(ownerSig);
      }
      if (caretMode === 'end' || caretMode === 'start') {
        placeCaret(writableEl, caretMode);
      } else {
        writableEl.focus();
      }
    }
    if (
      (prevWritable && prevWritable.classList.contains('userclass')) ||
      (writableEl && writableEl.classList.contains('userclass'))
    ) {
      syncClassSelectionUI();
    }
  }

  function clearPreselected() {
    for (const el of preselectedEls) {
      el.classList.remove('preselected');
    }
    preselectedEls = [];
    if (preselectedEl) {
      preselectedEl.classList.remove('preselected');
      preselectedEl = null;
    }
  }

  function setPreselected(el) {
    clearPreselected();
    if (!el || el === writableEl) return;
    if (!selectedEls.includes(el) && !el.classList.contains('selected')) {
      preselectedEl = el;
      preselectedEls = [el];
      el.classList.add('preselected');
    }
  }

  function setDroppable(el) {
    if (droppableEl === el) return;
    for (const prev of droppableEls) prev.classList.remove('droppable');
    droppableEls = [];
    if (droppableEl) droppableEl.classList.remove('droppable');
    droppableEl = el;
    if (droppableEl) {
      droppableEls = [droppableEl];
      droppableEl.classList.add('droppable');
    }
  }

  function clearDragState() {
    const allRefs = new Set([...draggedEls, draggedEl, pendingDragEl, dragHandleEl]);
    for (const ref of allRefs) {
      if (ref) {
        ref.classList.remove('moving');
        if (ref.tagName === 'IMG') {
          ref.draggable = false;
        } else {
          ref.removeAttribute('draggable');
        }
      }
    }
    draggedEl = null;
    draggedEls = [];
    pendingDragEl = null;
    dragHandleEl = null;
    setDroppable(null);
  }

  // Hit-testing
  function isPointInRect(x, y, r) {
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  function getBookChildCandidatesAtPoint(page, x, y) {
    const candidates = [];
    const seen = new Set();
    const addCandidate = (el) => {
      if (!el || seen.has(el)) return;
      seen.add(el);
      candidates.push(el);
    };

    const stack = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];

    if (page && !page.classList.contains('ghost')) {
      for (const hit of stack) {
        if (!page.contains(hit) || hit === page) continue;
        const img = hit.closest && hit.closest('img');
        if (img && page.contains(img)) {
          addCandidate(img);
          continue;
        }
        const input = hit.closest && hit.closest(INPUT_SELECTOR);
        if (input && page.contains(input)) {
          addCandidate(input);
        }
      }
      const directPageChildren = Array.from(page.children).filter(
        (c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))
      );
      for (let i = directPageChildren.length - 1; i >= 0; i--) {
        const child = directPageChildren[i];
        if (!seen.has(child) && isPointInRect(x, y, child.getBoundingClientRect())) {
          addCandidate(child);
        }
      }
    }

    return candidates;
  }

  function pickChildCandidate(candidates, options) {
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    const hasModifier = Boolean(options && options.hasModifier);
    const allowCycle = options && options.allowCycle !== undefined ? Boolean(options.allowCycle) : true;
    const preferSelected = Boolean(options && options.preferSelected);

    if (preferSelected) {
      const existing = candidates.find((c) => selectedEls.includes(c));
      if (existing) return existing;
      return candidates[0];
    }

    if (hasModifier) {
      if (selectedEls.length > 0) {
        const curDomain = getSelectionDomain(selectedEls[0]);
        if (curDomain) {
          const sameDomain = candidates.find((c) => {
            const d = getSelectionDomain(c);
            return d && d.key === curDomain.key;
          });
          if (sameDomain) return sameDomain;
        }
      }
      return candidates[0];
    }

    if (allowCycle && selectedEls.length === 1) {
      const selIdx = candidates.indexOf(selectedEls[0]);
      if (selIdx !== -1) {
        return candidates[(selIdx + 1) % candidates.length];
      }
    }

    return candidates[0];
  }

  function getTargetAtPoint(x, y, options = {}) {
    const opts =
      typeof options === 'boolean'
        ? { hasModifier: options, allowCycle: true, preferSelected: false, allowPageFallback: false }
        : {
            hasModifier: Boolean(options && options.hasModifier),
            allowCycle: options && options.allowCycle !== undefined ? Boolean(options.allowCycle) : true,
            preferSelected: Boolean(options && options.preferSelected),
            allowPageFallback: Boolean(options && options.allowPageFallback),
          };

    const topEl = document.elementFromPoint(x, y);
    if (
      topEl &&
      (locationSwitcher.contains(topEl) || topLevel.contains(topEl) || toolsContainer.contains(topEl))
    ) {
      if (!isOverlayOpen()) {
        const classItem = topEl.closest && topEl.closest(CLASS_ITEM_SELECTOR);
        if (classItem && classesContainer.contains(classItem)) return classItem;
      }
      return null;
    }

    if (topEl && storageClassView.contains(topEl)) {
      const resultItem = topEl.closest && topEl.closest('.class-result-item');
      if (resultItem && storageClassView.contains(resultItem)) return resultItem;
      return null;
    }

    if (topEl && storageContainer.contains(topEl)) {
      const storageGroup = topEl.closest && topEl.closest('.storage-group');
      if (storageGroup && storageGroup.parentElement === storageContainer) return storageGroup;
      const storageImg = topEl.closest && topEl.closest('img');
      if (storageImg && storageImg.parentElement === storageContainer) return storageImg;
      return storageContainer;
    }

    if (topEl && trashContainer.contains(topEl)) {
      const trashImg = topEl.closest && topEl.closest('img');
      if (trashImg && trashContainer.contains(trashImg)) return trashImg;
      return null;
    }

    if (isOverlayOpen()) {
      return null;
    }

    if (isBookMode()) {
      for (const bookEl of getVisibleBooks()) {
        const br = bookEl.getBoundingClientRect();
        if (br.width > 0 && br.height > 0 && isPointInRect(x, y, br)) {
          return bookEl;
        }
      }
      return null;
    }

    if (isGroupMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return null;
      for (const item of getGroupViewItems(curBook)) {
        const r = item.classList.contains('signature')
          ? getSignatureRect(item)
          : item.getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0 && isPointInRect(x, y, r)) {
          return item;
        }
      }
      return null;
    }

    // Elements mode: all real groups of currentBook render continuously via display: contents
    const curBook = getCurrentBook();
    if (!curBook) return null;
    const visualGroups = getViewportVisualGroups(curBook);
    for (const pages of visualGroups) {
      const r = getVisualSpreadRect(pages);
      if (!r || r.width === 0 || r.height === 0) continue;

      if (x < r.left || x > r.right || y < r.top || y > r.bottom) {
        continue;
      }

      let hitPage = null;
      for (const p of pages) {
        if (isPointInRect(x, y, p.getBoundingClientRect())) {
          hitPage = p;
          break;
        }
      }
      if (!hitPage) continue;

      // Elements mode: select sub-page items (images & text), never the page itself unless allowPageFallback
      const candidates = getBookChildCandidatesAtPoint(hitPage, x, y);
      if (candidates.length > 0) {
        return pickChildCandidate(candidates, opts);
      }

      return opts.allowPageFallback ? hitPage : null;
    }

    return null;
  }

  function getDropTargetAtPoint(x, y) {
    const dragged = draggedEl;
    const movingList = draggedEls.length > 0 ? draggedEls : dragged ? [dragged] : [];
    const movingSet = new Set(movingList);
    const draggedBooks = dragged
      ? movingList.filter((el) => el.classList.contains('book') && booksContainer.contains(el))
      : [];
    const draggedBook = dragged && dragged.classList.contains('book') ? draggedBooks[0] || null : null;
    const draggedSigs = dragged
      ? movingList.filter(
          (el) =>
            el.classList.contains('signature') &&
            !el.classList.contains('newsignature') &&
            booksContainer.contains(el)
        )
      : [];
    const draggedSig =
      dragged && dragged.classList.contains('signature') && !dragged.classList.contains('newsignature')
        ? draggedSigs[0] || null
        : null;

    if (dragged && dragged.classList.contains('userclass')) {
      if (isOverlayOpen()) return null;
      const el = getTargetAtPoint(x, y, { hasModifier: false, allowCycle: false });
      if (
        !el ||
        classesContainer.contains(el) ||
        el === storageContainer ||
        storageContainer.contains(el) ||
        trashContainer.contains(el)
      ) {
        return null;
      }
      return resolveClassTarget(el) ? el : null;
    }

    if (draggedBook) {
      if (!isBookMode()) return null;
      for (const bookEl of getVisibleBooks()) {
        const br = bookEl.getBoundingClientRect();
        if (br.width > 0 && br.height > 0 && isPointInRect(x, y, br) && !draggedBooks.includes(bookEl)) {
          return bookEl;
        }
      }
      return null;
    }

    if (draggedSig) {
      if (!isSigMode()) return null;
      const el = getTargetAtPoint(x, y, { hasModifier: false, allowCycle: false });
      if (
        el &&
        el.classList.contains('signature') &&
        !el.classList.contains('newsignature') &&
        !draggedSigs.includes(el)
      ) {
        return el;
      }
      return null;
    }

    const el = getTargetAtPoint(x, y, {
      hasModifier: false,
      allowCycle: false,
      allowPageFallback: true,
    });
    if (!el || movingSet.has(el)) return null;

    if (trashContainer.contains(el)) return null;

    if (el === storageContainer || storageContainer.contains(el)) {
      if (
        movingList.length === 0 ||
        movingList.every((m) => m.tagName === 'IMG' || m.classList.contains('storage-group'))
      ) {
        return el;
      }
      return null;
    }

    if (isBookMode()) {
      if (!dragged && el.classList.contains('book')) {
        return el;
      }
      return null;
    }

    if (dragged && dragged.classList.contains('page')) {
      const targetPage =
        el.classList.contains('page') && !el.classList.contains('ghost')
          ? el
          : el.closest('.page:not(.ghost)');
      return targetPage && booksContainer.contains(targetPage) && !movingSet.has(targetPage)
        ? targetPage
        : null;
    }

    if (isGroupMode()) {
      if (
        !dragged &&
        ((el.classList.contains('signature') && !el.classList.contains('newsignature')) ||
          isUngroupedPage(el))
      ) {
        return el;
      }
      return null;
    }

    const hasDraggedInput = movingList.some((m) => m.matches && m.matches(INPUT_SELECTOR));
    if (hasDraggedInput) {
      if (el.classList.contains('page') && !el.classList.contains('ghost')) return el;
      if (el.matches(INPUT_SELECTOR) || (el.tagName === 'IMG' && el.closest('.page:not(.ghost)'))) {
        return el;
      }
      const parentPage = el.closest('.page:not(.ghost)');
      return parentPage && booksContainer.contains(parentPage) ? parentPage : null;
    }

    if (el.classList.contains('page') && !el.classList.contains('ghost')) return el;
    if (el.matches(INPUT_SELECTOR) || el.tagName === 'IMG') return el;

    const parentPage = el.closest('.page:not(.ghost)');
    if (parentPage && booksContainer.contains(parentPage)) return parentPage;

    return null;
  }

  // Content placement & reordering
  function appendPagesToSignature(sigEl, newPages) {
    const isFresh =
      isPristineNewSignature(sigEl) || sigEl.classList.contains('pending-new-sig');
    const realPages = isFresh ? [] : getRealPages(sigEl);
    realPages.push(...newPages);
    if (isFresh) sigEl.classList.remove('newsignature', 'pending-new-sig');
    layoutPages(sigEl, realPages);
  }

  function createSignatureInBookWithPages(bookEl, pages) {
    const newSig = createSignature(false);
    layoutPages(newSig, pages);
    const trailing = bookEl.querySelector(':scope > .signature.newsignature');
    if (trailing) trailing.before(newSig);
    else bookEl.appendChild(newSig);
    return newSig;
  }

  function placeContentAtTarget(target, el, position = 'after', beforeNode = null) {
    if (!el) return;
    placeOrderedElementsAtTarget(target, [el], position, beforeNode, false);
  }

  function insertDroppedEntriesAtTarget(target, entries, position = 'after', beforeNode = null) {
    if (!entries.length || !target) return;

    const isStorageTarget =
      target === storageContainer || storageContainer.contains(target);
    const filteredEntries = isStorageTarget
      ? entries.filter((entry) => entry.kind === 'img')
      : entries;
    if (!filteredEntries.length) return;

    const wasPendingSig =
      target.classList.contains('signature') && target.classList.contains('pending-new-sig');

    recordChange(
      () => {
        if (target === storageContainer) {
          for (const entry of filteredEntries) {
            placeContentAtTarget(storageContainer, createElementFromEntry(entry), 'after');
          }
          return;
        }

        if (target.classList.contains('book')) {
          const newPages = filteredEntries.map((entry) => {
            const page = createPage();
            page.appendChild(createElementFromEntry(entry));
            return page;
          });
          createSignatureInBookWithPages(target, newPages);
          return;
        }

        if (target.classList.contains('signature')) {
          const newPages = filteredEntries.map((entry) => {
            const page = createPage();
            page.appendChild(createElementFromEntry(entry));
            return page;
          });
          appendPagesToSignature(target, newPages);
          return;
        }

        if (target.classList.contains('page')) {
          const ref = beforeNode && beforeNode.parentElement === target ? beforeNode : null;
          for (const entry of filteredEntries) {
            const el = createElementFromEntry(entry);
            if (ref) target.insertBefore(el, ref);
            else target.appendChild(el);
          }
          return;
        }

        let anchor = target;
        let curPos = position;
        for (const entry of filteredEntries) {
          const el = createElementFromEntry(entry);
          placeContentAtTarget(anchor, el, curPos);
          if (anchor.matches(INPUT_SELECTOR) || anchor.tagName === 'IMG') {
            anchor = el;
            curPos = 'after';
          }
        }
      },
      wasPendingSig
        ? () => {
            if (booksContainer.contains(target)) {
              setCurrentSignature(target);
              if (selectedEls.includes(target)) setSelected(target);
            }
          }
        : undefined
    );
  }

  function moveBooksToTarget(movingBooksInput, targetBook = null) {
    const rawBooks = Array.isArray(movingBooksInput) ? movingBooksInput : [movingBooksInput];
    const movingBooks = rawBooks.filter((b) => b && booksContainer.contains(b) && b !== targetBook);
    if (movingBooks.length === 0) return;

    const movingSet = new Set(movingBooks);
    if (targetBook && movingSet.has(targetBook)) return;

    let movedOrder = [];
    recordChange(
      () => {
        const allBooks = getBooks();
        const orderedMoving = allBooks.filter((b) => movingSet.has(b));
        if (orderedMoving.length === 0) return;
        movedOrder = orderedMoving;

        const remaining = allBooks.filter((b) => !movingSet.has(b));
        if (targetBook && booksContainer.contains(targetBook)) {
          const origTargetIdx = allBooks.indexOf(targetBook);
          const origFirstIdx = allBooks.indexOf(orderedMoving[0]);
          const targetInRemaining = remaining.indexOf(targetBook);
          if (origTargetIdx === -1 || targetInRemaining === -1) return;
          const insertIdx = origFirstIdx < origTargetIdx ? targetInRemaining + 1 : targetInRemaining;
          remaining.splice(insertIdx, 0, ...orderedMoving);
        } else {
          remaining.push(...orderedMoving);
        }
        booksContainer.replaceChildren(...remaining);
      },
      () => {
        if (movedOrder.length > 0) {
          setCurrentBook(movedOrder[0]);
          setSelectedMany(movedOrder.filter((b) => booksContainer.contains(b)));
          if (isBookMode()) scrollBookCenteredHorizontalInstant(movedOrder[0]);
        }
      }
    );
  }

  function moveSignaturesToTarget(movingSigsInput, targetBook, targetSig = null, position = 'after') {
    const rawSigs = Array.isArray(movingSigsInput) ? movingSigsInput : [movingSigsInput];
    const movingSigs = rawSigs.filter((s) => s && !isPristineNewSignature(s) && s !== targetSig);
    if (movingSigs.length === 0) return;

    const movingSet = new Set(movingSigs);
    if (targetSig && movingSet.has(targetSig)) return;

    let movedOrder = [];
    recordChange(
      () => {
        const allSigs = getAllSignatures();
        const orderedMoving = allSigs.filter((s) => movingSet.has(s));
        if (orderedMoving.length === 0) return;
        movedOrder = orderedMoving;

        const sourceBooks = new Set(orderedMoving.map((s) => s.closest('.book')).filter(Boolean));
        let dstBook = targetBook;
        if (!dstBook) {
          dstBook = createBook(false);
          booksContainer.appendChild(dstBook);
        }

        const sameSingleSource = sourceBooks.size === 1 && sourceBooks.has(dstBook);
        if (sameSingleSource && targetSig && dstBook.contains(targetSig)) {
          const sigs = getSignatures(dstBook);
          const targetIsTrailing = isPristineNewSignature(targetSig);
          const origTargetIdx = sigs.indexOf(targetSig);
          const origFirstIdx = sigs.indexOf(orderedMoving[0]);
          if (origTargetIdx === -1) return;

          const remaining = sigs.filter((s) => !movingSet.has(s));
          let insertIdx;
          if (targetIsTrailing) {
            insertIdx = Math.max(0, remaining.length - 1);
          } else {
            const targetInRemaining = remaining.indexOf(targetSig);
            if (targetInRemaining === -1) return;
            insertIdx = origFirstIdx < origTargetIdx ? targetInRemaining + 1 : targetInRemaining;
          }
          remaining.splice(insertIdx, 0, ...orderedMoving);
          dstBook.replaceChildren(...remaining);
        } else {
          if (targetSig && dstBook.contains(targetSig)) {
            if (isPristineNewSignature(targetSig) || position === 'before') {
              targetSig.before(...orderedMoving);
            } else {
              targetSig.after(...orderedMoving);
            }
          } else {
            const trailing = dstBook.querySelector(':scope > .signature.newsignature');
            if (trailing) trailing.before(...orderedMoving);
            else dstBook.append(...orderedMoving);
          }

          for (const srcBook of sourceBooks) {
            if (srcBook !== dstBook) {
              removeBookIfEmpty(srcBook);
            }
          }
        }
      },
      () => {
        if (movedOrder.length > 0) {
          setCurrentSignature(movedOrder[0]);
          if (isSigMode()) {
            setSelectedMany(movedOrder.filter((s) => booksContainer.contains(s)));
          }
        }
      }
    );
  }

  function movePages(movingPagesInput, dstSig, targetPage = null) {
    const rawPages = Array.isArray(movingPagesInput) ? movingPagesInput : [movingPagesInput];
    const movingPages = rawPages.filter(
      (p) => p && p.classList.contains('page') && !p.classList.contains('ghost')
    );
    if (movingPages.length === 0 || !dstSig) return;
    const dstBook = dstSig.closest('.book');
    if (!dstBook) return;

    const movingSet = new Set(movingPages);
    if (targetPage && movingSet.has(targetPage)) return;

    const allBookPages = getBookPages(dstBook);
    const orderedMoving = allBookPages.filter((p) => movingSet.has(p));
    if (orderedMoving.length === 0) return;

    const srcSigs = Array.from(
      new Set(orderedMoving.map((p) => p.closest('.signature')).filter(Boolean))
    );
    if (srcSigs.length === 0) return;

    recordChange(() => {
      if (srcSigs.length === 1 && srcSigs[0] === dstSig) {
        const srcRealPages = getRealPages(dstSig);
        const origTargetIdx = targetPage ? srcRealPages.indexOf(targetPage) : -1;
        const origFirstIdx = srcRealPages.indexOf(orderedMoving[0]);
        const remaining = srcRealPages.filter((p) => !movingSet.has(p));
        if (targetPage) {
          const toIdx = remaining.indexOf(targetPage);
          if (toIdx === -1) return;
          const insertIdx = origFirstIdx < origTargetIdx ? toIdx + 1 : toIdx;
          remaining.splice(insertIdx, 0, ...orderedMoving);
        } else {
          remaining.push(...orderedMoving);
        }
        layoutPages(dstSig, remaining);
      } else {
        const origBookTargetIdx = targetPage ? allBookPages.indexOf(targetPage) : -1;
        const origBookFirstIdx = allBookPages.indexOf(orderedMoving[0]);

        for (const s of srcSigs) {
          if (s === dstSig) continue;
          const rem = getRealPages(s).filter((p) => !movingSet.has(p));
          if (rem.length === 0) {
            s.remove();
          } else {
            layoutPages(s, rem);
          }
        }

        const dstIsFresh =
          isPristineNewSignature(dstSig) || dstSig.classList.contains('pending-new-sig');
        const dstRealPages = dstIsFresh
          ? []
          : getRealPages(dstSig).filter((p) => !movingSet.has(p));
        if (targetPage) {
          const toIdx = dstRealPages.indexOf(targetPage);
          if (toIdx === -1) {
            dstRealPages.push(...orderedMoving);
          } else {
            const insertIdx =
              origBookFirstIdx !== -1 &&
              origBookTargetIdx !== -1 &&
              origBookFirstIdx < origBookTargetIdx
                ? toIdx + 1
                : toIdx;
            dstRealPages.splice(insertIdx, 0, ...orderedMoving);
          }
        } else {
          dstRealPages.push(...orderedMoving);
        }
        if (dstIsFresh) dstSig.classList.remove('newsignature', 'pending-new-sig');
        layoutPages(dstSig, dstRealPages);
      }
      setSelectedMany(orderedMoving);
    });
  }

  async function extractDroppedEntries(dt) {
    if (!dt) return [];
    const files = Array.from(dt.files || []).filter((f) => isImageFile(f) || isTextFile(f));

    if (files.length > 0) {
      const entries = [];
      for (const file of files) {
        if (isImageFile(file)) {
          const saved = await storage.saveBlob(file);
          entries.push({
            kind: 'img',
            imgId: saved.imgId,
            url: saved.url,
            r2Url: saved.r2Url || null,
            r2Key: saved.r2Key || null,
            filename: saved.filename || file.name || '',
          });
        } else {
          entries.push({ kind: 'text', text: await readFileAsText(file) });
        }
      }
      return entries;
    }

    return extractImageUrlsFromDataTransfer(dt).map((src) => ({
      kind: 'img',
      src,
      mirrorToR2: true,
    }));
  }

  function extractExternalImagesFromClipboard(dt) {
    if (!dt) return [];
    const results = [];
    const seenFiles = new Set();

    for (const file of Array.from(dt.files || [])) {
      if (isImageFile(file)) {
        seenFiles.add(file);
        results.push({ type: 'file', file });
      }
    }

    if (results.length === 0) {
      for (const item of Array.from(dt.items || [])) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (isImageFile(file) && !seenFiles.has(file)) {
            seenFiles.add(file);
            results.push({ type: 'file', file });
          }
        }
      }
    }

    if (results.length > 0) return results;

    return extractImageUrlsFromDataTransfer(dt).map((src) => ({
      type: 'src',
      src,
      mirrorToR2: true,
    }));
  }

  function checkForImgSrc(inputEl) {
    const sel = window.getSelection();
    let activeContainer = null;

    if (sel && sel.anchorNode && inputEl.contains(sel.anchorNode)) {
      if (sel.anchorNode === inputEl) {
        activeContainer = inputEl;
      } else {
        let cur = sel.anchorNode;
        while (cur && cur.parentNode !== inputEl) cur = cur.parentNode;
        activeContainer = cur;
      }
    }

    const candidates = [];
    if (activeContainer) candidates.push(activeContainer);
    if (activeContainer !== inputEl) candidates.push(inputEl);

    for (const candidate of candidates) {
      const raw =
        candidate.nodeType === Node.TEXT_NODE ? candidate.nodeValue || '' : candidate.textContent || '';
      const trimmed = raw.trimStart();
      const match = trimmed.match(IMG_SRC_START);
      if (!match) continue;

      const src = match[0];
      let nextInput = null;
      recordChange(() => {
        if (candidate.nodeType === Node.TEXT_NODE) {
          const lead = (candidate.nodeValue || '').length - trimmed.length;
          candidate.nodeValue = (candidate.nodeValue || '').slice(lead + src.length);
        } else {
          removeLeadingText(candidate, src.length);
          if (candidate !== inputEl && !(candidate.textContent || '').trim() && !candidate.querySelector('img')) {
            candidate.remove();
          }
        }

        const img = createImgElement({ src, mirrorToR2: true });
        nextInput = createInputDiv();
        inputEl.after(img, nextInput);
      });
      if (nextInput) setWritable(nextInput, 'end');
      return true;
    }
    return false;
  }

  // Copy / Cut / Paste / Delete
  function cloneCleanElement(el) {
    const clone = inertDoc.importNode(el, true);
    clone.classList.remove(
      'selected',
      'preselected',
      'writeable',
      'droppable',
      'moving',
      'newbook',
      'newsignature',
      'pending-new-sig',
      'published',
      'currentbook',
      'currentbookrow',
      'currentsignature',
      'currentsignaturebutton',
      'currentspread',
      'currentpage',
      'currentsubpage'
    );
    clone.removeAttribute('draggable');
    delete clone.dataset.shareId;
    delete clone.dataset.publishSlug;
    delete clone.dataset.bookFirst;
    delete clone.dataset.bookCol;
    delete clone.dataset.bookForceCol;
    delete clone.dataset.bookSide;
    delete clone.dataset.bookEdge;
    delete clone.dataset.spreadPos;
    delete clone.dataset.bookCover;
    migrateLegacyPageNumbers(clone);
    if (clone.matches(INPUT_SELECTOR)) clone.contentEditable = 'false';
    stripTransientClasses(clone);
    storage.dehydrateImages(clone);
    clone
      .querySelectorAll('.book > .url, .book > .publish, .signature > .url, .signature > .publish')
      .forEach((n) => n.remove());
    clone
      .querySelectorAll('.selected, .writeable, .currentsignature, .pending-new-sig')
      .forEach((c) => c.classList.remove('selected', 'writeable', 'currentsignature', 'pending-new-sig'));
    clone
      .querySelectorAll(
        '.page[data-book-first], .page[data-book-col], .page[data-book-force-col], .page[data-book-side], .page[data-book-edge], .page[data-book-cover]'
      )
      .forEach((p) => {
        delete p.dataset.bookFirst;
        delete p.dataset.bookCol;
        delete p.dataset.bookForceCol;
        delete p.dataset.bookSide;
        delete p.dataset.bookEdge;
        delete p.dataset.bookCover;
      });
    clone.querySelectorAll('.signature[data-share-id], .signature[data-book-cover]').forEach((c) => {
      delete c.dataset.shareId;
      delete c.dataset.bookCover;
    });
    clone.querySelectorAll(INPUT_SELECTOR).forEach((c) => {
      c.contentEditable = 'false';
    });
    return clone;
  }

  function buildSingleClipboardItem(target, isCut = false) {
    if (!target || !isManagedElement(target)) return null;

    if (target.classList.contains('userclass') && classesContainer.contains(target)) {
      const className = target.dataset.className;
      return className ? { type: 'class', className, css: getUserClassFullCss(target), isCut } : null;
    }

    if (target.classList.contains('book') && booksContainer.contains(target)) {
      return { type: 'book', html: cloneCleanElement(target).outerHTML, isCut };
    }

    if (target.classList.contains('signature') && !target.classList.contains('newsignature')) {
      if (target.classList.contains('pending-new-sig')) return null;
      if (isCut && isPristineNewSignature(target)) return null;
      return { type: 'signature', html: cloneCleanElement(target).outerHTML, isCut };
    }

    if (target.tagName === 'IMG') {
      const imgId = target.dataset.imgId || null;
      const r2Url = target.dataset.r2Url || null;
      const r2Key = target.dataset.r2Key || null;
      return {
        type: 'img',
        imgId,
        r2Url,
        r2Key,
        src: imgId ? null : r2Url || target.src,
        alt: target.alt || '',
        filename: target.dataset.filename || '',
        isCut,
      };
    }

    if (target.matches(INPUT_SELECTOR)) {
      return {
        type: 'input',
        html: cloneCleanElement(target).outerHTML,
        text: target.textContent || '',
        isCut,
      };
    }

    if (target.classList.contains('page') && !target.classList.contains('ghost')) {
      return { type: 'page', html: cloneCleanElement(target).outerHTML, isCut };
    }

    return null;
  }

  function getEffectiveActionTargets() {
    const selected = getSelectedElementsInDomOrder();
    if (selected.length > 0) {
      return { targets: selected, fromViewport: false };
    }
    if (isOverlayOpen()) {
      return { targets: [], fromViewport: false };
    }
    if (isBookMode()) {
      const curBook = getCurrentBook();
      return curBook ? { targets: [curBook], fromViewport: true } : { targets: [], fromViewport: false };
    }
    if (isGroupMode()) {
      const curBook = getCurrentBook();
      const curSpread = curBook ? getExplicitCurrentGroupSpread(curBook) : [];
      if (curSpread.length > 0) return { targets: curSpread, fromViewport: true };
      const curItem = getCurrentGroupItem(curBook);
      if (curItem) return { targets: [curItem], fromViewport: true };
      return curBook ? { targets: [curBook], fromViewport: true } : { targets: [], fromViewport: false };
    }
    if (!arePagesInView()) {
      return { targets: [], fromViewport: false };
    }
    const curBook = getCurrentBook();
    const curSub = curBook ? getExplicitCurrentSubpage(curBook) : null;
    if (curSub) {
      return { targets: [curSub], fromViewport: true };
    }
    const curPage = curBook ? getExplicitCurrentPage(curBook) : null;
    if (curPage) {
      return { targets: [curPage], fromViewport: true };
    }
    const curSpread = curBook ? getCurrentSpread(curBook) : [];
    if (curSpread.length > 0) {
      return { targets: curSpread, fromViewport: true };
    }
    const viewPages = getCurrentEditableSpreadPagesInView();
    if (viewPages.length > 0) {
      return { targets: viewPages, fromViewport: true };
    }
    return { targets: [], fromViewport: false };
  }

  function buildClipboardDataForSelection(isCut = false) {
    const { targets } = getEffectiveActionTargets();
    if (targets.length === 0) return null;
    const expanded = [];
    for (const t of targets) {
      if (t && t.classList && t.classList.contains('storage-group') && storageContainer.contains(t)) {
        t.querySelectorAll('img').forEach((img) => expanded.push(img));
      } else {
        expanded.push(t);
      }
    }
    if (expanded.length === 0) return null;
    if (expanded.length === 1) return buildSingleClipboardItem(expanded[0], isCut);

    const items = expanded.map((t) => buildSingleClipboardItem(t, isCut)).filter(Boolean);
    if (items.length === 0) return null;
    if (items.length === 1) return items[0];
    return { type: 'multi', items, isCut };
  }

  function canDeleteSingleElement(target) {
    if (!target || !isManagedElement(target)) return false;

    if (target === storageContainer) return false;
    if (target.classList.contains('class-result-item')) return false;
    if (target.classList.contains('newclass')) return false;
    if (target.classList.contains('userclass')) return true;

    if (target.classList.contains('book')) {
      return booksContainer.contains(target);
    }

    if (target.classList.contains('signature')) {
      return !isPristineNewSignature(target);
    }

    if (target.classList.contains('page') && !target.classList.contains('ghost')) {
      return Boolean(target.closest('.signature'));
    }

    return true;
  }

  function canDeleteSelectedElement() {
    const { targets } = getEffectiveActionTargets();
    if (targets.length === 0) return false;
    return targets.some((t) => canDeleteSingleElement(t));
  }

  function getPostRemovePageTarget(el, excludeSet = null) {
    const parentPage = el.closest && el.closest('.page:not(.ghost)');
    if (!parentPage || !booksContainer.contains(parentPage)) return null;
    const items = Array.from(parentPage.children).filter(
      (c) => c.tagName === 'IMG' || c.matches(INPUT_SELECTOR)
    );
    const idx = items.indexOf(el);
    if (idx === -1) return parentPage;
    for (let i = idx + 1; i < items.length; i++) {
      if (!excludeSet || !excludeSet.has(items[i])) return items[i];
    }
    for (let i = idx - 1; i >= 0; i--) {
      if (!excludeSet || !excludeSet.has(items[i])) return items[i];
    }
    return parentPage;
  }

  function removeSelectedElementInPlace() {
    const effective = getEffectiveActionTargets();
    const fromViewport = effective.fromViewport;
    const targets = effective.targets.filter(
      (el) => el !== storageContainer && !el.classList.contains('newclass')
    );
    if (targets.length === 0) return { removed: false };

    const targetSet = new Set(targets);

    if (
      targets.every(
        (t) =>
          t.parentElement === storageContainer &&
          (t.tagName === 'IMG' || t.classList.contains('storage-group'))
      )
    ) {
      const items = getStorageTopLevelItems();
      const firstIdx = Math.min(...targets.map((t) => items.indexOf(t)).filter((i) => i >= 0));
      const remaining = items.filter((item) => !targetSet.has(item));
      const imgsToTrash = targets.flatMap((t) =>
        t.classList.contains('storage-group') ? Array.from(t.querySelectorAll('img')) : [t]
      );
      setSelected(null);
      targets.forEach((t) => t.remove());
      moveImgsToTrash(imgsToTrash);
      const nextItem = remaining[Math.min(firstIdx, remaining.length - 1)] || null;
      if (nextItem && storageContainer.contains(nextItem)) {
        setSelected(nextItem, 'after', null);
      }
      return { removed: true };
    }

    if (targets.every((t) => t.tagName === 'IMG' && trashContainer.contains(t))) {
      const imgs = Array.from(trashContainer.querySelectorAll(':scope > img'));
      const firstIdx = Math.min(...targets.map((t) => imgs.indexOf(t)).filter((i) => i >= 0));
      const remaining = imgs.filter((img) => !targetSet.has(img));
      setSelected(null);
      targets.forEach((t) => t.remove());
      const nextImg = remaining[Math.min(firstIdx, remaining.length - 1)] || null;
      if (nextImg && trashContainer.contains(nextImg)) {
        setSelected(nextImg, 'after', null);
      }
      return { removed: true };
    }

    if (targets.every((t) => t.classList.contains('userclass') && classesContainer.contains(t))) {
      const allClasses = getUserClassElements();
      const firstIdx = Math.min(...targets.map((t) => allClasses.indexOf(t)).filter((i) => i >= 0));
      setSelected(null);
      for (const t of targets) {
        removeUserClassEverywhere(t.dataset.className);
        t.remove();
      }
      syncUserClassStyles();
      const remaining = getUserClassElements();
      if (remaining.length > 0) {
        setSelected(remaining[Math.min(firstIdx, remaining.length - 1)]);
      }
      return { removed: true };
    }

    if (targets.every((t) => t.classList.contains('book'))) {
      const bookEls = targets.filter((b) => booksContainer.contains(b));
      if (bookEls.length === 0) return { removed: false };
      const visibleBooks = getVisibleBooks();
      const firstIdx = Math.min(...bookEls.map((b) => visibleBooks.indexOf(b)).filter((i) => i >= 0));
      const removedImgs = bookEls.flatMap((b) => Array.from(b.querySelectorAll('img')));
      setSelected(null);
      bookEls.forEach((b) => b.remove());
      ensureImgsInStorage(removedImgs);
      return { removed: true, deletedBookIdx: firstIdx, fromViewport };
    }

    if (
      targets.every(
        (t) =>
          (t.classList.contains('signature') && !t.classList.contains('newsignature')) ||
          (t.classList.contains('page') && !t.classList.contains('ghost'))
      ) &&
      targets.some((t) => t.classList.contains('signature')) &&
      targets.some((t) => t.classList.contains('page'))
    ) {
      const parentBook = targets[0].closest('.book');
      if (!parentBook) return { removed: false };
      const visibleBooks = getVisibleBooks();
      const firstBookIdx = visibleBooks.indexOf(parentBook);
      const allItems = getGroupViewItems(parentBook);
      const firstItemIdx = Math.min(...targets.map((t) => allItems.indexOf(t)).filter((i) => i >= 0));
      const sigTargets = targets.filter((t) => t.classList.contains('signature') && !isPristineNewSignature(t));
      const pageTargets = targets.filter((t) => t.classList.contains('page'));
      const removedImgs = [
        ...sigTargets.flatMap((s) => Array.from(s.querySelectorAll('img'))),
        ...pageTargets.flatMap((p) => Array.from(p.querySelectorAll('img'))),
      ];
      setSelected(null);
      sigTargets.forEach((s) => s.remove());
      const bySig = new Map();
      for (const p of pageTargets) {
        const s = p.closest('.signature');
        if (!s || !parentBook.contains(s)) continue;
        if (!bySig.has(s)) bySig.set(s, []);
        bySig.get(s).push(p);
      }
      for (const [s] of bySig.entries()) {
        const rem = getRealPages(s).filter((p) => !targetSet.has(p));
        if (rem.length > 0) layoutPages(s, rem);
        else s.remove();
      }
      normalizeAdjacentUngroupedSignatures(parentBook);
      ensureImgsInStorage(removedImgs);
      removeBookIfEmpty(parentBook);
      if (booksContainer.contains(parentBook)) {
        return {
          removed: true,
          deletedGroupBook: parentBook,
          deletedGroupIdx: Number.isFinite(firstItemIdx) ? firstItemIdx : 0,
          fromViewport,
        };
      }
      return { removed: true, deletedBookIdx: firstBookIdx >= 0 ? firstBookIdx : 0, fromViewport };
    }

    if (targets.every((t) => t.classList.contains('signature') && !t.classList.contains('newsignature'))) {
      const sigEls = targets.filter((s) => s && !isPristineNewSignature(s));
      if (sigEls.length === 0) return { removed: false };

      const visibleBooks = getVisibleBooks();
      const firstParentBook = sigEls[0].closest('.book');
      const firstBookIdx = firstParentBook ? visibleBooks.indexOf(firstParentBook) : 0;
      const groupItemsInFirst = firstParentBook ? getGroupViewItems(firstParentBook) : [];
      const firstItemIdx = Math.min(...sigEls.map((s) => groupItemsInFirst.indexOf(s)).filter((i) => i >= 0));

      const affectedBooks = new Set(sigEls.map((s) => s.closest('.book')).filter(Boolean));
      const removedImgs = sigEls.flatMap((s) => Array.from(s.querySelectorAll('img')));
      setSelected(null);
      sigEls.forEach((s) => s.remove());
      ensureImgsInStorage(removedImgs);

      for (const b of affectedBooks) {
        normalizeAdjacentUngroupedSignatures(b);
        removeBookIfEmpty(b);
      }

      if (firstParentBook && booksContainer.contains(firstParentBook)) {
        return {
          removed: true,
          deletedGroupBook: firstParentBook,
          deletedGroupIdx: Number.isFinite(firstItemIdx) ? firstItemIdx : 0,
          fromViewport,
        };
      }
      return { removed: true, deletedBookIdx: firstBookIdx >= 0 ? firstBookIdx : 0, fromViewport };
    }

    if (targets.every((t) => t.classList.contains('page') && !t.classList.contains('ghost'))) {
      const parentBook = targets[0].closest('.book');
      if (!parentBook) return { removed: false };
      const allBookPages = getBookPages(parentBook);
      const firstBookPageIdx = Math.min(
        ...targets.map((t) => allBookPages.indexOf(t)).filter((i) => i >= 0)
      );
      const allGroupItems = getGroupViewItems(parentBook);
      const firstGroupIdx = Math.min(
        ...targets.map((t) => allGroupItems.indexOf(t)).filter((i) => i >= 0)
      );
      const removedImgs = targets.flatMap((p) => Array.from(p.querySelectorAll('img')));

      const bySig = new Map();
      for (const page of targets) {
        const sigEl = page.closest('.signature');
        if (!sigEl) continue;
        if (!bySig.has(sigEl)) bySig.set(sigEl, []);
        bySig.get(sigEl).push(page);
      }

      syncBookPageLayout(parentBook);
      setSelected(null);
      const sigsToCheck = Array.from(bySig.keys());
      for (const sigEl of sigsToCheck) {
        const oldRealPages = getRealPages(sigEl);
        const remainingPages = oldRealPages.filter((p) => !targetSet.has(p));
        if (remainingPages.length > 0) {
          const deletedFirstSoloPage =
            oldRealPages.length >= 3 &&
            targetSet.has(oldRealPages[0]) &&
            oldRealPages[0].dataset.bookCol === '2';
          const nextPairIsSpread =
            remainingPages.length >= 2 &&
            Boolean(remainingPages[0].querySelector(':scope > img.spread-left')) &&
            Boolean(remainingPages[1].querySelector(':scope > img.spread-right'));
          if (deletedFirstSoloPage && nextPairIsSpread) {
            sigEl.classList.add('start-spread');
          }
          layoutPages(sigEl, remainingPages);
        } else {
          const otherSigs = getRealSignatures(parentBook).filter(
            (s) => s !== sigEl && !s.classList.contains('pending-new-sig')
          );
          if (otherSigs.length > 0) {
            sigEl.remove();
          } else {
            sigEl.classList.remove('start-spread');
            layoutPages(sigEl, [createPage()]);
          }
        }
      }
      normalizeAdjacentUngroupedSignatures(parentBook);
      ensureImgsInStorage(removedImgs);
      if (isGroupMode()) {
        return {
          removed: true,
          deletedGroupBook: parentBook,
          deletedGroupIdx: Number.isFinite(firstGroupIdx) ? firstGroupIdx : 0,
          fromViewport,
        };
      }
      const updatedBookPages = getBookPages(parentBook);
      if (updatedBookPages.length > 0) {
        const nextIdx = Math.max(0, Math.min(firstBookPageIdx, updatedBookPages.length - 1));
        const nextPage = updatedBookPages[nextIdx] || null;
        if (!fromViewport) {
          setSelected(nextPage);
        } else if (nextPage) {
          setCurrentPage(nextPage);
          setCurrentSpread([]);
          setCurrentSubpage(null);
          scrollSpreadPagesIntoViewInstant(isPageMode() ? [nextPage] : getSpreadPagesForPage(nextPage));
        }
      }
      return { removed: true };
    }

    const firstTarget = targets[0];
    const nextTarget = getPostRemovePageTarget(firstTarget, targetSet);
    const removedBookImgs = targets.filter((t) => t.tagName === 'IMG' && booksContainer.contains(t));
    setSelected(null);
    targets.forEach((t) => t.remove());
    if (removedBookImgs.length) ensureImgsInStorage(removedBookImgs);
    if (nextTarget && booksContainer.contains(nextTarget)) {
      if (fromViewport) {
        if (nextTarget.classList.contains('page')) {
          setCurrentSpread([]);
          setCurrentPage(nextTarget);
          setCurrentSubpage(null);
        } else {
          setCurrentSubpage(nextTarget);
        }
      } else {
        setSelected(nextTarget, 'after', null);
      }
    }
    return { removed: true };
  }

  function applyPostDeleteBookSelection(result) {
    if (!result) return;
    if (result.deletedGroupBook && booksContainer.contains(result.deletedGroupBook)) {
      const remItems = getGroupViewItems(result.deletedGroupBook);
      if (remItems.length > 0) {
        const nextItem = remItems[Math.min(result.deletedGroupIdx || 0, remItems.length - 1)];
        setCurrentGroupItem(nextItem);
        if (isGroupMode()) {
          if (!result.fromViewport) setSelected(nextItem);
          scrollElementCenteredVerticalInstant(nextItem);
        }
        return;
      }
    }
    if (result.deletedSigBook && booksContainer.contains(result.deletedSigBook)) {
      const remSigs = getRealSignatures(result.deletedSigBook);
      if (remSigs.length > 0) {
        const nextSig = remSigs[Math.min(result.deletedSigIdx || 0, remSigs.length - 1)];
        setCurrentSignature(nextSig);
        if (isGroupMode()) {
          if (!result.fromViewport) setSelected(nextSig);
          scrollElementCenteredVerticalInstant(nextSig);
        }
        return;
      }
    }
    if (typeof result.deletedBookIdx !== 'number' || result.deletedBookIdx < 0) return;
    const remainingBooks = getVisibleBooks();
    if (remainingBooks.length === 0) {
      setCurrentBook(null);
      setSelected(null);
      return;
    }
    const nextIdx = Math.min(result.deletedBookIdx, remainingBooks.length - 1);
    const nextBook = remainingBooks[nextIdx];
    const firstSig = getRealSignatures(nextBook)[0] || null;
    if (firstSig) {
      setCurrentSignature(firstSig);
    } else {
      setCurrentBook(nextBook);
    }
    if (isBookMode()) {
      if (!result.fromViewport) setSelected(nextBook);
      scrollBookCenteredHorizontalInstant(nextBook);
    } else if (isSigMode() && firstSig) {
      if (!result.fromViewport) setSelected(firstSig);
      scrollElementCenteredVerticalInstant(firstSig);
    }
  }

  function deleteSelectedElement() {
    if (!canDeleteSelectedElement()) return false;
    let result = null;
    recordChange(
      () => {
        result = removeSelectedElementInPlace();
      },
      () => applyPostDeleteBookSelection(result)
    );
    return Boolean(result && result.removed);
  }

  function ensureClassPillExists(className, css) {
    let pill = classesContainer.querySelector(
      `.userclass[data-class-name="${CSS.escape(className)}"]`
    );
    if (!pill) {
      pill = document.createElement('div');
      pill.className = 'userclass';
      pill.dataset.className = className;
      pill.contentEditable = 'false';
      pill.dataset.cssText = (css || '').trim();
      pill.textContent = shortenClassCss(pill.dataset.cssText);
      const newCls = classesContainer.querySelector(':scope > .newclass');
      if (newCls) newCls.before(pill);
      else classesContainer.appendChild(pill);
    }
    return pill;
  }

  function parseHydratedElement(html) {
    if (!html) return null;
    const temp = document.createElement('div');
    temp.appendChild(parseHtmlForLiveDom(html));
    const el = temp.firstElementChild;
    if (el) storage.hydrateImages(el);
    return el;
  }

  function placeOrderedElementsAtTarget(target, elements, position = 'after', beforeNode = null, fromStorage = false) {
    if (!elements || elements.length === 0 || !target) return [];

    const toStorage = target === storageContainer || storageContainer.contains(target);
    const list = toStorage ? elements.filter((el) => el.tagName === 'IMG') : elements;
    if (list.length === 0) return [];

    const placed = [];

    if (target === storageContainer) {
      for (const el of list) {
        const existing = findMatchingImg(storageContainer, el);
        const nodeToPlace = existing && existing !== el ? existing : el;
        nodeToPlace.classList.remove('spread-left', 'spread-right');
        storageContainer.appendChild(nodeToPlace);
        storage.hydrateImage(nodeToPlace, true);
        removeMatchingImgs(trashContainer, nodeToPlace);
        placed.push(nodeToPlace);
      }
      return placed;
    }

    if (target.tagName === 'IMG' && storageContainer.contains(target)) {
      let anchor = target;
      for (const el of list) {
        const existing = findMatchingImg(storageContainer, el);
        const nodeToPlace = existing && existing !== el ? existing : el;
        nodeToPlace.classList.remove('spread-left', 'spread-right');
        if (position === 'before') {
          if (nodeToPlace !== target) target.before(nodeToPlace);
        } else if (nodeToPlace !== anchor) {
          anchor.after(nodeToPlace);
          anchor = nodeToPlace;
        }
        storage.hydrateImage(nodeToPlace, true);
        removeMatchingImgs(trashContainer, nodeToPlace);
        placed.push(nodeToPlace);
      }
      return placed;
    }

    const hydratePlacedFullRes = (items) => {
      for (const node of items) {
        if (node && node.tagName === 'IMG') storage.hydrateImage(node, false);
      }
      return items;
    };

    if (target.classList.contains('book')) {
      const newPages = fromStorage
        ? list.map((el) => {
            const page = createPage();
            page.appendChild(el);
            placed.push(el);
            return page;
          })
        : (() => {
            const page = createPage();
            for (const el of list) {
              page.appendChild(el);
              placed.push(el);
            }
            return [page];
          })();
      createSignatureInBookWithPages(target, newPages);
      return hydratePlacedFullRes(placed);
    }

    if (target.classList.contains('signature')) {
      if (fromStorage) {
        const newPages = list.map((el) => {
          const page = createPage();
          page.appendChild(el);
          placed.push(el);
          return page;
        });
        appendPagesToSignature(target, newPages);
      } else {
        const page = createPage();
        for (const el of list) {
          page.appendChild(el);
          placed.push(el);
        }
        appendPagesToSignature(target, [page]);
      }
      return hydratePlacedFullRes(placed);
    }

    if (target.classList.contains('page')) {
      const ref = beforeNode && beforeNode.parentElement === target ? beforeNode : null;
      for (const el of list) {
        if (ref && ref !== el) target.insertBefore(el, ref);
        else target.appendChild(el);
        placed.push(el);
      }
      return hydratePlacedFullRes(placed);
    }

    if (target.tagName === 'IMG' || target.matches(INPUT_SELECTOR)) {
      let anchor = target;
      for (const el of list) {
        if (position === 'before') {
          if (el !== target) target.before(el);
        } else if (el !== anchor) {
          anchor.after(el);
          anchor = el;
        }
        placed.push(el);
      }
      return hydratePlacedFullRes(placed);
    }

    return hydratePlacedFullRes(placed);
  }

  function resolvePasteAnchor(position = 'after') {
    const domSelected = getSelectedElementsInDomOrder();
    if (domSelected.length > 0) {
      const anchorEl = position === 'before' ? domSelected[0] : domSelected[domSelected.length - 1];
      return anchorEl && isManagedElement(anchorEl)
        ? { anchorEl, hasExplicitSelection: true, forceBefore: false }
        : null;
    }
    if (
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open')
    ) {
      return null;
    }
    if (document.body.classList.contains('storage-open')) {
      return { anchorEl: storageContainer, hasExplicitSelection: false, forceBefore: false };
    }
    const forceBefore = isBeforeFirst;
    if (forceBefore) {
      const firstAnchors = getBeforeFirstAnchors();
      if (firstAnchors[0] && isManagedElement(firstAnchors[0])) {
        return { anchorEl: firstAnchors[0], hasExplicitSelection: false, forceBefore: true };
      }
    }
    if (isBookMode()) {
      const curBook = getCurrentBook() || getVisibleBooks()[0] || null;
      return {
        anchorEl: curBook || booksContainer,
        hasExplicitSelection: false,
        forceBefore,
      };
    }
    if (isGroupMode()) {
      const curBook = getCurrentBook();
      const curSpread = curBook ? getExplicitCurrentGroupSpread(curBook) : [];
      if (curSpread.length > 0) {
        const anchorEl = position === 'before' ? curSpread[0] : curSpread[curSpread.length - 1];
        return { anchorEl, hasExplicitSelection: false, forceBefore };
      }
      const anchorEl =
        (curBook && (getCurrentGroupItem(curBook) || getCurrentSignature(curBook))) || curBook;
      return anchorEl ? { anchorEl, hasExplicitSelection: false, forceBefore } : null;
    }
    const curBook = getCurrentBook();
    if (!curBook) return null;
    const curSub = getExplicitCurrentSubpage(curBook);
    if (curSub) {
      return { anchorEl: curSub, hasExplicitSelection: false, forceBefore };
    }
    const curPage = getExplicitCurrentPage(curBook);
    if (curPage) {
      return { anchorEl: curPage, hasExplicitSelection: false, forceBefore };
    }
    const spreadPages = getCurrentSpread(curBook);
    let anchorEl = null;
    if (spreadPages.length > 0) {
      anchorEl = position === 'before' ? spreadPages[0] : spreadPages[spreadPages.length - 1];
    } else {
      const bookPages = getBookPages(curBook);
      anchorEl =
        bookPages.length > 0
          ? position === 'before'
            ? bookPages[0]
            : bookPages[bookPages.length - 1]
          : getCurrentSignature(curBook) || curBook;
    }
    return anchorEl ? { anchorEl, hasExplicitSelection: false, forceBefore } : null;
  }

  function pasteImagesAsPages(anchorEl, imgNodes, opts = {}) {
    if (!anchorEl || !Array.isArray(imgNodes) || imgNodes.length === 0) return false;
    const position = opts.position === 'before' ? 'before' : 'after';
    const preserveEmptySelection = Boolean(opts.preserveEmptySelection);
    const onBeforeCommit = typeof opts.onBeforeCommit === 'function' ? opts.onBeforeCommit : null;

    const isStorageTarget = anchorEl === storageContainer || storageContainer.contains(anchorEl);
    if (isStorageTarget) {
      let placed = [];
      recordChange(() => {
        if (anchorEl.classList && anchorEl.classList.contains('storage-group')) {
          const frag = document.createDocumentFragment();
          for (const img of imgNodes) {
            const existing = findMatchingImg(storageContainer, img);
            const nodeToPlace = existing && existing !== img ? existing : img;
            nodeToPlace.classList.remove('spread-left', 'spread-right');
            storage.hydrateImage(nodeToPlace, true);
            removeMatchingImgs(trashContainer, nodeToPlace);
            frag.appendChild(nodeToPlace);
            placed.push(nodeToPlace);
          }
          if (position === 'before') anchorEl.before(frag);
          else anchorEl.after(frag);
        } else {
          placed = placeOrderedElementsAtTarget(anchorEl, imgNodes, position, null, false);
        }
        if (!preserveEmptySelection && placed.length > 0) {
          setSelectedMany(placed);
        }
        if (onBeforeCommit) onBeforeCommit();
      });
      return placed.length > 0;
    }

    const createdPages = imgNodes.map((img) => {
      img.classList.remove('spread-left', 'spread-right');
      const page = createPage();
      page.appendChild(img);
      storage.hydrateImage(img, false);
      return page;
    });

    if (anchorEl === booksContainer) {
      let createdBook = null;
      recordChange(
        () => {
          createdBook = createBook(false);
          if (isPublishedView()) createdBook.classList.add('published');
          createSignatureInBookWithPages(createdBook, createdPages);
          booksContainer.appendChild(createdBook);
          if (onBeforeCommit) onBeforeCommit();
        },
        () => {
          if (createdBook && booksContainer.contains(createdBook)) {
            setCurrentBook(createdBook);
            if (!preserveEmptySelection && isBookMode()) setSelected(createdBook);
            if (isBookMode()) scrollBookCenteredHorizontalInstant(createdBook);
          }
        }
      );
      return true;
    }

    if (anchorEl.classList.contains('book')) {
      recordChange(
        () => {
          if (position === 'before') {
            const newSig = createSignature(false);
            layoutPages(newSig, createdPages);
            const firstSig = anchorEl.querySelector(':scope > .signature');
            if (firstSig) firstSig.before(newSig);
            else anchorEl.appendChild(newSig);
          } else {
            createSignatureInBookWithPages(anchorEl, createdPages);
          }
          if (onBeforeCommit) onBeforeCommit();
        },
        () => {
          if (booksContainer.contains(anchorEl)) {
            setCurrentBook(anchorEl);
          }
        }
      );
      return true;
    }

    if (anchorEl.classList.contains('signature')) {
      const isFresh =
        isPristineNewSignature(anchorEl) || anchorEl.classList.contains('pending-new-sig');
      if (isFresh) {
        recordChange(
          () => {
            appendPagesToSignature(anchorEl, createdPages);
            if (onBeforeCommit) onBeforeCommit();
          },
          () => {
            if (booksContainer.contains(anchorEl)) {
              setCurrentSignature(anchorEl);
              if (!preserveEmptySelection) setSelected(anchorEl);
            }
          }
        );
        return true;
      }

      if (isGroupMode() && !anchorEl.classList.contains('ungrouped')) {
        recordChange(
          () => {
            const adjacent =
              position === 'before'
                ? anchorEl.previousElementSibling
                : anchorEl.nextElementSibling;
            if (
              adjacent &&
              adjacent.classList &&
              adjacent.classList.contains('signature') &&
              adjacent.classList.contains('ungrouped')
            ) {
              const adjPages = getRealPages(adjacent);
              if (position === 'before') adjPages.push(...createdPages);
              else adjPages.unshift(...createdPages);
              layoutPages(adjacent, adjPages);
            } else {
              const ungroupedSig = document.createElement('div');
              ungroupedSig.className = 'signature ungrouped';
              layoutPages(ungroupedSig, createdPages);
              if (position === 'before') anchorEl.before(ungroupedSig);
              else anchorEl.after(ungroupedSig);
            }
            if (onBeforeCommit) onBeforeCommit();
          },
          () => {
            if (createdPages.length > 0 && booksContainer.contains(createdPages[0])) {
              setCurrentGroupItem(createdPages[0]);
              if (!preserveEmptySelection) setSelectedMany(createdPages);
              scrollElementCenteredVerticalInstant(createdPages[0]);
            }
          }
        );
        return true;
      }

      recordChange(
        () => {
          if (position === 'before') {
            const realPages = getRealPages(anchorEl);
            realPages.unshift(...createdPages);
            layoutPages(anchorEl, realPages);
          } else {
            appendPagesToSignature(anchorEl, createdPages);
          }
          if (onBeforeCommit) onBeforeCommit();
        },
        () => {
          if (createdPages.length > 0 && booksContainer.contains(createdPages[0])) {
            setCurrentPage(createdPages[0]);
            const firstImg = createdPages[0].querySelector(':scope > img');
            if (firstImg) setCurrentSubpage(firstImg);
            if (!preserveEmptySelection) {
              setSelectedMany(createdPages.map((p) => p.querySelector(':scope > img')).filter(Boolean));
            }
            if (arePagesInView()) {
              scrollSpreadPagesIntoViewInstant(getSpreadPagesForPage(createdPages[0]));
            }
          }
        }
      );
      return true;
    }

    const refPage =
      anchorEl.classList.contains('page') && !anchorEl.classList.contains('ghost')
        ? anchorEl
        : anchorEl.closest && anchorEl.closest('.page:not(.ghost)');
    if (!refPage) return false;
    const sigEl = refPage.closest('.signature');
    if (!sigEl) return false;

    recordChange(
      () => {
        if (isPristineNewSignature(sigEl) || sigEl.classList.contains('pending-new-sig')) {
          appendPagesToSignature(sigEl, createdPages);
        } else {
          const realPages = getRealPages(sigEl);
          const idx = realPages.indexOf(refPage);
          const insertAt =
            idx === -1 ? realPages.length : position === 'before' ? idx : idx + 1;
          realPages.splice(insertAt, 0, ...createdPages);
          layoutPages(sigEl, realPages);
        }
        if (onBeforeCommit) onBeforeCommit();
      },
      () => {
        if (createdPages.length > 0 && booksContainer.contains(createdPages[0])) {
          if (isGroupMode() && sigEl.classList.contains('ungrouped')) {
            setCurrentGroupItem(createdPages[0]);
            if (!preserveEmptySelection) setSelectedMany(createdPages);
            scrollElementCenteredVerticalInstant(createdPages[0]);
          } else {
            setCurrentPage(createdPages[0]);
            const firstImg = createdPages[0].querySelector(':scope > img');
            if (firstImg) setCurrentSubpage(firstImg);
            if (!preserveEmptySelection) {
              setSelectedMany(createdPages.map((p) => p.querySelector(':scope > img')).filter(Boolean));
            }
            if (arePagesInView()) {
              scrollSpreadPagesIntoViewInstant(getSpreadPagesForPage(createdPages[0]));
            }
          }
        }
      }
    );
    return true;
  }

  function pasteInternalItem(anchorEl, clip, clipId, opts = {}) {
    const preserveEmptySelection = Boolean(opts && opts.preserveEmptySelection);
    const explicitPosition =
      opts && (opts.position === 'before' || opts.position === 'after') ? opts.position : null;
    const isMulti = clip.type === 'multi' && Array.isArray(clip.items) && clip.items.length > 0;
    const items = isMulti ? clip.items : [clip];
    if (items.length === 0 || !anchorEl) return false;

    if (items.every((it) => it.type === 'class')) {
      if (!isPageOrSpreadMode()) return false;
      const classTargets = getSelectedClassTargets();
      const targets = classTargets.length > 0 ? classTargets : expandClassTargets([anchorEl]);
      if (targets.length === 0 || !items.some((it) => it.className)) return false;
      recordChange(() => {
        for (const it of items) {
          if (!it.className) continue;
          ensureClassPillExists(it.className, it.css);
          targets.forEach((t) => t.classList.add(it.className));
        }
        consumeCutClipboard(clipId, clip);
      });
      return true;
    }

    const anchorIsBook = anchorEl.classList.contains('book');
    const anchorIsSig = anchorEl.classList.contains('signature');
    const anchorIsPendingSig = anchorIsSig && anchorEl.classList.contains('pending-new-sig');

    if (items.every((it) => it.type === 'book')) {
      const refBook =
        anchorEl === booksContainer
          ? null
          : anchorIsBook
            ? anchorEl
            : anchorEl.closest('.book');
      if (anchorEl !== booksContainer && !refBook) return false;
      if (!items.some((it) => it.html)) return false;

      const createdBooks = [];
      recordChange(
        () => {
          const insertBefore = explicitPosition === 'before';
          let cursorBook = refBook;
          for (const it of items) {
            const newBook = parseHydratedElement(it.html);
            if (!newBook) continue;
            newBook.classList.remove('newbook', 'currentbook', 'published');
            if (isPublishedView()) newBook.classList.add('published');
            delete newBook.dataset.publishSlug;
            delete newBook.dataset.shareId;
            if (!newBook.querySelector(':scope > .signature')) {
              const wrapped = createBook(false);
              if (isPublishedView()) wrapped.classList.add('published');
              const sig = document.createElement('div');
              sig.className = 'signature';
              while (newBook.firstChild) sig.appendChild(newBook.firstChild);
              const tr = wrapped.querySelector(':scope > .signature.newsignature');
              if (tr) tr.before(sig);
              else wrapped.appendChild(sig);
              if (!refBook) {
                booksContainer.appendChild(wrapped);
              } else if (insertBefore) {
                refBook.before(wrapped);
              } else {
                cursorBook.after(wrapped);
                cursorBook = wrapped;
              }
              getSignatures(wrapped).forEach((s) => {
                migrateLegacySpreadImages(s);
                migrateLegacySpreadsToPages(s);
                migrateLegacyPageNumbers(s);
              });
              createdBooks.push(wrapped);
            } else {
              if (!refBook) {
                booksContainer.appendChild(newBook);
              } else if (insertBefore) {
                refBook.before(newBook);
              } else {
                cursorBook.after(newBook);
                cursorBook = newBook;
              }
              getSignatures(newBook).forEach((s) => {
                migrateLegacySpreadImages(s);
                migrateLegacySpreadsToPages(s);
                migrateLegacyPageNumbers(s);
              });
              ensureTrailingSignature(newBook);
              createdBooks.push(newBook);
            }
          }
          consumeCutClipboard(clipId, clip);
        },
        () => {
          if (createdBooks.length > 0) {
            setCurrentBook(createdBooks[0]);
            if (isBookMode()) {
              if (!preserveEmptySelection) {
                setSelectedMany(createdBooks.filter((b) => booksContainer.contains(b)));
              }
              scrollBookCenteredHorizontalInstant(createdBooks[0]);
            }
          }
        }
      );
      return createdBooks.length > 0;
    }

    if (items.every((it) => it.type === 'signature')) {
      const refBook = anchorIsBook ? anchorEl : anchorEl.closest('.book');
      if (!refBook || !items.some((it) => it.html)) return false;

      const refSig = anchorIsSig
        ? anchorEl
        : anchorEl.closest('.signature') || refBook.querySelector(':scope > .signature.newsignature');

      const createdSigs = [];
      recordChange(
        () => {
          const insertBeforeRef = Boolean(
            refSig &&
              (explicitPosition === 'before' ||
                isPristineNewSignature(refSig) ||
                refSig.classList.contains('pending-new-sig'))
          );
          let cursorSig = refSig;
          for (const it of items) {
            const newSig = parseHydratedElement(it.html);
            if (!newSig) continue;
            newSig.classList.remove(
              'newsignature',
              'pending-new-sig',
              'currentsignature',
              'book',
              'newbook',
              'currentbook'
            );
            newSig.classList.add('signature');
            delete newSig.dataset.shareId;
            if (insertBeforeRef && refSig) {
              refSig.before(newSig);
            } else if (cursorSig) {
              cursorSig.after(newSig);
              cursorSig = newSig;
            } else {
              const tr = refBook.querySelector(':scope > .signature.newsignature');
              if (tr) tr.before(newSig);
              else refBook.appendChild(newSig);
              cursorSig = newSig;
            }
            migrateLegacyBookUrl(newSig);
            migrateLegacySpreadImages(newSig);
            migrateLegacySpreadsToPages(newSig);
            migrateLegacyPageNumbers(newSig);
            createdSigs.push(newSig);
          }
          if (anchorIsPendingSig && createdSigs.length > 0 && refSig) {
            refSig.remove();
          }
          consumeCutClipboard(clipId, clip);
        },
        () => {
          if (createdSigs.length > 0) {
            setCurrentSignature(createdSigs[0]);
            if (isSigMode()) {
              if (!preserveEmptySelection) {
                setSelectedMany(createdSigs.filter((s) => booksContainer.contains(s)));
              }
              scrollElementCenteredVerticalInstant(createdSigs[0]);
            }
          }
        }
      );
      return createdSigs.length > 0;
    }

    if (items.every((it) => it.type === 'spread')) {
      const newPages = [];
      for (const it of items) {
        const parsed = (it.pageHTMLs || []).map(parseHydratedElement).filter(Boolean);
        if (parsed.length === 0) parsed.push(createPage(), createPage());
        newPages.push(...parsed);
      }
      if (newPages.length === 0) return false;

      if (anchorIsBook) {
        recordChange(() => {
          createSignatureInBookWithPages(anchorEl, newPages);
          consumeCutClipboard(clipId, clip);
        });
        return true;
      }

      if (anchorIsSig) {
        recordChange(
          () => {
            appendPagesToSignature(anchorEl, newPages);
            consumeCutClipboard(clipId, clip);
          },
          anchorIsPendingSig
            ? () => {
                setCurrentSignature(anchorEl);
                if (!preserveEmptySelection) setSelected(anchorEl);
              }
            : undefined
        );
        return true;
      }

      const refPage =
        anchorEl.classList.contains('page') && !anchorEl.classList.contains('ghost')
          ? anchorEl
          : anchorEl.closest('.page:not(.ghost)');
      if (!refPage) return false;
      const sigEl = refPage.closest('.signature');
      if (!sigEl) return false;

      recordChange(() => {
        const realPages = getRealPages(sigEl);
        const idx = realPages.indexOf(refPage);
        if (explicitPosition === 'before') {
          realPages.splice(idx >= 0 ? idx : 0, 0, ...newPages);
        } else {
          realPages.splice(idx >= 0 ? idx + 1 : realPages.length, 0, ...newPages);
        }
        layoutPages(sigEl, realPages);
        if (!preserveEmptySelection) setSelectedMany(newPages);
        consumeCutClipboard(clipId, clip);
      });
      return true;
    }

    if (items.every((it) => it.type === 'page')) {
      if (!items.some((it) => it.html)) return false;

      if (anchorIsBook) {
        recordChange(() => {
          const newPages = items.map((it) => parseHydratedElement(it.html)).filter(Boolean);
          if (newPages.length === 0) return;
          createSignatureInBookWithPages(anchorEl, newPages);
          consumeCutClipboard(clipId, clip);
        });
        return true;
      }

      if (anchorIsSig) {
        recordChange(
          () => {
            const newPages = items.map((it) => parseHydratedElement(it.html)).filter(Boolean);
            if (newPages.length === 0) return;
            appendPagesToSignature(anchorEl, newPages);
            consumeCutClipboard(clipId, clip);
          },
          anchorIsPendingSig
            ? () => {
                setCurrentSignature(anchorEl);
                if (!preserveEmptySelection) setSelected(anchorEl);
              }
            : undefined
        );
        return true;
      }

      const refPage =
        anchorEl.classList.contains('page') && !anchorEl.classList.contains('ghost')
          ? anchorEl
          : anchorEl.closest('.page:not(.ghost)');
      if (!refPage) return false;
      const isPageAnchor = !preserveEmptySelection;
      const sigEl = refPage.closest('.signature');
      if (!sigEl) return false;

      let createdPages = [];
      recordChange(
        () => {
          const newPages = items.map((it) => parseHydratedElement(it.html)).filter(Boolean);
          if (newPages.length === 0) return;
          createdPages = newPages;

          if (isPristineNewSignature(sigEl) || sigEl.classList.contains('pending-new-sig')) {
            appendPagesToSignature(sigEl, newPages);
          } else {
            const realPages = getRealPages(sigEl);
            const idx = realPages.indexOf(refPage);
            if (idx === -1) return;
            if (explicitPosition === 'before' || (!explicitPosition && clip.isCut && isPageAnchor)) {
              realPages.splice(idx, 0, ...newPages);
            } else {
              realPages.splice(idx + 1, 0, ...newPages);
            }
            layoutPages(sigEl, realPages);
          }
          if (!preserveEmptySelection) setSelectedMany(newPages);
          consumeCutClipboard(clipId, clip);
        },
        () => {
          if (preserveEmptySelection && createdPages.length > 0 && booksContainer.contains(createdPages[0])) {
            if (isGroupMode() && isUngroupedPage(createdPages[0])) {
              setCurrentGroupItem(createdPages[0]);
              scrollElementCenteredVerticalInstant(createdPages[0]);
            } else if (isElementsMode()) {
              setCurrentPage(createdPages[0]);
              setCurrentSpread([]);
              setCurrentSubpage(null);
              scrollSpreadPagesIntoViewInstant(
                isPageMode() ? [createdPages[0]] : getSpreadPagesForPage(createdPages[0])
              );
            }
          }
        }
      );
      return true;
    }

    if (items.every((it) => it.type === 'img')) {
      const imgNodes = items.map((it) => createImgElement(it));
      return pasteImagesAsPages(anchorEl, imgNodes, {
        position: explicitPosition || 'after',
        preserveEmptySelection,
        onBeforeCommit: () => consumeCutClipboard(clipId, clip),
      });
    }

    if (items.every((it) => it.type === 'input' || it.type === 'img')) {
      const isStorageTarget =
        anchorEl === storageContainer || storageContainer.contains(anchorEl);
      const hasInput = items.some((it) => it.type === 'input');
      if (isStorageTarget && !items.some((it) => it.type === 'img')) return false;
      if (
        !isStorageTarget &&
        hasInput &&
        !(
          anchorIsSig ||
          anchorIsBook ||
          (anchorEl.classList.contains('page') && !anchorEl.classList.contains('ghost')) ||
          anchorEl.matches(INPUT_SELECTOR) ||
          (anchorEl.tagName === 'IMG' && Boolean(anchorEl.closest('.page:not(.ghost)')))
        )
      ) {
        return false;
      }
      if (!isMulti && clip.type === 'input' && !clip.html) return false;

      const isSingleImg = !isMulti && clip.type === 'img';
      const isPage =
        anchorEl.classList.contains('page') && !anchorEl.classList.contains('ghost');
      const effectivePos = explicitPosition || selectedHalf;
      const beforeNode = isPage
        ? explicitPosition === 'before'
          ? anchorEl.firstElementChild
          : explicitPosition === 'after'
            ? null
            : selectedInsertBefore
        : !isMulti && clip.type === 'input'
          ? selectedInsertBefore
          : null;

      recordChange(
        () => {
          const nodes = [];
          for (const it of items) {
            if (it.type === 'img') {
              nodes.push(createImgElement(it));
            } else if (it.type === 'input' && it.html && !isStorageTarget) {
              const newInput = parseHydratedElement(it.html);
              if (newInput) nodes.push(newInput);
            }
          }
          const placed = placeOrderedElementsAtTarget(
            anchorEl,
            nodes,
            effectivePos,
            beforeNode,
            false
          );
          if (!preserveEmptySelection && !anchorIsSig && !anchorIsBook && !isSingleImg && placed.length > 0) {
            setSelectedMany(placed);
          }
          consumeCutClipboard(clipId, clip);
        },
        anchorIsPendingSig
          ? () => {
              setCurrentSignature(anchorEl);
              if (!preserveEmptySelection) setSelected(anchorEl);
            }
          : undefined
      );
      if (isSingleImg && !anchorIsSig && !anchorIsBook) setSelected(null);
      return true;
    }

    return false;
  }

  // Keyboard navigation helpers
  function getChainForElement(el) {
    if (el.classList.contains('userclass')) return getVisibleUserClassElements();
    if (
      el.parentElement === storageContainer &&
      (el.tagName === 'IMG' || el.classList.contains('storage-group'))
    ) {
      return getStorageTopLevelItems();
    }
    if (el.tagName === 'IMG' && trashContainer.contains(el)) {
      return Array.from(trashContainer.querySelectorAll(':scope > img'));
    }
    if (el.classList.contains('book')) return getVisibleBooks();
    const parentBook = el.closest && el.closest('.book');
    if (isGroupMode() && parentBook && (isGroupedSignature(el) || isUngroupedPage(el))) {
      return getGroupViewItems(parentBook);
    }
    if (el.classList.contains('signature') && !el.classList.contains('newsignature')) {
      return parentBook ? getRealSignatures(parentBook) : [el];
    }
    if (el.classList.contains('page') && !el.classList.contains('ghost')) {
      return parentBook ? getBookPages(parentBook) : [];
    }
    if (parentBook) {
      return getBookPages(parentBook).flatMap((p) =>
        Array.from(p.children).filter((c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR)))
      );
    }
    return [];
  }

  function moveSelectionByArrow(direction, extend = false) {
    const focus = selectionFocus && isManagedElement(selectionFocus) ? selectionFocus : selectedEl;
    if (!focus || !isManagedElement(focus)) return;

    if (isGroupMode() && !extend && getPendingNewSignatures().length > 0) {
      commitPendingNewSignatures(false);
    }

    if (extend) {
      const domain = getSelectionDomain(focus);
      if (!domain || domain.key === 'singleton') return;
      const idx = domain.chain.indexOf(focus);
      if (idx === -1) return;
      const next = domain.chain[idx + direction];
      if (!next) return;
      if (!selectionAnchor || !isManagedElement(selectionAnchor)) {
        selectionAnchor = focus;
      }
      selectRangeTo(next, 'after', null, false);
      if (next.classList.contains('book')) {
        setCurrentBook(next);
        scrollBookCenteredHorizontalInstant(next);
      } else if (isGroupMode() && (isGroupedSignature(next) || isUngroupedPage(next))) {
        setCurrentGroupItem(next);
        scrollElementCenteredVerticalInstant(next);
      } else if (booksContainer.contains(next)) {
        scrollElementCenteredVerticalInstant(next);
      } else {
        try {
          next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch (_) {}
      }
      return;
    }

    const chain = getChainForElement(focus);
    const idx = chain.indexOf(focus);
    if (idx === -1) return;
    const next = chain[idx + direction];
    if (next) {
      if (next.classList.contains('book')) {
        setCurrentBook(next);
        setSelected(next, 'after', null);
        scrollBookCenteredHorizontalInstant(next);
      } else if (isGroupMode() && (isGroupedSignature(next) || isUngroupedPage(next))) {
        setCurrentGroupItem(next);
        setSelected(next, 'after', null);
        scrollElementCenteredVerticalInstant(next);
      } else if (booksContainer.contains(next)) {
        setSelected(next, 'after', null);
        scrollElementCenteredVerticalInstant(next);
      } else {
        setSelected(next, 'after', null);
        try {
          next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch (_) {}
      }
    }
  }

  function navigateBooksByDelta(delta, extend = false) {
    const books = getVisibleBooks();
    if (books.length === 0) return false;
    if (extend) {
      setBeforeFirst(false);
      const hasBookSelection =
        selectedEls.length > 0 &&
        selectedEls.every((el) => el.classList.contains('book') && books.includes(el));
      if (!hasBookSelection) {
        const curBook = getCurrentBook() || books[0];
        const curIdx = Math.max(0, books.indexOf(curBook));
        const nextBook = books[Math.max(0, Math.min(books.length - 1, curIdx + delta))];
        if (nextBook) {
          selectionAnchor = curBook;
          selectRangeTo(nextBook, 'after', null, false);
          setCurrentBook(nextBook);
          scrollBookCenteredHorizontalInstant(nextBook);
        }
      } else {
        const focus =
          selectionFocus && books.includes(selectionFocus)
            ? selectionFocus
            : selectedEls[selectedEls.length - 1];
        const curIdx = Math.max(0, books.indexOf(focus));
        const nextBook = books[Math.max(0, Math.min(books.length - 1, curIdx + delta))];
        if (nextBook) {
          if (!selectionAnchor || !books.includes(selectionAnchor)) {
            selectionAnchor = focus;
          }
          selectRangeTo(nextBook, 'after', null, false);
          setCurrentBook(nextBook);
          scrollBookCenteredHorizontalInstant(nextBook);
        }
      }
      return true;
    }
    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        setCurrentBook(books[0]);
        setSelected(null);
        scrollBookCenteredHorizontalInstant(books[0]);
      }
      return true;
    }
    const target = selectedEl && isManagedElement(selectedEl) ? selectedEl : null;
    const refBook =
      (selectionFocus && books.includes(selectionFocus) ? selectionFocus : null) ||
      (target && books.includes(target) ? target : null) ||
      getCurrentBook();
    const curIdx = refBook ? books.indexOf(refBook) : 0;
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      setSelected(null);
      setBeforeFirst(true);
      scrollBookCenteredHorizontalInstant(books[0]);
      return true;
    }
    const nextBook = books[Math.max(0, Math.min(books.length - 1, safeIdx + delta))];
    if (nextBook) {
      setCurrentBook(nextBook);
      setSelected(null);
      scrollBookCenteredHorizontalInstant(nextBook);
    }
    return true;
  }

  function navigateGroupItemsByDelta(delta, extend = false) {
    const curBook = getCurrentBook();
    const items = curBook ? getGroupViewItems(curBook) : [];
    if (items.length === 0) return false;
    if (extend) {
      setBeforeFirst(false);
      const hasItemSelection =
        selectedEls.length > 0 && selectedEls.every((el) => items.includes(el));
      if (!hasItemSelection) {
        const curItem = getCurrentGroupItem(curBook) || items[0];
        const curIdx = Math.max(0, items.indexOf(curItem));
        const nextItem = items[Math.max(0, Math.min(items.length - 1, curIdx + delta))];
        if (nextItem) {
          selectionAnchor = curItem;
          selectRangeTo(nextItem, 'after', null, false);
          setCurrentGroupItem(nextItem);
          scrollElementCenteredVerticalInstant(nextItem);
        }
      } else {
        const focus =
          selectionFocus && items.includes(selectionFocus)
            ? selectionFocus
            : selectedEls[selectedEls.length - 1];
        const curIdx = Math.max(0, items.indexOf(focus));
        const nextItem = items[Math.max(0, Math.min(items.length - 1, curIdx + delta))];
        if (nextItem) {
          if (!selectionAnchor || !items.includes(selectionAnchor)) {
            selectionAnchor = focus;
          }
          selectRangeTo(nextItem, 'after', null, false);
          setCurrentGroupItem(nextItem);
          scrollElementCenteredVerticalInstant(nextItem);
        }
      }
      syncSelectionActionsUI();
      return true;
    }
    if (getPendingNewSignatures().length > 0) {
      commitPendingNewSignatures(false);
    }
    const liveItems = getGroupViewItems(curBook);
    if (liveItems.length === 0) return false;
    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        setCurrentGroupItem(liveItems[0]);
        setSelected(null);
        scrollElementCenteredVerticalInstant(liveItems[0]);
        syncSelectionActionsUI();
      }
      return true;
    }
    const target = selectedEl && isManagedElement(selectedEl) ? selectedEl : null;
    if (!selectionFocus && !target) {
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      const curSinglePage = curBook.querySelector('.signature.ungrouped > .page.currentpage:not(.ghost)');
      if (!curSinglePage && curSpread.length > 1) {
        const entryItem = delta >= 0 ? curSpread[0] : curSpread[curSpread.length - 1];
        if (entryItem && liveItems.includes(entryItem)) {
          setCurrentGroupItem(entryItem);
          setSelected(null);
          scrollElementCenteredVerticalInstant(entryItem);
          syncSelectionActionsUI();
          return true;
        }
      }
    }
    const refItem =
      (selectionFocus && liveItems.includes(selectionFocus) ? selectionFocus : null) ||
      (target && liveItems.includes(target) ? target : null) ||
      getCurrentGroupItem(curBook);
    const curIdx = refItem ? liveItems.indexOf(refItem) : 0;
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      setSelected(null);
      setBeforeFirst(true);
      scrollElementCenteredVerticalInstant(liveItems[0]);
      syncSelectionActionsUI();
      return true;
    }
    const nextItem = liveItems[Math.max(0, Math.min(liveItems.length - 1, safeIdx + delta))];
    if (nextItem) {
      setCurrentGroupItem(nextItem);
      setSelected(null);
      scrollElementCenteredVerticalInstant(nextItem);
      syncSelectionActionsUI();
    }
    return true;
  }

  function navigateGroupSpreadsByDelta(delta, extend = false) {
    const curBook = getCurrentBook();
    if (!curBook) return false;
    if (!extend && getPendingNewSignatures().length > 0) {
      commitPendingNewSignatures(false);
    }
    const units = getGroupViewSpreadUnits(curBook);
    if (units.length === 0) return false;

    const findUnitIdx = (el) => {
      if (!el) return -1;
      return units.findIndex((u) => u.items.includes(el) || u.el === el || u.pages.includes(el));
    };

    const activateUnit = (unit) => {
      if (!unit) return;
      if (unit.kind === 'spread') {
        setCurrentPage(null);
        setCurrentSpread(unit.pages, true);
      } else {
        setCurrentGroupItem(unit.el);
      }
    };

    const scrollUnitCentered = (unit) => {
      if (!unit) return;
      if (unit.kind === 'spread') {
        scrollSpreadPagesIntoViewInstant(unit.pages);
      } else {
        scrollElementCenteredVerticalInstant(unit.anchor);
      }
    };

    if (extend) {
      setBeforeFirst(false);
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      const curItem = (curSpread.length > 0 ? curSpread[0] : null) || getCurrentGroupItem(curBook);
      const allItems = getGroupViewItems(curBook);
      const hasSel = selectedEls.length > 0 && selectedEls.every((el) => allItems.includes(el));
      const anchorEl = hasSel && selectionAnchor && allItems.includes(selectionAnchor)
        ? selectionAnchor
        : curItem || units[0].anchor;
      const focusEl = hasSel && selectionFocus && allItems.includes(selectionFocus)
        ? selectionFocus
        : curItem || units[0].anchor;
      const aIdx = Math.max(0, findUnitIdx(anchorEl));
      const fIdx = Math.max(0, findUnitIdx(focusEl));
      const nextIdx = Math.max(0, Math.min(units.length - 1, fIdx + delta));
      const lo = Math.min(aIdx, nextIdx);
      const hi = Math.max(aIdx, nextIdx);
      const rangeItems = units.slice(lo, hi + 1).flatMap((u) => u.items);
      const focusUnit = units[nextIdx];
      const anchorUnit = units[aIdx];
      const nextAnchor =
        anchorEl && rangeItems.includes(anchorEl)
          ? anchorEl
          : nextIdx < aIdx
            ? anchorUnit.items[anchorUnit.items.length - 1]
            : anchorUnit.items[0];
      const focusItem =
        nextIdx >= aIdx ? focusUnit.items[focusUnit.items.length - 1] : focusUnit.items[0];
      setSelectedMany(rangeItems, nextAnchor, focusItem);
      activateUnit(focusUnit);
      scrollUnitCentered(focusUnit);
      syncSelectionActionsUI();
      return true;
    }

    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        activateUnit(units[0]);
        setSelected(null);
        scrollUnitCentered(units[0]);
        syncSelectionActionsUI();
      }
      return true;
    }

    const curSpread = getExplicitCurrentGroupSpread(curBook);
    const refItem =
      (selectionFocus && curBook.contains(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && curBook.contains(selectedEl) ? selectedEl : null) ||
      (curSpread.length > 0 ? curSpread[0] : null) ||
      getCurrentGroupItem(curBook);
    const curIdx = findUnitIdx(refItem);
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      setSelected(null);
      setBeforeFirst(true);
      scrollUnitCentered(units[0]);
      syncSelectionActionsUI();
      return true;
    }
    const nextUnit = units[Math.max(0, Math.min(units.length - 1, safeIdx + delta))];
    if (nextUnit) {
      activateUnit(nextUnit);
      setSelected(null);
      scrollUnitCentered(nextUnit);
      syncSelectionActionsUI();
    }
    return true;
  }

  function navigateElementsSpreadsByDelta(delta, extend = false, opts = {}) {
    const makeSpreadCurrent = Boolean(opts && opts.makeSpreadCurrent);
    const curBook = getCurrentBook();
    const spreads = curBook ? getViewportVisualGroups(curBook) : [];
    if (spreads.length === 0) return false;

    const getSpreadElements = (spreadPages) =>
      spreadPages.flatMap((p) =>
        Array.from(p.children).filter((c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR)))
      );

    const findSpreadIndexForEl = (el) => {
      if (!el) return -1;
      const page =
        el.classList && el.classList.contains('page') && !el.classList.contains('ghost')
          ? el
          : el.closest && el.closest('.page:not(.ghost)');
      return page ? spreads.findIndex((g) => g.includes(page)) : -1;
    };

    if (extend) {
      setBeforeFirst(false);
      const hasSel = selectedEls.length > 0 && selectedEls.every((el) => curBook.contains(el));
      const curSpreadRef = getCurrentSpread(curBook)[0] || null;
      const curEl =
        (hasSel && selectionFocus && curBook.contains(selectionFocus) ? selectionFocus : null) ||
        curSpreadRef ||
        getExplicitCurrentSubpage(curBook) ||
        getCurrentPage(curBook);
      const anchorEl =
        (hasSel && selectionAnchor && curBook.contains(selectionAnchor) ? selectionAnchor : null) ||
        curEl;
      const aIdx = Math.max(0, findSpreadIndexForEl(anchorEl));
      const fIdx = Math.max(0, findSpreadIndexForEl(curEl));
      const nextIdx = Math.max(0, Math.min(spreads.length - 1, fIdx + delta));
      const lo = Math.min(aIdx, nextIdx);
      const hi = Math.max(aIdx, nextIdx);
      const nextSpread = spreads[nextIdx];
      const rangeEls = spreads.slice(lo, hi + 1).flatMap(getSpreadElements);
      const nextSpreadEls = getSpreadElements(nextSpread);
      const anchorSpreadEls = getSpreadElements(spreads[aIdx]);
      setCurrentPage(nextSpread[0]);
      setCurrentSpread(nextSpread);
      setCurrentSubpage(makeSpreadCurrent ? null : nextSpreadEls[0] || null);
      if (rangeEls.length > 0) {
        const nextAnchor =
          anchorEl && rangeEls.includes(anchorEl)
            ? anchorEl
            : anchorSpreadEls.length > 0
              ? nextIdx < aIdx
                ? anchorSpreadEls[anchorSpreadEls.length - 1]
                : anchorSpreadEls[0]
              : nextIdx < aIdx
                ? rangeEls[rangeEls.length - 1]
                : rangeEls[0];
        const focusEl =
          nextSpreadEls.length > 0
            ? nextIdx >= aIdx
              ? nextSpreadEls[nextSpreadEls.length - 1]
              : nextSpreadEls[0]
            : nextIdx >= aIdx
              ? rangeEls[rangeEls.length - 1]
              : rangeEls[0];
        setSelectedMany(rangeEls, nextAnchor, focusEl);
      }
      scrollSpreadPagesIntoViewInstant(nextSpread);
      syncSelectionActionsUI();
      return true;
    }

    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        const firstSpread = spreads[0];
        setCurrentPage(firstSpread[0]);
        setCurrentSpread(firstSpread);
        const firstEl = makeSpreadCurrent ? null : getSpreadElements(firstSpread)[0] || null;
        setCurrentSubpage(firstEl);
        setSelected(null);
        scrollSpreadPagesIntoViewInstant(firstSpread);
        syncSelectionActionsUI();
      }
      return true;
    }

    const refEl =
      (selectionFocus && curBook.contains(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && curBook.contains(selectedEl) ? selectedEl : null) ||
      getExplicitCurrentSubpage(curBook) ||
      getCurrentSpread(curBook)[0] ||
      getCurrentPage(curBook);
    const curIdx = findSpreadIndexForEl(refEl);
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      setSelected(null);
      setBeforeFirst(true);
      scrollSpreadPagesIntoViewInstant(spreads[0]);
      syncSelectionActionsUI();
      return true;
    }
    const nextSpread = spreads[Math.max(0, Math.min(spreads.length - 1, safeIdx + delta))];
    if (nextSpread) {
      setCurrentPage(nextSpread[0]);
      setCurrentSpread(nextSpread);
      const nextEls = getSpreadElements(nextSpread);
      setCurrentSubpage(makeSpreadCurrent ? null : nextEls[0] || null);
      setSelected(null);
      scrollSpreadPagesIntoViewInstant(nextSpread);
      syncSelectionActionsUI();
    }
    return true;
  }

  function navigateElementsPagesByDelta(delta, extend = false) {
    const curBook = getCurrentBook();
    const pages = curBook ? getBookPages(curBook) : [];
    if (pages.length === 0) return false;

    const resolvePageForEl = (el) => {
      if (!el) return null;
      if (el.classList && el.classList.contains('page') && !el.classList.contains('ghost')) {
        return pages.includes(el) ? el : null;
      }
      const p = el.closest && el.closest('.page:not(.ghost)');
      return p && pages.includes(p) ? p : null;
    };

    const scrollPageSpreadCentered = (pageEl) => {
      if (!pageEl) return;
      scrollSpreadPagesIntoViewInstant(isPageMode() ? [pageEl] : getSpreadPagesForPage(pageEl));
    };

    if (extend) {
      setBeforeFirst(false);
      const hasPageSel = selectedEls.length > 0 && selectedEls.every((el) => pages.includes(el));
      const curPage =
        (hasPageSel && selectionFocus && pages.includes(selectionFocus) ? selectionFocus : null) ||
        resolvePageForEl(getExplicitCurrentSubpage(curBook)) ||
        getExplicitCurrentPage(curBook) ||
        getCurrentPage(curBook) ||
        pages[0];
      const anchorPage =
        (hasPageSel && selectionAnchor && pages.includes(selectionAnchor) ? selectionAnchor : null) ||
        curPage;
      const aIdx = Math.max(0, pages.indexOf(anchorPage));
      const fIdx = Math.max(0, pages.indexOf(curPage));
      const nextIdx = Math.max(0, Math.min(pages.length - 1, fIdx + delta));
      const lo = Math.min(aIdx, nextIdx);
      const hi = Math.max(aIdx, nextIdx);
      const rangePages = pages.slice(lo, hi + 1);
      const nextPage = pages[nextIdx];
      setSelectedMany(rangePages, pages[aIdx], nextPage);
      setCurrentPage(nextPage);
      setCurrentSpread([]);
      setCurrentSubpage(null);
      scrollPageSpreadCentered(nextPage);
      syncSelectionActionsUI();
      return true;
    }

    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        setCurrentPage(pages[0]);
        setCurrentSpread([]);
        setCurrentSubpage(null);
        setSelected(null);
        scrollPageSpreadCentered(pages[0]);
        syncSelectionActionsUI();
      }
      return true;
    }

    const refEl =
      (selectionFocus && curBook.contains(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && curBook.contains(selectedEl) ? selectedEl : null) ||
      getExplicitCurrentSubpage(curBook) ||
      getExplicitCurrentPage(curBook) ||
      getCurrentSpread(curBook)[0] ||
      getCurrentPage(curBook);
    const refPage = resolvePageForEl(refEl);
    const curIdx = refPage ? pages.indexOf(refPage) : 0;
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      setSelected(null);
      setBeforeFirst(true);
      scrollPageSpreadCentered(pages[0]);
      syncSelectionActionsUI();
      return true;
    }
    const nextPage = pages[Math.max(0, Math.min(pages.length - 1, safeIdx + delta))];
    if (nextPage) {
      setCurrentPage(nextPage);
      setCurrentSpread([]);
      setCurrentSubpage(null);
      setSelected(null);
      scrollPageSpreadCentered(nextPage);
      syncSelectionActionsUI();
    }
    return true;
  }

  function navigateSubpagesByDelta(delta, extend = false) {
    const curBook = getCurrentBook();
    const items = curBook ? getBookSubpageItems(curBook) : [];
    if (items.length === 0) {
      return navigateElementsPagesByDelta(delta, extend);
    }

    const scrollSubpageContextCentered = (subEl) => {
      if (!subEl) return;
      const parentPage = subEl.closest && subEl.closest('.page:not(.ghost)');
      if (parentPage) {
        scrollSpreadPagesIntoViewInstant(isPageMode() ? [parentPage] : getSpreadPagesForPage(parentPage));
      } else {
        scrollElementCenteredVerticalInstant(subEl);
      }
    };

    if (extend) {
      setBeforeFirst(false);
      const focus =
        selectionFocus && items.includes(selectionFocus)
          ? selectionFocus
          : selectedEl && items.includes(selectedEl)
            ? selectedEl
            : getCurrentSubpage(curBook) || items[0];
      const curIdx = Math.max(0, items.indexOf(focus));
      const nextItem = items[Math.max(0, Math.min(items.length - 1, curIdx + delta))];
      if (nextItem) {
        const focusDomain = getSelectionDomain(focus);
        const nextDomain = getSelectionDomain(nextItem);
        if (focusDomain && nextDomain && focusDomain.key === nextDomain.key) {
          if (!selectionAnchor || !items.includes(selectionAnchor)) {
            selectionAnchor = focus;
          }
          selectRangeTo(nextItem, 'after', null, false);
        } else {
          setSelected(nextItem, 'after', null);
        }
        setCurrentSubpage(nextItem);
        scrollSubpageContextCentered(nextItem);
      }
      return true;
    }

    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        setCurrentSubpage(items[0]);
        setSelected(null);
        scrollSubpageContextCentered(items[0]);
        syncSelectionActionsUI();
      }
      return true;
    }

    const explicitSub = getExplicitCurrentSubpage(curBook);
    if (!explicitSub && !selectionFocus && !selectedEl) {
      const curPage = getExplicitCurrentPage(curBook);
      if (curPage) {
        const pageItems = Array.from(curPage.children).filter(
          (c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))
        );
        if (pageItems.length > 0) {
          const entryItem = delta >= 0 ? pageItems[0] : pageItems[pageItems.length - 1];
          setCurrentSubpage(entryItem);
          setSelected(null);
          scrollSubpageContextCentered(entryItem);
          syncSelectionActionsUI();
          return true;
        }
        let neighborItem = null;
        if (delta > 0) {
          neighborItem =
            items.find((it) => Boolean(curPage.compareDocumentPosition(it) & Node.DOCUMENT_POSITION_FOLLOWING)) ||
            items[items.length - 1];
        } else {
          for (let i = items.length - 1; i >= 0; i--) {
            if (curPage.compareDocumentPosition(items[i]) & Node.DOCUMENT_POSITION_PRECEDING) {
              neighborItem = items[i];
              break;
            }
          }
          if (!neighborItem) {
            setSelected(null);
            setBeforeFirst(true);
            scrollSubpageContextCentered(items[0]);
            syncSelectionActionsUI();
            return true;
          }
        }
        if (neighborItem) {
          setCurrentSubpage(neighborItem);
          setSelected(null);
          scrollSubpageContextCentered(neighborItem);
          syncSelectionActionsUI();
          return true;
        }
      }
      const curSpread = getCurrentSpread(curBook);
      const spreadItems = curSpread.flatMap((p) =>
        Array.from(p.children).filter(
          (c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))
        )
      );
      if (spreadItems.length > 0) {
        const entryItem = delta >= 0 ? spreadItems[0] : spreadItems[spreadItems.length - 1];
        setCurrentSubpage(entryItem);
        setSelected(null);
        scrollSubpageContextCentered(entryItem);
        syncSelectionActionsUI();
        return true;
      }
    }

    const refItem =
      (selectionFocus && items.includes(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && items.includes(selectedEl) ? selectedEl : null) ||
      explicitSub ||
      getCurrentSubpage(curBook);
    const curIdx = refItem ? items.indexOf(refItem) : 0;
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      setSelected(null);
      setBeforeFirst(true);
      scrollSubpageContextCentered(items[0]);
      syncSelectionActionsUI();
      return true;
    }
    const nextItem = items[Math.max(0, Math.min(items.length - 1, safeIdx + delta))];
    if (nextItem) {
      setCurrentSubpage(nextItem);
      setSelected(null);
      scrollSubpageContextCentered(nextItem);
      syncSelectionActionsUI();
    }
    return true;
  }

  function getOverlayGridItems() {
    if (document.body.classList.contains('trash-open')) {
      return Array.from(trashContainer.querySelectorAll(':scope > img'));
    }
    if (document.body.classList.contains('storage-open')) {
      if (document.body.classList.contains('storage-class-filter')) {
        return Array.from(storageClassView.querySelectorAll(':scope > .class-result-item'));
      }
      return getStorageTopLevelItems();
    }
    return [];
  }

  function findVerticalGridNeighbor(items, currentItem, dir) {
    if (!currentItem || !Array.isArray(items) || items.length === 0) return null;
    const rects = items.map((el) => ({ el, r: el.getBoundingClientRect() }));
    const cur = rects.find((x) => x.el === currentItem);
    if (!cur || cur.r.width <= 0 || cur.r.height <= 0) return null;
    const curCx = (cur.r.left + cur.r.right) / 2;

    if (dir > 0) {
      const below = rects.filter((x) => x.r.height > 0 && x.r.top >= cur.r.bottom - 4);
      if (below.length === 0) return null;
      const minTop = Math.min(...below.map((x) => x.r.top));
      const row = below.filter((x) => x.r.top <= minTop + 20);
      row.sort((a, b) => {
        const da = Math.abs((a.r.left + a.r.right) / 2 - curCx);
        const db = Math.abs((b.r.left + b.r.right) / 2 - curCx);
        if (Math.abs(da - db) > 1) return da - db;
        return a.r.left - b.r.left;
      });
      return row[0] ? row[0].el : null;
    }

    const above = rects.filter((x) => x.r.height > 0 && x.r.bottom <= cur.r.top + 4);
    if (above.length === 0) return null;
    const maxBottom = Math.max(...above.map((x) => x.r.bottom));
    const row = above.filter((x) => x.r.bottom >= maxBottom - 20);
    row.sort((a, b) => {
      const da = Math.abs((a.r.left + a.r.right) / 2 - curCx);
      const db = Math.abs((b.r.left + b.r.right) / 2 - curCx);
      if (Math.abs(da - db) > 1) return da - db;
      return a.r.left - b.r.left;
    });
    return row[0] ? row[0].el : null;
  }

  function navigateOverlayGrid(axis, delta, extend = false) {
    const items = getOverlayGridItems();
    if (items.length === 0) return false;

    const focus =
      selectionFocus && items.includes(selectionFocus)
        ? selectionFocus
        : selectedEl && items.includes(selectedEl)
          ? selectedEl
          : null;

    if (!focus) {
      const first = delta >= 0 ? items[0] : items[items.length - 1];
      setSelected(first, 'after', null);
      scrollElementCenteredVerticalInstant(first);
      if (document.body.classList.contains('trash-open')) {
        requestAnimationFrame(() => hydrateVisibleTrayImages(trashContainer));
      } else if (
        document.body.classList.contains('storage-open') &&
        !document.body.classList.contains('storage-class-filter')
      ) {
        requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
      }
      return true;
    }

    let nextItem = null;
    if (axis === 'x') {
      const idx = items.indexOf(focus);
      if (idx === -1) return false;
      nextItem = items[Math.max(0, Math.min(items.length - 1, idx + delta))] || null;
    } else {
      nextItem = findVerticalGridNeighbor(items, focus, delta);
      if (!nextItem) return true;
    }

    if (!nextItem) return true;

    if (extend) {
      if (!selectionAnchor || !items.includes(selectionAnchor)) {
        selectionAnchor = focus;
      }
      selectRangeTo(nextItem, 'after', null, false);
    } else {
      setSelected(nextItem, 'after', null);
    }
    scrollElementCenteredVerticalInstant(nextItem);
    if (document.body.classList.contains('trash-open')) {
      requestAnimationFrame(() => hydrateVisibleTrayImages(trashContainer));
    } else if (
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter')
    ) {
      requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
    }
    return true;
  }

  function stepNavigate(delta, extend = false) {
    if (isTextInsertionMode()) return;
    if (isOverlayOpen()) {
      if (
        document.body.classList.contains('backups-open') ||
        document.body.classList.contains('shares-open')
      ) {
        return;
      }
      navigateOverlayGrid('y', delta, extend);
      return;
    }
    if (isBookMode()) {
      navigateBooksByDelta(delta, extend);
      return;
    }
    if (isGroupMode()) {
      navigateGroupSpreadsByDelta(delta, extend);
      return;
    }
    if (isElementsMode()) {
      navigateElementsSpreadsByDelta(delta, extend);
    }
  }

  function moveToAdjacentPageChild(currentEl, direction) {
    const page = currentEl.closest && currentEl.closest('.page:not(.ghost)');
    if (!page || !booksContainer.contains(page)) return false;

    const children = Array.from(page.children);
    const idx = children.indexOf(currentEl);
    if (idx === -1) return false;

    const nextEl = children[idx + direction] || null;
    if (!nextEl) return true;

    const wasEditingEmptyInput =
      currentEl.matches(INPUT_SELECTOR) &&
      writableEl === currentEl &&
      isContentEmpty(currentEl);

    if (wasEditingEmptyInput) {
      recordChange(() => {
        if (selectedEl === currentEl) setSelected(null);
        if (writableEl === currentEl) writableEl = null;
        currentEl.remove();
      });
    }

    if (nextEl.matches(INPUT_SELECTOR)) {
      setSelected(null);
      setWritable(nextEl, 'end');
    } else {
      setWritable(null);
      if (document.activeElement && document.activeElement !== document.body) {
        document.activeElement.blur();
      }
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      setSelected(nextEl, 'after', null);
    }
    return true;
  }

  function getActiveEditableInput() {
    const active = document.activeElement;
    if (active && active !== document.body && active.isContentEditable) {
      const found = active.closest && active.closest(INPUT_SELECTOR);
      if (found && booksContainer.contains(found)) return found;
    }
    const sel = window.getSelection();
    if (sel && sel.anchorNode && writableEl && writableEl.matches(INPUT_SELECTOR)) {
      if (writableEl.contains(sel.anchorNode) && booksContainer.contains(writableEl)) {
        return writableEl;
      }
    }
    return null;
  }

  function getActiveEditableClass() {
    const active = document.activeElement;
    if (active && active !== document.body && active.isContentEditable) {
      const found = active.closest && active.closest(CLASS_ITEM_SELECTOR);
      if (found && classesContainer.contains(found)) return found;
    }
    if (writableEl && writableEl.matches(CLASS_ITEM_SELECTOR) && classesContainer.contains(writableEl)) {
      return writableEl;
    }
    return null;
  }

  function isTextInsertionMode() {
    const active = document.activeElement;
    if (
      active &&
      active !== document.body &&
      (active.isContentEditable || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')
    ) {
      return true;
    }
    return Boolean(getActiveEditableInput() || getActiveEditableClass());
  }

  // Event listeners
  async function waitForImagesInRoot(root, timeoutMs = 4000) {
    const imgs = Array.from(root.querySelectorAll('img'));
    if (imgs.length === 0) return;
    await Promise.race([
      Promise.all(
        imgs.map((img) => {
          if (img.complete && img.naturalWidth > 0) return Promise.resolve();
          return new Promise((resolve) => {
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          });
        })
      ),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  pdfBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (pdfExporting) return;

    let pages = [];
    let tempWrapper = null;

    const selectedSig =
      isSigMode() &&
      selectedEl &&
      selectedEl.classList.contains('signature') &&
      !selectedEl.classList.contains('newsignature') &&
      !selectedEl.classList.contains('pending-new-sig')
        ? selectedEl
        : null;

    if (selectedSig) {
      pages = getRealPages(selectedSig);
    } else {
      const selectedBook = getSelectedElementsInDomOrder().find((el) =>
        el.classList.contains('book')
      );
      const bookEl = selectedBook || getCurrentBook();
      if (!bookEl) return;

      if (arePagesInView() && bookEl === getCurrentBook()) {
        pages = getBookPages(bookEl);
      } else {
        const flatBook = buildFlattenedBookElement(bookEl);
        if (!flatBook) return;
        tempWrapper = document.createElement('div');
        tempWrapper.style.cssText =
          'position:fixed;left:-99999px;top:0;width:800px;visibility:hidden;pointer-events:none;';
        tempWrapper.appendChild(flatBook);
        document.body.appendChild(tempWrapper);
        pages = getRealPages(flatBook);
      }
    }

    if (pages.length === 0) {
      if (tempWrapper) tempWrapper.remove();
      return;
    }

    pdfExporting = true;
    pdfBtn.disabled = true;

    try {
      if (tempWrapper) {
        await waitForImagesInRoot(tempWrapper);
      }
      await exportPagesToPdf(pages, storage, (cur, total) => {
        pdfBtn.textContent = `${cur}/${total}`;
      });
    } catch (err) {
      console.error('PDF export failed:', err);
    } finally {
      if (tempWrapper) tempWrapper.remove();
      pdfBtn.textContent = 'save as pdf';
      pdfBtn.disabled = false;
      pdfExporting = false;
    }
  });

  darkModeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isDark = colorSchemeMeta.content.trim().toLowerCase() === 'dark';
    setColorScheme(isDark ? 'light' : 'dark', true);
    if (!isSharePreview) scheduleSaveToDB();
  });

  if (isSharePreview) {
    (async () => {
      const msg = document.createElement('div');
      msg.className = 'share-message';
      msg.textContent = 'Loading...';
      booksContainer.replaceChildren(msg);

      try {
        const data = cloud ? await cloud.loadShare(shareParam) : null;
        if (!data || !data.bookHtml) {
          msg.textContent = 'Shared book not found.';
          return;
        }
        if (!getSavedColorScheme()) {
          setColorScheme(data.colorScheme || 'light');
        }
        userClassesStyle.textContent = data.classesCss || '';

        const temp = document.createElement('div');
        temp.appendChild(parseHtmlForLiveDom(data.bookHtml));
        const bookEl = temp.querySelector('.book') || temp.firstElementChild;
        if (!bookEl) {
          msg.textContent = 'Shared book not found.';
          return;
        }

        bookEl.classList.remove('newbook');
        bookEl.classList.add('currentbook');
        bookEl.querySelectorAll(':scope > .new, :scope > .url, :scope > .publish').forEach((n) => n.remove());
        migrateLegacySpreadImages(bookEl);
        migrateLegacySpreadsToPages(bookEl);
        stripTransientClasses(bookEl);
        bookEl.querySelectorAll('.selected, .writeable').forEach((el) => {
          el.classList.remove('selected', 'writeable');
        });
        bookEl.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
          el.contentEditable = 'false';
        });
        bookEl.querySelectorAll('.page img').forEach((img) => {
          img.draggable = false;
        });

        booksContainer.replaceChildren(bookEl);
        storage.hydrateImages(bookEl);
        migrateLegacyPageNumbers(bookEl);
      } catch (err) {
        console.error('Failed to load shared book:', err);
        msg.textContent = 'Unable to load shared book.';
      }
    })();

    return;
  }

  authBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!cloud) return;
    authBtn.disabled = true;
    try {
      if (!cloudInitDone) {
        await initCloud();
      }
      if (cloud.getCurrentUser()) {
        await flushCloudSync();
        await cloud.signOut();
      } else if (cloudInitDone) {
        await cloud.signIn();
      }
    } catch (err) {
      const code = err && err.code;
      if (
        code !== 'auth/popup-closed-by-user' &&
        code !== 'auth/cancelled-popup-request' &&
        code !== 'offline'
      ) {
        console.error('Auth error:', err);
      }
    } finally {
      authBtn.disabled = false;
    }
  });

  function getShareTarget() {
    if (isSigMode()) {
      for (const el of getSelectedElementsInDomOrder()) {
        if (
          el.classList.contains('signature') &&
          !el.classList.contains('newsignature') &&
          !el.classList.contains('pending-new-sig') &&
          booksContainer.contains(el)
        ) {
          return { kind: 'signature', sigEl: el };
        }
      }
    }

    for (const el of getSelectedElementsInDomOrder()) {
      if (el.classList.contains('book') && booksContainer.contains(el)) {
        const realSigs = getRealSignatures(el).filter((s) => !s.classList.contains('pending-new-sig'));
        if (realSigs.length > 0) return { kind: 'book', bookEl: el };
      }
    }

    const curBook = getCurrentBook();
    if (curBook) {
      const realSigs = getRealSignatures(curBook).filter((s) => !s.classList.contains('pending-new-sig'));
      if (realSigs.length > 0) return { kind: 'book', bookEl: curBook };
    }
    return null;
  }

  function getSelectedBookForPublish() {
    for (const el of getSelectedElementsInDomOrder()) {
      const b = el.classList.contains('book') ? el : el.closest && el.closest('.book');
      if (b && booksContainer.contains(b)) {
        const realSigs = getRealSignatures(b).filter((s) => !s.classList.contains('pending-new-sig'));
        if (realSigs.length > 0) return b;
      }
    }
    const curBook = getCurrentBook();
    if (!curBook) return null;
    const realSigs = getRealSignatures(curBook).filter((s) => !s.classList.contains('pending-new-sig'));
    return realSigs.length > 0 ? curBook : null;
  }

  shareBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!cloud || !cloud.getCurrentUser() || shareBusy) return;

    const target = getShareTarget();
    if (!target) return;

    shareBusy = true;
    shareBtn.disabled = true;
    shareBtn.textContent = '...';

    try {
      let sourceEl;
      let bookClone;
      if (target.kind === 'book') {
        sourceEl = target.bookEl;
        await storage.uploadLocalImagesInRoot(sourceEl);
        bookClone = buildFlattenedBookElement(sourceEl, { includeSignatureMarkers: true });
        if (!bookClone) return;
        storage.dehydrateImages(bookClone);
      } else {
        sourceEl = target.sigEl;
        await storage.uploadLocalImagesInRoot(sourceEl);
        bookClone = cloneCleanElement(sourceEl);
        const parentBook = sourceEl.closest('.book');
        const bookCustom = parentBook ? getCustomClasses(parentBook, BOOK_SYSTEM_CLASSES) : [];
        const sigCustom = getCustomClasses(sourceEl, SIGNATURE_SYSTEM_CLASSES);
        bookClone.className = ['book', 'currentbook', ...bookCustom, ...sigCustom].join(' ');
        bookClone.querySelectorAll(':scope > .new, :scope > .url, :scope > .publish').forEach((n) => n.remove());
      }

      const firstInput = sourceEl.querySelector(INPUT_SELECTOR);
      const rawTitle = firstInput ? (firstInput.textContent || '').trim() : '';
      const title = rawTitle ? rawTitle.slice(0, 120) : 'Untitled Book';

      const shareId = await cloud.publishShare({
        shareId: sourceEl.dataset.shareId || null,
        title,
        bookHtml: bookClone.outerHTML,
        classesCss: userClassesStyle.textContent || '',
        colorScheme: colorSchemeMeta.content,
      });

      sourceEl.dataset.shareId = shareId;
      history[historyIndex] = makeSnapshot();
      saveToDB().catch(() => {});
      scheduleCloudSync(true);

      const shareUrl = `${window.location.origin}${window.location.pathname}?share=${shareId}`;
      shareBtn.title = shareUrl;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(shareUrl);
        }
      } catch (_) {}

      shareBtn.textContent = 'copied';
      setTimeout(() => {
        shareBtn.textContent = 'share';
      }, 1800);
    } catch (err) {
      console.error('Share failed:', err);
      shareBtn.textContent = 'share';
    } finally {
      shareBtn.disabled = false;
      shareBusy = false;
    }
  });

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

  let publishBusy = false;
  let publishTargetBook = null;

  function flashPublishLabel(text, delay = 2000) {
    publishBtn.textContent = text;
    setTimeout(() => {
      if (publishBtn.isConnected && publishBtn.textContent === text) {
        publishBtn.textContent = 'publish';
      }
    }, delay);
  }

  function closePublishPrompt() {
    publishForm.classList.remove('open');
    publishTargetBook = null;
    if (document.activeElement === publishSlugInput) {
      publishSlugInput.blur();
    }
  }

  function openPublishPrompt(bookEl) {
    publishTargetBook = bookEl;
    publishSlugInput.value = bookEl.dataset.publishSlug || '';
    publishForm.classList.add('open');
    setWritable(null);
    publishSlugInput.focus();
    publishSlugInput.select();
  }

  async function handlePublishBook(bookEl, inputSlug) {
    if (
      publishBusy ||
      !bookEl ||
      !bookEl.isConnected ||
      !bookEl.classList.contains('book') ||
      getRealSignatures(bookEl).length === 0
    ) {
      return;
    }

    const rawSlug = (inputSlug || '')
      .replace(/[\r\n]+/g, '')
      .trim()
      .replace(/^\/+/, '')
      .replace(/\.html?$/i, '');

    if (!rawSlug || !PUBLISH_SLUG_RE.test(rawSlug) || RESERVED_PUBLISH_SLUGS.has(rawSlug.toLowerCase())) {
      publishBtn.title = 'Enter a valid URL slug (letters, numbers, hyphens, or underscores)';
      flashPublishLabel(rawSlug ? 'invalid slug' : 'enter slug', 1800);
      publishSlugInput.focus();
      publishSlugInput.select();
      return;
    }

    if (isOffline) {
      closePublishPrompt();
      flashPublishLabel('offline', 1800);
      return;
    }

    const user = cloud ? cloud.getCurrentUser() : null;
    if (!user || !user.emailVerified) {
      closePublishPrompt();
      flashPublishLabel('sign in', 1800);
      return;
    }

    closePublishPrompt();
    publishBusy = true;
    publishBtn.disabled = true;
    publishBtn.textContent = '...';

    try {
      bookEl.dataset.publishSlug = rawSlug;
      await storage.uploadLocalImagesInRoot(bookEl);
      syncStorageFromBooks();
      history[historyIndex] = makeSnapshot();
      saveToDB().catch(() => {});
      scheduleCloudSync(true);

      const flatBook = buildFlattenedBookElement(bookEl, {
        includeSignatureMarkers: true,
        forPublish: true,
      });
      if (!flatBook) return;

      const result = await storage.publishBookToGitHub({
        slug: rawSlug,
        title: rawSlug,
        bookHtml: flatBook.outerHTML,
        classesCss: userClassesStyle.textContent || '',
        colorScheme: colorSchemeMeta.content,
      });

      bookEl.classList.add('published');
      syncBookButtons();
      history[historyIndex] = makeSnapshot();
      saveToDB().catch(() => {});
      scheduleCloudSync(true);

      const publishedUrl = (result && result.url) || `https://altcomics.org/${rawSlug}.html`;
      publishBtn.title = publishedUrl;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(publishedUrl);
        }
      } catch (_) {}

      flashPublishLabel('published', 2500);
    } catch (err) {
      console.error('Publish failed:', err);
      publishBtn.title = err instanceof Error ? err.message : 'Publish failed';
      flashPublishLabel('error', 2500);
    } finally {
      publishBtn.disabled = false;
      publishBusy = false;
    }
  }

  publishBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (publishBusy) return;
    if (publishForm.classList.contains('open')) {
      closePublishPrompt();
      return;
    }
    const bookEl = getSelectedBookForPublish();
    if (!bookEl) return;
    if (isOffline) {
      flashPublishLabel('offline', 1800);
      return;
    }
    const user = cloud ? cloud.getCurrentUser() : null;
    if (!user || !user.emailVerified) {
      flashPublishLabel('sign in', 1800);
      return;
    }
    openPublishPrompt(bookEl);
  });

  publishForm.addEventListener('click', (e) => {
    e.stopPropagation();
  });

  publishForm.addEventListener('submit', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const targetBook =
      publishTargetBook && publishTargetBook.isConnected
        ? publishTargetBook
        : getSelectedBookForPublish();
    handlePublishBook(targetBook, publishSlugInput.value);
  });

  publishSlugInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePublishPrompt();
    }
  });

  let menuHoverOpen = false;

  menuWrap.addEventListener('mouseenter', () => {
    if (isSharePreview) return;
    menuHoverOpen = true;
    openTopMenu();
  });

  menuWrap.addEventListener('mouseleave', () => {
    menuHoverOpen = false;
    if (!publishForm.classList.contains('open')) {
      closeTopMenu();
    }
  });

  menuToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menuHoverOpen) return;
    if (topLevel.classList.contains('menu-open')) {
      closeTopMenu();
    } else {
      openTopMenu();
    }
  });

  topLevel.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !topLevel.contains(e.relatedTarget)) {
      closeTopMenu();
    }
  });

  let publishedSyncRunning = false;

  function mergeClassesFromCss(classesCss) {
    if (typeof classesCss !== 'string' || !classesCss.trim()) return;
    const ruleRe = /\.(ucls_[a-zA-Z0-9_-]+)\s*\{([^}]*)\}/g;
    let match;
    while ((match = ruleRe.exec(classesCss))) {
      const cls = match[1];
      const body = (match[2] || '').trim();
      if (cls && body) ensureClassPillExists(cls, body);
    }
  }

  function buildPublishedBookElementFromHtml(slug, bookHtml) {
    if (!slug || typeof bookHtml !== 'string' || !bookHtml.trim()) return null;
    const wrapper = document.createElement('div');
    wrapper.appendChild(parseHtmlForLiveDom(bookHtml));
    const rawBook = wrapper.querySelector('.book');
    if (!rawBook) return null;

    stripTransientClasses(rawBook);
    migrateLegacySpreadImages(rawBook);
    migrateLegacySpreadsToPages(rawBook);
    migrateLegacyPageNumbers(rawBook);

    const bookCustomClasses = getCustomClasses(rawBook, BOOK_SYSTEM_CLASSES);
    const pubBook = document.createElement('div');
    pubBook.className = ['book', 'published', ...bookCustomClasses].join(' ');
    pubBook.dataset.publishSlug = slug;

    const existingSigs = Array.from(rawBook.querySelectorAll(':scope > .signature:not(.newsignature)'));
    if (existingSigs.length > 0) {
      for (const sig of existingSigs) {
        sig.classList.remove('currentsignature', 'selected', 'preselected', 'droppable');
        pubBook.appendChild(sig);
      }
    } else {
      const pages = Array.from(rawBook.querySelectorAll(':scope > .page:not(.ghost)'));
      let currentSig = null;
      const pushNewSig = (firstPage) => {
        const sigEl = document.createElement('div');
        const extraClasses = [];
        if (firstPage && firstPage.dataset.signatureStartSpread === '1') {
          extraClasses.push('start-spread');
        }
        if (firstPage && firstPage.dataset.signatureClass) {
          extraClasses.push(
            ...firstPage.dataset.signatureClass
              .split(/\s+/)
              .map((c) => c.trim())
              .filter(Boolean)
          );
        }
        sigEl.className = ['signature', ...extraClasses].join(' ');
        pubBook.appendChild(sigEl);
        return sigEl;
      };

      for (const p of pages) {
        const startsSig = p.dataset.signatureStart === '1';
        if (!currentSig || startsSig) {
          currentSig = pushNewSig(startsSig ? p : null);
          if (!startsSig && rawBook.classList.contains('start-spread') && pubBook.children.length === 1) {
            currentSig.classList.add('start-spread');
          }
        }
        delete p.dataset.signatureStart;
        delete p.dataset.signatureStartSpread;
        delete p.dataset.signatureClass;
        currentSig.appendChild(p);
      }
      if (pubBook.children.length === 0) {
        pubBook.appendChild(createSignature(false));
      }
    }

    pubBook.appendChild(createSignature(true));
    pubBook.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    pubBook.querySelectorAll('img').forEach((img) => {
      img.draggable = false;
    });
    return pubBook;
  }

  async function syncPublishedBooksFromGitHub() {
    if (isSharePreview || isOffline || publishedSyncRunning) return 0;

    publishedSyncRunning = true;
    try {
      const existingSlugs = new Set(
        getBooks()
          .map((b) => (b.dataset.publishSlug || '').trim())
          .filter(Boolean)
      );

      const importBookRecord = (bookData) => {
        if (!bookData || !bookData.slug || !bookData.bookHtml) return false;
        const slug = String(bookData.slug).trim();
        if (!slug || existingSlugs.has(slug)) return false;
        if (bookData.classesCss) mergeClassesFromCss(bookData.classesCss);
        const pubBook = buildPublishedBookElementFromHtml(slug, bookData.bookHtml);
        if (!pubBook) return false;
        booksContainer.appendChild(pubBook);
        storage.hydrateImages(pubBook);
        existingSlugs.add(slug);
        return true;
      };

      let importedCount = 0;
      let loadedFromRemote = false;

      const user = cloud ? cloud.getCurrentUser() : null;
      if (user && user.emailVerified) {
        try {
          const site = await storage.fetchPublishedSite();
          const remoteBooks = site && Array.isArray(site.books) ? site.books : [];
          if (remoteBooks.length > 0) {
            loadedFromRemote = true;
            for (const item of remoteBooks) {
              if (!item || !item.slug || existingSlugs.has(item.slug)) continue;
              try {
                const bookData = await storage.fetchPublishedBook(item.slug);
                if (importBookRecord(bookData)) importedCount++;
              } catch (err) {
                console.warn(`Failed to import published book "${item.slug}":`, err);
              }
            }
          }
        } catch (err) {
          console.warn('Unable to sync published books from Worker/GitHub, trying local manifest:', err);
        }
      }

      if (!loadedFromRemote) {
        try {
          const res = await fetch('./published-books.json', { cache: 'no-store' });
          if (res.ok) {
            const payload = await res.json();
            const localBooks = payload && Array.isArray(payload.books) ? payload.books : [];
            for (const bookData of localBooks) {
              if (importBookRecord(bookData)) importedCount++;
            }
          }
        } catch (err) {
          console.warn('Unable to load ./published-books.json:', err);
        }
      }

      if (importedCount > 0) {
        ensureAllBooksValid();
        ensureNewClass();
        syncUserClassStyles();
        syncStorageFromBooks();
        syncBookButtons();
        setCurrentSignature();
        history[historyIndex] = makeSnapshot();
        saveToDB().catch(() => {});
        scheduleCloudSync(true);
      }
      return importedCount;
    } finally {
      publishedSyncRunning = false;
    }
  }

  function getCurrentLocation() {
    if (document.body.classList.contains('storage-open')) return 'storage';
    if (document.body.classList.contains('trash-open')) return 'trash';
    if (document.body.classList.contains('published-open')) return 'published';
    return 'home';
  }

  function focusCurrentBooksLocation() {
    const curSig = setCurrentSignature();
    const curBook = getCurrentBook();
    if (isBookMode() && curBook) {
      scrollBookCenteredHorizontalInstant(curBook);
      window.scrollTo({ top: 0, behavior: 'instant' });
    } else if (isSigMode() && curBook) {
      const curItem = getCurrentGroupItem(curBook) || curSig;
      if (curItem) scrollElementCenteredVerticalInstant(curItem);
      else window.scrollTo({ top: 0, behavior: 'instant' });
    } else if (curBook) {
      const curPage = getCurrentPage(curBook) || getBookPages(curBook)[0];
      if (curPage) scrollSpreadPagesIntoViewInstant(getSpreadPagesForPage(curPage));
      else window.scrollTo({ top: 0, behavior: 'instant' });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  function switchLocation(targetLoc) {
    const curLoc = getCurrentLocation();
    const inModalOverlay =
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open');
    if (targetLoc === curLoc && !inModalOverlay) {
      if (targetLoc === 'storage' && document.body.classList.contains('storage-class-filter')) {
        closeStorageClassFilter();
        locationSwitcher.classList.remove('open');
        requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
        return;
      }
      locationSwitcher.classList.toggle('open');
      return;
    }

    locationSwitcher.classList.remove('open');
    closePublishPrompt();
    closeTopMenu();
    closeStorageClassFilter();
    if (isSigMode()) commitPendingNewSignatures(false);

    if (curLoc === 'storage' && targetLoc !== 'storage') {
      unloadTrayImages(storageContainer);
    }
    if (curLoc === 'trash' && targetLoc !== 'trash') {
      unloadTrayImages(trashContainer);
    }

    document.body.classList.remove('published-open', 'trash-open', 'storage-open', 'backups-open', 'shares-open');
    if (targetLoc === 'storage') document.body.classList.add('storage-open');
    else if (targetLoc === 'trash') document.body.classList.add('trash-open');
    else if (targetLoc === 'published') document.body.classList.add('published-open');

    syncViewModeButtons();
    setWritable(null);
    setSelected(null);

    if (targetLoc === 'storage') {
      requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
      const user = cloud ? cloud.getCurrentUser() : null;
      if (user && user.emailVerified && r2ImportedUid !== user.uid) {
        void importR2ImagesIntoStorage({ silent: true });
      }
    } else if (targetLoc === 'trash') {
      requestAnimationFrame(() => hydrateVisibleTrayImages(trashContainer));
    } else if (targetLoc === 'published') {
      focusCurrentBooksLocation();
      syncClassSelectionUI();
      syncPublishedBooksFromGitHub().then((count) => {
        if (count > 0 && document.body.classList.contains('published-open')) {
          focusCurrentBooksLocation();
          syncClassSelectionUI();
        }
      });
    } else {
      focusCurrentBooksLocation();
      syncClassSelectionUI();
    }
  }

  homeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    switchLocation('home');
  });

  publishedBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    switchLocation('published');
  });

  undoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (undoBtn.disabled) return;
    setWritable(null);
    restoreHistory(historyIndex - 1);
  });

  redoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (redoBtn.disabled) return;
    setWritable(null);
    restoreHistory(historyIndex + 1);
  });

  addItemBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    addItemForCurrentMode(isEffectiveShift(e) ? 'before' : 'after');
  });

  ctrlBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    stickyCtrl = !stickyCtrl;
    syncModifierButtonsUI();
  });

  shiftBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    stickyShift = !stickyShift;
    syncModifierButtonsUI();
  });

  function closeStorageClassFilter() {
    storageClassFilter = null;
    document.body.classList.remove('storage-class-filter');
    storageClassView.innerHTML = '';
  }

  function clonePagePreviewForClassView(pageEl) {
    const preview = document.createElement('div');
    preview.className = 'class-result-preview';
    const cloned = pageEl.cloneNode(true);
    cloned.classList.remove(
      'selected',
      'preselected',
      'droppable',
      'currentpage',
      'currentspread',
      'before-first-anchor',
      'writeable'
    );
    const origImgs = Array.from(pageEl.querySelectorAll('img'));
    const clonedImgs = Array.from(cloned.querySelectorAll('img'));
    clonedImgs.forEach((cImg, idx) => {
      const orig = origImgs[idx] || cImg;
      const hydrated = cloneImgForTray(orig, true);
      hydrated.className = orig.className;
      hydrated.classList.remove('selected', 'preselected', 'droppable', 'currentsubpage', 'writeable');
      cImg.replaceWith(hydrated);
    });
    cloned.querySelectorAll('[contenteditable]').forEach((el) => {
      el.contentEditable = 'false';
      el.classList.remove('selected', 'preselected', 'droppable', 'currentsubpage', 'writeable');
    });
    preview.appendChild(cloned);
    return preview;
  }

  function jumpToClassResultSource(srcEl) {
    if (!srcEl || !booksContainer.contains(srcEl)) return;
    closeStorageClassFilter();
    document.body.classList.remove('storage-open');

    const ownerBook = srcEl.classList.contains('book') ? srcEl : srcEl.closest('.book');
    if (ownerBook) {
      const bookIsPublished = ownerBook.classList.contains('published');
      document.body.classList.toggle('published-open', bookIsPublished);
    }

    if (srcEl.classList.contains('book')) {
      setViewMode('book', { targetBook: srcEl });
      setCurrentBook(srcEl);
      setSelected(srcEl);
      scrollBookCenteredHorizontalInstant(srcEl);
    } else if (srcEl.classList.contains('signature')) {
      setViewMode('group', { targetBook: ownerBook, targetSig: srcEl });
      setCurrentGroupItem(srcEl);
      setSelected(srcEl);
      scrollElementCenteredVerticalInstant(srcEl);
    } else if (srcEl.classList.contains('page')) {
      if (isUngroupedPage(srcEl)) {
        setViewMode('group', { targetBook: ownerBook, targetPage: srcEl });
        setCurrentGroupItem(srcEl);
        setSelected(srcEl);
        scrollElementCenteredVerticalInstant(srcEl);
      } else {
        setViewMode('elements', { targetBook: ownerBook, targetPage: srcEl });
        setCurrentPage(srcEl);
        scrollSpreadPagesIntoViewInstant(getSpreadPagesForPage(srcEl));
      }
    } else {
      const ownerPage = srcEl.closest('.page:not(.ghost)');
      setViewMode('elements', { targetBook: ownerBook, targetPage: ownerPage, targetSubpage: srcEl });
      if (ownerPage) setCurrentPage(ownerPage);
      setCurrentSubpage(srcEl);
      setSelected(srcEl);
      scrollElementCenteredVerticalInstant(srcEl);
    }
    syncViewModeButtons();
  }

  function renderStorageClassView() {
    storageClassView.innerHTML = '';
    if (!storageClassFilter || !storageClassFilter.classNames || storageClassFilter.classNames.length === 0) {
      return;
    }

    const selector = storageClassFilter.classNames.map((c) => `.${CSS.escape(c)}`).join(', ');
    const matched = Array.from(booksContainer.querySelectorAll(selector)).filter((el) => {
      if (el.classList.contains('ghost') || el.classList.contains('newsignature')) return false;
      if (el.tagName === 'IMG' && el.classList.contains('spread-right')) return false;
      return true;
    });

    const header = document.createElement('div');
    header.className = 'storage-class-header';

    const title = document.createElement('span');
    title.className = 'storage-class-title';
    title.textContent = `${storageClassFilter.label} (${matched.length})`;

    const allStorageBtn = createDivButton('tool-btn', 'all storage');
    allStorageBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setSelected(null);
      closeStorageClassFilter();
      syncViewModeButtons();
      requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
    });

    const closeBtn = createDivButton('tool-btn', 'close');
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setSelected(null);
      closeStorageClassFilter();
      document.body.classList.remove('storage-open');
      unloadTrayImages(storageContainer);
      syncViewModeButtons();
      setCurrentSignature();
    });

    header.append(title, allStorageBtn, closeBtn);
    storageClassView.appendChild(header);

    if (matched.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'storage-class-empty';
      empty.textContent = 'no items with this class';
      storageClassView.appendChild(empty);
      return;
    }

    for (const srcEl of matched) {
      const card = document.createElement('div');
      card.className = 'class-result-item';
      classResultSourceMap.set(card, srcEl);

      const tag = document.createElement('span');
      tag.className = 'class-result-tag';

      if (srcEl.tagName === 'IMG') {
        card.appendChild(cloneImgForTray(srcEl, true));
        tag.textContent = 'img';
      } else if (srcEl.matches && srcEl.matches(INPUT_SELECTOR)) {
        const txt = document.createElement('div');
        txt.className = 'class-result-text';
        txt.textContent = (srcEl.textContent || '').trim() || '(empty text)';
        card.appendChild(txt);
        tag.textContent = 'text';
      } else if (srcEl.classList.contains('page')) {
        card.appendChild(clonePagePreviewForClassView(srcEl));
        tag.textContent = 'page';
      } else if (srcEl.classList.contains('signature')) {
        const sigPages = getRealPages(srcEl);
        if (sigPages[0]) {
          card.appendChild(clonePagePreviewForClassView(sigPages[0]));
        } else {
          const txt = document.createElement('div');
          txt.className = 'class-result-text';
          txt.textContent = 'empty group';
          card.appendChild(txt);
        }
        tag.textContent = `group (${sigPages.length}p)`;
      } else if (srcEl.classList.contains('book')) {
        const bPages = getBookPages(srcEl);
        if (bPages[0]) {
          card.appendChild(clonePagePreviewForClassView(bPages[0]));
        } else {
          const txt = document.createElement('div');
          txt.className = 'class-result-text';
          txt.textContent = 'empty book';
          card.appendChild(txt);
        }
        tag.textContent = `book (${bPages.length}p)`;
      } else {
        const txt = document.createElement('div');
        txt.className = 'class-result-text';
        txt.textContent = (srcEl.textContent || '').trim() || srcEl.tagName.toLowerCase();
        card.appendChild(txt);
        tag.textContent = srcEl.tagName.toLowerCase();
      }

      card.appendChild(tag);
      storageClassView.appendChild(card);
    }
  }

  function openStorageClassFilter(classEls) {
    const valid = (classEls || []).filter(
      (el) => el && el.classList.contains('userclass') && el.dataset.className
    );
    if (valid.length === 0) return;

    const classNames = valid.map((el) => el.dataset.className);
    const label = valid
      .map((el) => shortenClassCss(getUserClassFullCss(el)) || el.dataset.className)
      .join(', ');

    closePublishPrompt();
    closeTopMenu();
    closeAddDrawer();
    closeClassesDrawer();
    if (isGroupMode()) commitPendingNewSignatures(false);

    storageClassFilter = { classNames, label };
    unloadTrayImages(storageContainer);
    unloadTrayImages(trashContainer);
    document.body.classList.remove('published-open', 'trash-open', 'backups-open', 'shares-open');
    document.body.classList.add('storage-open', 'storage-class-filter');
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);
    renderStorageClassView();
    requestAnimationFrame(() => hydrateVisibleTrayImages(storageClassView));
  }

  seeAllClassBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const classEls = selectedEls.filter(
      (el) => el.classList.contains('userclass') && classesContainer.contains(el) && el.dataset.className
    );
    if (classEls.length === 0) return;
    openStorageClassFilter(classEls);
  });

  function groupSelection() {
    if (!canGroupSelection()) return;
    const ordered = getSelectedElementsInDomOrder();
    if (ordered.length === 0) return;

    if (
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter')
    ) {
      let createdGroup = null;
      recordChange(
        () => {
          createdGroup = document.createElement('div');
          createdGroup.className = 'storage-group';
          ordered[0].before(createdGroup);
          for (const el of ordered) {
            if (el.classList.contains('storage-group')) {
              Array.from(el.querySelectorAll('img')).forEach((img) => {
                img.classList.remove('selected', 'preselected', 'droppable', 'moving');
                createdGroup.appendChild(img);
              });
              el.remove();
            } else if (el.tagName === 'IMG') {
              el.classList.remove('selected', 'preselected', 'droppable', 'moving');
              createdGroup.appendChild(el);
            }
          }
          observeTrayImages(storageContainer);
        },
        () => {
          if (createdGroup && storageContainer.contains(createdGroup)) {
            setSelected(createdGroup);
            requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
          }
        }
      );
      return;
    }

    if (!isOverlayOpen() && isGroupMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return;
      let createdGroup = null;
      recordChange(
        () => {
          const collectedPages = [];
          const mergedCustomClasses = new Set();
          const selectedPageSet = new Set();
          const selectedSigSet = new Set();
          for (const el of ordered) {
            if (isGroupedSignature(el)) {
              selectedSigSet.add(el);
              getCustomClasses(el, SIGNATURE_SYSTEM_CLASSES).forEach((c) => mergedCustomClasses.add(c));
              getRealPages(el).forEach((p) => {
                collectedPages.push(p);
                selectedPageSet.add(p);
              });
            } else if (isUngroupedPage(el)) {
              collectedPages.push(el);
              selectedPageSet.add(el);
            }
          }
          if (collectedPages.length === 0) return;

          const marker = document.createComment('group-insert');
          const firstEl = ordered[0];
          if (firstEl.classList.contains('signature')) {
            firstEl.before(marker);
          } else {
            const ownerSig = firstEl.closest('.signature.ungrouped');
            const sigPages = getRealPages(ownerSig);
            const firstIdx = sigPages.indexOf(firstEl);
            const beforePages = sigPages.slice(0, firstIdx).filter((p) => !selectedPageSet.has(p));
            const afterPages = sigPages.slice(firstIdx).filter((p) => !selectedPageSet.has(p));
            if (beforePages.length > 0) {
              layoutPages(ownerSig, beforePages);
              ownerSig.after(marker);
            } else {
              ownerSig.before(marker);
              ownerSig.remove();
            }
            if (afterPages.length > 0) {
              const tailSig = document.createElement('div');
              tailSig.className = 'signature ungrouped';
              layoutPages(tailSig, afterPages);
              marker.after(tailSig);
            }
          }

          for (const sig of selectedSigSet) {
            if (curBook.contains(sig)) sig.remove();
          }

          for (const sig of getRealSignatures(curBook)) {
            if (!isUngroupedSignature(sig)) continue;
            const remaining = getRealPages(sig).filter((p) => !selectedPageSet.has(p));
            if (remaining.length === 0) {
              sig.remove();
            } else if (remaining.length !== getRealPages(sig).length) {
              layoutPages(sig, remaining);
            }
          }

          createdGroup = document.createElement('div');
          createdGroup.className = ['signature', ...mergedCustomClasses].join(' ');
          layoutPages(createdGroup, collectedPages);
          marker.replaceWith(createdGroup);
          normalizeAdjacentUngroupedSignatures(curBook);
        },
        () => {
          if (createdGroup && booksContainer.contains(createdGroup)) {
            setCurrentGroupItem(createdGroup);
            setSelected(createdGroup);
            scrollElementCenteredVerticalInstant(createdGroup);
          }
        }
      );
    }
  }

  function ungroupSelection() {
    if (!canUngroupSelection()) return;
    const ordered = getSelectedElementsInDomOrder();
    if (ordered.length === 0) return;

    if (
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter')
    ) {
      let resulting = [];
      recordChange(
        () => {
          resulting = [];
          for (const el of ordered) {
            if (el.classList.contains('storage-group')) {
              const imgs = Array.from(el.querySelectorAll('img'));
              for (const img of imgs) {
                el.before(img);
                resulting.push(img);
              }
              el.remove();
            } else if (el.tagName === 'IMG') {
              resulting.push(el);
            }
          }
          observeTrayImages(storageContainer);
        },
        () => {
          const valid = resulting.filter((el) => storageContainer.contains(el));
          if (valid.length > 0) setSelectedMany(valid);
          else setSelected(null);
          requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
        }
      );
      return;
    }

    if (!isOverlayOpen() && isGroupMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return;
      let resultingPages = [];
      recordChange(
        () => {
          resultingPages = [];
          for (const el of ordered) {
            if (isGroupedSignature(el)) {
              el.classList.add('ungrouped');
              resultingPages.push(...getRealPages(el));
            } else if (isUngroupedPage(el)) {
              resultingPages.push(el);
            }
          }
          normalizeAdjacentUngroupedSignatures(curBook);
        },
        () => {
          const valid = resultingPages.filter((p) => booksContainer.contains(p));
          if (valid.length > 0) {
            setCurrentGroupItem(valid[0]);
            setSelectedMany(valid);
            scrollElementCenteredVerticalInstant(valid[0]);
          } else {
            setSelected(null);
          }
        }
      );
    }
  }

  groupBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    groupSelection();
  });

  ungroupBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    ungroupSelection();
  });

  storageClassView.addEventListener('dblclick', (e) => {
    const card = e.target && e.target.closest ? e.target.closest('.class-result-item') : null;
    if (!card || !storageClassView.contains(card)) return;
    e.stopPropagation();
    const srcEl = classResultSourceMap.get(card);
    if (srcEl) jumpToClassResultSource(srcEl);
  });

  function selectAllInCurrentView() {
    setWritable(null);
    if (
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open')
    ) {
      return;
    }

    if (selectedEls.length > 0) {
      const ref = selectedEls[0];

      if (storageClassView.contains(ref)) {
        const cards = Array.from(storageClassView.querySelectorAll('.class-result-item'));
        if (cards.length > 0) setSelectedMany(cards);
        return;
      }
      if (storageContainer.contains(ref)) {
        const items = getStorageTopLevelItems();
        if (items.length > 0) setSelectedMany(items);
        return;
      }
      if (trashContainer.contains(ref)) {
        const imgs = Array.from(trashContainer.querySelectorAll(':scope > img'));
        if (imgs.length > 0) setSelectedMany(imgs);
        return;
      }
      if (classesContainer.contains(ref)) {
        const clsEls = getVisibleUserClassElements();
        if (clsEls.length > 0) setSelectedMany(clsEls);
        return;
      }
      if (ref.classList.contains('book')) {
        const books = getVisibleBooks();
        if (books.length > 0) setSelectedMany(books);
        return;
      }
      if (isGroupMode() && (isGroupedSignature(ref) || isUngroupedPage(ref))) {
        const book = ref.closest('.book') || getCurrentBook();
        if (!book) return;
        const items = getGroupViewItems(book).filter((el) => !el.classList.contains('pending-new-sig'));
        if (items.length > 0) setSelectedMany(items);
        return;
      }
      if (ref.classList.contains('signature') && !ref.classList.contains('newsignature')) {
        const book = ref.closest('.book') || getCurrentBook();
        if (!book) return;
        const sigs = getRealSignatures(book).filter((s) => !s.classList.contains('pending-new-sig'));
        if (sigs.length > 0) setSelectedMany(sigs);
        return;
      }
      if (ref.classList.contains('page') && !ref.classList.contains('ghost')) {
        const book = ref.closest('.book') || getCurrentBook();
        const pages = book ? getBookPages(book) : [];
        if (pages.length > 0) setSelectedMany(pages);
        return;
      }
      if (booksContainer.contains(ref) && (ref.tagName === 'IMG' || ref.matches(INPUT_SELECTOR))) {
        const allImgs = selectedEls.every((el) => el.tagName === 'IMG');
        const allText = selectedEls.every((el) => el.matches && el.matches(INPUT_SELECTOR));
        const book = ref.closest('.book') || getCurrentBook();
        const pages = book ? getBookPages(book) : [];
        const found = pages.flatMap((p) =>
          Array.from(p.children).filter((c) => {
            if (allImgs) return c.tagName === 'IMG';
            if (allText) return c.matches && c.matches(INPUT_SELECTOR);
            return c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR));
          })
        );
        if (found.length > 0) setSelectedMany(found);
        return;
      }
    }

    if (document.body.classList.contains('storage-open')) {
      if (document.body.classList.contains('storage-class-filter')) {
        const cards = Array.from(storageClassView.querySelectorAll('.class-result-item'));
        if (cards.length > 0) setSelectedMany(cards);
      } else {
        const items = getStorageTopLevelItems();
        if (items.length > 0) setSelectedMany(items);
      }
      return;
    }
    if (document.body.classList.contains('trash-open')) {
      const imgs = Array.from(trashContainer.querySelectorAll(':scope > img'));
      if (imgs.length > 0) setSelectedMany(imgs);
      return;
    }
    if (isBookMode()) {
      const books = getVisibleBooks();
      if (books.length > 0) setSelectedMany(books);
      return;
    }
    const curBook = getCurrentBook();
    if (!curBook) return;
    if (isGroupMode()) {
      const items = getGroupViewItems(curBook).filter((el) => !el.classList.contains('pending-new-sig'));
      if (items.length > 0) setSelectedMany(items);
      return;
    }
    if (isElementsMode()) {
      const subItems = getBookSubpageItems(curBook);
      if (subItems.length > 0) {
        setSelectedMany(subItems);
      } else {
        const pages = getBookPages(curBook);
        if (pages.length > 0) setSelectedMany(pages);
      }
    }
  }

  selectBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    selectAllInCurrentView();
  });

  copyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (copyBtn.disabled) return;
    setWritable(null);
    const clip = buildClipboardDataForSelection(false);
    if (!clip) return;
    const clipId = setClipboard(clip);
    if (history[historyIndex]) history[historyIndex].clipboardId = clipId;
    scheduleSaveToDB();
  });

  cutBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (cutBtn.disabled) return;
    setWritable(null);
    if (!canDeleteSelectedElement()) return;
    const clip = buildClipboardDataForSelection(true);
    let result = null;
    recordChange(
      () => {
        if (clip) setClipboard(clip);
        result = removeSelectedElementInPlace();
      },
      () => applyPostDeleteBookSelection(result)
    );
  });

  function pasteFromToolbar(position) {
    setWritable(null);
    const clipId = currentClipboardId;
    const rawClip = clipId ? clipboardPool[clipId] || null : null;
    if (!rawClip) return;
    const resolved = resolvePasteAnchor(position);
    if (!resolved || !resolved.anchorEl) return;
    const effectivePos = resolved.forceBefore ? 'before' : position;
    const pasteClip = rawClip.isCut ? { ...rawClip, isCut: false } : rawClip;
    if (
      pasteInternalItem(resolved.anchorEl, pasteClip, clipId, {
        preserveEmptySelection: !resolved.hasExplicitSelection,
        position: effectivePos,
      }) &&
      resolved.forceBefore
    ) {
      setBeforeFirst(false);
    }
  }

  let pasteHoldTimer = null;
  let pasteHoldOpened = false;
  let pastePointerId = null;
  let suppressPasteClick = false;
  const PASTE_HOLD_MS = 350;

  pasteBtn.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  pasteBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (pasteBtn.disabled) return;
    if (e.button && e.button !== 0) return;
    pasteHoldOpened = false;
    suppressPasteClick = false;
    pastePointerId = e.pointerId;
    if (pasteHoldTimer) clearTimeout(pasteHoldTimer);
    pasteHoldTimer = setTimeout(() => {
      pasteHoldTimer = null;
      if (pasteBtn.disabled) return;
      pasteHoldOpened = true;
      pasteControl.classList.add('before-open');
    }, PASTE_HOLD_MS);
  });

  window.addEventListener('pointerup', (e) => {
    if (pastePointerId === null || e.pointerId !== pastePointerId) return;
    pastePointerId = null;
    if (pasteHoldTimer) {
      clearTimeout(pasteHoldTimer);
      pasteHoldTimer = null;
    }
    if (pasteHoldOpened) {
      pasteHoldOpened = false;
      suppressPasteClick = true;
      setTimeout(() => {
        suppressPasteClick = false;
      }, 250);
      const hitEl = document.elementFromPoint(e.clientX, e.clientY);
      if (hitEl && (hitEl === pasteBeforeBtn || pasteBeforeBtn.contains(hitEl))) {
        closePasteBeforeMenu();
        if (!pasteBeforeBtn.disabled) pasteFromToolbar('before');
      }
    }
  });

  window.addEventListener('pointercancel', (e) => {
    if (pastePointerId === null || e.pointerId !== pastePointerId) return;
    pastePointerId = null;
    if (pasteHoldTimer) {
      clearTimeout(pasteHoldTimer);
      pasteHoldTimer = null;
    }
    pasteHoldOpened = false;
  });

  pasteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (suppressPasteClick) {
      suppressPasteClick = false;
      return;
    }
    closePasteBeforeMenu();
    if (pasteBtn.disabled) return;
    pasteFromToolbar('after');
  });

  pasteBeforeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closePasteBeforeMenu();
    if (pasteBeforeBtn.disabled) return;
    pasteFromToolbar('before');
  });

  deleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (deleteBtn.disabled) return;
    setWritable(null);
    deleteSelectedElement();
  });

  trashBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    switchLocation('trash');
  });

  storageBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    switchLocation('storage');
  });

  let backupsBusy = false;

  function formatBackupTimestamp(ms) {
    if (!ms) return 'just now';
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(ms));
    } catch (_) {
      return new Date(ms).toLocaleString();
    }
  }

  function formatBackupReason(reason) {
    if (reason === 'manual') return 'manual';
    if (reason === 'pre-restore') return 'before restore';
    if (reason === 'pre-sync') return 'before sync';
    return 'auto';
  }

  function closeBackupsOverlay() {
    if (!document.body.classList.contains('backups-open')) return;
    document.body.classList.remove('backups-open');
    syncViewModeButtons();
    setCurrentSignature();
  }

  async function restoreBackupRevision(rev, triggerBtn) {
    if (!rev || !cloud || backupsBusy) return;
    backupsBusy = true;
    saveBackupNowBtn.disabled = true;
    if (triggerBtn) triggerBtn.disabled = true;

    try {
      const user = cloud.getCurrentUser();
      if (user && user.emailVerified && isLocalWorkspaceMeaningful() && typeof cloud.saveRevision === 'function') {
        await cloud
          .saveRevision({
            ...buildCurrentWorkspacePayload(),
            reason: 'pre-restore',
            force: true,
          })
          .catch(() => {});
      }

      isApplyingCloudState = true;
      try {
        if (rev.colorScheme) setColorScheme(rev.colorScheme);
        applySnapshot(
          {
            html: rev.booksHtml || '',
            classesHTML: typeof rev.classesHtml === 'string' ? rev.classesHtml : '',
            storageHTML: typeof rev.storageHtml === 'string' ? rev.storageHtml : undefined,
            trashHTML: typeof rev.trashHtml === 'string' ? rev.trashHtml : undefined,
            clipboardId: null,
            selectedBookButtonIdx: -1,
          },
          true
        );
        history = [makeSnapshot()];
        historyIndex = 0;
        saveToDB().catch(() => {});
        clearLocalCloudDirty();
      } finally {
        isApplyingCloudState = false;
      }

      if (user) syncedUid = user.uid;
      closeBackupsOverlay();
      await flushCloudSync();
    } catch (err) {
      console.error('Failed to restore backup:', err);
    } finally {
      backupsBusy = false;
      saveBackupNowBtn.disabled = false;
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async function renderBackupsList() {
    if (!cloud) return;
    const user = cloud.getCurrentUser();
    if (!user || !user.emailVerified) {
      backupsList.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'backups-empty';
      empty.textContent = 'sign in to view cloud backups.';
      backupsList.appendChild(empty);
      return;
    }

    backupsList.replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'backups-empty';
    loading.textContent = 'loading backups...';
    backupsList.appendChild(loading);

    try {
      const revisions = await cloud.listRevisions();
      backupsList.replaceChildren();
      if (!revisions || revisions.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'backups-empty';
        empty.textContent = 'no backups yet. click "save backup" or edit to create one automatically.';
        backupsList.appendChild(empty);
        return;
      }

      for (const rev of revisions) {
        const row = document.createElement('div');
        row.className = 'backup-item';

        const meta = document.createElement('div');
        meta.className = 'backup-meta';

        const timeEl = document.createElement('div');
        timeEl.className = 'backup-time';
        timeEl.textContent = formatBackupTimestamp(rev.createdAtMs);

        const summaryEl = document.createElement('div');
        summaryEl.className = 'backup-summary';
        const bLabel = rev.bookCount === 1 ? '1 book' : `${rev.bookCount} books`;
        const iLabel = rev.imageCount === 1 ? '1 image' : `${rev.imageCount} images`;
        summaryEl.textContent = `${bLabel} · ${iLabel} · ${formatBackupReason(rev.reason)}`;

        meta.append(timeEl, summaryEl);

        const actions = document.createElement('div');
        actions.className = 'backup-actions';

        const restoreBtn = createDivButton('', 'restore');
        restoreBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          restoreBackupRevision(rev, restoreBtn);
        });

        const delBtn = createDivButton('', 'delete');
        delBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (backupsBusy) return;
          delBtn.disabled = true;
          restoreBtn.disabled = true;
          try {
            await cloud.deleteRevision(rev.id);
            row.remove();
            if (backupsList.children.length === 0) {
              const empty = document.createElement('div');
              empty.className = 'backups-empty';
              empty.textContent = 'no backups yet.';
              backupsList.appendChild(empty);
            }
          } catch (err) {
            console.error('Failed to delete backup:', err);
            delBtn.disabled = false;
            restoreBtn.disabled = false;
          }
        });

        actions.append(restoreBtn, delBtn);
        row.append(meta, actions);
        backupsList.appendChild(row);
      }
    } catch (err) {
      console.error('Failed to list backups:', err);
      backupsList.replaceChildren();
      const msg = document.createElement('div');
      msg.className = 'backups-empty';
      msg.textContent = 'unable to load backups.';
      backupsList.appendChild(msg);
    }
  }

  saveBackupNowBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!cloud || backupsBusy || isOffline) return;
    const user = cloud.getCurrentUser();
    if (!user || !user.emailVerified) return;
    backupsBusy = true;
    saveBackupNowBtn.disabled = true;
    const prevLabel = saveBackupNowBtn.textContent;
    saveBackupNowBtn.textContent = 'saving...';
    try {
      await cloud.saveRevision({
        ...buildCurrentWorkspacePayload(),
        reason: 'manual',
        force: true,
      });
      await renderBackupsList();
    } catch (err) {
      console.error('Failed to save backup:', err);
    } finally {
      backupsBusy = false;
      saveBackupNowBtn.disabled = false;
      saveBackupNowBtn.textContent = prevLabel;
    }
  });

  closeBackupsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeBackupsOverlay();
  });

  backupsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closePublishPrompt();
    closeTopMenu();
    closeStorageClassFilter();
    if (isSigMode()) commitPendingNewSignatures(false);
    document.body.classList.remove('published-open', 'trash-open', 'storage-open', 'shares-open');
    const opening = !document.body.classList.contains('backups-open');
    document.body.classList.toggle('backups-open', opening);
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);
    if (opening) {
      renderBackupsList();
    } else {
      setCurrentSignature();
    }
  });

  let sharesBusy = false;
  let loadedSharesCache = [];

  function closeSharesOverlay() {
    if (!document.body.classList.contains('shares-open')) return;
    document.body.classList.remove('shares-open');
    syncViewModeButtons();
    setCurrentSignature();
  }

  function parseShareIdFromInput(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed, window.location.origin);
      const param = parsed.searchParams.get('share');
      if (param && param.trim()) return param.trim();
    } catch (_) {}
    const match = trimmed.match(/[?&]share=([a-zA-Z0-9_\-]+)/);
    if (match && match[1]) return match[1];
    if (/^[a-zA-Z0-9_\-]{12,128}$/.test(trimmed)) return trimmed;
    return null;
  }

  function countPagesInSharedHtml(bookHtml) {
    if (typeof bookHtml !== 'string' || !bookHtml) return 0;
    const matches = bookHtml.match(/<div\b[^>]*\bclass="[^"]*\bpage\b/gi);
    return matches ? matches.length : 0;
  }

  function parseSharedBookIntoParts(bookHtml) {
    if (typeof bookHtml !== 'string' || !bookHtml.trim()) return null;
    const wrapper = document.createElement('div');
    wrapper.appendChild(parseHtmlForLiveDom(bookHtml));
    const rawBook = wrapper.querySelector('.book') || wrapper.firstElementChild;
    if (!rawBook) return null;

    stripTransientClasses(rawBook);
    migrateLegacySpreadImages(rawBook);
    migrateLegacySpreadsToPages(rawBook);
    migrateLegacyPageNumbers(rawBook);

    const bookCustomClasses = getCustomClasses(rawBook, BOOK_SYSTEM_CLASSES);
    const signatures = [];

    const existingSigs = Array.from(rawBook.querySelectorAll(':scope > .signature:not(.newsignature)'));
    if (existingSigs.length > 0) {
      for (const sig of existingSigs) {
        sig.classList.remove(
          'currentsignature',
          'selected',
          'preselected',
          'droppable',
          'ungrouped',
          'pending-new-sig'
        );
        delete sig.dataset.shareId;
        delete sig.dataset.bookCover;
        const pages = getRealPages(sig);
        if (pages.length === 0) continue;
        layoutPages(sig, pages);
        signatures.push(sig);
      }
    } else {
      const pages = Array.from(rawBook.querySelectorAll(':scope > .page:not(.ghost)'));
      let currentSig = null;
      const pushNewSig = (firstPage) => {
        const sigEl = document.createElement('div');
        const extraClasses = [];
        if (firstPage && firstPage.dataset.signatureStartSpread === '1') {
          extraClasses.push('start-spread');
        }
        if (firstPage && firstPage.dataset.signatureClass) {
          extraClasses.push(
            ...firstPage.dataset.signatureClass
              .split(/\s+/)
              .map((c) => c.trim())
              .filter(Boolean)
          );
        }
        sigEl.className = ['signature', ...extraClasses].join(' ');
        signatures.push(sigEl);
        return sigEl;
      };

      const hasAnySigStart = pages.some((p) => p.dataset.signatureStart === '1');
      for (const p of pages) {
        const startsSig = p.dataset.signatureStart === '1';
        if (!currentSig || startsSig) {
          currentSig = pushNewSig(startsSig ? p : null);
          if (!startsSig && rawBook.classList.contains('start-spread') && signatures.length === 1) {
            currentSig.classList.add('start-spread');
          }
          if (!hasAnySigStart && signatures.length === 1 && bookCustomClasses.length > 0) {
            bookCustomClasses.forEach((c) => currentSig.classList.add(c));
          }
        }
        delete p.dataset.signatureStart;
        delete p.dataset.signatureStartSpread;
        delete p.dataset.signatureClass;
        currentSig.appendChild(p);
      }
      for (const sig of signatures) {
        layoutPages(sig, getRealPages(sig));
      }
    }

    for (const sig of signatures) {
      sig.querySelectorAll('img').forEach((img) => {
        img.draggable = false;
        const rawSrc = img.getAttribute('src') || '';
        const normalizedR2 = img.dataset.r2Url
          ? extractRawR2UrlFromSrc(img.dataset.r2Url) || img.dataset.r2Url
          : extractRawR2UrlFromSrc(rawSrc);
        if (normalizedR2) {
          img.dataset.r2Url = normalizedR2;
          const derivedKey = deriveR2KeyFromUrl(normalizedR2);
          if (derivedKey) img.dataset.r2Key = derivedKey;
          // Imported R2 share images use the unified local R2 blob cache instead of stale local imgIds
          delete img.dataset.imgId;
          const cached = storage.getCachedR2Url(normalizedR2, Boolean(storage.preferThumbnails));
          if (cached) img.setAttribute('src', cached);
          else img.removeAttribute('src');
        } else if (rawSrc && !rawSrc.startsWith('blob:') && img.dataset.imgId) {
          delete img.dataset.imgId;
        }
      });
      storage.hydrateImages(sig);
      sig.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
        el.contentEditable = 'false';
      });
    }

    return signatures.length > 0 ? { signatures, bookCustomClasses } : null;
  }

  function importShares(shareItems, mode = 'group') {
    const validShares = (shareItems || []).filter((s) => s && typeof s.bookHtml === 'string' && s.bookHtml.trim());
    if (validShares.length === 0) return false;

    const prepared = [];
    for (const share of validShares) {
      const parts = parseSharedBookIntoParts(share.bookHtml);
      if (parts && parts.signatures.length > 0) {
        prepared.push({ share, parts });
      }
    }
    if (prepared.length === 0) return false;

    const importedBooks = [];
    const importedSigs = [];
    let targetBook = null;

    recordChange(
      () => {
        for (const { share } of prepared) {
          if (share.classesCss) mergeClassesFromCss(share.classesCss);
        }

        if (mode === 'book') {
          for (const { parts } of prepared) {
            const newBook = document.createElement('div');
            newBook.className = ['book', ...parts.bookCustomClasses].join(' ');
            if (isPublishedView()) newBook.classList.add('published');
            for (const sig of parts.signatures) {
              newBook.appendChild(sig);
              importedSigs.push(sig);
            }
            newBook.appendChild(createSignature(true));
            booksContainer.appendChild(newBook);
            importedBooks.push(newBook);
          }
        } else {
          targetBook = getCurrentBook() || getVisibleBooks()[0] || null;
          if (!targetBook) {
            targetBook = createBook(false);
            if (isPublishedView()) targetBook.classList.add('published');
            booksContainer.appendChild(targetBook);
          }
          const existingRealSigs = getRealSignatures(targetBook);
          const trailing = targetBook.querySelector(':scope > .signature.newsignature');
          const allPristineEmpty =
            existingRealSigs.length === 1 &&
            isPristineNewSignature(existingRealSigs[0]) &&
            getRealPages(existingRealSigs[0]).every((p) => isContentEmpty(p));

          for (const { parts } of prepared) {
            for (const sig of parts.signatures) {
              if (trailing) trailing.before(sig);
              else targetBook.appendChild(sig);
              importedSigs.push(sig);
            }
          }
          if (allPristineEmpty && importedSigs.length > 0) {
            existingRealSigs[0].remove();
          }
          ensureTrailingSignature(targetBook);
        }
      },
      () => {
        closeSharesOverlay();
        if (mode === 'book' && importedBooks.length > 0 && booksContainer.contains(importedBooks[0])) {
          setViewMode('book', { targetBook: importedBooks[0] });
        } else if (importedSigs.length > 0 && booksContainer.contains(importedSigs[0])) {
          const ownerBook = importedSigs[0].closest('.book');
          setViewMode('group', { targetBook: ownerBook || targetBook, targetSig: importedSigs[0] });
        }
        for (const sig of importedSigs) {
          if (booksContainer.contains(sig)) storage.hydrateImages(sig);
        }
      }
    );
    saveToDB().catch(() => {});
    scheduleCloudSync(true);
    return true;
  }

  async function importShareFromUrlInput(mode = 'group') {
    if (!cloud || sharesBusy) return;
    const shareId = parseShareIdFromInput(sharesUrlInput.value);
    if (!shareId) {
      sharesStatus.textContent = 'enter a valid share link or id.';
      sharesUrlInput.focus();
      return;
    }
    sharesBusy = true;
    importUrlAsGroupBtn.disabled = true;
    importUrlAsBookBtn.disabled = true;
    sharesStatus.textContent = 'loading share...';
    try {
      const data = await cloud.loadShare(shareId);
      if (!data || !data.bookHtml) {
        sharesStatus.textContent = 'share link not found.';
        return;
      }
      const ok = importShares([{ id: shareId, ...data }], mode);
      if (ok) {
        sharesUrlInput.value = '';
        sharesStatus.textContent = '';
      } else {
        sharesStatus.textContent = 'nothing to import from that share.';
      }
    } catch (err) {
      console.error('Failed to import share URL:', err);
      sharesStatus.textContent = 'unable to load share link.';
    } finally {
      sharesBusy = false;
      importUrlAsGroupBtn.disabled = false;
      importUrlAsBookBtn.disabled = false;
    }
  }

  async function renderSharesList() {
    if (!cloud) return;
    sharesStatus.textContent = '';
    loadedSharesCache = [];
    importAllSharesGroupsBtn.disabled = true;
    importAllSharesBooksBtn.disabled = true;

    const user = cloud.getCurrentUser();
    if (!user || !user.emailVerified) {
      sharesList.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'shares-empty';
      empty.textContent = 'sign in to list your saved share links, or paste any share url above.';
      sharesList.appendChild(empty);
      return;
    }

    sharesList.replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'shares-empty';
    loading.textContent = 'loading share links...';
    sharesList.appendChild(loading);

    try {
      const shares = typeof cloud.listShares === 'function' ? await cloud.listShares(100) : [];
      loadedSharesCache = shares || [];
      sharesList.replaceChildren();

      if (loadedSharesCache.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'shares-empty';
        empty.textContent = 'no saved share links found. paste a share url above to import one.';
        sharesList.appendChild(empty);
        return;
      }

      importAllSharesGroupsBtn.disabled = false;
      importAllSharesBooksBtn.disabled = false;

      for (const share of loadedSharesCache) {
        const row = document.createElement('div');
        row.className = 'share-item';

        const meta = document.createElement('div');
        meta.className = 'share-meta';

        const titleEl = document.createElement('div');
        titleEl.className = 'share-title';
        titleEl.textContent = share.title || 'Untitled';

        const pageCount = countPagesInSharedHtml(share.bookHtml);
        const pLabel = pageCount === 1 ? '1 page' : `${pageCount} pages`;
        const summaryEl = document.createElement('div');
        summaryEl.className = 'share-summary';
        const ts = share.updatedAtMs ? formatBackupTimestamp(share.updatedAtMs) : '';
        summaryEl.textContent = [pLabel, ts, share.id.slice(0, 8)].filter(Boolean).join(' · ');

        meta.append(titleEl, summaryEl);

        const actions = document.createElement('div');
        actions.className = 'share-actions';

        const asGroupBtn = createDivButton('', 'as group');
        asGroupBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (sharesBusy) return;
          importShares([share], 'group');
        });

        const asBookBtn = createDivButton('', 'as book');
        asBookBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (sharesBusy) return;
          importShares([share], 'book');
        });

        const copyLinkBtn = createDivButton('', 'copy link');
        copyLinkBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const url = `${window.location.origin}${window.location.pathname}?share=${share.id}`;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(url);
            }
            copyLinkBtn.textContent = 'copied';
            setTimeout(() => {
              if (copyLinkBtn.isConnected) copyLinkBtn.textContent = 'copy link';
            }, 1400);
          } catch (_) {}
        });

        actions.append(asGroupBtn, asBookBtn, copyLinkBtn);
        row.append(meta, actions);
        sharesList.appendChild(row);
      }
    } catch (err) {
      console.error('Failed to list shares:', err);
      sharesList.replaceChildren();
      const msg = document.createElement('div');
      msg.className = 'shares-empty';
      msg.textContent = 'unable to list share links. you can still paste a share url above.';
      sharesList.appendChild(msg);
    }
  }

  importAllSharesGroupsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (sharesBusy || importAllSharesGroupsBtn.disabled || loadedSharesCache.length === 0) return;
    importShares(loadedSharesCache, 'group');
  });

  importAllSharesBooksBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (sharesBusy || importAllSharesBooksBtn.disabled || loadedSharesCache.length === 0) return;
    importShares(loadedSharesCache, 'book');
  });

  closeSharesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeSharesOverlay();
  });

  importUrlAsGroupBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    importShareFromUrlInput('group');
  });

  importUrlAsBookBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    importShareFromUrlInput('book');
  });

  sharesUrlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    importShareFromUrlInput('group');
  });

  sharesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closePublishPrompt();
    closeTopMenu();
    closeStorageClassFilter();
    if (isSigMode()) commitPendingNewSignatures(false);
    document.body.classList.remove('published-open', 'trash-open', 'storage-open', 'backups-open');
    const opening = !document.body.classList.contains('shares-open');
    document.body.classList.toggle('shares-open', opening);
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);
    if (opening) {
      renderSharesList();
    } else {
      setCurrentSignature();
    }
  });

  addDrawer.addEventListener('mouseenter', () => {
    openAddDrawer(false);
  });

  addDrawer.addEventListener('mouseleave', () => {
    closeAddDrawer();
  });

  addToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    openAddDrawer(true);
  });

  addDrawer.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !addDrawer.contains(e.relatedTarget)) {
      addDrawer.classList.remove('open');
    }
  });

  classesDrawer.addEventListener('mouseenter', () => {
    openClassesDrawer(false);
  });

  classesDrawer.addEventListener('mouseleave', () => {
    if (!getActiveEditableClass()) {
      closeClassesDrawer();
    }
  });

  classesToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    openClassesDrawer(true);
  });

  classesDrawer.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !classesDrawer.contains(e.relatedTarget)) {
      classesDrawer.classList.remove('open');
    }
  });

  function isSpreadImg(el) {
    return Boolean(
      el &&
        el.tagName === 'IMG' &&
        (el.classList.contains('spread-left') || el.classList.contains('spread-right'))
    );
  }

  function getSpreadImgInPage(pageEl) {
    if (!pageEl) return null;
    return pageEl.querySelector(':scope > img.spread-left, :scope > img.spread-right');
  }

  function convertSelectedPagesToSpreads() {
    if (!arePagesInView()) {
      return;
    }

    const orderedSelection = getSelectedElementsInDomOrder().filter((el) =>
      booksContainer.contains(el)
    );
    if (orderedSelection.length === 0) return;

    // Detect if the selection represents existing spread image(s) to un-spread back to 1 page
    const unspreadPages = [];
    const unspreadPageSet = new Set();
    const addUnspreadPage = (page) => {
      if (page && !page.classList.contains('ghost') && !unspreadPageSet.has(page)) {
        unspreadPageSet.add(page);
        unspreadPages.push(page);
      }
    };

    let allTargetsAreExistingSpreads = true;
    for (const el of orderedSelection) {
      if (el.classList.contains('page') && !el.classList.contains('ghost')) {
        if (getSpreadImgInPage(el)) {
          addUnspreadPage(el);
        } else {
          allTargetsAreExistingSpreads = false;
        }
      } else if (
        isSpreadImg(el) &&
        el.parentElement &&
        el.parentElement.classList.contains('page') &&
        !el.parentElement.classList.contains('ghost')
      ) {
        addUnspreadPage(el.parentElement);
      } else {
        allTargetsAreExistingSpreads = false;
      }
    }

    if (allTargetsAreExistingSpreads && unspreadPages.length > 0) {
      const bySig = new Map();
      for (const page of unspreadPages) {
        const sigEl = page.closest('.signature');
        if (!sigEl) continue;
        if (!bySig.has(sigEl)) bySig.set(sigEl, []);
        bySig.get(sigEl).push(page);
      }
      if (bySig.size === 0) return;

      recordChange(() => {
        const resultPages = [];
        const removedImgs = [];

        for (const [sigEl, sigPages] of bySig.entries()) {
          const realPages = getRealPages(sigEl);
          const processed = new Set();

          for (const page of sigPages) {
            if (processed.has(page)) continue;
            const idx = realPages.indexOf(page);
            if (idx === -1) continue;

            const leftImg = page.querySelector(':scope > img.spread-left');
            const rightImg = page.querySelector(':scope > img.spread-right');

            if (leftImg) {
              leftImg.classList.remove('spread-left');
              processed.add(page);
              const nextPage = realPages[idx + 1] || null;
              const nextRightImg = nextPage
                ? nextPage.querySelector(':scope > img.spread-right')
                : null;
              if (nextRightImg && imagesMatch(leftImg, nextRightImg)) {
                nextRightImg.remove();
                processed.add(nextPage);
                if (isContentEmpty(nextPage)) {
                  const nextIdx = realPages.indexOf(nextPage);
                  if (nextIdx !== -1) realPages.splice(nextIdx, 1);
                  if (idx === 0 && sigEl.classList.contains('start-spread')) {
                    sigEl.classList.remove('start-spread');
                  }
                }
              }
              resultPages.push(page);
            } else if (rightImg) {
              const prevPage = idx > 0 ? realPages[idx - 1] : null;
              const prevLeftImg = prevPage
                ? prevPage.querySelector(':scope > img.spread-left')
                : null;
              if (prevLeftImg && imagesMatch(prevLeftImg, rightImg)) {
                prevLeftImg.classList.remove('spread-left');
                rightImg.remove();
                processed.add(prevPage);
                processed.add(page);
                if (isContentEmpty(page)) {
                  const curIdx = realPages.indexOf(page);
                  if (curIdx !== -1) realPages.splice(curIdx, 1);
                  if (idx === 1 && sigEl.classList.contains('start-spread')) {
                    sigEl.classList.remove('start-spread');
                  }
                }
                resultPages.push(prevPage);
              } else {
                rightImg.classList.remove('spread-right');
                processed.add(page);
                resultPages.push(page);
              }
            }
          }

          layoutPages(sigEl, realPages);
        }

        if (removedImgs.length > 0) ensureImgsInStorage(removedImgs);
        const liveResultPages = resultPages.filter((p) => booksContainer.contains(p));
        if (liveResultPages.length > 0) {
          setSelectedMany(liveResultPages);
        }
      });
      return;
    }

    // Otherwise convert selected page(s) / image(s) into 2-page CSS-cropped spreads
    const selectedPages = [];
    const selectedPageSet = new Set();
    const selectedImgsByPage = new Map();

    for (const el of orderedSelection) {
      if (el.classList.contains('page') && !el.classList.contains('ghost')) {
        if (!selectedPageSet.has(el)) {
          selectedPageSet.add(el);
          selectedPages.push(el);
        }
      } else if (
        el.tagName === 'IMG' &&
        el.parentElement &&
        el.parentElement.classList.contains('page') &&
        !el.parentElement.classList.contains('ghost')
      ) {
        const page = el.parentElement;
        if (!selectedPageSet.has(page)) {
          selectedPageSet.add(page);
          selectedPages.push(page);
        }
        if (!selectedImgsByPage.has(page)) selectedImgsByPage.set(page, el);
      }
    }
    if (selectedPages.length === 0) return;

    const pagesBySig = new Map();
    for (const page of selectedPages) {
      const sigEl = page.closest('.signature');
      if (!sigEl) continue;
      if (!pagesBySig.has(sigEl)) pagesBySig.set(sigEl, []);
      pagesBySig.get(sigEl).push(page);
    }
    if (pagesBySig.size === 0) return;

    recordChange(() => {
      const createdSpreadPages = [];

      for (const [sigEl, sigPages] of pagesBySig.entries()) {
        const ownerBook = sigEl.closest('.book');
        if (ownerBook) syncBookPageLayout(ownerBook);
        let realPages = getRealPages(sigEl);

        for (const page of sigPages) {
          const idx = realPages.indexOf(page);
          if (idx === -1) continue;

          const targetImg =
            selectedImgsByPage.get(page) || page.querySelector(':scope > img') || null;
          const rightPage = createPage();
          const isOnRightCol = page.dataset.bookCol === '2';

          if (isOnRightCol && idx === 0) {
            sigEl.classList.add('start-spread');
            realPages.splice(idx + 1, 0, rightPage);
          } else if (isOnRightCol) {
            realPages.splice(idx, 0, createPage());
            realPages.splice(idx + 2, 0, rightPage);
          } else {
            realPages.splice(idx + 1, 0, rightPage);
          }

          if (targetImg) {
            targetImg.classList.remove('spread-left', 'spread-right');
            targetImg.classList.add('spread-left');
            targetImg.draggable = false;
            page.prepend(targetImg);
            const rightImg = cloneSpreadImageHalf(targetImg, 'spread-right');
            rightPage.prepend(rightImg);
            storage.hydrateImage(rightImg, false);
          }

          createdSpreadPages.push(page, rightPage);
          layoutPages(sigEl, realPages);
          if (ownerBook) syncBookPageLayout(ownerBook);
          realPages = getRealPages(sigEl);
        }
      }

      if (createdSpreadPages.length > 0) {
        setSelectedMany(createdSpreadPages);
      }
    });
  }

  function resolveAddInsertTarget() {
    let insertTarget = null;
    let pos = 'after';
    let beforeNode = null;

    if (document.body.classList.contains('storage-open')) {
      return { insertTarget: storageContainer, pos: 'after', beforeNode: null };
    }

    const ordered = getSelectedElementsInDomOrder().filter((el) => booksContainer.contains(el));

    if (isBookMode()) {
      const selBook = ordered.find((el) => el.classList.contains('book')) || getCurrentBook();
      return { insertTarget: selBook || null, pos: 'after', beforeNode: null };
    }

    if (isGroupMode()) {
      const selItem =
        ordered.find((el) => isGroupedSignature(el) || isUngroupedPage(el)) || getCurrentGroupItem();
      return { insertTarget: selItem || null, pos: 'after', beforeNode: null };
    }

    if (ordered.length === 1) {
      const sel = ordered[0];
      if (sel.classList.contains('page') && !sel.classList.contains('ghost')) {
        insertTarget = sel;
        beforeNode = selectedInsertBefore;
      } else if (sel.tagName === 'IMG' || sel.matches(INPUT_SELECTOR)) {
        insertTarget = sel;
        pos = selectedHalf;
      }
    } else if (ordered.length > 1) {
      const firstPage =
        ordered.find((el) => el.classList.contains('page') && !el.classList.contains('ghost')) ||
        (ordered[0].closest && ordered[0].closest('.page:not(.ghost)'));
      if (firstPage) insertTarget = firstPage;
    }

    if (!insertTarget) {
      const curPage = getCurrentPage();
      if (curPage && booksContainer.contains(curPage)) {
        insertTarget = curPage;
      } else {
        const viewPages = getCurrentEditableSpreadPagesInView();
        insertTarget = viewPages[0] || null;
      }
    }
    return { insertTarget, pos, beforeNode };
  }

  addTextBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (addTextBtn.classList.contains('disabled') || !arePagesInView()) return;
    closeAddDrawer();

    const { insertTarget, pos, beforeNode } = resolveAddInsertTarget();
    if (!insertTarget) return;

    const targetPage =
      insertTarget.classList.contains('page') && !insertTarget.classList.contains('ghost')
        ? insertTarget
        : insertTarget.closest && insertTarget.closest('.page:not(.ghost)');

    let createdInput = null;
    recordChange(() => {
      const input = createInputDiv();
      placeContentAtTarget(insertTarget, input, pos, beforeNode);
      setSelected(null);
      createdInput = input;
    });
    if (!isElementsMode() && targetPage) {
      setViewMode('elements', {
        targetBook: getCurrentBook(),
        targetPage,
        targetSubpage: createdInput,
      });
    }
    if (createdInput) {
      setCurrentSubpage(createdInput);
      setWritable(createdInput, 'end');
    }
  });

  let pendingImageInsert = null;

  function canAddImageInCurrentView() {
    return (
      !document.body.classList.contains('trash-open') &&
      !document.body.classList.contains('backups-open') &&
      !document.body.classList.contains('shares-open')
    );
  }

  addImageBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeAddDrawer();
    if (!canAddImageInCurrentView()) return;
    pendingImageInsert = resolveAddInsertTarget();
    imageFileInput.value = '';
    imageFileInput.click();
  });

  imageFileInput.addEventListener('change', async () => {
    const files = Array.from(imageFileInput.files || []).filter((f) => isImageFile(f));
    imageFileInput.value = '';
    const captured = pendingImageInsert;
    pendingImageInsert = null;
    if (files.length === 0 || !canAddImageInCurrentView()) return;

    let { insertTarget, pos, beforeNode } = captured || resolveAddInsertTarget();
    const validTarget =
      insertTarget &&
      (insertTarget === storageContainer || booksContainer.contains(insertTarget));
    if (!validTarget) {
      ({ insertTarget, pos, beforeNode } = resolveAddInsertTarget());
    }
    if (!insertTarget) return;

    const entries = [];
    for (const file of files) {
      const saved = await storage.saveBlob(file);
      entries.push({
        kind: 'img',
        imgId: saved.imgId,
        url: saved.url,
        r2Url: saved.r2Url || null,
        r2Key: saved.r2Key || null,
        filename: saved.filename || file.name || '',
      });
    }
    if (
      entries.length > 0 &&
      (insertTarget === storageContainer || booksContainer.contains(insertTarget))
    ) {
      insertDroppedEntriesAtTarget(insertTarget, entries, pos, beforeNode);
    }
  });

  spreadBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (spreadBtn.classList.contains('disabled')) {
      syncSpreadToggleUI();
      return;
    }
    setWritable(null);
    convertSelectedPagesToSpreads();
    syncSpreadToggleUI();
  });

  pageNumbersBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const targets = getSelectedPageNumberTargets();
    if (targets.length === 0) {
      syncPageNumbersToggleUI();
      return;
    }
    const anyShown = targets.some((p) => !p.classList.contains('no-page-number'));
    const show = !anyShown;
    recordChange(() => {
      for (const page of targets) {
        page.classList.toggle('no-page-number', !show);
        delete page.dataset.noPageNumber;
        delete page.dataset.pageNumber;
      }
    });
  });

  let emptyTrashBusy = false;
  emptyTrashBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (emptyTrashBusy) return;
    const trashedImgs = Array.from(trashContainer.querySelectorAll(':scope > img'));
    if (trashedImgs.length === 0) return;

    emptyTrashBusy = true;
    emptyTrashBtn.disabled = true;
    emptyTrashBtn.textContent = '...';

    try {
      const activeR2Keys = new Set();
      booksContainer.querySelectorAll('img[data-r2-key]').forEach((img) => {
        if (img.dataset.r2Key) activeR2Keys.add(img.dataset.r2Key);
      });
      storageContainer.querySelectorAll('img[data-r2-key]').forEach((img) => {
        if (img.dataset.r2Key) activeR2Keys.add(img.dataset.r2Key);
      });

      const keysToDelete = new Set();
      for (const img of trashedImgs) {
        const key = img.dataset.r2Key;
        if (key && !activeR2Keys.has(key)) keysToDelete.add(key);
      }

      for (const key of keysToDelete) {
        await storage.deleteFromR2(key);
      }

      recordChange(() => {
        if (selectedEls.some((el) => trashContainer.contains(el))) setSelected(null);
        trashContainer.replaceChildren(emptyTrashBtn);
      });
      storage.gcOrphanedImages(document.body, history, clipboardPool, saveToDB);
      refreshR2Usage();
    } finally {
      emptyTrashBtn.textContent = 'empty trash';
      emptyTrashBtn.disabled = false;
      emptyTrashBusy = false;
    }
  });

  let importR2Busy = false;
  let r2ImportedUid = null;

  async function importR2ImagesIntoStorage({ silent = true } = {}) {
    if (isSharePreview || importR2Busy) return 0;
    if (isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0;
    const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
    if (!user || !user.emailVerified) return 0;

    importR2Busy = true;

    try {
      const result = await storage.listR2Images();
      const r2Images = result && Array.isArray(result.images) ? result.images : [];
      r2ImportedUid = user.uid;

      const storageIdx = buildImgLookupIndex(storageContainer);
      const trashIdx = buildImgLookupIndex(trashContainer);

      const toAdd = [];
      for (const item of r2Images) {
        const probe = { dataset: { r2Url: item.url, r2Key: item.key } };
        const existingStorage = storageIdx.find(probe);
        if (existingStorage) {
          if (!existingStorage.dataset.r2Key && item.key) {
            existingStorage.dataset.r2Key = item.key;
            storageIdx.add(existingStorage);
          }
          if (!existingStorage.dataset.filename && item.filename) {
            existingStorage.dataset.filename = item.filename;
          }
          continue;
        }
        if (trashIdx.find(probe)) {
          continue;
        }
        toAdd.push(item);
      }

      const appendNewImages = () => {
        const frag = document.createDocumentFragment();
        for (const item of toAdd) {
          const img = createImgElement(
            {
              r2Url: item.url,
              r2Key: item.key,
              src: item.url,
              filename: item.filename || '',
            },
            true
          );
          img.draggable = false;
          frag.appendChild(img);
        }
        storageContainer.appendChild(frag);

        if (
          document.body.classList.contains('storage-open') &&
          !document.body.classList.contains('storage-class-filter')
        ) {
          requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
        }
      };

      if (toAdd.length > 0) {
        if (silent) {
          appendNewImages();
          history[historyIndex] = makeSnapshot();
          saveToDB().catch(() => {});
          scheduleCloudSync(true);
        } else {
          recordChange(appendNewImages);
        }
      }

      return toAdd.length;
    } catch (_) {
      return 0;
    } finally {
      importR2Busy = false;
    }
  }

  document.addEventListener('mousedown', (e) => {
    if (
      topLevel.classList.contains('menu-open') &&
      e.target &&
      !topLevel.contains(e.target)
    ) {
      closeTopMenu();
    }
    if (
      locationSwitcher.classList.contains('open') &&
      e.target &&
      !locationSwitcher.contains(e.target)
    ) {
      locationSwitcher.classList.remove('open');
    }
    if (
      pasteControl.classList.contains('before-open') &&
      e.target &&
      !pasteControl.contains(e.target)
    ) {
      closePasteBeforeMenu();
    }
    if (
      addDrawer.classList.contains('open') &&
      e.target &&
      !addDrawer.contains(e.target)
    ) {
      closeAddDrawer();
    }
    if (
      classesDrawer.classList.contains('open') &&
      e.target &&
      !classesDrawer.contains(e.target)
    ) {
      closeClassesDrawer();
    }
    if (e.button !== 0 || isTextInsertionMode()) return;

    const el = getTargetAtPoint(e.clientX, e.clientY, {
      hasModifier: false,
      allowCycle: false,
      preferSelected: true,
    });
    if (!el) return;

    if (isEffectiveShift(e) || isEffectiveMod(e)) {
      e.preventDefault();
      return;
    }

    if (el.classList.contains('book') && isBookMode()) {
      pendingDragEl = el;
      dragHandleEl = el;
      el.draggable = true;
      return;
    }

    if (
      isGroupedSignature(el) &&
      !el.classList.contains('pending-new-sig') &&
      isGroupMode()
    ) {
      pendingDragEl = el;
      dragHandleEl = el;
      el.draggable = true;
      return;
    }

    if (el.classList.contains('page') && !el.classList.contains('ghost')) {
      pendingDragEl = el;
      dragHandleEl =
        e.target instanceof Node && el.contains(e.target)
          ? el
          : e.target instanceof HTMLElement
            ? e.target
            : booksContainer;
      dragHandleEl.draggable = true;
    } else if (
      (el.classList.contains('userclass') && el !== writableEl) ||
      (el.classList.contains('storage-group') && storageContainer.contains(el)) ||
      (el.tagName === 'IMG' && (storageContainer.contains(el) || trashContainer.contains(el)))
    ) {
      pendingDragEl = el;
      dragHandleEl = el;
      el.draggable = true;
    } else if (
      (el.tagName === 'IMG' || (el.matches(INPUT_SELECTOR) && el !== writableEl)) &&
      booksContainer.contains(el)
    ) {
      const parentPage = el.parentElement;
      const isSolePageImg =
        el.tagName === 'IMG' &&
        parentPage &&
        parentPage.classList.contains('page') &&
        !parentPage.classList.contains('ghost') &&
        parentPage.children.length === 1;
      const isMixedMultiSelection =
        isSolePageImg &&
        selectedEls.length > 1 &&
        selectedEls.includes(el) &&
        !selectedEls.every(
          (node) =>
            node.tagName === 'IMG' &&
            node.parentElement &&
            node.parentElement.classList.contains('page') &&
            !node.parentElement.classList.contains('ghost') &&
            node.parentElement.children.length === 1
        );

      if (isSolePageImg && !isMixedMultiSelection) {
        pendingDragEl = parentPage;
        dragHandleEl = el;
        el.draggable = true;
      } else {
        pendingDragEl = el;
        dragHandleEl = el;
        el.draggable = true;
      }
    }
  });

  document.addEventListener('mouseup', () => {
    if (!draggedEl) clearDragState();
  });

  document.addEventListener('mousemove', (e) => {
    const el = getTargetAtPoint(e.clientX, e.clientY, {
      hasModifier: isEffectiveShift(e) || isEffectiveMod(e),
      allowCycle: true,
    });
    setPreselected(el);
  });

  document.addEventListener('click', (e) => {
    const targetNode = e.target;
    if (
      publishForm.classList.contains('open') &&
      targetNode &&
      !publishForm.contains(targetNode) &&
      targetNode !== publishBtn
    ) {
      closePublishPrompt();
    }
    const clickedInput = targetNode && targetNode.closest ? targetNode.closest(INPUT_SELECTOR) : null;
    if (clickedInput && booksContainer.contains(clickedInput) && writableEl === clickedInput) {
      return;
    }

    const clickedClassItem =
      targetNode && targetNode.closest ? targetNode.closest(CLASS_ITEM_SELECTOR) : null;
    if (!isOverlayOpen() && clickedClassItem && classesContainer.contains(clickedClassItem)) {
      if (writableEl === clickedClassItem) return;

      if (clickedClassItem.classList.contains('newclass')) {
        if (getSelectedClassTargets().length === 0) {
          setSelected(null);
        }
        setWritable(clickedClassItem, 'end');
        return;
      }

      const hasModifier = isEffectiveShift(e) || isEffectiveMod(e);
      const classTargets = getSelectedClassTargets();
      if (!hasModifier && classTargets.length > 0) {
        const className = clickedClassItem.dataset.className;
        if (className) {
          setWritable(null);
          const sameCycle =
            classClickCycle.el === clickedClassItem &&
            sameElementList(classClickCycle.targets, classTargets);

          if (sameCycle && classClickCycle.nextAction === 'add-and-edit') {
            recordChange(() => {
              classTargets.forEach((t) => t.classList.add(className));
            });
            resetClassClickCycle();
            setWritable(clickedClassItem, 'end');
            return;
          }

          const allHave = classTargets.every((t) => t.classList.contains(className));
          recordChange(() => {
            classTargets.forEach((t) => {
              if (allHave) t.classList.remove(className);
              else t.classList.add(className);
            });
          });
          classClickCycle = {
            el: clickedClassItem,
            targets: classTargets.slice(),
            nextAction: allHave ? 'add-and-edit' : 'remove',
          };
          return;
        }
      }

      if (!hasModifier && selectedEls.length === 1 && selectedEls[0] === clickedClassItem) {
        clickedClassItem.classList.remove('selected');
        selectedEls = [];
        selectionAnchor = null;
        selectionFocus = null;
        selectedEl = null;
        selectedInsertBefore = null;
        syncSelectionActionsUI();
        setWritable(clickedClassItem, 'end');
        return;
      }

      setWritable(null);
      handleItemClickSelection(clickedClassItem, e);
      return;
    }

    if (
      targetNode &&
      (locationSwitcher.contains(targetNode) ||
        topLevel.contains(targetNode) ||
        toolsContainer.contains(targetNode) ||
        backupsContainer.contains(targetNode) ||
        sharesContainer.contains(targetNode))
    ) {
      return;
    }

    const hasClickModifier = isEffectiveShift(e) || isEffectiveMod(e);
    const target = getTargetAtPoint(e.clientX, e.clientY, {
      hasModifier: hasClickModifier,
      allowCycle: true,
    });
    if (!target) {
      setBeforeFirst(false);
      if (isSigMode() && getPendingNewSignatures().length > 0) {
        commitPendingNewSignatures(false);
      }
      if (isSubpageMode()) {
        const curBook = getCurrentBook();
        const emptyHitPage = curBook ? getPageAtPoint(curBook, e.clientX, e.clientY) : null;
        if (emptyHitPage) {
          setCurrentPage(emptyHitPage);
          setCurrentSpread([]);
          setCurrentSubpage(null);
        }
      }
      setSelected(null);
      setWritable(null);
      syncSelectionActionsUI();
      return;
    }

    if (target.classList.contains('book') && isBookMode()) {
      setWritable(null);
      if (!hasClickModifier) {
        setCurrentBook(target);
      }
      handleItemClickSelection(target, e, 'after', null);
      return;
    }

    if (isGroupMode() && (isGroupedSignature(target) || isUngroupedPage(target))) {
      if (!target.classList.contains('pending-new-sig') && getPendingNewSignatures().length > 0) {
        commitPendingNewSignatures(false);
      }
      setWritable(null);
      if (!hasClickModifier) {
        setCurrentGroupItem(target);
      }
      handleItemClickSelection(target, e, 'after', null);
      return;
    }

    const targetSig = target.closest && target.closest('.signature:not(.newsignature)');
    if (targetSig && booksContainer.contains(targetSig) && targetSig !== getCurrentSignature()) {
      setCurrentSignature(targetSig);
    }

    if (target.matches(INPUT_SELECTOR)) {
      const hasModifier = isEffectiveShift(e) || isEffectiveMod(e);
      if (!hasModifier && selectedEls.length === 1 && selectedEls[0] === target) {
        writableEl = target;
        writableEl.classList.add('writeable');
        target.classList.remove('selected');
        selectedEls = [];
        selectionAnchor = null;
        selectionFocus = null;
        selectedEl = null;
        selectedInsertBefore = null;
        return;
      }

      setWritable(null);
      handleItemClickSelection(target, e, getHalfAtPoint(target, e.clientX, e.clientY, false), null);
      return;
    }

    setWritable(null);

    if (target.classList.contains('page')) {
      handleItemClickSelection(target, e, 'after', getPageInsertionRef(target, e.clientX, e.clientY));
    } else {
      handleItemClickSelection(target, e, getHalfAtPoint(target, e.clientX, e.clientY, false), null);
    }
  });

  booksContainer.addEventListener('dblclick', (e) => {
    if (isBookMode()) {
      const hitTarget = getTargetAtPoint(e.clientX, e.clientY, { hasModifier: false, allowCycle: false });
      const bookEl =
        (hitTarget && hitTarget.classList.contains('book') ? hitTarget : null) ||
        (e.target && e.target.closest && e.target.closest('.book'));
      if (bookEl && bookEl.classList.contains('book') && booksContainer.contains(bookEl)) {
        e.preventDefault();
        setViewMode('group', { targetBook: bookEl });
      }
      return;
    }

    if (isGroupMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return;
      const hitTarget = getTargetAtPoint(e.clientX, e.clientY, { hasModifier: false, allowCycle: false });
      const hit = getSignatureAndPageAtPoint(curBook, e.clientX, e.clientY);
      let targetSig = null;
      let targetPage = null;

      if (hitTarget && isUngroupedPage(hitTarget) && curBook.contains(hitTarget)) {
        targetPage = hitTarget;
        targetSig = hitTarget.closest('.signature:not(.newsignature)');
      } else if (hitTarget && isGroupedSignature(hitTarget) && curBook.contains(hitTarget)) {
        targetSig = hitTarget;
        targetPage =
          hit && hit.pageEl && targetSig.contains(hit.pageEl)
            ? hit.pageEl
            : getRealPages(targetSig)[0] || null;
      } else if (hit && hit.sigEl && curBook.contains(hit.sigEl)) {
        targetSig = hit.sigEl;
        targetPage = hit.pageEl || getRealPages(targetSig)[0] || null;
      } else {
        const curItem = getCurrentGroupItem(curBook);
        if (curItem && isUngroupedPage(curItem)) {
          targetPage = curItem;
          targetSig = curItem.closest('.signature:not(.newsignature)');
        } else if (curItem && isGroupedSignature(curItem)) {
          targetSig = curItem;
          targetPage = getRealPages(targetSig)[0] || null;
        }
      }

      if (targetSig && curBook.contains(targetSig)) {
        e.preventDefault();
        if (targetSig.classList.contains('pending-new-sig')) {
          commitPendingNewSignatures(false);
        }
        setViewMode('elements', { targetBook: curBook, targetSig, targetPage });
      }
      return;
    }

    const targetNode = e.target;
    const clickedInput =
      targetNode && targetNode.closest ? targetNode.closest(INPUT_SELECTOR) : null;
    if (clickedInput && booksContainer.contains(clickedInput) && writableEl !== clickedInput) {
      setSelected(null);
      setCurrentSubpage(clickedInput);
      setWritable(clickedInput, 'end');
      return;
    }
  });

  classesContainer.addEventListener('focusin', (e) => {
    const classEl = e.target && e.target.closest ? e.target.closest('.userclass') : null;
    if (!classEl || !classesContainer.contains(classEl) || !classEl.isContentEditable) return;
    if (writableEl === classEl) return;
    if (selectedEls.length === 1 && selectedEls[0] === classEl) {
      classEl.classList.remove('selected');
      selectedEls = [];
      selectionAnchor = null;
      selectionFocus = null;
      selectedEl = null;
      selectedInsertBefore = null;
      syncSelectionActionsUI();
    }
    setWritable(classEl, 'end');
  });

  document.addEventListener('focusout', (e) => {
    const target = e.target;
    if (writableEl && target === writableEl) setWritable(null);
    if (!target || !target.matches) return;

    if (target.matches(CLASS_ITEM_SELECTOR) && classesContainer.contains(target)) {
      if (target.classList.contains('newclass')) {
        if (!isContentEmpty(target)) {
          const fullCss = (target.textContent || '').trim();
          const classTargets = getSelectedClassTargets();
          recordChange(() => {
            const className = generateUserClassName();
            target.classList.remove('newclass');
            target.classList.add('userclass');
            target.dataset.className = className;
            target.dataset.cssText = fullCss;
            target.contentEditable = 'false';
            collapseUserClassEl(target);
            for (const ct of classTargets) ct.classList.add(className);
            ensureNewClass();
            syncUserClassStyles();
          });
        } else {
          target.textContent = '';
          target.contentEditable = 'false';
        }
      } else if (isContentEmpty(target)) {
        const className = target.dataset.className;
        recordChange(() => {
          if (selectedEl === target) setSelected(null);
          removeUserClassEverywhere(className);
          target.remove();
          syncUserClassStyles();
        });
      } else {
        if (selectedEl !== target) target.contentEditable = 'false';
        collapseUserClassEl(target);
        syncUserClassStyles();
        syncBookButtons();
        scheduleSaveToDB();
      }
      return;
    }

    if (target.matches(INPUT_SELECTOR) && booksContainer.contains(target)) {
      if (isContentEmpty(target)) {
        recordChange(() => {
          if (selectedEl === target) setSelected(null);
          target.remove();
        });
      } else if (selectedEl !== target) {
        target.contentEditable = 'false';
        syncBookButtons();
        scheduleSaveToDB();
      }
    }
  });

  booksContainer.addEventListener('input', (e) => {
    const inputEl = e.target && e.target.closest ? e.target.closest(INPUT_SELECTOR) : null;
    if (inputEl && !checkForImgSrc(inputEl)) {
      syncBookButtons();
      scheduleSaveToDB();
    }
  });

  classesContainer.addEventListener('input', (e) => {
    const classEl = e.target && e.target.closest ? e.target.closest('.userclass') : null;
    if (classEl) {
      classEl.dataset.cssText = (classEl.textContent || '').trim();
      syncUserClassStyles();
      syncBookButtons();
      scheduleSaveToDB();
    }
  });

  document.addEventListener('copy', (e) => {
    if (isTextInsertionMode()) return;
    const clip = buildClipboardDataForSelection(false);
    if (!clip) return;

    e.preventDefault();
    const clipId = setClipboard(clip);
    lastSystemClipId = clipId;
    if (history[historyIndex]) history[historyIndex].clipboardId = clipId;
    scheduleSaveToDB();
    if (clipId) writeClipToDataTransfer(e.clipboardData, clipId, clip);
  });

  document.addEventListener('cut', (e) => {
    if (isTextInsertionMode() || !canDeleteSelectedElement()) return;
    const clip = buildClipboardDataForSelection(true);
    if (!clip) return;

    e.preventDefault();
    let clipId = null;
    let result = null;
    recordChange(
      () => {
        clipId = setClipboard(clip);
        lastSystemClipId = clipId;
        result = removeSelectedElementInPlace();
      },
      () => applyPostDeleteBookSelection(result)
    );
    if (clipId) writeClipToDataTransfer(e.clipboardData, clipId, clip);
  });

  document.addEventListener('paste', (e) => {
    if (
      document.activeElement &&
      (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')
    ) {
      return;
    }
    const dt = e.clipboardData;

    const activeClass = getActiveEditableClass();
    if (activeClass) {
      e.preventDefault();
      insertPlainTextAtSelection(dt ? dt.getData('text/plain') : '');
      if (activeClass.classList.contains('userclass')) {
        syncUserClassStyles();
        syncBookButtons();
        scheduleSaveToDB();
      }
      return;
    }

    const activeInput = getActiveEditableInput();
    if (activeInput) {
      const internalClipId = dt ? dt.getData(CLIPBOARD_MIME) : '';
      const internalClip = internalClipId ? clipboardPool[internalClipId] || null : null;
      const internalIsImages = Boolean(
        internalClip &&
          (internalClip.type === 'img' ||
            (internalClip.type === 'multi' &&
              Array.isArray(internalClip.items) &&
              internalClip.items.length > 0 &&
              internalClip.items.every((it) => it.type === 'img')))
      );
      if (internalIsImages) {
        e.preventDefault();
        const pasteClip = internalClip.isCut ? { ...internalClip, isCut: false } : internalClip;
        setWritable(null);
        pasteInternalItem(activeInput, pasteClip, internalClipId, {
          preserveEmptySelection: true,
          position: 'after',
        });
        return;
      }

      const extImgs = extractExternalImagesFromClipboard(dt);
      if (extImgs.length > 0) {
        e.preventDefault();
        setWritable(null);
        (async () => {
          const imgNodes = [];
          for (const item of extImgs) {
            if (item.type === 'file') {
              const saved = await storage.saveBlob(item.file);
              imgNodes.push(
                createImgElement({
                  imgId: saved.imgId,
                  url: saved.url,
                  r2Url: saved.r2Url || null,
                  r2Key: saved.r2Key || null,
                  filename: saved.filename || item.file.name || '',
                })
              );
            } else {
              imgNodes.push(createImgElement(item));
            }
          }
          pasteImagesAsPages(activeInput, imgNodes, {
            position: 'after',
            preserveEmptySelection: true,
          });
        })();
        return;
      }

      e.preventDefault();
      insertPlainTextAtSelection(dt ? dt.getData('text/plain') : '');
      if (!checkForImgSrc(activeInput)) {
        syncBookButtons();
        scheduleSaveToDB();
      }
      return;
    }

    if (isTextInsertionMode()) return;

    const resolved = resolvePasteAnchor('after');
    if (!resolved || !resolved.anchorEl) return;
    const target = resolved.anchorEl;
    const hasExplicitSelection = resolved.hasExplicitSelection;
    const forceBefore = resolved.forceBefore;
    const effectivePosition = forceBefore ? 'before' : 'after';

    const internalClipId = dt ? dt.getData(CLIPBOARD_MIME) : '';
    if (internalClipId) {
      const rawClip = clipboardPool[internalClipId] || null;
      const internalClip =
        rawClip && rawClip.isCut && currentClipboardId !== internalClipId
          ? { ...rawClip, isCut: false }
          : rawClip;
      if (
        internalClip &&
        pasteInternalItem(target, internalClip, internalClipId, {
          preserveEmptySelection: !hasExplicitSelection,
          position: effectivePosition,
        })
      ) {
        if (forceBefore) setBeforeFirst(false);
        e.preventDefault();
        return;
      }
      if (!dt || !(dt.getData('text/plain') || '').trim()) {
        e.preventDefault();
        return;
      }
    }

    const isTrashTarget = trashContainer.contains(target);
    if (isTrashTarget) return;

    const extImgs = extractExternalImagesFromClipboard(dt);
    if (extImgs.length > 0) {
      e.preventDefault();
      (async () => {
        const imgNodes = [];
        for (const item of extImgs) {
          if (item.type === 'file') {
            const saved = await storage.saveBlob(item.file);
            imgNodes.push(
              createImgElement({
                imgId: saved.imgId,
                url: saved.url,
                r2Url: saved.r2Url || null,
                r2Key: saved.r2Key || null,
                filename: saved.filename || item.file.name || '',
              })
            );
          } else {
            imgNodes.push(createImgElement(item));
          }
        }
        if (
          pasteImagesAsPages(target, imgNodes, {
            position: effectivePosition,
            preserveEmptySelection: !hasExplicitSelection,
          }) &&
          forceBefore
        ) {
          setBeforeFirst(false);
        }
      })();
      return;
    }

    const plainText = dt ? dt.getData('text/plain') : '';
    if (!plainText && currentClipboardId && clipboardPool[currentClipboardId]) {
      const rawClip = clipboardPool[currentClipboardId];
      const pasteClip = rawClip.isCut ? { ...rawClip, isCut: false } : rawClip;
      if (
        pasteInternalItem(target, pasteClip, currentClipboardId, {
          preserveEmptySelection: !hasExplicitSelection,
          position: effectivePosition,
        })
      ) {
        if (forceBefore) setBeforeFirst(false);
        e.preventDefault();
        return;
      }
    }

    const isBookTarget = target.classList.contains('book');
    const isSigTarget = target.classList.contains('signature') && !target.classList.contains('newsignature');
    const isPendingSigTarget = isSigTarget && target.classList.contains('pending-new-sig');
    const isPage = target.classList.contains('page') && !target.classList.contains('ghost');
    const isImg = target.tagName === 'IMG';
    const isInput = target.matches(INPUT_SELECTOR);
    const isStorageBox = target === storageContainer;
    const isStorageTarget = isStorageBox || storageContainer.contains(target);

    if (!isStorageTarget && plainText && (isBookTarget || isSigTarget || isPage || isImg || isInput)) {
      const usingViewportFallback = !hasExplicitSelection && arePagesInView();
      const viewportFallbackPages = usingViewportFallback ? getCurrentEditableSpreadPagesInView() : [];
      const textTarget =
        usingViewportFallback && viewportFallbackPages.length > 0
          ? viewportFallbackPages[0]
          : target;
      e.preventDefault();
      const beforeNode = isPage && !usingViewportFallback ? selectedInsertBefore : null;
      let createdInput = null;
      recordChange(
        () => {
          const input = createInputDiv();
          if (plainText) input.textContent = plainText;
          placeContentAtTarget(textTarget, input, selectedHalf, beforeNode);
          if (!isBookTarget && !isSigTarget) setSelected(null);
          createdInput = input;
        },
        isPendingSigTarget
          ? () => {
              setCurrentSignature(target);
              if (hasExplicitSelection) setSelected(target);
            }
          : undefined
      );
      if (createdInput && !isBookTarget && !isSigTarget) setWritable(createdInput, 'end');
    }
  });

  // Drag & Drop
  document.addEventListener('dragstart', (e) => {
    if (pendingDragEl && isManagedElement(pendingDragEl)) {
      draggedEl = pendingDragEl;
      if (selectedEls.length > 1 && selectedEls.includes(pendingDragEl)) {
        draggedEls = getSelectedElementsInDomOrder(selectedEls);
      } else if (
        pendingDragEl.classList.contains('page') &&
        dragHandleEl &&
        dragHandleEl.tagName === 'IMG' &&
        selectedEls.length > 1 &&
        selectedEls.includes(dragHandleEl) &&
        selectedEls.every(
          (node) =>
            node.tagName === 'IMG' &&
            node.parentElement &&
            node.parentElement.classList.contains('page') &&
            !node.parentElement.classList.contains('ghost') &&
            node.parentElement.children.length === 1
        )
      ) {
        draggedEls = getSelectedElementsInDomOrder(selectedEls.map((node) => node.parentElement));
      } else {
        draggedEls = [pendingDragEl];
      }
      draggedEls.forEach((node) => node.classList.add('moving'));
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(
          'text/plain',
          draggedEl.tagName === 'IMG' && !draggedEl.dataset.imgId ? draggedEl.src : ''
        );
        if (dragHandleEl && dragHandleEl !== draggedEl && e.dataTransfer.setDragImage) {
          try {
            const dragImgEl =
              draggedEl.classList.contains('signature') && !draggedEl.classList.contains('pending-new-sig')
                ? dragHandleEl
                : draggedEl;
            e.dataTransfer.setDragImage(dragImgEl, 20, 20);
          } catch (_) {}
        }
      }
      return;
    }

    if (e.target && e.target.tagName === 'IMG' && booksContainer.contains(e.target)) {
      draggedEl = e.target;
      draggedEls =
        selectedEls.length > 1 && selectedEls.includes(draggedEl)
          ? getSelectedElementsInDomOrder(selectedEls)
          : [draggedEl];
      draggedEls.forEach((node) => node.classList.add('moving'));
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(
          'text/plain',
          draggedEl.tagName === 'IMG' && !draggedEl.dataset.imgId ? draggedEl.src : ''
        );
      }
    }
  });

  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    const target = getDropTargetAtPoint(e.clientX, e.clientY);
    if (target && target !== draggedEl && !draggedEls.includes(target)) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = draggedEl ? 'move' : 'copy';
      setDroppable(target);
    } else {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      setDroppable(null);
    }
  });

  document.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) setDroppable(null);
  });

  document.addEventListener('dragend', () => clearDragState());

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    const target = getDropTargetAtPoint(e.clientX, e.clientY);
    const movingEls = (draggedEls.length > 0 ? draggedEls.slice() : draggedEl ? [draggedEl] : []).filter(
      (el) => el && isManagedElement(el)
    );
    const movingEl = movingEls[0] || null;
    const x = e.clientX;
    const y = e.clientY;
    clearDragState();

    if (!target) return;

    if (movingEl && movingEls.length > 0) {
      if (movingEls.includes(target)) return;

      if (movingEls.every((el) => el.classList.contains('userclass'))) {
        const classNames = movingEls.map((el) => el.dataset.className).filter(Boolean);
        const classTargets =
          selectedEls.length > 1 && selectedEls.includes(target)
            ? getSelectedClassTargets()
            : expandClassTargets([target]);
        if (classNames.length > 0 && classTargets.length > 0) {
          recordChange(() => {
            for (const ct of classTargets) {
              for (const cls of classNames) ct.classList.add(cls);
            }
          });
        }
        return;
      }

      if (movingEls.every((el) => el.classList.contains('book'))) {
        if (target.classList.contains('book')) {
          moveBooksToTarget(movingEls, target);
        }
      } else if (
        movingEls.every(
          (el) => el.classList.contains('signature') && !el.classList.contains('newsignature')
        )
      ) {
        if (target.classList.contains('signature') && !target.classList.contains('newsignature')) {
          const targetBook = target.closest('.book');
          if (targetBook) {
            moveSignaturesToTarget(movingEls, targetBook, target, getHalfAtPoint(target, x, y, false));
          }
        } else if (target.classList.contains('book')) {
          moveSignaturesToTarget(movingEls, target, null, 'after');
        }
      } else if (movingEls.every((el) => el.classList.contains('page'))) {
        movePages(movingEls, target.closest('.signature'), target);
      } else if (
        movingEls.every(
          (el) =>
            (el.tagName === 'IMG' || el.classList.contains('storage-group')) &&
            storageContainer.contains(el)
        ) &&
        (target === storageContainer || storageContainer.contains(target))
      ) {
        const pos =
          target === storageContainer ? 'after' : getHalfAtPoint(target, x, y, true);
        recordChange(() => {
          const frag = document.createDocumentFragment();
          for (const el of movingEls) frag.appendChild(el);
          if (target === storageContainer) {
            storageContainer.appendChild(frag);
          } else if (pos === 'before') {
            target.before(frag);
          } else {
            target.after(frag);
          }
          setSelectedMany(movingEls);
        });
      } else if (movingEls.every((el) => el.tagName === 'IMG' || el.matches(INPUT_SELECTOR))) {
        const fromStorageAll = movingEls.every(
          (el) => el.tagName === 'IMG' && storageContainer.contains(el)
        );
        const toStorage = target === storageContainer || storageContainer.contains(target);
        const beforeNode = target.classList.contains('page')
          ? getPageInsertionRef(target, x, y, movingEls.length === 1 ? movingEl : null)
          : null;
        const safeBeforeNode = beforeNode && !movingEls.includes(beforeNode) ? beforeNode : null;
        const pos = target.classList.contains('page')
          ? 'after'
          : getHalfAtPoint(target, x, y, toStorage);
        recordChange(() => {
          const nodesToPlace = movingEls.map((el) =>
            el.tagName === 'IMG' && storageContainer.contains(el) && !toStorage
              ? cloneImgForTray(el)
              : el
          );
          const placed = placeOrderedElementsAtTarget(
            target,
            nodesToPlace,
            pos,
            safeBeforeNode,
            fromStorageAll
          );
          if (placed.length > 0) setSelectedMany(placed);
        });
      }
      return;
    }

    const toStorage = target === storageContainer || storageContainer.contains(target);
    const beforeNode = target.classList.contains('page') ? getPageInsertionRef(target, x, y) : null;
    const pos = target.classList.contains('page')
      ? 'after'
      : getHalfAtPoint(target, x, y, toStorage);

    extractDroppedEntries(e.dataTransfer).then((entries) => {
      if (entries.length > 0) insertDroppedEntriesAtTarget(target, entries, pos, beforeNode);
    });
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;

    if (isTextInsertionMode()) {
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
        return;
      }

      const activeClass = getActiveEditableClass();
      if (activeClass) {
        if (e.key === 'Escape' || (mod && e.key === 'Enter')) {
          e.preventDefault();
          const isNew = activeClass.classList.contains('newclass');
          const empty = isContentEmpty(activeClass);
          setWritable(null);
          if (isNew) {
            const classTargets = getSelectedClassTargets();
            if (!empty) {
              const fullCss = (activeClass.textContent || '').trim();
              recordChange(() => {
                const className = generateUserClassName();
                activeClass.classList.remove('newclass');
                activeClass.classList.add('userclass');
                activeClass.dataset.className = className;
                activeClass.dataset.cssText = fullCss;
                collapseUserClassEl(activeClass);
                for (const ct of classTargets) ct.classList.add(className);
                ensureNewClass();
                syncUserClassStyles();
                if (classTargets.length === 0) {
                  setSelected(activeClass);
                }
              });
              activeClass.contentEditable = classTargets.length === 0 ? 'true' : 'false';
            } else {
              activeClass.textContent = '';
              activeClass.contentEditable = 'false';
              if (classTargets.length === 0) {
                setSelected(null);
              }
            }
          } else if (!empty) {
            if (getSelectedClassTargets().length > 0) {
              activeClass.contentEditable = 'false';
            } else {
              setSelected(activeClass);
              activeClass.contentEditable = 'true';
            }
          } else {
            if (getSelectedClassTargets().length === 0) {
              setSelected(null);
            }
          }
          activeClass.blur();
          const sel = window.getSelection();
          if (sel) sel.removeAllRanges();
        }
        return;
      }

      const activeInput = getActiveEditableInput();
      const activeEditable = activeInput || writableEl;

      if (e.key === 'Escape' || (mod && e.key === 'Enter')) {
        e.preventDefault();
        if (activeInput && booksContainer.contains(activeInput)) {
          const empty = isContentEmpty(activeInput);
          setWritable(null);
          if (!empty) {
            setSelected(activeInput);
            activeInput.contentEditable = 'true';
          }
          activeInput.blur();
        } else {
          if (document.activeElement && document.activeElement !== document.body) {
            document.activeElement.blur();
          }
          setWritable(null);
          setSelected(null);
        }
        return;
      }

      if (e.key === 'Tab') {
        if (activeEditable && booksContainer.contains(activeEditable)) {
          e.preventDefault();
          moveToAdjacentPageChild(activeEditable, e.shiftKey ? -1 : 1);
        }
        return;
      }

      if (e.key === 'Enter' && !mod && !e.shiftKey && activeInput && booksContainer.contains(activeInput)) {
        e.preventDefault();
        let newInput = null;
        recordChange(() => {
          newInput = createInputDiv();
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0) {
            const curRange = sel.getRangeAt(0);
            if (activeInput.contains(curRange.startContainer)) {
              curRange.deleteContents();
              const afterRange = document.createRange();
              afterRange.setStart(curRange.endContainer, curRange.endOffset);
              afterRange.setEnd(activeInput, activeInput.childNodes.length);
              newInput.appendChild(afterRange.extractContents());
            }
          }
          activeInput.after(newInput);
        });
        if (newInput) setWritable(newInput, 'start');
        return;
      }

      if (e.key === 'Backspace' && activeInput && booksContainer.contains(activeInput) && isContentEmpty(activeInput)) {
        e.preventDefault();
        const nextTarget = getPostRemovePageTarget(activeInput);
        recordChange(() => {
          if (selectedEl === activeInput) setSelected(null);
          if (writableEl === activeInput) writableEl = null;
          activeInput.remove();
          if (nextTarget && booksContainer.contains(nextTarget)) {
            setSelected(nextTarget, 'after', null);
          }
        });
        if (document.activeElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
      }
      return;
    }

    if (e.key === 'Escape') {
      if (publishForm.classList.contains('open')) {
        closePublishPrompt();
        return;
      }
      if (topLevel.classList.contains('menu-open')) {
        closeTopMenu();
        return;
      }
      if (locationSwitcher.classList.contains('open')) {
        locationSwitcher.classList.remove('open');
        return;
      }
      if (pasteControl.classList.contains('before-open')) {
        closePasteBeforeMenu();
        return;
      }
      if (addDrawer.classList.contains('open')) {
        closeAddDrawer();
        return;
      }
      if (classesDrawer.classList.contains('open')) {
        closeClassesDrawer();
        return;
      }
      if (isSigMode() && !isOverlayOpen() && getPendingNewSignatures().length > 0) {
        e.preventDefault();
        commitPendingNewSignatures(false);
        return;
      }
      if (isBeforeFirst) {
        setBeforeFirst(false);
        return;
      }
      if (selectedEls.length > 0) {
        if (document.activeElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
        setWritable(null);
        setSelected(null);
        return;
      }
      if (isOverlayOpen()) {
        closeStorageClassFilter();
        document.body.classList.remove('trash-open', 'storage-open', 'backups-open', 'shares-open');
        unloadTrayImages(storageContainer);
        unloadTrayImages(trashContainer);
        syncViewModeButtons();
        setCurrentSignature();
        return;
      }
      if (!isBookMode()) {
        e.preventDefault();
        stepViewMode(-1);
        return;
      }
      if (document.activeElement && document.activeElement !== document.body) {
        document.activeElement.blur();
      }
      setWritable(null);
      return;
    }

    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      restoreHistory(e.shiftKey ? historyIndex + 1 : historyIndex - 1);
      return;
    }

    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      restoreHistory(historyIndex + 1);
      return;
    }

    const target = selectedEl && isManagedElement(selectedEl) ? selectedEl : null;
    const keyLower = e.key.toLowerCase();

    if (!mod && !e.altKey) {
      if (!e.shiftKey && keyLower === 'v' && !isSharePreview) {
        e.preventDefault();
        cycleViewMode();
        return;
      }

      if (!e.shiftKey && keyLower === 'y' && !isSharePreview) {
        const clip = buildClipboardDataForSelection(false);
        if (clip) {
          e.preventDefault();
          const clipId = setClipboard(clip);
          if (history[historyIndex]) history[historyIndex].clipboardId = clipId;
          scheduleSaveToDB();
          return;
        }
      }

      if (!e.shiftKey && keyLower === 'd' && !isSharePreview) {
        if (canDeleteSelectedElement()) {
          const clip = buildClipboardDataForSelection(false);
          e.preventDefault();
          let result = null;
          recordChange(
            () => {
              if (clip) setClipboard(clip);
              result = removeSelectedElementInPlace();
            },
            () => applyPostDeleteBookSelection(result)
          );
          return;
        }
      }

      if (keyLower === 'p' && !isSharePreview) {
        const clipId = currentClipboardId;
        const rawClip = clipId ? clipboardPool[clipId] || null : null;
        if (rawClip) {
          const requestedPos = e.shiftKey ? 'before' : 'after';
          const resolved = resolvePasteAnchor(requestedPos);
          if (resolved && resolved.anchorEl) {
            const effectivePos = resolved.forceBefore ? 'before' : requestedPos;
            const pasteClip = rawClip.isCut ? { ...rawClip, isCut: false } : rawClip;
            if (
              pasteInternalItem(resolved.anchorEl, pasteClip, clipId, {
                preserveEmptySelection: !resolved.hasExplicitSelection,
                position: effectivePos,
              })
            ) {
              if (resolved.forceBefore) setBeforeFirst(false);
              e.preventDefault();
              return;
            }
          }
        }
      }

      if (keyLower === 'n' && !isSharePreview && document.body.classList.contains('storage-open')) {
        if (getSelectedStorageImages().length > 0) {
          e.preventDefault();
          addItemForCurrentMode(isEffectiveShift(e) ? 'before' : 'after');
          return;
        }
      }

      if (
        (document.body.classList.contains('storage-open') ||
          document.body.classList.contains('trash-open')) &&
        !document.body.classList.contains('backups-open') &&
        !document.body.classList.contains('shares-open')
      ) {
        if (
          keyLower === 'j' ||
          keyLower === 'k' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight'
        ) {
          const delta = keyLower === 'j' || e.key === 'ArrowLeft' ? -1 : 1;
          if (navigateOverlayGrid('x', delta, isEffectiveShift(e))) {
            e.preventDefault();
          }
          return;
        }
        if (
          keyLower === 'u' ||
          keyLower === 'i' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown'
        ) {
          const delta = keyLower === 'u' || e.key === 'ArrowUp' ? -1 : 1;
          if (navigateOverlayGrid('y', delta, isEffectiveShift(e))) {
            e.preventDefault();
          }
          return;
        }
      }

      if (!isOverlayOpen()) {
        if (keyLower === 'n' && !isSharePreview) {
          e.preventDefault();
          addItemForCurrentMode(isEffectiveShift(e) ? 'before' : 'after');
          return;
        }

        if (isBookMode()) {
          if (
            keyLower === 'j' ||
            keyLower === 'k' ||
            e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight' ||
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown'
          ) {
            const delta =
              keyLower === 'j' || e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                ? -1
                : 1;
            if (navigateBooksByDelta(delta, e.shiftKey)) {
              e.preventDefault();
            }
            return;
          }

          if (!e.shiftKey && keyLower === 's' && !isSharePreview) {
            const curBook = getCurrentBook();
            if (curBook) {
              e.preventDefault();
              const isCurBookSelected =
                selectedEls.length === 1 && selectedEls[0] === curBook;
              setSelected(isCurBookSelected ? null : curBook);
              return;
            }
          }

          if (!e.shiftKey && e.key === 'Enter') {
            const selectedBook =
              target && target.classList.contains('book') && booksContainer.contains(target)
                ? target
                : null;
            const targetBook = selectedBook || getCurrentBook();
            if (targetBook) {
              e.preventDefault();
              setViewMode('group', { targetBook });
              return;
            }
          }
        }

        if (isGroupMode()) {
          if (keyLower === 'j' || keyLower === 'k') {
            const delta = keyLower === 'j' ? -1 : 1;
            if (navigateGroupItemsByDelta(delta, isEffectiveShift(e))) {
              e.preventDefault();
            }
            return;
          }

          if (
            keyLower === 'u' ||
            keyLower === 'i' ||
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown'
          ) {
            const delta = keyLower === 'u' || e.key === 'ArrowUp' ? -1 : 1;
            if (navigateGroupSpreadsByDelta(delta, isEffectiveShift(e))) {
              e.preventDefault();
            }
            return;
          }

          if (!e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            const delta = e.key === 'ArrowLeft' ? -1 : 1;
            const books = getVisibleBooks();
            if (books.length > 0) {
              e.preventDefault();
              if (getPendingNewSignatures().length > 0) {
                commitPendingNewSignatures(false);
              }
              const curBook = getCurrentBook();
              const curIdx = curBook ? books.indexOf(curBook) : 0;
              const safeIdx = curIdx >= 0 ? curIdx : 0;
              const nextBook = books[Math.max(0, Math.min(books.length - 1, safeIdx + delta))];
              if (nextBook) {
                setCurrentBook(nextBook);
                const nextItem = getCurrentGroupItem(nextBook);
                setSelected(null);
                if (nextItem) scrollElementCenteredVerticalInstant(nextItem);
                else window.scrollTo({ top: 0, behavior: 'instant' });
              }
            }
            return;
          }

          if (!e.shiftKey && keyLower === 's' && !isSharePreview) {
            const curBook = getCurrentBook();
            const curSpread = curBook ? getExplicitCurrentGroupSpread(curBook) : [];
            if (curSpread.length > 0) {
              e.preventDefault();
              const isCurSpreadSelected = sameElementList(selectedEls, curSpread);
              if (isCurSpreadSelected) setSelected(null);
              else setSelectedMany(curSpread);
              return;
            }
            const curItem = getCurrentGroupItem(curBook);
            if (curItem) {
              e.preventDefault();
              const isCurItemSelected =
                selectedEls.length === 1 && selectedEls[0] === curItem;
              setSelected(isCurItemSelected ? null : curItem);
              return;
            }
          }

          if (!e.shiftKey && e.key === 'Enter') {
            const curBook = getCurrentBook();
            if (curBook) {
              const selectedGroupItem =
                target &&
                (isGroupedSignature(target) || isUngroupedPage(target)) &&
                curBook.contains(target)
                  ? target
                  : null;
              const curSpread = getExplicitCurrentGroupSpread(curBook);
              const focusItem =
                selectedGroupItem ||
                (curSpread.length > 0 ? curSpread[0] : null) ||
                getCurrentGroupItem(curBook);
              const targetPage =
                focusItem && isUngroupedPage(focusItem)
                  ? focusItem
                  : focusItem && isGroupedSignature(focusItem)
                    ? getRealPages(focusItem)[0] || null
                    : null;
              const targetSig =
                focusItem && isGroupedSignature(focusItem)
                  ? focusItem
                  : targetPage
                    ? targetPage.closest('.signature:not(.newsignature)')
                    : getCurrentSignature(curBook);
              e.preventDefault();
              if (targetSig && targetSig.classList.contains('pending-new-sig')) {
                commitPendingNewSignatures(false);
              }
              setViewMode('elements', { targetBook: curBook, targetSig, targetPage });
              return;
            }
          }
        }

        if (isElementsMode()) {
          if (
            keyLower === 'j' ||
            keyLower === 'k' ||
            (!target && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
          ) {
            const delta = keyLower === 'j' || e.key === 'ArrowLeft' ? -1 : 1;
            if (navigateSubpagesByDelta(delta, isEffectiveShift(e))) {
              e.preventDefault();
            }
            return;
          }

          if (keyLower === 'u' || keyLower === 'i') {
            const delta = keyLower === 'u' ? -1 : 1;
            if (navigateElementsPagesByDelta(delta, isEffectiveShift(e))) {
              e.preventDefault();
            }
            return;
          }

          if (
            (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
            (isEffectiveShift(e) || !target || booksContainer.contains(target))
          ) {
            const delta = e.key === 'ArrowUp' ? -1 : 1;
            if (navigateElementsSpreadsByDelta(delta, isEffectiveShift(e))) {
              e.preventDefault();
            }
            return;
          }

          if (!e.shiftKey && keyLower === 's' && !isSharePreview) {
            const curSub = getExplicitCurrentSubpage();
            if (curSub) {
              e.preventDefault();
              const isCurSubSelected =
                selectedEls.length === 1 && selectedEls[0] === curSub;
              setSelected(isCurSubSelected ? null : curSub);
              return;
            }
            const curPage = getExplicitCurrentPage();
            if (curPage) {
              e.preventDefault();
              const isCurPageSelected =
                selectedEls.length === 1 && selectedEls[0] === curPage;
              setSelected(isCurPageSelected ? null : curPage);
              return;
            }
            const curSpread = getCurrentSpread();
            if (curSpread.length > 0) {
              e.preventDefault();
              const isCurSpreadSelected = sameElementList(selectedEls, curSpread);
              if (isCurSpreadSelected) setSelected(null);
              else setSelectedMany(curSpread);
              return;
            }
          }

          if (
            !e.shiftKey &&
            e.key === 'Enter' &&
            selectedEls.length === 1 &&
            target &&
            (target.matches(INPUT_SELECTOR) || target.matches(CLASS_ITEM_SELECTOR))
          ) {
            e.preventDefault();
            setSelected(null);
            setWritable(target, 'end');
            return;
          }

          if (!e.shiftKey && e.key === 'Enter' && !target) {
            const curSub = getCurrentSubpage();
            if (curSub && curSub.matches && curSub.matches(INPUT_SELECTOR)) {
              e.preventDefault();
              setWritable(curSub, 'end');
              return;
            }
          }
        }
      }
    }

    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (target || !isOverlayOpen()) {
        e.preventDefault();
        deleteSelectedElement();
      }
      return;
    }

    if (!target) return;

    if (e.key === 'Tab') {
      const parentPage = target.closest('.page:not(.ghost)');
      if (parentPage && target !== parentPage && booksContainer.contains(target)) {
        e.preventDefault();
        moveToAdjacentPageChild(target, e.shiftKey ? -1 : 1);
        return;
      }
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      moveSelectionByArrow(-1, e.shiftKey);
      return;
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      moveSelectionByArrow(1, e.shiftKey);
      return;
    }

    if (
      isPageOrSpreadMode() &&
      selectedEls.length === 1 &&
      e.key === 'Enter' &&
      target.tagName === 'IMG'
    ) {
      const page = target.closest('.page:not(.ghost)');
      const sigEl = page && page.closest('.signature');
      if (page && sigEl) {
        e.preventDefault();
        recordChange(() => {
          const children = Array.from(page.children);
          const startIdx = children.indexOf(target);
          if (startIdx === -1) return;

          const newPage = createPage();
          newPage.append(...children.slice(startIdx));

          const realPages = getRealPages(sigEl);
          const pageIdx = realPages.indexOf(page);
          if (pageIdx === -1) return;

          realPages.splice(pageIdx + 1, 0, newPage);
          layoutPages(sigEl, realPages);
          setSelected(target, 'after', null);
        });
        return;
      }
    }
  });

  window.addEventListener('pagehide', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      saveToDB().catch(() => {});
    }
    if (cloudSyncTimer) {
      flushCloudSync();
    }
  });

  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
  }

  function isWorkspaceHtmlMeaningful(booksHtml, storageHtml = '', trashHtml = '', classesHtml = '') {
    if (typeof storageHtml === 'string' && /<img\b/i.test(storageHtml)) return true;
    if (typeof trashHtml === 'string' && /<img\b/i.test(trashHtml)) return true;
    if (typeof booksHtml === 'string' && booksHtml.trim()) {
      const tmp = inertDoc.createElement('div');
      tmp.innerHTML = booksHtml;
      if (tmp.querySelector('img')) return true;
      const books = tmp.querySelectorAll('.book');
      if (books.length > 1) return true;
      if (books.length === 1) {
        const realSigs = Array.from(books[0].querySelectorAll(':scope > .signature:not(.newsignature)'));
        if (realSigs.length > 1) return true;
        if (realSigs.length === 1 && !isPristineEmptyPagesContainer(realSigs[0])) return true;
        const inputs = books[0].querySelectorAll(INPUT_SELECTOR);
        for (const inp of inputs) {
          if ((inp.textContent || '').trim().length > 0) return true;
        }
      }
    }
    if (typeof classesHtml === 'string' && classesHtml.trim()) {
      const tmp = inertDoc.createElement('div');
      tmp.innerHTML = classesHtml;
      const classItems = tmp.querySelectorAll(CLASS_ITEM_SELECTOR);
      for (const item of classItems) {
        if (!item.classList.contains('newclass') && (item.textContent || '').trim().length > 0) {
          return true;
        }
      }
    }
    return false;
  }

  function isLocalWorkspaceMeaningful() {
    if (storageContainer.querySelector('img') || trashContainer.querySelector('img')) return true;
    const books = getBooks();
    if (books.length > 1) return true;
    if (books.length === 1) {
      if (books[0].querySelector('img')) return true;
      const realSigs = getSignatures(books[0]).filter((s) => !s.classList.contains('newsignature'));
      if (realSigs.length > 1) return true;
      if (realSigs.length === 1 && !isPristineEmptyPagesContainer(realSigs[0])) return true;
    }
    const classItems = classesContainer.querySelectorAll(CLASS_ITEM_SELECTOR);
    for (const item of classItems) {
      if (!item.classList.contains('newclass') && (item.textContent || '').trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  async function syncWithCloudOnSignIn(user) {
    if (!cloud || !user || !user.emailVerified || !localBootDone) return;
    if (syncedUid === user.uid || syncingUid === user.uid) return;
    if (isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setOfflineState(true);
      return;
    }
    syncingUid = user.uid;

    try {
      const res = await cloud.loadWorkspace();
      const cloudHasDoc = Boolean(
        res && res.exists && res.data && typeof res.data.booksHtml === 'string' && res.data.booksHtml.trim()
      );
      const cloudMeaningful =
        cloudHasDoc &&
        isWorkspaceHtmlMeaningful(
          res.data.booksHtml,
          res.data.storageHtml,
          res.data.trashHtml,
          res.data.classesHtml
        );
      const localMeaningful = isLocalWorkspaceMeaningful();

      if (cloudHasDoc) {
        const cloudUpdatedMs =
          res.data.updatedAt && typeof res.data.updatedAt.toMillis === 'function'
            ? res.data.updatedAt.toMillis()
            : 0;
        const localDirtyAt = getLocalCloudDirtyAt();
        const preferLocalOverCloud =
          localMeaningful && (!cloudMeaningful || (localDirtyAt > 0 && localDirtyAt > cloudUpdatedMs));

        if (preferLocalOverCloud) {
          if (cloudMeaningful && typeof cloud.saveRevision === 'function') {
            await cloud
              .saveRevision({
                booksHtml: res.data.booksHtml || '',
                classesHtml: typeof res.data.classesHtml === 'string' ? res.data.classesHtml : '',
                storageHtml: typeof res.data.storageHtml === 'string' ? res.data.storageHtml : '',
                trashHtml: typeof res.data.trashHtml === 'string' ? res.data.trashHtml : '',
                colorScheme: res.data.colorScheme || 'light',
                reason: 'pre-sync',
                force: true,
              })
              .catch(() => {});
          }
          syncedUid = user.uid;
          const uploaded =
            (await storage.uploadLocalImagesInRoot(booksContainer)) +
            (await storage.uploadLocalImagesInRoot(storageContainer)) +
            (await storage.uploadLocalImagesInRoot(trashContainer));
          if (uploaded > 0) {
            syncStorageFromBooks();
            history[historyIndex] = makeSnapshot();
            saveToDB().catch(() => {});
          }
          scheduleCloudSync(true);
        } else {
          let didMigrate = false;
          isApplyingCloudState = true;
          try {
            if (!getSavedColorScheme() && res.data.colorScheme) setColorScheme(res.data.colorScheme);
            didMigrate = Boolean(
              applySnapshot(
                {
                  html: res.data.booksHtml,
                  classesHTML: typeof res.data.classesHtml === 'string' ? res.data.classesHtml : '',
                  storageHTML: typeof res.data.storageHtml === 'string' ? res.data.storageHtml : undefined,
                  trashHTML: typeof res.data.trashHtml === 'string' ? res.data.trashHtml : undefined,
                  clipboardId: null,
                  selectedBookButtonIdx: -1,
                },
                true
              )
            );
            history = [makeSnapshot()];
            historyIndex = 0;
            saveToDB().catch(() => {});
            clearLocalCloudDirty();
          } finally {
            isApplyingCloudState = false;
          }
          syncedUid = user.uid;
          const migrated =
            (await storage.uploadLocalImagesInRoot(booksContainer)) +
            (await storage.uploadLocalImagesInRoot(storageContainer)) +
            (await storage.uploadLocalImagesInRoot(trashContainer));
          if (migrated > 0 || didMigrate) {
            syncStorageFromBooks();
            history[historyIndex] = makeSnapshot();
            saveToDB().catch(() => {});
            scheduleCloudSync(true);
          }
        }
      } else {
        syncedUid = user.uid;
        if (localMeaningful) {
          const uploaded =
            (await storage.uploadLocalImagesInRoot(booksContainer)) +
            (await storage.uploadLocalImagesInRoot(storageContainer)) +
            (await storage.uploadLocalImagesInRoot(trashContainer));
          if (uploaded > 0) {
            syncStorageFromBooks();
            history[historyIndex] = makeSnapshot();
            saveToDB().catch(() => {});
          }
          scheduleCloudSync(true);
        }
      }
      void storage.optimizeStoredImages([booksContainer, storageContainer, trashContainer]);
      if (r2ImportedUid !== user.uid) {
        void importR2ImagesIntoStorage({ silent: true });
      }
    } catch (err) {
      syncedUid = null;
      if (
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        (err && err.code === 'unavailable')
      ) {
        setOfflineState(true);
      } else {
        console.error('Cloud workspace sync failed:', err);
      }
    } finally {
      syncingUid = null;
    }
  }

  // Boot local state first, then sync with Firebase Auth / Firestore
  storage.loadState().then((saved) => {
    if (!getSavedColorScheme() && saved && saved.colorScheme) setColorScheme(saved.colorScheme);

    if (saved && Array.isArray(saved.history) && saved.history.length > 0) {
      clipboardPool =
        saved.clipboardPool && typeof saved.clipboardPool === 'object' ? saved.clipboardPool : {};
      history = saved.history;
      historyIndex =
        typeof saved.historyIndex === 'number'
          ? Math.max(0, Math.min(saved.historyIndex, history.length - 1))
          : history.length - 1;

      const didMigrate = applySnapshot(history[historyIndex], true);
      if (didMigrate) {
        history[historyIndex] = makeSnapshot();
        saveToDB().catch(() => {});
      }
      storage.gcOrphanedImages(document.body, history, clipboardPool, saveToDB);
    } else {
      booksContainer.appendChild(createBook(true));
      ensureAllBooksValid();
      ensureNewClass();
      syncUserClassStyles();
      syncBookButtons();
      setCurrentSignature();
      syncClassSelectionUI();
      syncSpreadToggleUI();
      syncPageNumbersToggleUI();

      history = [makeSnapshot()];
      historyIndex = 0;
      saveToDB().catch(() => {});
    }

    syncViewModeButtons();
    syncHistoryButtonsUI();
    syncSelectionActionsUI();
    syncZoomLowResMode();
    if (arePagesInView()) {
      const curBook = getCurrentBook();
      const firstPage = curBook ? getBookPages(curBook)[0] : null;
      if (firstPage) scrollSpreadPagesIntoViewInstant([firstPage]);
    } else if (isGroupMode()) {
      const curItem = getCurrentGroupItem();
      if (curItem) scrollElementCenteredVerticalInstant(curItem);
    }

    localBootDone = true;
    void storage.optimizeStoredImages([booksContainer, storageContainer, trashContainer]);
    const currentUser = cloud ? cloud.getCurrentUser() : null;
    if (currentUser) syncWithCloudOnSignIn(currentUser);
  });

  let r2PollTimer = null;
  let lastR2FetchAt = 0;
  let r2TooltipText = '';

  function hideR2Tooltip() {
    r2Tooltip.classList.remove('visible');
  }

  function positionR2Tooltip() {
    if (!r2Tooltip.classList.contains('visible')) return;
    const margin = 8;
    const anchor = r2Stats.getBoundingClientRect();
    const tip = r2Tooltip.getBoundingClientRect();

    let left = anchor.left;
    if (left + tip.width > window.innerWidth - margin) {
      left = window.innerWidth - tip.width - margin;
    }
    if (left < margin) left = margin;

    let top = anchor.bottom + 6;
    if (top + tip.height > window.innerHeight - margin) {
      const above = anchor.top - tip.height - 6;
      top = above >= margin ? above : Math.max(margin, window.innerHeight - tip.height - margin);
    }

    r2Tooltip.style.left = `${Math.round(left)}px`;
    r2Tooltip.style.top = `${Math.round(top)}px`;
  }

  function setR2TooltipText(text) {
    r2TooltipText = text || '';
    r2Tooltip.textContent = r2TooltipText;
    if (!r2TooltipText) {
      hideR2Tooltip();
    } else if (r2Tooltip.classList.contains('visible')) {
      positionR2Tooltip();
    }
  }

  r2Stats.addEventListener('mouseenter', () => {
    if (!r2TooltipText || r2Stats.style.display === 'none') return;
    r2Tooltip.classList.add('visible');
    positionR2Tooltip();
  });

  r2Stats.addEventListener('mouseleave', () => {
    hideR2Tooltip();
  });

  window.addEventListener('scroll', hideR2Tooltip, { passive: true });
  window.addEventListener('scroll', scheduleSyncCurrentFromViewport, { passive: true });
  booksContainer.addEventListener('scroll', scheduleSyncCurrentFromViewport, { passive: true });
  window.addEventListener('resize', positionR2Tooltip, { passive: true });

  if (!isSharePreview) {
    let pinchActive = false;
    let pinchStartDist = 0;
    let pinchStartMidX = 0;
    let pinchStartMidY = 0;
    let pinchMidX = 0;
    let pinchMidY = 0;
    let pinchEnteredElements = false;
    let lastModeZoomStepAt = 0;
    let pageZoomInPauseUntil = 0;
    let pageZoomOutPauseUntil = 0;
    let wheelZoomAccum = 0;
    let wheelZoomResetTimer = null;
    let wheelGestureActive = false;
    let liveZoomActive = false;
    let zoomOriginX = 0;
    let zoomOriginY = 0;
    let zoomSettleTimer = null;

    const MODE_ZOOM_COOLDOWN_MS = 220;
    const PAGE_ZOOM_PAUSE_MS = 550;
    const NATIVE_ZOOM_EPSILON = 1.01;
    const PINCH_IN_THRESHOLD = 1.24;
    const PINCH_OUT_THRESHOLD = 0.78;
    const WHEEL_IN_THRESHOLD = 1.22;
    const WHEEL_OUT_THRESHOLD = 0.8;

    function isViewportNativelyZoomed() {
      return getViewportZoomScale() > NATIVE_ZOOM_EPSILON;
    }

    let wasNativeZoomed = isViewportNativelyZoomed();

    function updateNativeZoomTracking(now = Date.now()) {
      const nativeZoomed = isViewportNativelyZoomed();
      document.body.classList.toggle('native-zoomed', nativeZoomed && isPageMode());
      if (wasNativeZoomed && !nativeZoomed && isPageMode()) {
        pageZoomOutPauseUntil = Math.max(pageZoomOutPauseUntil, now + PAGE_ZOOM_PAUSE_MS);
        wheelZoomAccum = 0;
      }
      wasNativeZoomed = nativeZoomed;
      return nativeZoomed;
    }

    function setZoomOriginFromViewport(clientX, clientY) {
      const rect = booksContainer.getBoundingClientRect();
      zoomOriginX = Math.max(0, clientX - rect.left);
      zoomOriginY = Math.max(0, clientY - rect.top);
    }

    function applyLiveZoomTransform(scale, tx = 0, ty = 0) {
      if (zoomSettleTimer) {
        clearTimeout(zoomSettleTimer);
        zoomSettleTimer = null;
      }
      liveZoomActive = true;
      booksContainer.classList.remove('zoom-settling');
      booksContainer.classList.add('zooming');
      booksContainer.style.transformOrigin = `${zoomOriginX.toFixed(1)}px ${zoomOriginY.toFixed(1)}px`;
      booksContainer.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
    }

    function resetLiveZoomTransform(animate = false) {
      if (zoomSettleTimer) {
        clearTimeout(zoomSettleTimer);
        zoomSettleTimer = null;
      }
      if (!animate || !liveZoomActive) {
        liveZoomActive = false;
        booksContainer.classList.remove('zoom-settling', 'zooming');
        booksContainer.style.transform = '';
        booksContainer.style.transformOrigin = '';
        return;
      }
      liveZoomActive = false;
      booksContainer.classList.add('zoom-settling');
      booksContainer.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
      zoomSettleTimer = setTimeout(() => {
        zoomSettleTimer = null;
        booksContainer.classList.remove('zoom-settling', 'zooming');
        booksContainer.style.transform = '';
        booksContainer.style.transformOrigin = '';
      }, 170);
    }

    function computeDampedPreviewScale(rawScale, canStepIn, canStepOut) {
      if (rawScale > 1 && !canStepIn) {
        return Math.min(1.12, 1 + (rawScale - 1) * 0.26);
      }
      if (rawScale < 1 && !canStepOut) {
        return Math.max(0.86, 1 - (1 - rawScale) * 0.28);
      }
      return Math.max(0.65, Math.min(1.45, rawScale));
    }

    function getTouchDistanceAndMid(touches) {
      const a = touches[0];
      const b = touches[1];
      const dx = a.clientX - b.clientX;
      const dy = a.clientY - b.clientY;
      return {
        dist: Math.hypot(dx, dy),
        midX: (a.clientX + b.clientX) / 2,
        midY: (a.clientY + b.clientY) / 2,
      };
    }

    window.addEventListener(
      'wheel',
      (e) => {
        const now = Date.now();
        const nativeZoomed = updateNativeZoomTracking(now);
        if (e.ctrlKey && !isOverlayOpen() && !isTextInsertionMode()) {
          const zoomingIn = e.deltaY < 0;
          if (isPageMode()) {
            if (nativeZoomed) {
              wheelZoomAccum = 0;
              wheelGestureActive = false;
              resetLiveZoomTransform(false);
              scheduleZoomCheck(80);
              return;
            }
            if (e.deltaY === 0) {
              if (now < pageZoomInPauseUntil || now < pageZoomOutPauseUntil) {
                e.preventDefault();
              }
              return;
            }
            if (zoomingIn) {
              if (now < pageZoomInPauseUntil) {
                e.preventDefault();
                wheelZoomAccum = 0;
                return;
              }
              resetLiveZoomTransform(false);
              scheduleZoomCheck(80);
              return;
            }
            if (now < pageZoomOutPauseUntil) {
              e.preventDefault();
              wheelZoomAccum = 0;
              return;
            }
          }

          e.preventDefault();
          if (!wheelGestureActive) {
            wheelGestureActive = true;
            setZoomOriginFromViewport(e.clientX, e.clientY);
          }

          wheelZoomAccum += e.deltaY;
          if (wheelZoomResetTimer) clearTimeout(wheelZoomResetTimer);
          wheelZoomResetTimer = setTimeout(() => {
            wheelZoomAccum = 0;
            wheelGestureActive = false;
            wheelZoomResetTimer = null;
            resetLiveZoomTransform(true);
          }, 180);

          const rawScale = Math.exp(-wheelZoomAccum / 140);
          const canStepIn = !isPageMode();
          const canStepOut = viewMode !== 'book';

          if (
            now - lastModeZoomStepAt >= MODE_ZOOM_COOLDOWN_MS &&
            ((rawScale >= WHEEL_IN_THRESHOLD && canStepIn) ||
              (rawScale <= WHEEL_OUT_THRESHOLD && canStepOut))
          ) {
            const dir = rawScale >= WHEEL_IN_THRESHOLD ? 1 : -1;
            const wasPage = isPageMode();
            resetLiveZoomTransform(false);
            wheelZoomAccum = 0;
            if (stepViewMode(dir, e.clientX, e.clientY, { anchorViewportY: e.clientY })) {
              lastModeZoomStepAt = now;
              setZoomOriginFromViewport(e.clientX, e.clientY);
              if (dir > 0 && !wasPage && isPageMode()) {
                pageZoomInPauseUntil = now + PAGE_ZOOM_PAUSE_MS;
                pageZoomOutPauseUntil = 0;
              }
            }
            return;
          }

          const displayScale = computeDampedPreviewScale(rawScale, canStepIn, canStepOut);
          applyLiveZoomTransform(displayScale, 0, 0);
          return;
        }
        if (
          e.ctrlKey ||
          e.metaKey ||
          !storage.preferThumbnails ||
          nativeZoomed ||
          getViewportZoomScale() > ZOOM_HIGH_RES_THRESHOLD
        ) {
          scheduleZoomCheck(80);
        }
      },
      { passive: false }
    );

    window.addEventListener(
      'touchstart',
      (e) => {
        updateNativeZoomTracking();
        if (e.touches && e.touches.length === 2) {
          pinchActive = true;
          pinchEnteredElements = false;
          const { dist, midX, midY } = getTouchDistanceAndMid(e.touches);
          pinchStartDist = dist;
          pinchStartMidX = midX;
          pinchStartMidY = midY;
          pinchMidX = midX;
          pinchMidY = midY;
          resetLiveZoomTransform(false);
          setZoomOriginFromViewport(midX, midY);
          scheduleZoomCheck(80);
        }
      },
      { passive: true }
    );

    window.addEventListener(
      'touchmove',
      (e) => {
        if (!e.touches || e.touches.length !== 2) return;
        const now = Date.now();
        const nativeZoomed = updateNativeZoomTracking(now);
        const { dist, midX, midY } = getTouchDistanceAndMid(e.touches);
        if (!pinchActive || pinchStartDist <= 0) {
          pinchActive = true;
          pinchEnteredElements = false;
          pinchStartDist = dist;
          pinchStartMidX = midX;
          pinchStartMidY = midY;
          pinchMidX = midX;
          pinchMidY = midY;
          resetLiveZoomTransform(false);
          setZoomOriginFromViewport(midX, midY);
          return;
        }
        pinchMidX = midX;
        pinchMidY = midY;
        const ratio = dist / pinchStartDist;
        const panX = (midX - pinchStartMidX) * 0.55;
        const panY = (midY - pinchStartMidY) * 0.55;

        if (isOverlayOpen() || isTextInsertionMode()) {
          resetLiveZoomTransform(false);
          scheduleZoomCheck(80);
          return;
        }

        if (isPageMode()) {
          if (nativeZoomed) {
            pinchStartDist = dist;
            pinchStartMidX = midX;
            pinchStartMidY = midY;
            resetLiveZoomTransform(false);
            scheduleZoomCheck(80);
            return;
          }
          if (ratio >= 1) {
            if (pinchEnteredElements || now < pageZoomInPauseUntil) {
              e.preventDefault();
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              return;
            }
            resetLiveZoomTransform(false);
            scheduleZoomCheck(80);
            return;
          }
          if (now < pageZoomOutPauseUntil) {
            e.preventDefault();
            pinchStartDist = dist;
            pinchStartMidX = midX;
            pinchStartMidY = midY;
            return;
          }
        }

        e.preventDefault();
        const canStepIn = !isPageMode();
        const canStepOut = viewMode !== 'book';

        if (now - lastModeZoomStepAt >= MODE_ZOOM_COOLDOWN_MS) {
          if (ratio >= PINCH_IN_THRESHOLD && canStepIn) {
            const wasPage = isPageMode();
            const hitX = midX - panX;
            const hitY = midY - panY;
            resetLiveZoomTransform(false);
            if (stepViewMode(1, hitX, hitY, { anchorViewportY: midY })) {
              lastModeZoomStepAt = now;
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              setZoomOriginFromViewport(midX, midY);
              if (!wasPage && isPageMode()) {
                pageZoomInPauseUntil = now + PAGE_ZOOM_PAUSE_MS;
                pageZoomOutPauseUntil = 0;
                pinchEnteredElements = true;
              }
              return;
            }
          } else if (ratio <= PINCH_OUT_THRESHOLD && canStepOut) {
            const hitX = midX - panX;
            const hitY = midY - panY;
            resetLiveZoomTransform(false);
            if (stepViewMode(-1, hitX, hitY, { anchorViewportY: midY })) {
              lastModeZoomStepAt = now;
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              pinchEnteredElements = false;
              setZoomOriginFromViewport(midX, midY);
              return;
            }
          }
        }

        const displayScale = computeDampedPreviewScale(ratio, canStepIn, canStepOut);
        applyLiveZoomTransform(displayScale, panX, panY);
      },
      { passive: false }
    );

    const handleSafariGesture = (e) => {
      const now = Date.now();
      const nativeZoomed = updateNativeZoomTracking(now);
      if (isOverlayOpen() || isTextInsertionMode()) return;
      if (!isPageMode()) {
        e.preventDefault();
        return;
      }
      if (nativeZoomed) return;
      const scale = typeof e.scale === 'number' ? e.scale : 1;
      if (
        pinchEnteredElements ||
        (scale >= 1 && now < pageZoomInPauseUntil) ||
        (scale < 1 && now < pageZoomOutPauseUntil)
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener('gesturestart', handleSafariGesture, { passive: false });
    window.addEventListener('gesturechange', handleSafariGesture, { passive: false });

    const handleTouchEnd = (e) => {
      updateNativeZoomTracking();
      if (pinchActive || liveZoomActive || !storage.preferThumbnails) {
        if (!e.touches || e.touches.length < 2) {
          pinchActive = false;
          pinchStartDist = 0;
          pinchEnteredElements = false;
          resetLiveZoomTransform(true);
        }
        scheduleZoomCheck(120);
      }
    };
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    if (window.visualViewport) {
      window.visualViewport.addEventListener(
        'resize',
        () => {
          updateNativeZoomTracking();
          syncZoomLowResMode();
        },
        { passive: true }
      );
    }
    window.addEventListener(
      'resize',
      () => {
        updateNativeZoomTracking();
        scheduleZoomCheck(80);
      },
      { passive: true }
    );

    window.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key === '0' || e.code === 'Digit0') {
        if (!isPageMode()) setLowResMode(true);
        setTimeout(() => {
          if (typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0) {
            baseDevicePixelRatio = window.devicePixelRatio;
          }
          updateNativeZoomTracking();
          syncZoomLowResMode();
        }, 150);
      } else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
        scheduleZoomCheck(120);
      }
    });
  }

  function formatStorageGb(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '-';
    if (bytes <= 0) return '0';
    const gb = bytes / 1_000_000_000;
    if (gb < 0.01) return gb.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    return gb.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  function renderR2Usage(data) {
    if (!data) {
      setR2TooltipText(
        [
          '-/10 GB',
          '-/1000000 writes',
          '-/10000000 reads',
          '-/5000 transforms',
        ].join('\n')
      );
      return;
    }
    const limitGb = Math.round((data.storageLimitBytes || 10_000_000_000) / 1_000_000_000);
    const writesLimit = data.writesLimit || 1_000_000;
    const readsLimit = data.readsLimit || 10_000_000;
    const transformsLimit = data.transformationsLimit || 5_000;

    const summaryLines = [
      `${formatStorageGb(data.storageBytes)}/${limitGb} GB`,
      `${typeof data.writes === 'number' ? data.writes : '-'}/${writesLimit} writes`,
      `${typeof data.reads === 'number' ? data.reads : '-'}/${readsLimit} reads`,
      `${typeof data.transformations === 'number' ? data.transformations : '-'}/${transformsLimit} transforms`,
    ];

    let detailText = '';
    if (data.actions && typeof data.actions === 'object') {
      const entries = Object.entries(data.actions).sort((a, b) => Number(b[1]) - Number(a[1]));
      detailText =
        entries.length > 0
          ? entries.map(([k, v]) => `${k}: ${v}`).join('\n')
          : 'no operations in window';
    }
    setR2TooltipText(
      detailText ? `${summaryLines.join('\n')}\n\n${detailText}` : summaryLines.join('\n')
    );
  }

  renderR2Usage(null);

  async function refreshR2Usage() {
    if (isSharePreview || document.hidden) return;
    if (isOffline) {
      setR2TooltipText('offline');
      return;
    }
    lastR2FetchAt = Date.now();
    const data = await storage.getR2Usage();
    if (isOffline) {
      setR2TooltipText('offline');
      return;
    }
    renderR2Usage(data);
  }

  r2Stats.addEventListener('click', (e) => {
    e.stopPropagation();
    refreshR2Usage();
  });

  async function handleBackOnline() {
    setOfflineState(false);
    if (isSharePreview || reconnectSyncRunning) return;
    if (cloud && !cloudInitDone) {
      await initCloud();
    }
    const user = cloud ? cloud.getCurrentUser() : null;
    if (!user || !user.emailVerified) return;

    reconnectSyncRunning = true;
    try {
      if (syncedUid !== user.uid) {
        await syncWithCloudOnSignIn(user);
      }
      if (syncedUid === user.uid) {
        const uploaded =
          (await storage.uploadLocalImagesInRoot(booksContainer)) +
          (await storage.uploadLocalImagesInRoot(storageContainer)) +
          (await storage.uploadLocalImagesInRoot(trashContainer));
        if (uploaded > 0) {
          syncStorageFromBooks();
          history[historyIndex] = makeSnapshot();
          saveToDB().catch(() => {});
          pendingCloudSync = true;
        }
        if (pendingCloudSync) {
          await flushCloudSync();
        }
      }
      refreshR2Usage();
    } finally {
      reconnectSyncRunning = false;
    }
  }

  setOfflineState(isOffline);

  window.addEventListener('offline', () => {
    setOfflineState(true);
  });

  window.addEventListener('online', () => {
    handleBackOnline();
  });

  window.addEventListener('bookapp:network', (e) => {
    const online = Boolean(e && e.detail && e.detail.online);
    if (!online) {
      setOfflineState(true);
    } else if (isOffline) {
      handleBackOnline();
    }
  });

  function startR2Polling() {
    if (isSharePreview) return;
    r2Stats.style.display = '';
    refreshR2Usage();
    if (r2PollTimer) clearInterval(r2PollTimer);
    r2PollTimer = setInterval(refreshR2Usage, 300000);
  }

  function stopR2Polling() {
    if (r2PollTimer) {
      clearInterval(r2PollTimer);
      r2PollTimer = null;
    }
    r2Stats.style.display = 'none';
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && r2PollTimer && Date.now() - lastR2FetchAt >= 60000) {
      refreshR2Usage();
    }
  });

  let cloudInitDone = false;
  let cloudInitPending = null;

  function getAuthUsername(user) {
    if (!user) return '';
    if (user.email) return user.email.split('@')[0];
    return user.displayName || '';
  }

  function initCloud() {
    if (!cloud || cloudInitDone) return Promise.resolve();
    if (cloudInitPending) return cloudInitPending;

    cloudInitPending = cloud
      .init(({ user }) => {
        cloudInitDone = true;
        authBtn.style.display = '';
        authBtn.disabled = false;
        if (user) {
          authBtn.textContent = 'sign out';
          authBtn.title = 'Sign out';
          shareBtn.style.display = '';
          publishBtn.style.display = '';
          sharesBtn.style.display = '';
          backupsBtn.style.display = '';
          startR2Polling();
          syncWithCloudOnSignIn(user);
        } else {
          syncedUid = null;
          syncingUid = null;
          r2ImportedUid = null;
          authBtn.textContent = 'sign in';
          authBtn.title = 'Sign in with Google';
          shareBtn.style.display = 'none';
          publishBtn.style.display = 'none';
          sharesBtn.style.display = 'none';
          backupsBtn.style.display = 'none';
          closeBackupsOverlay();
          closeSharesOverlay();
          closePublishPrompt();
          stopR2Polling();
        }
      })
      .then(() => {
        cloudInitDone = true;
      })
      .catch((err) => {
        const isNetworkErr =
          (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          (err && (err.code === 'offline' || err.name === 'TypeError'));
        if (isNetworkErr) {
          authBtn.textContent = 'sign in';
          authBtn.disabled = false;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setOfflineState(true);
          }
        } else {
          console.warn('Firebase init unavailable:', err);
          authBtn.style.display = 'none';
        }
      })
      .finally(() => {
        cloudInitPending = null;
      });

    return cloudInitPending;
  }

  if (cloud) {
    initCloud();
  } else {
    authBtn.style.display = 'none';
  }
})();
