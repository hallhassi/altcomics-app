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
    const r = el.getBoundingClientRect();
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

  function parseHtmlForLiveDom(html, useThumb = false) {
    const inertDiv = inertDoc.createElement('div');
    inertDiv.innerHTML = html || '';
    inertDiv.querySelectorAll('img[data-img-id]').forEach((img) => {
      const cached = useThumb
        ? storage.getCachedThumbnailUrl(img.dataset.imgId)
        : storage.getCachedBlobUrl(img.dataset.imgId);
      if (cached) img.setAttribute('src', cached);
      else img.removeAttribute('src');
    });
    inertDiv.querySelectorAll('img[data-r2-url]:not([data-img-id])').forEach((img) => {
      if (img.dataset.r2Url) img.setAttribute('src', storage.getDisplayUrl(img.dataset.r2Url));
    });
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
      const rawUrl = img.dataset.r2Url;
      if (!rawUrl || img.dataset.r2RawFallback === '1') return;
      const currentSrc = img.getAttribute('src') || '';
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

  const topLevel = document.createElement('div');
  topLevel.className = 'toplevel';

  const topLevelButtons = document.createElement('div');
  topLevelButtons.className = 'toplevelbuttons';

  const indexLink = document.createElement('a');
  indexLink.className = 'indexlink';
  indexLink.href = isDevHost ? './?home' : './';
  indexLink.textContent = 'index';

  const pdfBtn = document.createElement('button');
  pdfBtn.type = 'button';
  pdfBtn.className = 'pdf';
  pdfBtn.textContent = 'save as pdf';

  const darkModeBtn = document.createElement('button');
  darkModeBtn.type = 'button';
  darkModeBtn.className = 'darkmode';

  const previewBtn = document.createElement('button');
  previewBtn.type = 'button';
  previewBtn.className = 'preview';
  previewBtn.textContent = 'preview';
  previewBtn.setAttribute('aria-pressed', 'false');

  const shareBtn = document.createElement('button');
  shareBtn.type = 'button';
  shareBtn.className = 'share';
  shareBtn.textContent = 'share';
  shareBtn.style.display = 'none';

  const publishBtn = document.createElement('button');
  publishBtn.type = 'button';
  publishBtn.className = 'publish';
  publishBtn.textContent = 'publish';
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

  const publishSubmitBtn = document.createElement('button');
  publishSubmitBtn.type = 'submit';
  publishSubmitBtn.className = 'publish-go';
  publishSubmitBtn.textContent = 'ok';

  publishForm.append(publishSlugInput, publishSubmitBtn);

  const siteBtn = document.createElement('button');
  siteBtn.type = 'button';
  siteBtn.className = 'sitebutton';
  siteBtn.textContent = 'site';
  siteBtn.style.display = 'none';

  const authBtn = document.createElement('button');
  authBtn.type = 'button';
  authBtn.className = 'authbtn';
  authBtn.textContent = '...';
  authBtn.disabled = true;

  const anthologyBtn = document.createElement('button');
  anthologyBtn.type = 'button';
  anthologyBtn.className = 'anthologybutton';
  anthologyBtn.textContent = 'anthology';
  anthologyBtn.setAttribute('aria-pressed', 'false');

  const publishedBtn = document.createElement('button');
  publishedBtn.type = 'button';
  publishedBtn.className = 'publishedbutton';
  publishedBtn.textContent = 'published';
  publishedBtn.setAttribute('aria-pressed', 'false');

  const trashBtn = document.createElement('button');
  trashBtn.type = 'button';
  trashBtn.className = 'trashbutton';
  trashBtn.textContent = 'trash';

  const pageToSpreadBtn = document.createElement('button');
  pageToSpreadBtn.type = 'button';
  pageToSpreadBtn.className = 'pagetospread';
  pageToSpreadBtn.textContent = 'make spread';

  const pageNumbersBtn = document.createElement('div');
  pageNumbersBtn.className = 'pagenumbers disabled';
  pageNumbersBtn.textContent = 'page numbers';

  const filenamesBtn = document.createElement('div');
  filenamesBtn.className = 'filenames disabled';
  filenamesBtn.textContent = 'filenames';

  const bookButtonsContainer = document.createElement('div');
  bookButtonsContainer.className = 'bookbuttons';

  const classesContainer = document.createElement('div');
  classesContainer.className = 'classes';

  const r2Stats = document.createElement('div');
  r2Stats.className = 'r2';
  r2Stats.style.display = 'none';

  const r2StorageLine = document.createElement('div');
  const r2WritesLine = document.createElement('div');
  const r2ReadsLine = document.createElement('div');
  const r2TransformsLine = document.createElement('div');
  r2Stats.append(r2StorageLine, r2WritesLine, r2ReadsLine, r2TransformsLine);

  const r2Tooltip = document.createElement('div');
  r2Tooltip.className = 'r2-tooltip';
  r2Tooltip.setAttribute('role', 'tooltip');

  const toolsContainer = document.createElement('div');
  toolsContainer.className = 'tools';

  if (isSharePreview) {
    document.body.classList.add('share-preview');
    topLevelButtons.append(indexLink, darkModeBtn);
  } else {
    topLevelButtons.append(
      indexLink,
      darkModeBtn,
      previewBtn,
      shareBtn,
      publishBtn,
      publishForm,
      siteBtn,
      publishedBtn,
      trashBtn,
      pdfBtn,
      authBtn
    );
    toolsContainer.append(anthologyBtn, pageToSpreadBtn, pageNumbersBtn, filenamesBtn, classesContainer);
  }
  topLevel.append(topLevelButtons, bookButtonsContainer, r2Stats);

  const booksContainer = document.createElement('div');
  booksContainer.className = 'books';

  const anthologyContainer = document.createElement('div');
  anthologyContainer.className = 'anthology';

  const storageContainer = document.createElement('div');
  storageContainer.className = 'storage';

  const trashContainer = document.createElement('div');
  trashContainer.className = 'trash';

  const emptyTrashBtn = document.createElement('button');
  emptyTrashBtn.type = 'button';
  emptyTrashBtn.className = 'emptytrash';
  emptyTrashBtn.textContent = 'empty trash';
  trashContainer.appendChild(emptyTrashBtn);

  const sitePanel = document.createElement('div');
  sitePanel.className = 'sitepanel';

  const siteIndexHeading = document.createElement('div');
  siteIndexHeading.className = 'sitepanel-label';
  siteIndexHeading.textContent = 'index';

  const siteIndexTextarea = document.createElement('textarea');
  siteIndexTextarea.className = 'site-index-input';
  siteIndexTextarea.spellcheck = false;
  siteIndexTextarea.rows = 10;

  const siteIndexActions = document.createElement('div');
  siteIndexActions.className = 'sitepanel-actions';

  const saveIndexBtn = document.createElement('button');
  saveIndexBtn.type = 'button';
  saveIndexBtn.className = 'saveindex';
  saveIndexBtn.textContent = 'save index';
  siteIndexActions.appendChild(saveIndexBtn);

  const siteBooksHeading = document.createElement('div');
  siteBooksHeading.className = 'sitepanel-label';
  siteBooksHeading.textContent = 'published';

  const siteBooksList = document.createElement('div');
  siteBooksList.className = 'site-books-list';

  sitePanel.append(
    siteIndexHeading,
    siteIndexTextarea,
    siteIndexActions,
    siteBooksHeading,
    siteBooksList
  );

  document.body.prepend(
    topLevel,
    toolsContainer,
    booksContainer,
    anthologyContainer,
    storageContainer,
    trashContainer,
    sitePanel
  );
  if (!isSharePreview) document.body.appendChild(r2Tooltip);

  // Editor state
  let isEditorPreview = false;
  let selectedEl = null;
  let selectedEls = [];
  let selectionAnchor = null;
  let selectionFocus = null;
  let selectedHalf = 'after';
  let selectedInsertBefore = null;
  let preselectedEl = null;
  let writableEl = null;
  let droppableEl = null;
  let draggedEl = null;
  let draggedEls = [];
  let pendingDragEl = null;
  let dragHandleEl = null;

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
  let scrollSyncRaf = null;
  let pdfExporting = false;
  let shareBusy = false;

  const COLOR_SCHEME_STORAGE_KEY = 'altcomics-color-scheme';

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

  function setOfflineState(offline) {
    const next = Boolean(offline);
    const changed = next !== isOffline;
    isOffline = next;
    document.body.classList.toggle('offline', isOffline);
    if (!shareBusy) shareBtn.disabled = isOffline;
    if (isOffline && r2Stats.style.display !== 'none') {
      r2StorageLine.textContent = 'offline';
      r2WritesLine.textContent = '';
      r2ReadsLine.textContent = '';
      r2TransformsLine.textContent = '';
      setR2TooltipText('');
    }
    return changed;
  }

  function flushCloudSync() {
    if (cloudSyncTimer) {
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = null;
    }
    if (isSharePreview || isApplyingCloudState || !cloud || !cloud.getCurrentUser()) return;
    if (isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      pendingCloudSync = true;
      setOfflineState(true);
      return;
    }
    return cloud
      .saveWorkspace({
        booksHtml: getCleanBooksHTML(),
        classesHtml: getCleanClassesHTML(),
        storageHtml: getCleanStorageHTML(),
        trashHtml: getCleanTrashHTML(),
        colorScheme: colorSchemeMeta.content,
      })
      .then(() => {
        pendingCloudSync = false;
        if (isOffline) setOfflineState(false);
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
    if (isSharePreview || isApplyingCloudState || !cloud || !cloud.getCurrentUser()) return;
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
    }, 2000);
  }

  function scheduleSaveToDB() {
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
      return null;
    }
    const id = 'clip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    clipboardPool[id] = data;
    currentClipboardId = id;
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

  function createGhostPage() {
    const ghost = document.createElement('div');
    ghost.className = 'page ghost';
    return ghost;
  }

  function createSpread() {
    const spread = document.createElement('div');
    spread.className = 'spread';
    return spread;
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

  function createNewWrapper() {
    const wrapper = document.createElement('div');
    wrapper.className = 'new';

    const spreadBtn = document.createElement('button');
    spreadBtn.type = 'button';
    spreadBtn.className = 'newspread';

    const pageBtn = document.createElement('button');
    pageBtn.type = 'button';
    pageBtn.className = 'newpage';

    wrapper.append(spreadBtn, pageBtn);
    return wrapper;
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

    if (entry.imgId) {
      img.dataset.imgId = entry.imgId;
      const cached = useThumb
        ? storage.getCachedThumbnailUrl(entry.imgId)
        : entry.url || storage.getCachedBlobUrl(entry.imgId);
      if (cached) {
        img.src = cached;
      } else {
        const loader = useThumb
          ? storage.getThumbnailUrl(entry.imgId)
          : storage.getBlobUrl(entry.imgId);
        loader.then((url) => {
          if (url && img.dataset.imgId === entry.imgId) {
            img.src = url;
          } else if (!url && entry.r2Url && img.dataset.imgId === entry.imgId && !img.getAttribute('src')) {
            img.src = storage.getDisplayUrl(entry.r2Url);
          }
        });
      }
    } else if (entry.r2Url || entry.src) {
      img.src = entry.r2Url ? storage.getDisplayUrl(entry.r2Url) : entry.src;
      if (entry.mirrorToR2 && !entry.r2Url && entry.src && /^https?:\/\//i.test(entry.src)) {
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
    const srcA = a.dataset.r2Url || a.getAttribute('src') || '';
    const srcB = b.dataset.r2Url || b.getAttribute('src') || '';
    return Boolean(srcA && srcB && !srcA.startsWith('blob:') && srcA === srcB);
  }

  function cloneImgForTray(img, useThumb = false) {
    return createImgElement(
      {
        imgId: img.dataset.imgId || null,
        r2Url: img.dataset.r2Url || null,
        r2Key: img.dataset.r2Key || null,
        src: img.dataset.imgId ? null : img.dataset.r2Url || img.getAttribute('src') || img.src || '',
        alt: img.alt || '',
        filename: img.dataset.filename || '',
      },
      useThumb
    );
  }

  function removeMatchingImgs(container, img) {
    Array.from(container.querySelectorAll(':scope > img')).forEach((el) => {
      if (imagesMatch(el, img)) el.remove();
    });
  }

  function findMatchingImg(container, img) {
    return (
      Array.from(container.querySelectorAll('img')).find((el) => imagesMatch(el, img)) || null
    );
  }

  function ensureImgsInStorage(imgList) {
    if (isSharePreview || !Array.isArray(imgList) || imgList.length === 0) return;
    for (const img of imgList) {
      if (!img || img.tagName !== 'IMG') continue;
      const existing = findMatchingImg(storageContainer, img);
      if (existing) {
        if (img.dataset.r2Url && !existing.dataset.r2Url) {
          existing.dataset.r2Url = img.dataset.r2Url;
          if (!existing.dataset.imgId) existing.src = storage.getDisplayUrl(img.dataset.r2Url);
        }
        if (img.dataset.r2Key && !existing.dataset.r2Key) {
          existing.dataset.r2Key = img.dataset.r2Key;
        }
      } else {
        storageContainer.appendChild(cloneImgForTray(img, true));
      }
      removeMatchingImgs(trashContainer, img);
    }
  }

  function syncStorageFromBooks() {
    if (isSharePreview) return;
    const bookImgs = Array.from(booksContainer.querySelectorAll('img'));
    ensureImgsInStorage(bookImgs);
    Array.from(storageContainer.querySelectorAll(':scope > img')).forEach((img) => {
      removeMatchingImgs(trashContainer, img);
    });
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

  function getBooks() {
    return Array.from(booksContainer.querySelectorAll(':scope > .book'));
  }

  function getRealBooks() {
    return getBooks().filter((b) => !b.classList.contains('newbook'));
  }

  function getBookButtons() {
    return Array.from(bookButtonsContainer.querySelectorAll(':scope > .bookbutton'));
  }

  function getBookForButton(btn) {
    if (!btn || !bookButtonsContainer.contains(btn)) return null;
    const idx = getBookButtons().indexOf(btn);
    return idx !== -1 ? getBooks()[idx] || null : null;
  }

  function getButtonForBook(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return null;
    const idx = getBooks().indexOf(bookEl);
    return idx !== -1 ? getBookButtons()[idx] || null : null;
  }

  function resolveOwnerBook(el) {
    if (!el) return null;
    if (el.classList.contains('bookbutton')) return getBookForButton(el);
    return el.closest ? el.closest('.book') : null;
  }

  function getSpreads(bookEl) {
    return Array.from(bookEl.querySelectorAll(':scope > .spread'));
  }

  function getSpreadPages(spreadEl) {
    return Array.from(spreadEl.querySelectorAll(':scope > .page:not(.ghost)'));
  }

  function getRealPages(bookEl) {
    return Array.from(bookEl.querySelectorAll('.page:not(.ghost)'));
  }

  function syncNewButtons(bookEl) {
    bookEl.querySelectorAll(':scope > .new').forEach((el) => el.remove());
    const spreads = getSpreads(bookEl);
    if (spreads.length === 0) return;

    spreads[0].before(createNewWrapper());
    for (const s of spreads) s.after(createNewWrapper());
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
      if (el.classList.contains('bookbutton')) {
        const b = getBookForButton(el);
        if (b && !b.classList.contains('newbook')) {
          getRealPages(b).forEach(addPage);
        }
      } else if (el.classList.contains('spread') && booksContainer.contains(el)) {
        getSpreadPages(el).forEach(addPage);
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
      const bookEl = p.closest('.book');
      if (!bookEl) continue;
      let realPages = pagesByBook.get(bookEl);
      if (!realPages) {
        realPages = getRealPages(bookEl);
        pagesByBook.set(bookEl, realPages);
      }
      const idx = realPages.indexOf(p);
      if (idx >= 2 && idx < realPages.length - 2) {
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

  function getSelectedFilenameTargets() {
    if (isSharePreview) return [];
    const pages = [];
    const seen = new Set();
    const addPage = (p) => {
      if (p && p.classList.contains('page') && !p.classList.contains('ghost') && !seen.has(p)) {
        seen.add(p);
        pages.push(p);
      }
    };

    for (const el of getSelectedElementsInDomOrder()) {
      if (el.classList.contains('bookbutton')) {
        const b = getBookForButton(el);
        if (b && !b.classList.contains('newbook')) {
          getRealPages(b).forEach(addPage);
        }
      } else if (el.classList.contains('spread') && booksContainer.contains(el)) {
        getSpreadPages(el).forEach(addPage);
      } else if (el.classList.contains('page') && !el.classList.contains('ghost') && booksContainer.contains(el)) {
        addPage(el);
      } else if (booksContainer.contains(el)) {
        const parentPage = el.closest && el.closest('.page:not(.ghost)');
        if (parentPage) {
          addPage(parentPage);
        } else if (el.parentElement && el.parentElement.classList.contains('spread')) {
          const spreadPages = getSpreadPages(el.parentElement);
          if (spreadPages.length > 0) addPage(spreadPages[0]);
        }
      }
    }

    const targets = [];
    for (const page of pages) {
      const imgs = Array.from(page.querySelectorAll('img'));
      const spread = page.closest('.spread');
      if (spread) {
        const spreadPages = getSpreadPages(spread);
        if (spreadPages[0] === page) {
          Array.from(spread.querySelectorAll(':scope > img')).forEach((img) => imgs.push(img));
        }
      }
      const items = imgs
        .map((img) => ({ img, filename: getImgFilename(img) }))
        .filter((it) => Boolean(it.filename));
      const labels = Array.from(page.querySelectorAll(`${INPUT_SELECTOR}[data-filename-label="1"]`));
      if (items.length > 0 || labels.length > 0) {
        targets.push({ page, items, labels });
      }
    }
    return targets;
  }

  function syncFilenamesToggleUI() {
    if (isSharePreview) return;
    const targets = getSelectedFilenameTargets();
    if (targets.length === 0) {
      filenamesBtn.classList.remove('selected');
      filenamesBtn.classList.add('disabled');
      return;
    }

    const anyShown = targets.some((t) => t.labels.length > 0);
    filenamesBtn.classList.remove('disabled');
    filenamesBtn.classList.toggle('selected', anyShown);
  }

  function layoutSpreads(bookEl, realPages, spreadsList) {
    const pages = realPages.length > 0 ? realPages : [createPage()];
    const allPages = [createGhostPage(), ...pages];
    if (pages.length % 2 === 0) allPages.push(createGhostPage());

    const needed = allPages.length / 2;
    const spreads = spreadsList ? [...spreadsList] : getSpreads(bookEl);

    while (spreads.length < needed) spreads.push(createSpread());
    while (spreads.length > needed) spreads.pop().remove();

    for (let i = 0; i < needed; i++) {
      const spread = spreads[i];
      const nonPageChildren = Array.from(spread.children).filter(
        (child) => !child.classList.contains('page')
      );
      spread.replaceChildren(allPages[i * 2], allPages[i * 2 + 1], ...nonPageChildren);
    }

    migrateLegacyBookUrl(bookEl);
    bookEl.replaceChildren(...spreads);
    syncNewButtons(bookEl);
    migrateLegacyPageNumbers(bookEl);
  }

  function layoutPagesPreservingSpreadExtras(bookEl, realPages) {
    const pages = realPages.length > 0 ? realPages : [createPage()];
    const allPages = [createGhostPage(), ...pages];
    if (pages.length % 2 === 0) allPages.push(createGhostPage());
    const needed = allPages.length / 2;

    const oldSpreads = getSpreads(bookEl);
    const remainingSet = new Set(pages);
    const anchoredSpreads = [];
    const orphanedImgs = [];

    for (const oldSpread of oldSpreads) {
      const extras = Array.from(oldSpread.children).filter(
        (child) => !child.classList.contains('page')
      );
      const hasCustomClass = Array.from(oldSpread.classList).some((c) => c !== 'spread');
      if (extras.length === 0 && !hasCustomClass) continue;

      const survivingPages = getSpreadPages(oldSpread).filter((p) => remainingSet.has(p));
      if (survivingPages.length > 0) {
        anchoredSpreads.push({
          spread: oldSpread,
          extras,
          survivingPages,
          used: false,
        });
      } else {
        for (const node of extras) {
          if (node.tagName === 'IMG') orphanedImgs.push(node);
          else if (node.querySelectorAll) orphanedImgs.push(...Array.from(node.querySelectorAll('img')));
        }
      }
    }

    const pageToAnchor = new Map();
    for (const item of anchoredSpreads) {
      for (const p of item.survivingPages) {
        if (!pageToAnchor.has(p)) pageToAnchor.set(p, item);
      }
    }

    const newSpreads = [];
    for (let i = 0; i < needed; i++) {
      const leftPage = allPages[i * 2];
      const rightPage = allPages[i * 2 + 1];

      const matched = [];
      for (const p of [leftPage, rightPage]) {
        const item = pageToAnchor.get(p);
        if (item && !item.used) {
          item.used = true;
          matched.push(item);
        }
      }

      const spread = matched.length > 0 ? matched[0].spread : createSpread();
      const spreadExtras = matched.flatMap((m) => m.extras);
      spread.replaceChildren(leftPage, rightPage, ...spreadExtras);
      newSpreads.push(spread);
    }

    migrateLegacyBookUrl(bookEl);
    bookEl.replaceChildren(...newSpreads);
    syncNewButtons(bookEl);
    migrateLegacyPageNumbers(bookEl);

    if (orphanedImgs.length > 0) {
      ensureImgsInStorage(orphanedImgs);
    }
  }

  function createBook(isNewBook = false) {
    const bookEl = document.createElement('div');
    bookEl.className = isNewBook ? 'book newbook' : 'book';
    layoutSpreads(bookEl, [createPage()], []);
    return bookEl;
  }

  function isPristineNewBook(bookEl) {
    if (!bookEl || !bookEl.classList.contains('newbook')) return false;
    if (bookEl.dataset.publishSlug) return false;
    const spreads = getSpreads(bookEl);
    const realPages = getRealPages(bookEl);
    if ((realPages.length !== 1 && realPages.length !== 2) || spreads.length !== realPages.length) {
      return false;
    }
    for (const s of spreads) {
      const nonPages = Array.from(s.children).filter((c) => !c.classList.contains('page'));
      if (nonPages.length > 0) return false;
    }
    return realPages.every(
      (p) => p.children.length === 0 && (p.textContent || '').trim().length === 0
    );
  }

  function ensureTrailingBook() {
    const books = getBooks();
    books.forEach((b, idx) => {
      if (b.classList.contains('newbook')) {
        const isLast = idx === books.length - 1;
        if (!isLast || !isPristineNewBook(b)) {
          b.classList.remove('newbook');
        }
      }
    });

    const updated = getBooks();
    const lastBook = updated[updated.length - 1];
    if (!lastBook || !lastBook.classList.contains('newbook')) {
      booksContainer.appendChild(createBook(true));
    }
  }

  function isPublishedView() {
    return document.body.classList.contains('published-open');
  }

  function isBookVisibleInCurrentView(bookEl) {
    if (!bookEl || bookEl.classList.contains('newbook')) return false;
    return isPublishedView()
      ? bookEl.classList.contains('published')
      : !bookEl.classList.contains('published');
  }

  function getVisibleRealBooks() {
    return getRealBooks().filter(isBookVisibleInCurrentView);
  }

  function getVisibleBookButtons() {
    return getBookButtons().filter((btn) => {
      const b = getBookForButton(btn);
      if (!b) return false;
      if (isPublishedView()) {
        return !b.classList.contains('newbook') && b.classList.contains('published');
      }
      return !b.classList.contains('published');
    });
  }

  function syncViewModeButtons() {
    publishedBtn.setAttribute(
      'aria-pressed',
      document.body.classList.contains('published-open') ? 'true' : 'false'
    );
    anthologyBtn.setAttribute(
      'aria-pressed',
      document.body.classList.contains('anthology-open') ? 'true' : 'false'
    );
  }

  let anthologySourceToClone = new WeakMap();
  let anthologyCloneToSource = new WeakMap();

  function getViewportAnchor(bookEl) {
    if (!bookEl) return null;
    const spreads = getSpreads(bookEl);
    if (spreads.length === 0) return null;

    const refY = Math.min(window.innerHeight * 0.35, 240);
    let bestSpread = null;
    let bestDist = Infinity;
    let bestTop = 0;

    for (const s of spreads) {
      const r = s.getBoundingClientRect();
      if (r.height <= 0) continue;
      if (r.top <= refY && r.bottom >= refY) {
        bestSpread = s;
        bestTop = r.top;
        break;
      }
      const dist = r.top > refY ? r.top - refY : refY - r.bottom;
      if (dist < bestDist) {
        bestDist = dist;
        bestSpread = s;
        bestTop = r.top;
      }
    }
    if (!bestSpread) return null;
    const page = getSpreadPages(bestSpread)[0] || null;
    return page ? { page, viewportTop: bestTop } : null;
  }

  function scrollPageToViewportTop(pageEl, viewportTop) {
    const spreadEl = pageEl && pageEl.closest ? pageEl.closest('.spread') : null;
    if (!spreadEl) return false;
    const r = spreadEl.getBoundingClientRect();
    const targetY = Math.max(0, window.scrollY + r.top - viewportTop);
    window.scrollTo({ top: targetY, behavior: 'instant' });
    return true;
  }

  function renderAnthology() {
    anthologySourceToClone = new WeakMap();
    anthologyCloneToSource = new WeakMap();

    const unpublishedBooks = getBooks().filter(
      (b) => !b.classList.contains('newbook') && !b.classList.contains('published')
    );
    const clonedPages = [];
    const extrasByAnchor = new Map();

    for (const bookEl of unpublishedBooks) {
      for (const spread of getSpreads(bookEl)) {
        const spreadRealPages = getSpreadPages(spread);
        const extras = Array.from(spread.children).filter((c) => !c.classList.contains('page'));
        let firstCloned = null;
        for (const p of spreadRealPages) {
          const clone = p.cloneNode(true);
          clone.classList.remove('selected', 'preselected', 'writeable', 'droppable', 'moving');
          clone.removeAttribute('draggable');
          stripTransientClasses(clone);
          clone.querySelectorAll('.selected, .writeable').forEach((el) => {
            el.classList.remove('selected', 'writeable');
          });
          clone.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
            el.contentEditable = 'false';
          });
          clone.querySelectorAll('img').forEach((img) => {
            img.draggable = false;
          });
          anthologySourceToClone.set(p, clone);
          anthologyCloneToSource.set(clone, { bookEl, pageEl: p });
          if (!firstCloned) firstCloned = clone;
          clonedPages.push(clone);
        }
        if (extras.length > 0 && firstCloned) {
          const clonedExtras = extras.map((node) => {
            const c = node.cloneNode(true);
            c.classList.remove('selected', 'preselected', 'writeable', 'droppable', 'moving');
            c.removeAttribute('draggable');
            if (c.matches && c.matches(INPUT_SELECTOR)) c.contentEditable = 'false';
            if (c.tagName === 'IMG') c.draggable = false;
            return c;
          });
          extrasByAnchor.set(firstCloned, clonedExtras);
        }
      }
    }

    if (clonedPages.length === 0) {
      anthologyContainer.replaceChildren();
      return;
    }

    const anthologyBook = document.createElement('div');
    anthologyBook.className = 'book currentbook';

    const allPages = [createGhostPage(), ...clonedPages];
    if (clonedPages.length % 2 === 0) allPages.push(createGhostPage());

    for (let i = 0; i < allPages.length; i += 2) {
      const leftPage = allPages[i];
      const rightPage = allPages[i + 1];
      const spread = createSpread();
      spread.append(leftPage, rightPage);
      const leftExtras = extrasByAnchor.get(leftPage);
      const rightExtras = extrasByAnchor.get(rightPage);
      if (leftExtras) spread.append(...leftExtras);
      if (rightExtras) spread.append(...rightExtras);
      anthologyBook.appendChild(spread);
    }

    storage.hydrateImages(anthologyBook);
    anthologyContainer.replaceChildren(anthologyBook);
  }

  function closeAnthologyPreservingPosition() {
    const anthologyBook = anthologyContainer.querySelector(':scope > .book');
    const anchor = getViewportAnchor(anthologyBook);
    const source = anchor ? anthologyCloneToSource.get(anchor.page) : null;

    document.body.classList.remove('anthology-open');
    anthologyContainer.replaceChildren();
    syncViewModeButtons();

    if (source && booksContainer.contains(source.bookEl) && !source.bookEl.classList.contains('published')) {
      setCurrentBook(source.bookEl);
      if (!scrollPageToViewportTop(source.pageEl, anchor.viewportTop)) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    } else {
      setCurrentBook();
    }
  }

  function getCurrentBook() {
    const visibleBooks = getVisibleRealBooks();
    if (visibleBooks.length === 0) return null;
    return visibleBooks.find((b) => b.classList.contains('currentbook')) || visibleBooks[0];
  }

  function setCurrentBook(bookEl = null) {
    const books = getBooks();
    let target =
      bookEl && booksContainer.contains(bookEl) && isBookVisibleInCurrentView(bookEl)
        ? bookEl
        : getCurrentBook();

    if (target && !isBookVisibleInCurrentView(target)) target = null;

    const targetIdx = target ? books.indexOf(target) : -1;
    books.forEach((b, idx) => b.classList.toggle('currentbook', idx === targetIdx));
    getBookButtons().forEach((btn, idx) => btn.classList.toggle('currentbookbutton', idx === targetIdx));
    return target;
  }

  function scrollToBookInstant(bookEl) {
    if (!bookEl) return;
    setCurrentBook(bookEl);
    window.scrollTo({ top: 0, behavior: 'instant' });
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

  function syncUserClassStyles() {
    const rules = [];
    for (const el of getUserClassElements()) {
      const cls = el.dataset.className;
      const css = (el.textContent || '').trim();
      if (cls && css) rules.push(`.${cls} {\n${css}\n}`);
    }
    userClassesStyle.textContent = rules.join('\n\n');
  }

  function resolveClassTarget(el) {
    if (!el) return null;
    if (el.classList.contains('bookbutton')) return getBookForButton(el);
    if (
      el.classList.contains('spread') ||
      (el.classList.contains('page') && !el.classList.contains('ghost')) ||
      el.tagName === 'IMG' ||
      el.matches(INPUT_SELECTOR)
    ) {
      return el;
    }
    return null;
  }

  function getSelectedClassTargets() {
    if (selectedEls.length === 0) return [];
    if (selectedEls.some((el) => classesContainer.contains(el))) return [];
    const seen = new Set();
    const targets = [];
    for (const el of selectedEls) {
      const t = resolveClassTarget(el);
      if (t && !seen.has(t)) {
        seen.add(t);
        targets.push(t);
      }
    }
    return targets;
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
  }

  function removeUserClassEverywhere(className) {
    if (!className) return;
    const sel = '.' + CSS.escape(className);
    booksContainer.querySelectorAll(sel).forEach((el) => el.classList.remove(className));
    bookButtonsContainer.querySelectorAll(sel).forEach((el) => el.classList.remove(className));
  }

  function stripTransientClasses(root) {
    root.querySelectorAll('.preselected, .droppable, .moving').forEach((el) => {
      el.classList.remove('preselected', 'droppable', 'moving');
    });
  }

  function cloneFirstPageForButton(bookEl) {
    const firstPage = bookEl.querySelector('.page:not(.ghost)');
    if (!firstPage) return null;
    const clone = firstPage.cloneNode(true);
    delete clone.dataset.pageNumber;
    clone.classList.remove('selected', 'preselected', 'writeable', 'droppable', 'moving');
    clone.removeAttribute('draggable');
    stripTransientClasses(clone);
    clone.querySelectorAll('.selected, .writeable').forEach((el) => {
      el.classList.remove('selected', 'writeable');
    });
    clone.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    storage.hydrateImages(clone, true);
    return clone;
  }

  function syncBookButtons() {
    const prevSelectedBooks = selectedEls
      .filter((el) => bookButtonsContainer.contains(el))
      .map((btn) => getBookForButton(btn))
      .filter(Boolean);
    const prevAnchorBook =
      selectionAnchor && bookButtonsContainer.contains(selectionAnchor)
        ? getBookForButton(selectionAnchor)
        : null;
    const prevFocusBook =
      selectionFocus && bookButtonsContainer.contains(selectionFocus)
        ? getBookForButton(selectionFocus)
        : null;

    const books = getBooks();
    const currentBook = getCurrentBook();

    const divs = books.map((bookEl, idx) => {
      const div = document.createElement('div');
      const classes = ['bookbutton'];
      if (bookEl.classList.contains('newbook')) classes.push('newbook');
      if (bookEl.classList.contains('published')) classes.push('published');
      if (bookEl === currentBook) classes.push('currentbookbutton');
      div.className = classes.join(' ');
      div.dataset.bookIndex = String(idx);
      const pageClone = cloneFirstPageForButton(bookEl);
      if (pageClone) div.appendChild(pageClone);
      return div;
    });

    bookButtonsContainer.replaceChildren(...divs);
    setCurrentBook(currentBook);

    if (prevSelectedBooks.length > 0) {
      const remapped = [];
      for (const b of prevSelectedBooks) {
        if (!booksContainer.contains(b)) continue;
        const newIdx = books.indexOf(b);
        const newBtn = divs[newIdx] || null;
        if (newBtn && !remapped.includes(newBtn)) {
          newBtn.classList.add('selected');
          remapped.push(newBtn);
        }
      }
      selectedEls = remapped;
      const remapOne = (b) => {
        if (!b || !booksContainer.contains(b)) return null;
        const btn = divs[books.indexOf(b)] || null;
        return btn && remapped.includes(btn) ? btn : null;
      };
      selectionAnchor = remapOne(prevAnchorBook) || remapped[0] || null;
      selectionFocus = remapOne(prevFocusBook) || remapped[remapped.length - 1] || null;
      selectedEl = selectionFocus;
    }
  }

  // Snapshots & Undo/Redo
  function getCleanBooksHTML() {
    const clone = inertDoc.importNode(booksContainer, true);
    stripTransientClasses(clone);
    migrateLegacyPageNumbers(clone);
    storage.dehydrateImages(clone);
    clone.querySelectorAll('.book > .url, .book > .publish').forEach((n) => n.remove());
    clone.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    return clone.innerHTML;
  }

  function getCleanClassesHTML() {
    const clone = inertDoc.importNode(classesContainer, true);
    stripTransientClasses(clone);
    clone.querySelectorAll('.selected, .writeable').forEach((el) => {
      el.classList.remove('selected', 'writeable');
    });
    clone.querySelectorAll(CLASS_ITEM_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    return clone.innerHTML;
  }

  function getCleanTrayHTML(container) {
    const temp = inertDoc.createElement('div');
    Array.from(container.querySelectorAll(':scope > img')).forEach((img) => {
      const clone = inertDoc.importNode(img, true);
      clone.classList.remove('selected', 'preselected', 'droppable', 'moving');
      clone.removeAttribute('draggable');
      temp.appendChild(clone);
    });
    storage.dehydrateImages(temp);
    return temp.innerHTML;
  }

  function getCleanStorageHTML() {
    return getCleanTrayHTML(storageContainer);
  }

  function getCleanTrashHTML() {
    return getCleanTrayHTML(trashContainer);
  }

  function makeSnapshot() {
    const allBookButtons = getBookButtons();
    const selectedBookButtonIndices = selectedEls
      .filter((el) => bookButtonsContainer.contains(el))
      .map((btn) => allBookButtons.indexOf(btn))
      .filter((idx) => idx >= 0);
    const selectedBookButtonIdx =
      selectedBookButtonIndices.length > 0
        ? selectedBookButtonIndices[selectedBookButtonIndices.length - 1]
        : -1;
    return {
      html: getCleanBooksHTML(),
      classesHTML: getCleanClassesHTML(),
      storageHTML: getCleanStorageHTML(),
      trashHTML: getCleanTrashHTML(),
      clipboardId: currentClipboardId,
      selectedBookButtonIdx,
      selectedBookButtonIndices,
    };
  }

  function recordChange(mutate, afterSync) {
    history[historyIndex] = makeSnapshot();
    history.splice(historyIndex + 1);

    mutate();

    ensureTrailingBook();
    ensureNewClass();
    syncUserClassStyles();
    syncBookButtons();
    syncStorageFromBooks();
    if (afterSync) afterSync();
    syncClassSelectionUI();
    syncPageNumbersToggleUI();
    syncFilenamesToggleUI();

    history.push(makeSnapshot());
    historyIndex++;

    if (history.length > MAX_HISTORY) {
      const excess = history.length - MAX_HISTORY;
      history.splice(0, excess);
      historyIndex = Math.max(0, historyIndex - excess);
      pruneClipboardPool();
      storage.gcOrphanedImages(document.body, history, clipboardPool, saveToDB);
    } else {
      scheduleSaveToDB();
    }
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
    });
    ensureNewClass();
    syncUserClassStyles();

    if (typeof snap.storageHTML === 'string') {
      storageContainer.replaceChildren(parseHtmlForLiveDom(snap.storageHTML, true));
      stripTransientClasses(storageContainer);
      storage.hydrateImages(storageContainer, true);
      storageContainer.querySelectorAll('img').forEach((img) => {
        img.draggable = false;
      });
    } else if (runCleanupOnBooks) {
      storageContainer.replaceChildren();
    }

    if (typeof snap.trashHTML === 'string') {
      const tempTrash = document.createElement('div');
      tempTrash.appendChild(parseHtmlForLiveDom(snap.trashHTML, true));
      stripTransientClasses(tempTrash);
      storage.hydrateImages(tempTrash, true);
      const trashedImgs = Array.from(tempTrash.querySelectorAll('img'));
      trashedImgs.forEach((img) => {
        img.draggable = false;
      });
      trashContainer.replaceChildren(emptyTrashBtn, ...trashedImgs);
    } else if (runCleanupOnBooks) {
      trashContainer.replaceChildren(emptyTrashBtn);
    }

    if (runCleanupOnBooks) {
      getBooks().forEach((b) => syncNewButtons(b));
      ensureTrailingBook();
    }
    getBooks().forEach((b) => {
      migrateLegacyBookUrl(b);
      if (b.dataset.publishSlug && !b.classList.contains('published')) {
        b.classList.add('published');
      }
      migrateLegacyPageNumbers(b);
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

    const bookBtnIndices = Array.isArray(snap.selectedBookButtonIndices)
      ? snap.selectedBookButtonIndices
      : typeof snap.selectedBookButtonIdx === 'number' && snap.selectedBookButtonIdx >= 0
        ? [snap.selectedBookButtonIdx]
        : [];

    if (bookBtnIndices.length > 0) {
      const allBtns = getBookButtons();
      const restoredBtns = bookBtnIndices.map((idx) => allBtns[idx]).filter(Boolean);
      if (restoredBtns.length > 0) {
        applySelectedState(
          restoredBtns,
          restoredBtns[0],
          restoredBtns[restoredBtns.length - 1],
          'after',
          null
        );
      }
    } else {
      const restored = Array.from(booksContainer.querySelectorAll('.selected'))
        .concat(Array.from(storageContainer.querySelectorAll('.selected')))
        .concat(Array.from(trashContainer.querySelectorAll('.selected')))
        .filter((el) => isManagedElement(el));
      if (restored.length > 0) {
        applySelectedState(
          restored,
          restored[0],
          restored[restored.length - 1],
          'after',
          null
        );
      }
    }

    setCurrentBook();
    if (document.body.classList.contains('anthology-open')) {
      renderAnthology();
    }
    syncClassSelectionUI();
    syncPageNumbersToggleUI();
    syncFilenamesToggleUI();

    selectedHalf = 'after';
    selectedInsertBefore = null;
    writableEl = booksContainer.querySelector('.writeable');
    preselectedEl = null;
    droppableEl = null;
    draggedEl = null;
    draggedEls = [];
    pendingDragEl = null;
    dragHandleEl = null;
  }

  function restoreHistory(index) {
    if (index < 0 || index >= history.length) return;
    historyIndex = index;
    applySnapshot(history[historyIndex]);
    scheduleSaveToDB();
  }

  // Selection, writability & drag state
  function isManagedElement(el) {
    return Boolean(
      el &&
        (booksContainer.contains(el) ||
          el === storageContainer ||
          (el.tagName === 'IMG' && storageContainer.contains(el)) ||
          (el.tagName === 'IMG' && trashContainer.contains(el)) ||
          (el.classList.contains('bookbutton') && bookButtonsContainer.contains(el)) ||
          (el.matches && el.matches(CLASS_ITEM_SELECTOR) && classesContainer.contains(el)))
    );
  }

  function getSelectionDomain(el) {
    if (!el || !isManagedElement(el)) return null;
    if (el === storageContainer || el.classList.contains('newclass')) {
      return { key: 'singleton', chain: [el] };
    }
    if (el.classList.contains('userclass') && classesContainer.contains(el)) {
      return { key: 'userclass', chain: getUserClassElements() };
    }
    if (el.classList.contains('bookbutton') && bookButtonsContainer.contains(el)) {
      const bookEl = getBookForButton(el);
      if (!bookEl || isPristineNewBook(bookEl)) {
        return { key: 'singleton', chain: [el] };
      }
      const realBtns = getBookButtons().filter((btn) => {
        const b = getBookForButton(btn);
        return Boolean(b && isBookVisibleInCurrentView(b));
      });
      return { key: 'bookbutton', chain: realBtns };
    }
    if (el.tagName === 'IMG' && storageContainer.contains(el)) {
      return {
        key: 'storage-img',
        chain: Array.from(storageContainer.querySelectorAll(':scope > img')),
      };
    }
    if (el.tagName === 'IMG' && trashContainer.contains(el)) {
      return {
        key: 'trash-img',
        chain: Array.from(trashContainer.querySelectorAll(':scope > img')),
      };
    }
    const bookEl = el.closest && el.closest('.book');
    if (!bookEl || !booksContainer.contains(bookEl)) {
      return { key: 'singleton', chain: [el] };
    }
    const bookIdx = getBooks().indexOf(bookEl);
    if (el.classList.contains('spread')) {
      return { key: `book:${bookIdx}:spread`, chain: getSpreads(bookEl) };
    }
    if (el.classList.contains('page') && !el.classList.contains('ghost')) {
      return { key: `book:${bookIdx}:page`, chain: getRealPages(bookEl) };
    }
    if (el.tagName === 'IMG' && el.parentElement && el.parentElement.classList.contains('spread')) {
      return {
        key: `book:${bookIdx}:spread-img`,
        chain: Array.from(bookEl.querySelectorAll(':scope > .spread > img')),
      };
    }
    return {
      key: `book:${bookIdx}:content`,
      chain: Array.from(
        bookEl.querySelectorAll('.page:not(.ghost) > img, .page:not(.ghost) > .input')
      ),
    };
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

  function applySelectedState(els, anchor = null, focus = null, half = 'after', insertBefore = null) {
    const nextEls = [];
    const nextSet = new Set();
    for (const el of els || []) {
      if (el && !nextSet.has(el) && isManagedElement(el)) {
        nextSet.add(el);
        nextEls.push(el);
      }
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

    if (selectedEl) {
      const ownerBook = resolveOwnerBook(selectedEl);
      if (ownerBook && !ownerBook.classList.contains('newbook')) {
        setCurrentBook(ownerBook);
      }
    }

    syncClassSelectionUI();
    syncPageNumbersToggleUI();
    syncFilenamesToggleUI();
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
    const isShift = Boolean(e && e.shiftKey);
    const isMod = Boolean(e && (e.metaKey || e.ctrlKey));
    if (isShift) {
      selectRangeTo(target, half, insertBefore, isMod);
    } else if (isMod) {
      toggleSelectedItem(target, half, insertBefore);
    } else {
      setSelected(target, half, insertBefore);
    }
  }

  function setWritable(el, caretMode = false) {
    if (writableEl && writableEl !== el) {
      writableEl.classList.remove('writeable');
      if (
        (writableEl.matches(INPUT_SELECTOR) || writableEl.matches(CLASS_ITEM_SELECTOR)) &&
        !(selectedEls.length === 1 && selectedEls[0] === writableEl)
      ) {
        writableEl.contentEditable = 'false';
      }
    }

    writableEl = el;
    if (writableEl) {
      writableEl.classList.add('writeable');
      if (writableEl.matches(INPUT_SELECTOR) || writableEl.matches(CLASS_ITEM_SELECTOR)) {
        writableEl.contentEditable = 'true';
      }
      const ownerBook = resolveOwnerBook(writableEl);
      if (ownerBook && !ownerBook.classList.contains('newbook')) {
        setCurrentBook(ownerBook);
      }
      if (caretMode === 'end' || caretMode === 'start') {
        placeCaret(writableEl, caretMode);
      } else {
        writableEl.focus();
      }
    }
  }

  function clearPreselected() {
    if (preselectedEl) {
      preselectedEl.classList.remove('preselected');
      preselectedEl = null;
    }
  }

  function setDroppable(el) {
    if (droppableEl === el) return;
    if (droppableEl) droppableEl.classList.remove('droppable');
    droppableEl = el;
    if (droppableEl) droppableEl.classList.add('droppable');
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
  const HIT_MARGIN = 40;

  function isPointInRect(x, y, r) {
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  function getBookChildCandidatesAtPoint(spread, page, x, y) {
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
      // Also catch any sibling page child whose bounding box overlaps (x, y)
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

    const spreadChildren = Array.from(spread.children).filter(
      (c) => !c.classList.contains('page')
    );
    for (let i = spreadChildren.length - 1; i >= 0; i--) {
      const child = spreadChildren[i];
      if (isPointInRect(x, y, child.getBoundingClientRect())) {
        addCandidate(child);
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
        ? { hasModifier: options, allowCycle: true, preferSelected: false }
        : {
            hasModifier: Boolean(options && options.hasModifier),
            allowCycle: options && options.allowCycle !== undefined ? Boolean(options.allowCycle) : true,
            preferSelected: Boolean(options && options.preferSelected),
          };

    const topEl = document.elementFromPoint(x, y);
    if (topEl && (topLevel.contains(topEl) || toolsContainer.contains(topEl))) {
      const classItem = topEl.closest && topEl.closest(CLASS_ITEM_SELECTOR);
      if (classItem && classesContainer.contains(classItem)) return classItem;

      const bookBtn = topEl.closest && topEl.closest('.bookbutton');
      if (bookBtn && bookButtonsContainer.contains(bookBtn)) return bookBtn;

      return null;
    }

    if (topEl && storageContainer.contains(topEl)) {
      const storageImg = topEl.closest && topEl.closest('img');
      if (storageImg && storageContainer.contains(storageImg)) return storageImg;
      return storageContainer;
    }

    if (topEl && trashContainer.contains(topEl)) {
      const trashImg = topEl.closest && topEl.closest('img');
      if (trashImg && trashContainer.contains(trashImg)) return trashImg;
      return null;
    }

    if (topEl && (sitePanel.contains(topEl) || anthologyContainer.contains(topEl))) return null;
    if (topEl && topEl.closest && topEl.closest('.new')) {
      return null;
    }
    if (
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('site-open') ||
      document.body.classList.contains('anthology-open')
    ) {
      return null;
    }

    const visibleBooks = getBooks().filter((b) => {
      if (b.classList.contains('newbook')) return false;
      const br = b.getBoundingClientRect();
      return br.width > 0 && br.height > 0;
    });

    for (const bookEl of visibleBooks) {
      const br = bookEl.getBoundingClientRect();
      if (
        x < br.left - HIT_MARGIN ||
        x > br.right + HIT_MARGIN ||
        y < br.top - HIT_MARGIN ||
        y > br.bottom + HIT_MARGIN
      ) {
        continue;
      }

      const spreads = getSpreads(bookEl);
      const rects = spreads.map((s) => s.getBoundingClientRect());

      for (let i = 0; i < spreads.length; i++) {
        const spread = spreads[i];
        const r = rects[i];
        if (r.width === 0 || r.height === 0) continue;

        const zoneTop =
          i > 0
            ? Math.max(r.top - HIT_MARGIN, (rects[i - 1].bottom + r.top) / 2)
            : r.top - HIT_MARGIN;
        const zoneBottom =
          i < spreads.length - 1
            ? Math.min(r.bottom + HIT_MARGIN, (r.bottom + rects[i + 1].top) / 2)
            : r.bottom + HIT_MARGIN;

        if (x < r.left - HIT_MARGIN || x > r.right + HIT_MARGIN || y < zoneTop || y > zoneBottom) {
          continue;
        }

        const pages = Array.from(spread.children).filter((c) => c.classList.contains('page'));
        const leftPage = pages[0] || null;
        const rightPage = pages[1] || null;

        const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
        const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;

        // 40px beveled border around the spread split along 45-degree corner diagonals
        if (dx > 0 || dy > 0) {
          if (dy > dx) return spread;
          if (x < r.left) {
            return leftPage && !leftPage.classList.contains('ghost') ? leftPage : null;
          }
          return rightPage && !rightPage.classList.contains('ghost') ? rightPage : null;
        }

        // Inside the spread: resolve page and overlapping children
        let hitPage = null;
        if (leftPage && !leftPage.classList.contains('ghost') && isPointInRect(x, y, leftPage.getBoundingClientRect())) {
          hitPage = leftPage;
        } else if (rightPage && !rightPage.classList.contains('ghost') && isPointInRect(x, y, rightPage.getBoundingClientRect())) {
          hitPage = rightPage;
        }

        const candidates = getBookChildCandidatesAtPoint(spread, hitPage, x, y);
        if (candidates.length > 0) {
          return pickChildCandidate(candidates, opts);
        }

        return hitPage;
      }
    }

    return null;
  }

  function getDropTargetAtPoint(x, y) {
    const topEl = document.elementFromPoint(x, y);
    const dragged = draggedEl;
    const movingList = draggedEls.length > 0 ? draggedEls : dragged ? [dragged] : [];
    const movingSet = new Set(movingList);
    const draggedBook =
      dragged && dragged.classList.contains('bookbutton') ? getBookForButton(dragged) : null;
    const draggedBooks = draggedBook
      ? movingList.map((el) => getBookForButton(el)).filter(Boolean)
      : [];

    if (dragged && dragged.classList.contains('userclass')) {
      const el = getTargetAtPoint(x, y, { hasModifier: false, allowCycle: false });
      if (!el || classesContainer.contains(el) || el === storageContainer || storageContainer.contains(el) || trashContainer.contains(el)) {
        return null;
      }
      return resolveClassTarget(el) ? el : null;
    }

    const bookBtn = topEl && topEl.closest ? topEl.closest('.bookbutton') : null;
    if (bookBtn && bookButtonsContainer.contains(bookBtn)) {
      const targetBook = getBookForButton(bookBtn);
      if (!targetBook) return null;
      if (draggedBooks.includes(targetBook)) return null;
      return bookBtn;
    }

    if (draggedBook) return null;

    const el = getTargetAtPoint(x, y, { hasModifier: false, allowCycle: false });
    if (!el || movingSet.has(el)) return null;

    if (trashContainer.contains(el)) return null;

    if (el === storageContainer || storageContainer.contains(el)) {
      if (movingList.length === 0 || movingList.every((m) => m.tagName === 'IMG')) return el;
      return null;
    }

    if (dragged && dragged.classList.contains('spread')) {
      const targetSpread = el.classList.contains('spread') ? el : el.closest('.spread');
      return targetSpread && booksContainer.contains(targetSpread) && !movingSet.has(targetSpread)
        ? targetSpread
        : null;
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

    const hasDraggedInput = movingList.some((m) => m.matches && m.matches(INPUT_SELECTOR));
    if (hasDraggedInput) {
      if (el.classList.contains('page') && !el.classList.contains('ghost')) return el;
      if (el.matches(INPUT_SELECTOR) || (el.tagName === 'IMG' && el.closest('.page:not(.ghost)'))) {
        return el;
      }
      const parentPage = el.closest('.page:not(.ghost)');
      return parentPage && booksContainer.contains(parentPage) ? parentPage : null;
    }

    if (el.classList.contains('spread')) return el;
    if (el.classList.contains('page') && !el.classList.contains('ghost')) return el;
    if (el.matches(INPUT_SELECTOR) || el.tagName === 'IMG') return el;

    const parentPage = el.closest('.page:not(.ghost)');
    if (parentPage && booksContainer.contains(parentPage)) return parentPage;
    const parentSpread = el.closest('.spread');
    if (parentSpread && booksContainer.contains(parentSpread)) return parentSpread;

    return null;
  }

  // Content placement & reordering
  function appendPagesToBook(bookEl, newPages) {
    const pristine = isPristineNewBook(bookEl);
    const realPages = pristine ? [] : getRealPages(bookEl);
    realPages.push(...newPages);
    if (pristine) {
      bookEl.classList.remove('newbook');
      layoutSpreads(bookEl, realPages, []);
    } else {
      layoutPagesPreservingSpreadExtras(bookEl, realPages);
    }
  }

  function placeContentAtTarget(target, el, position = 'after', beforeNode = null) {
    if (!el) return;
    placeOrderedElementsAtTarget(target, [el], position, beforeNode, false);
  }

  function insertDroppedEntriesAtTarget(target, entries, position = 'after', beforeNode = null) {
    if (!entries.length) return;
    const resolvedTarget = target.classList.contains('bookbutton')
      ? getBookForButton(target)
      : target;
    if (!resolvedTarget) return;

    const isStorageTarget =
      resolvedTarget === storageContainer || storageContainer.contains(resolvedTarget);
    const filteredEntries = isStorageTarget
      ? entries.filter((entry) => entry.kind === 'img')
      : entries;
    if (!filteredEntries.length) return;

    const wasNewBook =
      resolvedTarget.classList.contains('book') && isPristineNewBook(resolvedTarget);

    recordChange(
      () => {
        if (resolvedTarget === storageContainer) {
          for (const entry of filteredEntries) {
            placeContentAtTarget(storageContainer, createElementFromEntry(entry), 'after');
          }
          return;
        }

        if (resolvedTarget.classList.contains('book')) {
          const newPages = filteredEntries.map((entry) => {
            const page = createPage();
            page.appendChild(createElementFromEntry(entry));
            return page;
          });
          appendPagesToBook(resolvedTarget, newPages);
          return;
        }

      if (resolvedTarget.classList.contains('page')) {
        const ref = beforeNode && beforeNode.parentElement === resolvedTarget ? beforeNode : null;
        for (const entry of filteredEntries) {
          const el = createElementFromEntry(entry);
          if (ref) resolvedTarget.insertBefore(el, ref);
          else resolvedTarget.appendChild(el);
        }
        return;
      }

      let anchor = resolvedTarget;
      let curPos = position;
      for (const entry of filteredEntries) {
        const el = createElementFromEntry(entry);
        placeContentAtTarget(anchor, el, curPos);
        if (
          anchor.matches(INPUT_SELECTOR) ||
          (anchor.tagName === 'IMG' &&
            anchor.parentElement &&
            !anchor.parentElement.classList.contains('spread'))
        ) {
          anchor = el;
          curPos = 'after';
        }
      }
      },
      wasNewBook
        ? () => {
            document.body.classList.remove('published-open', 'anthology-open', 'trash-open', 'site-open');
            syncViewModeButtons();
            setCurrentBook(resolvedTarget);
            setSelected(getButtonForBook(resolvedTarget));
            scrollToBookInstant(resolvedTarget);
          }
        : undefined
    );
  }

  function moveBooksToTarget(movingBooksInput, targetBook) {
    const movingBooks = (Array.isArray(movingBooksInput) ? movingBooksInput : [movingBooksInput]).filter(
      (b) => b && !isPristineNewBook(b) && b !== targetBook
    );
    if (movingBooks.length === 0 || !targetBook) return;
    const movingSet = new Set(movingBooks);
    if (movingSet.has(targetBook)) return;

    recordChange(
      () => {
        const books = getBooks();
        const orderedMoving = books.filter((b) => movingSet.has(b));
        if (orderedMoving.length === 0) return;

        const targetIsTrailing = isPristineNewBook(targetBook);
        const origTargetIdx = books.indexOf(targetBook);
        const origFirstIdx = books.indexOf(orderedMoving[0]);
        if (origTargetIdx === -1) return;

        const remaining = books.filter((b) => !movingSet.has(b));
        let insertIdx;
        if (targetIsTrailing) {
          insertIdx = Math.max(0, remaining.length - 1);
        } else {
          const targetInRemaining = remaining.indexOf(targetBook);
          if (targetInRemaining === -1) return;
          insertIdx = origFirstIdx < origTargetIdx ? targetInRemaining + 1 : targetInRemaining;
        }
        remaining.splice(insertIdx, 0, ...orderedMoving);
        booksContainer.replaceChildren(...remaining);
      },
      () => {
        setCurrentBook(movingBooks[0]);
        const btns = movingBooks.map((b) => getButtonForBook(b)).filter(Boolean);
        setSelectedMany(btns);
      }
    );
  }

  function movePages(movingPagesInput, dstBook, targetPage = null) {
    const rawPages = Array.isArray(movingPagesInput) ? movingPagesInput : [movingPagesInput];
    const movingPages = rawPages.filter(
      (p) => p && p.classList.contains('page') && !p.classList.contains('ghost')
    );
    if (movingPages.length === 0 || !dstBook) return;
    const srcBook = movingPages[0].closest('.book');
    if (!srcBook) return;

    const srcRealPages = getRealPages(srcBook);
    const movingSet = new Set(movingPages);
    if (targetPage && movingSet.has(targetPage)) return;
    const orderedMoving = srcRealPages.filter((p) => movingSet.has(p));
    if (orderedMoving.length === 0) return;

    if (srcBook !== dstBook && srcRealPages.length - orderedMoving.length < 1) return;

    recordChange(() => {
      if (srcBook === dstBook) {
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
        layoutPagesPreservingSpreadExtras(srcBook, remaining);
      } else {
        const dstPristine = isPristineNewBook(dstBook);
        const dstRealPages = dstPristine ? [] : getRealPages(dstBook);

        const remainingSrc = srcRealPages.filter((p) => !movingSet.has(p));
        if (targetPage) {
          const toIdx = dstRealPages.indexOf(targetPage);
          if (toIdx === -1) return;
          dstRealPages.splice(toIdx, 0, ...orderedMoving);
        } else {
          dstRealPages.push(...orderedMoving);
        }
        if (dstPristine) dstBook.classList.remove('newbook');
        layoutPagesPreservingSpreadExtras(srcBook, remainingSrc);
        if (dstPristine) layoutSpreads(dstBook, dstRealPages, []);
        else layoutPagesPreservingSpreadExtras(dstBook, dstRealPages);
      }
      setSelectedMany(orderedMoving);
    });
  }

  function moveSpreads(movingSpreadsInput, dstBook, targetSpread = null) {
    const rawSpreads = Array.isArray(movingSpreadsInput) ? movingSpreadsInput : [movingSpreadsInput];
    const movingSpreads = rawSpreads.filter((s) => s && s.classList.contains('spread'));
    if (movingSpreads.length === 0 || !dstBook) return;
    const srcBook = movingSpreads[0].closest('.book');
    if (!srcBook) return;

    const srcSpreads = getSpreads(srcBook);
    const movingSet = new Set(movingSpreads);
    if (targetSpread && movingSet.has(targetSpread)) return;
    const orderedMoving = srcSpreads.filter((s) => movingSet.has(s));
    if (orderedMoving.length === 0) return;

    const movingPagesCount = orderedMoving.reduce((sum, s) => sum + getSpreadPages(s).length, 0);
    if (srcBook !== dstBook && getRealPages(srcBook).length - movingPagesCount < 1) return;

    recordChange(() => {
      if (srcBook === dstBook) {
        const pageMap = new Map(srcSpreads.map((s) => [s, getSpreadPages(s)]));
        const origTargetIdx = targetSpread ? srcSpreads.indexOf(targetSpread) : -1;
        const origFirstIdx = srcSpreads.indexOf(orderedMoving[0]);
        const remaining = srcSpreads.filter((s) => !movingSet.has(s));
        if (targetSpread) {
          const toIdx = remaining.indexOf(targetSpread);
          if (toIdx === -1) return;
          const insertIdx = origFirstIdx < origTargetIdx ? toIdx + 1 : toIdx;
          remaining.splice(insertIdx, 0, ...orderedMoving);
        } else {
          remaining.push(...orderedMoving);
        }
        layoutSpreads(srcBook, remaining.flatMap((s) => pageMap.get(s) || []), remaining);
      } else {
        const dstPristine = isPristineNewBook(dstBook);
        const dstSpreads = dstPristine ? [] : getSpreads(dstBook);
        const srcMap = new Map(srcSpreads.map((s) => [s, getSpreadPages(s)]));
        const dstMap = new Map(dstSpreads.map((s) => [s, getSpreadPages(s)]));

        const remainingSrc = srcSpreads.filter((s) => !movingSet.has(s));
        if (targetSpread) {
          const toIdx = dstSpreads.indexOf(targetSpread);
          if (toIdx === -1) return;
          dstSpreads.splice(toIdx, 0, ...orderedMoving);
        } else {
          dstSpreads.push(...orderedMoving);
        }
        for (const s of orderedMoving) {
          dstMap.set(s, srcMap.get(s) || []);
        }
        if (dstPristine) dstBook.classList.remove('newbook');

        layoutSpreads(srcBook, remainingSrc.flatMap((s) => srcMap.get(s) || []), remainingSrc);
        layoutSpreads(dstBook, dstSpreads.flatMap((s) => dstMap.get(s) || []), dstSpreads);
      }
      setSelectedMany(orderedMoving);
    });
  }

  function getNewButtonContext(btn) {
    const bookEl = btn.closest('.book');
    if (!bookEl) return null;

    const wrapper = btn.closest('.new');
    const prev = wrapper ? wrapper.previousElementSibling : btn.previousElementSibling;
    const next = wrapper ? wrapper.nextElementSibling : btn.nextElementSibling;
    const prevSpread = prev && prev.classList.contains('spread') ? prev : null;
    const nextSpread = next && next.classList.contains('spread') ? next : null;
    return { bookEl, prevSpread, nextSpread };
  }

  async function extractDroppedEntries(dt) {
    if (!dt) return [];
    const files = Array.from(dt.files || []).filter((f) => isImageFile(f) || isTextFile(f));

    if (files.length > 0) {
      return Promise.all(
        files.map(async (file) => {
          if (isImageFile(file)) {
            const saved = await storage.saveBlob(file);
            return {
              kind: 'img',
              imgId: saved.imgId,
              url: saved.url,
              r2Url: saved.r2Url || null,
              r2Key: saved.r2Key || null,
            };
          }
          return { kind: 'text', text: await readFileAsText(file) };
        })
      );
    }

    return extractImageUrlsFromDataTransfer(dt).map((src) => ({
      kind: 'img',
      src,
      mirrorToR2: true,
    }));
  }

  function extractExternalImageFromClipboard(dt) {
    if (!dt) return null;

    const fileFromList = Array.from(dt.files || []).find((f) => isImageFile(f));
    if (fileFromList) return { type: 'file', file: fileFromList };

    for (const item of Array.from(dt.items || [])) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (isImageFile(file)) return { type: 'file', file };
      }
    }

    const urls = extractImageUrlsFromDataTransfer(dt);
    return urls.length > 0 ? { type: 'src', src: urls[0], mirrorToR2: true } : null;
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
      'published',
      'currentbook',
      'currentbookbutton'
    );
    clone.removeAttribute('draggable');
    delete clone.dataset.shareId;
    delete clone.dataset.publishSlug;
    migrateLegacyPageNumbers(clone);
    if (clone.matches(INPUT_SELECTOR)) clone.contentEditable = 'false';
    stripTransientClasses(clone);
    storage.dehydrateImages(clone);
    clone.querySelectorAll('.book > .url, .book > .publish').forEach((n) => n.remove());
    clone.querySelectorAll('.selected, .writeable').forEach((c) => c.classList.remove('selected', 'writeable'));
    clone.querySelectorAll(INPUT_SELECTOR).forEach((c) => {
      c.contentEditable = 'false';
    });
    return clone;
  }

  function buildSingleClipboardItem(target, isCut = false) {
    if (!target || !isManagedElement(target)) return null;

    if (target.classList.contains('userclass') && classesContainer.contains(target)) {
      const className = target.dataset.className;
      return className ? { type: 'class', className, css: target.textContent || '', isCut } : null;
    }

    if (target.classList.contains('bookbutton')) {
      const bookEl = getBookForButton(target);
      if (!bookEl || (isCut && isPristineNewBook(bookEl))) return null;
      return { type: 'book', html: cloneCleanElement(bookEl).outerHTML, isCut };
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

    if (target.classList.contains('spread')) {
      const pageHTMLs = getSpreadPages(target).map((p) => cloneCleanElement(p).outerHTML);
      const nonPageHTMLs = Array.from(target.children)
        .filter((c) => !c.classList.contains('page'))
        .map((c) => cloneCleanElement(c).outerHTML);
      return { type: 'spread', pageHTMLs, nonPageHTMLs, isCut };
    }

    return null;
  }

  function buildClipboardDataForSelection(isCut = false) {
    const targets = getSelectedElementsInDomOrder();
    if (targets.length === 0) return null;
    if (targets.length === 1) return buildSingleClipboardItem(targets[0], isCut);

    const items = targets.map((t) => buildSingleClipboardItem(t, isCut)).filter(Boolean);
    if (items.length === 0) return null;
    if (items.length === 1) return items[0];
    return { type: 'multi', items, isCut };
  }

  function canDeleteSingleElement(target) {
    if (!target || !isManagedElement(target)) return false;

    if (target === storageContainer) return false;
    if (target.classList.contains('newclass')) return false;
    if (target.classList.contains('userclass')) return true;

    if (target.classList.contains('bookbutton')) {
      const bookEl = getBookForButton(target);
      return Boolean(bookEl && !isPristineNewBook(bookEl));
    }

    if (target.classList.contains('spread')) {
      const bookEl = target.closest('.book');
      if (!bookEl) return false;
      return getRealPages(bookEl).length - getSpreadPages(target).length >= 1;
    }

    if (target.classList.contains('page') && !target.classList.contains('ghost')) {
      return Boolean(target.closest('.book'));
    }

    return true;
  }

  function canDeleteSelectedElement() {
    const targets = getSelectedElementsInDomOrder();
    if (targets.length === 0) return false;
    if (targets.length > 1 && targets.every((t) => t.classList.contains('spread'))) {
      return Boolean(targets[0].closest('.book'));
    }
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
    const targets = getSelectedElementsInDomOrder().filter(
      (el) => el !== storageContainer && !el.classList.contains('newclass')
    );
    if (targets.length === 0) return { removed: false };

    const targetSet = new Set(targets);

    if (targets.every((t) => t.tagName === 'IMG' && storageContainer.contains(t))) {
      const imgs = Array.from(storageContainer.querySelectorAll(':scope > img'));
      const firstIdx = Math.min(...targets.map((t) => imgs.indexOf(t)).filter((i) => i >= 0));
      const remaining = imgs.filter((img) => !targetSet.has(img));
      setSelected(null);
      targets.forEach((t) => t.remove());
      moveImgsToTrash(targets);
      const nextImg = remaining[Math.min(firstIdx, remaining.length - 1)] || null;
      if (nextImg && storageContainer.contains(nextImg)) {
        setSelected(nextImg, 'after', null);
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

    if (targets.every((t) => t.classList.contains('bookbutton'))) {
      const bookEls = targets
        .map((btn) => getBookForButton(btn))
        .filter((b) => b && !isPristineNewBook(b));
      if (bookEls.length === 0) return { removed: false };
      const realBooks = getVisibleRealBooks();
      const firstIdx = Math.min(...bookEls.map((b) => realBooks.indexOf(b)).filter((i) => i >= 0));
      const removedImgs = bookEls.flatMap((b) => Array.from(b.querySelectorAll('img')));
      setSelected(null);
      bookEls.forEach((b) => b.remove());
      ensureImgsInStorage(removedImgs);
      return { removed: true, deletedBookIdx: firstIdx };
    }

    if (targets.every((t) => t.classList.contains('spread'))) {
      const bookEl = targets[0].closest('.book');
      if (!bookEl) return { removed: false };
      const spreads = getSpreads(bookEl);
      const firstIdx = Math.min(...targets.map((t) => spreads.indexOf(t)).filter((i) => i >= 0));
      const realPages = getRealPages(bookEl);
      const removedPages = new Set(targets.flatMap((s) => getSpreadPages(s)));
      const remainingPages = realPages.filter((p) => !removedPages.has(p));
      const remainingSpreads = spreads.filter((s) => !targetSet.has(s));

      if (targets.length === 1 && remainingPages.length < 1) return { removed: false };

      const removedImgs = targets.flatMap((s) => Array.from(s.querySelectorAll('img')));
      setSelected(null);
      if (remainingPages.length === 0) {
        const freshPage = createPage();
        layoutSpreads(bookEl, [freshPage], []);
        ensureImgsInStorage(removedImgs);
        setSelected(getSpreads(bookEl)[0] || freshPage);
        return { removed: true };
      }
      layoutSpreads(bookEl, remainingPages, remainingSpreads);
      ensureImgsInStorage(removedImgs);
      const updated = getSpreads(bookEl);
      setSelected(updated[Math.min(firstIdx, updated.length - 1)] || null);
      return { removed: true };
    }

    if (targets.every((t) => t.classList.contains('page') && !t.classList.contains('ghost'))) {
      const bookEl = targets[0].closest('.book');
      if (!bookEl) return { removed: false };
      const realPages = getRealPages(bookEl);
      const firstIdx = Math.min(...targets.map((t) => realPages.indexOf(t)).filter((i) => i >= 0));
      const removedImgs = targets.flatMap((p) => Array.from(p.querySelectorAll('img')));
      const remainingPages = realPages.filter((p) => !targetSet.has(p));

      setSelected(null);
      if (remainingPages.length === 0) {
        const allBookImgs = Array.from(bookEl.querySelectorAll('img'));
        const freshPage = createPage();
        layoutSpreads(bookEl, [freshPage], []);
        ensureImgsInStorage(allBookImgs);
        setSelected(freshPage);
        return { removed: true };
      }

      layoutPagesPreservingSpreadExtras(bookEl, remainingPages);
      ensureImgsInStorage(removedImgs);
      const updated = getRealPages(bookEl);
      setSelected(updated[Math.min(firstIdx, updated.length - 1)] || null);
      return { removed: true };
    }

    const firstTarget = targets[0];
    const nextTarget = getPostRemovePageTarget(firstTarget, targetSet);
    const removedBookImgs = targets.filter((t) => t.tagName === 'IMG' && booksContainer.contains(t));
    setSelected(null);
    targets.forEach((t) => t.remove());
    if (removedBookImgs.length) ensureImgsInStorage(removedBookImgs);
    if (nextTarget && booksContainer.contains(nextTarget)) {
      setSelected(nextTarget, 'after', null);
    }
    return { removed: true };
  }

  function applyPostDeleteBookSelection(result) {
    if (!result || typeof result.deletedBookIdx !== 'number' || result.deletedBookIdx < 0) return;
    const remainingRealBooks = getVisibleRealBooks();
    if (remainingRealBooks.length === 0) {
      setCurrentBook(null);
      setSelected(null);
      return;
    }
    const nextIdx = Math.min(result.deletedBookIdx, remainingRealBooks.length - 1);
    const nextBook = remainingRealBooks[nextIdx];
    setCurrentBook(nextBook);
    setSelected(getButtonForBook(nextBook));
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
      pill.textContent = css || '';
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
    if (!elements || elements.length === 0) return [];
    const resolvedTarget = target.classList.contains('bookbutton')
      ? getBookForButton(target)
      : target;
    if (!resolvedTarget) return [];

    const toStorage = resolvedTarget === storageContainer || storageContainer.contains(resolvedTarget);
    const list = toStorage ? elements.filter((el) => el.tagName === 'IMG') : elements;
    if (list.length === 0) return [];

    const placed = [];

    if (resolvedTarget === storageContainer) {
      for (const el of list) {
        const existing = findMatchingImg(storageContainer, el);
        const nodeToPlace = existing && existing !== el ? existing : el;
        storageContainer.appendChild(nodeToPlace);
        storage.hydrateImage(nodeToPlace, true);
        removeMatchingImgs(trashContainer, nodeToPlace);
        placed.push(nodeToPlace);
      }
      return placed;
    }

    if (resolvedTarget.tagName === 'IMG' && storageContainer.contains(resolvedTarget)) {
      let anchor = resolvedTarget;
      for (const el of list) {
        const existing = findMatchingImg(storageContainer, el);
        const nodeToPlace = existing && existing !== el ? existing : el;
        if (position === 'before') {
          if (nodeToPlace !== resolvedTarget) resolvedTarget.before(nodeToPlace);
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

    if (resolvedTarget.classList.contains('book')) {
      if (fromStorage) {
        const newPages = list.map((el) => {
          const page = createPage();
          page.appendChild(el);
          placed.push(el);
          return page;
        });
        appendPagesToBook(resolvedTarget, newPages);
      } else {
        const page = createPage();
        for (const el of list) {
          page.appendChild(el);
          placed.push(el);
        }
        appendPagesToBook(resolvedTarget, [page]);
      }
      return hydratePlacedFullRes(placed);
    }

    const spreadTarget = resolvedTarget.classList.contains('spread')
      ? resolvedTarget
      : resolvedTarget.tagName === 'IMG' &&
          resolvedTarget.parentElement &&
          resolvedTarget.parentElement.classList.contains('spread')
        ? resolvedTarget.parentElement
        : null;
    if (spreadTarget) {
      const firstImg = list.find((el) => el.tagName === 'IMG');
      if (!firstImg) return [];
      const replacedImgs = [];
      spreadTarget.querySelectorAll(':scope > img').forEach((prev) => {
        if (prev !== firstImg) {
          replacedImgs.push(prev);
          prev.remove();
        }
      });
      spreadTarget.appendChild(firstImg);
      if (replacedImgs.length) ensureImgsInStorage(replacedImgs);
      return hydratePlacedFullRes([firstImg]);
    }

    if (resolvedTarget.classList.contains('page')) {
      const ref = beforeNode && beforeNode.parentElement === resolvedTarget ? beforeNode : null;
      for (const el of list) {
        if (ref && ref !== el) resolvedTarget.insertBefore(el, ref);
        else resolvedTarget.appendChild(el);
        placed.push(el);
      }
      return hydratePlacedFullRes(placed);
    }

    if (resolvedTarget.tagName === 'IMG' || resolvedTarget.matches(INPUT_SELECTOR)) {
      let anchor = resolvedTarget;
      for (const el of list) {
        if (position === 'before') {
          if (el !== resolvedTarget) resolvedTarget.before(el);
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

  function pasteInternalItem(anchorEl, clip, clipId) {
    const isMulti = clip.type === 'multi' && Array.isArray(clip.items) && clip.items.length > 0;
    const items = isMulti ? clip.items : [clip];
    if (items.length === 0) return false;

    if (items.every((it) => it.type === 'class')) {
      const classTargets = getSelectedClassTargets();
      const targets = classTargets.length > 0 ? classTargets : [resolveClassTarget(anchorEl)].filter(Boolean);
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

    const anchorIsBookBtn = anchorEl.classList.contains('bookbutton');
    const resolvedAnchor = anchorIsBookBtn ? getBookForButton(anchorEl) : anchorEl;
    if (!resolvedAnchor) return false;

    if (items.every((it) => it.type === 'book')) {
      const refBook = resolvedAnchor.classList.contains('book')
        ? resolvedAnchor
        : resolvedAnchor.closest('.book');
      if (!refBook || !items.some((it) => it.html)) return false;

      const createdBooks = [];
      recordChange(
        () => {
          const insertBeforeRef = isPristineNewBook(refBook);
          let cursorBook = refBook;
          for (const it of items) {
            const newBook = parseHydratedElement(it.html);
            if (!newBook) continue;
            newBook.classList.remove('newbook', 'currentbook');
            if (insertBeforeRef) {
              refBook.before(newBook);
            } else {
              cursorBook.after(newBook);
              cursorBook = newBook;
            }
            migrateLegacyBookUrl(newBook);
            syncNewButtons(newBook);
            migrateLegacyPageNumbers(newBook);
            createdBooks.push(newBook);
          }
          consumeCutClipboard(clipId, clip);
        },
        () => {
          if (createdBooks.length > 0) {
            setCurrentBook(createdBooks[0]);
            setSelectedMany(createdBooks.map((b) => getButtonForBook(b)).filter(Boolean));
          }
        }
      );
      return createdBooks.length > 0;
    }

    if (items.every((it) => it.type === 'spread')) {
      let refSpread = resolvedAnchor.classList.contains('spread')
        ? resolvedAnchor
        : resolvedAnchor.closest('.spread');
      if (!refSpread) {
        const refBook = resolvedAnchor.classList.contains('book')
          ? resolvedAnchor
          : resolvedAnchor.closest('.book');
        if (refBook) {
          const bookSpreads = getSpreads(refBook);
          refSpread = bookSpreads[bookSpreads.length - 1] || null;
        }
      }
      if (!refSpread) return false;

      const bookEl = refSpread.closest('.book');
      recordChange(() => {
        const spreads = getSpreads(bookEl);
        const refSpreadIdx = spreads.indexOf(refSpread);
        const realPages = getRealPages(bookEl);
        const refSpreadPages = getSpreadPages(refSpread);
        const lastInRef = refSpreadPages[refSpreadPages.length - 1];
        const insertAt = lastInRef ? realPages.indexOf(lastInRef) + 1 : realPages.length;

        const createdSpreads = [];
        const createdPages = [];
        for (const it of items) {
          const newSpread = createSpread();
          for (const html of it.nonPageHTMLs || []) {
            const child = parseHydratedElement(html);
            if (child) newSpread.appendChild(child);
          }
          const newPages = (it.pageHTMLs || []).map(parseHydratedElement).filter(Boolean);
          if (newPages.length === 0) newPages.push(createPage(), createPage());
          createdSpreads.push(newSpread);
          createdPages.push(...newPages);
        }

        spreads.splice(refSpreadIdx + 1, 0, ...createdSpreads);
        realPages.splice(insertAt, 0, ...createdPages);
        layoutSpreads(bookEl, realPages, spreads);
        if (!anchorIsBookBtn) setSelectedMany(createdSpreads);
        consumeCutClipboard(clipId, clip);
      });
      return true;
    }

    if (items.every((it) => it.type === 'page')) {
      let refPage =
        resolvedAnchor.classList.contains('page') && !resolvedAnchor.classList.contains('ghost')
          ? resolvedAnchor
          : resolvedAnchor.closest('.page:not(.ghost)');
      const isPageAnchor = Boolean(refPage);
      if (!refPage) {
        const refSpread = resolvedAnchor.classList.contains('spread')
          ? resolvedAnchor
          : resolvedAnchor.closest('.spread');
        if (refSpread) {
          const spreadPages = getSpreadPages(refSpread);
          refPage = spreadPages[spreadPages.length - 1] || null;
        }
      }
      if (!refPage) {
        const refBook = resolvedAnchor.classList.contains('book')
          ? resolvedAnchor
          : resolvedAnchor.closest('.book');
        if (refBook) {
          const bookPages = getRealPages(refBook);
          refPage = bookPages[bookPages.length - 1] || null;
        }
      }
      if (!refPage || !items.some((it) => it.html)) return false;

      const bookEl = refPage.closest('.book');
      recordChange(() => {
        const newPages = items.map((it) => parseHydratedElement(it.html)).filter(Boolean);
        if (newPages.length === 0) return;

        if (isPristineNewBook(bookEl)) {
          appendPagesToBook(bookEl, newPages);
        } else {
          const realPages = getRealPages(bookEl);
          const idx = realPages.indexOf(refPage);
          if (idx === -1) return;
          if (clip.isCut && isPageAnchor) {
            realPages.splice(idx, 0, ...newPages);
          } else {
            realPages.splice(idx + 1, 0, ...newPages);
          }
          layoutPagesPreservingSpreadExtras(bookEl, realPages);
        }
        if (!anchorIsBookBtn) setSelectedMany(newPages);
        consumeCutClipboard(clipId, clip);
      });
      return true;
    }

    if (items.every((it) => it.type === 'input' || it.type === 'img')) {
      const isStorageTarget =
        resolvedAnchor === storageContainer || storageContainer.contains(resolvedAnchor);
      const hasInput = items.some((it) => it.type === 'input');
      if (isStorageTarget && !items.some((it) => it.type === 'img')) return false;
      if (
        !isStorageTarget &&
        hasInput &&
        !(
          resolvedAnchor.classList.contains('book') ||
          (resolvedAnchor.classList.contains('page') && !resolvedAnchor.classList.contains('ghost')) ||
          resolvedAnchor.matches(INPUT_SELECTOR) ||
          (resolvedAnchor.tagName === 'IMG' && Boolean(resolvedAnchor.closest('.page:not(.ghost)')))
        )
      ) {
        return false;
      }
      if (!isMulti && clip.type === 'input' && !clip.html) return false;

      const isSingleImg = !isMulti && clip.type === 'img';
      const isPage =
        resolvedAnchor.classList.contains('page') && !resolvedAnchor.classList.contains('ghost');
      const beforeNode = isPage || (!isMulti && clip.type === 'input') ? selectedInsertBefore : null;
      recordChange(() => {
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
          resolvedAnchor,
          nodes,
          selectedHalf,
          beforeNode,
          false
        );
        if (!anchorIsBookBtn && !isSingleImg && placed.length > 0) setSelectedMany(placed);
        consumeCutClipboard(clipId, clip);
      });
      if (isSingleImg && !anchorIsBookBtn) setSelected(null);
      return true;
    }

    return false;
  }

  // Keyboard navigation helpers
  function getChainForElement(el) {
    if (el.classList.contains('userclass')) return getUserClassElements();
    if (el.classList.contains('bookbutton')) return getVisibleBookButtons();
    if (el.tagName === 'IMG' && storageContainer.contains(el)) {
      return Array.from(storageContainer.querySelectorAll(':scope > img'));
    }
    if (el.tagName === 'IMG' && trashContainer.contains(el)) {
      return Array.from(trashContainer.querySelectorAll(':scope > img'));
    }
    if (el.classList.contains('spread')) {
      return Array.from(booksContainer.querySelectorAll('.book > .spread'));
    }
    if (el.classList.contains('page') && !el.classList.contains('ghost')) {
      return Array.from(booksContainer.querySelectorAll('.page:not(.ghost)'));
    }
    if (el.tagName === 'IMG' && el.parentElement && el.parentElement.classList.contains('spread')) {
      return Array.from(booksContainer.querySelectorAll('.spread > img'));
    }
    return Array.from(
      booksContainer.querySelectorAll('.page:not(.ghost) > img, .page:not(.ghost) > .input')
    );
  }

  function moveSelectionByArrow(direction, extend = false) {
    const focus = selectionFocus && isManagedElement(selectionFocus) ? selectionFocus : selectedEl;
    if (!focus || !isManagedElement(focus)) return;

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
      try {
        next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } catch (_) {}
      return;
    }

    const chain = getChainForElement(focus);
    const idx = chain.indexOf(focus);
    if (idx === -1) return;
    const next = chain[idx + direction];
    if (next) setSelected(next, 'after', null);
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
  booksContainer.addEventListener(
    'scroll',
    () => {
      if (scrollSyncRaf !== null) return;
      scrollSyncRaf = requestAnimationFrame(() => {
        scrollSyncRaf = null;
        const visibleBooks = getVisibleRealBooks();
        if (visibleBooks.length === 0) return;
        const containerRect = booksContainer.getBoundingClientRect();
        const containerCenter = containerRect.left + containerRect.width / 2;
        let closest = visibleBooks[0];
        let bestDist = Infinity;
        for (const b of visibleBooks) {
          const r = b.getBoundingClientRect();
          const dist = Math.abs(r.left + r.width / 2 - containerCenter);
          if (dist < bestDist) {
            bestDist = dist;
            closest = b;
          }
        }
        setCurrentBook(closest);
      });
    },
    { passive: true }
  );

  pdfBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (pdfExporting) return;

    const currentBook = document.body.classList.contains('anthology-open')
      ? anthologyContainer.querySelector(':scope > .book')
      : setCurrentBook();
    if (!currentBook) return;
    const pages = getRealPages(currentBook);
    if (pages.length === 0) return;

    pdfExporting = true;
    pdfBtn.disabled = true;

    try {
      await exportPagesToPdf(pages, storage, (cur, total) => {
        pdfBtn.textContent = `${cur}/${total}`;
      });
    } catch (err) {
      console.error('PDF export failed:', err);
    } finally {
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

  function setEditorPreview(active) {
    if (isSharePreview) return;
    const next = Boolean(active);
    isEditorPreview = next;
    document.body.classList.toggle('preview-mode', next);
    previewBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
    if (next) {
      closePublishPrompt();
      document.body.classList.remove('trash-open', 'site-open');
      setWritable(null);
      setSelected(null);
      clearPreselected();
      clearDragState();
      hideR2Tooltip();
      setCurrentBook();
      if (document.activeElement instanceof HTMLElement && document.activeElement !== previewBtn) {
        document.activeElement.blur();
      }
    }
  }

  previewBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setEditorPreview(!isEditorPreview);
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

  function getSelectedBookForShare() {
    for (const el of getSelectedElementsInDomOrder()) {
      if (el.classList.contains('bookbutton')) {
        const b = getBookForButton(el);
        if (b && !b.classList.contains('newbook')) return b;
      }
      const b = el.closest && el.closest('.book:not(.newbook)');
      if (b && booksContainer.contains(b)) return b;
    }
    return setCurrentBook();
  }

  shareBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!cloud || !cloud.getCurrentUser() || shareBusy) return;

    const currentBook = getSelectedBookForShare();
    if (!currentBook) return;

    shareBusy = true;
    shareBtn.disabled = true;
    shareBtn.textContent = '...';

    try {
      await storage.uploadLocalImagesInRoot(currentBook);
      const bookClone = cloneCleanElement(currentBook);
      bookClone.querySelectorAll(':scope > .new, :scope > .url, :scope > .publish').forEach((n) => n.remove());
      const firstInput = currentBook.querySelector(INPUT_SELECTOR);
      const rawTitle = firstInput ? (firstInput.textContent || '').trim() : '';
      const title = rawTitle ? rawTitle.slice(0, 120) : 'Untitled Book';

      const shareId = await cloud.publishShare({
        shareId: currentBook.dataset.shareId || null,
        title,
        bookHtml: bookClone.outerHTML,
        classesCss: userClassesStyle.textContent || '',
        colorScheme: colorSchemeMeta.content,
      });

      currentBook.dataset.shareId = shareId;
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
    if (publishBusy || !bookEl || !bookEl.isConnected || bookEl.classList.contains('newbook')) return;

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

      const bookClone = cloneCleanElement(bookEl);
      bookClone.classList.remove('newbook');
      bookClone.classList.add('currentbook');
      bookClone.querySelectorAll(':scope > .new, :scope > .url, :scope > .publish').forEach((n) => n.remove());
      migrateLegacyPageNumbers(bookClone);
      bookClone.querySelectorAll('img').forEach((img) => {
        if (img.dataset.r2Url) {
          img.setAttribute('src', storage.getDisplayUrl(img.dataset.r2Url));
        }
        delete img.dataset.imgId;
        delete img.dataset.r2Key;
        delete img.dataset.r2RawFallback;
        delete img.dataset.filename;
        img.removeAttribute('draggable');
      });
      bookClone.querySelectorAll(`${INPUT_SELECTOR}[data-filename-label]`).forEach((el) => {
        delete el.dataset.filenameLabel;
      });

      const result = await storage.publishBookToGitHub({
        slug: rawSlug,
        title: rawSlug,
        bookHtml: bookClone.outerHTML,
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
    const bookEl = getSelectedBookForShare();
    if (!bookEl || bookEl.classList.contains('newbook')) return;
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
      publishTargetBook && publishTargetBook.isConnected ? publishTargetBook : getSelectedBookForShare();
    handlePublishBook(targetBook, publishSlugInput.value);
  });

  publishSlugInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePublishPrompt();
    }
  });

  let siteLoading = false;
  let siteIndexSaving = false;

  function renderPublishedBooksList(books) {
    siteBooksList.replaceChildren();
    if (!Array.isArray(books) || books.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sitepanel-empty';
      empty.textContent = 'no published books yet';
      siteBooksList.appendChild(empty);
      return;
    }
    for (const item of books) {
      if (!item || !item.slug) continue;
      const row = document.createElement('div');
      row.className = 'site-book-row';

      const link = document.createElement('a');
      link.href = item.url || `./${item.slug}.html`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = item.slug;

      const existingBook = getRealBooks().find((b) => b.dataset.publishSlug === item.slug);
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.textContent = existingBook ? 'open' : 'edit';
      editBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const localMatch = getRealBooks().find((b) => b.dataset.publishSlug === item.slug);
        if (localMatch) {
          document.body.classList.remove('site-open', 'trash-open', 'anthology-open');
          document.body.classList.toggle('published-open', localMatch.classList.contains('published'));
          syncViewModeButtons();
          setCurrentBook(localMatch);
          setSelected(getButtonForBook(localMatch));
          scrollToBookInstant(localMatch);
          return;
        }
        if (editBtn.disabled) return;
        editBtn.disabled = true;
        editBtn.textContent = '...';
        try {
          const published = await storage.fetchPublishedBook(item.slug);
          importPublishedBookIntoEditor(published);
        } catch (err) {
          console.error('Load published book failed:', err);
          editBtn.title = err instanceof Error ? err.message : 'Load failed';
          editBtn.textContent = 'error';
          setTimeout(() => {
            if (editBtn.isConnected) editBtn.textContent = 'edit';
          }, 2000);
        } finally {
          editBtn.disabled = false;
        }
      });

      row.append(link, editBtn);
      siteBooksList.appendChild(row);
    }
  }

  function importPublishedBookIntoEditor(data) {
    if (!data || !data.bookHtml) return;
    const temp = document.createElement('div');
    temp.appendChild(parseHtmlForLiveDom(data.bookHtml));
    const parsedBook = temp.querySelector('.book');
    if (!parsedBook) return;

    const classRules = new Map();
    const cssText = typeof data.classesCss === 'string' ? data.classesCss : '';
    const ruleRe = /\.([a-zA-Z0-9_-]+)\s*\{([^}]*)\}/g;
    let match;
    while ((match = ruleRe.exec(cssText))) {
      const clsName = match[1];
      const body = match[2].trim();
      if (clsName && body) classRules.set(clsName, body);
    }

    const usedClasses = new Set();
    parsedBook.querySelectorAll('[class]').forEach((el) => {
      for (const cls of el.classList) {
        if (classRules.has(cls)) usedClasses.add(cls);
      }
    });

    const normalizeCss = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const existingByCss = new Map();
    for (const el of getUserClassElements()) {
      const cls = el.dataset.className;
      const norm = normalizeCss(el.textContent);
      if (cls && norm && !existingByCss.has(norm)) {
        existingByCss.set(norm, cls);
      }
    }

    let importedBook = null;
    recordChange(
      () => {
        const remap = new Map();
        const newClassEl = classesContainer.querySelector(':scope > .newclass');
        for (const origCls of usedClasses) {
          const body = classRules.get(origCls);
          const norm = normalizeCss(body);
          if (existingByCss.has(norm)) {
            remap.set(origCls, existingByCss.get(norm));
          } else {
            const freshName = generateUserClassName();
            const div = document.createElement('div');
            div.className = 'userclass';
            div.dataset.className = freshName;
            div.contentEditable = 'false';
            div.textContent = body;
            if (newClassEl) newClassEl.before(div);
            else classesContainer.appendChild(div);
            existingByCss.set(norm, freshName);
            remap.set(origCls, freshName);
          }
        }

        if (remap.size > 0) {
          parsedBook.querySelectorAll('[class]').forEach((el) => {
            const toAdd = [];
            const toRemove = [];
            for (const [origCls, mappedCls] of remap.entries()) {
              if (origCls !== mappedCls && el.classList.contains(origCls)) {
                toRemove.push(origCls);
                toAdd.push(mappedCls);
              }
            }
            toRemove.forEach((c) => el.classList.remove(c));
            toAdd.forEach((c) => el.classList.add(c));
          });
        }

        parsedBook.classList.remove('newbook', 'currentbook');
        parsedBook.dataset.publishSlug = data.slug;
        parsedBook.classList.add('published');
        migrateLegacyBookUrl(parsedBook);
        parsedBook.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
          el.contentEditable = 'false';
        });
        parsedBook.querySelectorAll('.page img').forEach((img) => {
          img.draggable = false;
        });

        const trailingNew = getBooks().find((b) => isPristineNewBook(b));
        if (trailingNew) trailingNew.before(parsedBook);
        else booksContainer.appendChild(parsedBook);

        storage.hydrateImages(parsedBook);
        syncNewButtons(parsedBook);
        migrateLegacyPageNumbers(parsedBook);
        importedBook = parsedBook;
      },
      () => {
        if (importedBook) {
          document.body.classList.remove('site-open', 'trash-open', 'anthology-open');
          document.body.classList.add('published-open');
          syncViewModeButtons();
          setCurrentBook(importedBook);
          setSelected(getButtonForBook(importedBook));
          scrollToBookInstant(importedBook);
        }
      }
    );
  }

  async function refreshSitePanel() {
    if (siteLoading) return;
    siteLoading = true;
    saveIndexBtn.disabled = true;
    siteBooksList.replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'sitepanel-empty';
    loading.textContent = 'loading...';
    siteBooksList.appendChild(loading);
    try {
      const data = await storage.fetchPublishedSite();
      siteIndexTextarea.value = (data && typeof data.indexHtml === 'string' ? data.indexHtml : '').trimEnd();
      renderPublishedBooksList(data && data.books);
    } catch (err) {
      console.error('Load site panel failed:', err);
      siteBooksList.replaceChildren();
      const errEl = document.createElement('div');
      errEl.className = 'sitepanel-empty';
      errEl.textContent = err instanceof Error ? err.message : 'failed to load';
      siteBooksList.appendChild(errEl);
    } finally {
      saveIndexBtn.disabled = false;
      siteLoading = false;
    }
  }

  siteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closePublishPrompt();
    const opening = !document.body.classList.contains('site-open');
    document.body.classList.remove('trash-open', 'anthology-open', 'published-open');
    document.body.classList.toggle('site-open', opening);
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);
    if (opening) {
      refreshSitePanel();
    } else {
      setCurrentBook();
    }
  });

  saveIndexBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (siteIndexSaving) return;
    siteIndexSaving = true;
    saveIndexBtn.disabled = true;
    saveIndexBtn.textContent = '...';
    try {
      await storage.saveIndexHtmlToGitHub(siteIndexTextarea.value);
      saveIndexBtn.textContent = 'saved';
      setTimeout(() => {
        if (saveIndexBtn.isConnected) saveIndexBtn.textContent = 'save index';
      }, 2000);
    } catch (err) {
      console.error('Save index failed:', err);
      saveIndexBtn.title = err instanceof Error ? err.message : 'Save failed';
      saveIndexBtn.textContent = 'error';
      setTimeout(() => {
        if (saveIndexBtn.isConnected) saveIndexBtn.textContent = 'save index';
      }, 2500);
    } finally {
      saveIndexBtn.disabled = false;
      siteIndexSaving = false;
    }
  });

  publishedBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closePublishPrompt();
    const opening = !document.body.classList.contains('published-open');
    document.body.classList.remove('site-open', 'trash-open', 'anthology-open');
    document.body.classList.toggle('published-open', opening);
    anthologyContainer.replaceChildren();
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);
    setCurrentBook();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });

  anthologyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closePublishPrompt();
    const opening = !document.body.classList.contains('anthology-open');
    setWritable(null);
    setSelected(null);
    if (opening) {
      const currentBook = !isPublishedView() ? getCurrentBook() : null;
      const anchor = currentBook ? getViewportAnchor(currentBook) : null;
      document.body.classList.remove('site-open', 'trash-open', 'published-open');
      document.body.classList.add('anthology-open');
      syncViewModeButtons();
      renderAnthology();
      const targetClone = anchor ? anthologySourceToClone.get(anchor.page) : null;
      if (!targetClone || !scrollPageToViewportTop(targetClone, anchor.viewportTop)) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    } else {
      closeAnthologyPreservingPosition();
    }
  });

  trashBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closePublishPrompt();
    document.body.classList.remove('site-open', 'anthology-open', 'published-open');
    const opening = !document.body.classList.contains('trash-open');
    document.body.classList.toggle('trash-open', opening);
    anthologyContainer.replaceChildren();
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);
    if (!opening) setCurrentBook();
  });

  function convertSelectedPagesToSpreads() {
    if (
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('site-open') ||
      document.body.classList.contains('anthology-open')
    ) {
      return;
    }
    const selectedPages = [];
    const selectedPageSet = new Set();
    const selectedChildrenByPage = new Map();

    for (const el of getSelectedElementsInDomOrder()) {
      if (!booksContainer.contains(el)) continue;
      if (el.classList.contains('page') && !el.classList.contains('ghost')) {
        if (!selectedPageSet.has(el)) {
          selectedPageSet.add(el);
          selectedPages.push(el);
        }
      } else if (
        el.parentElement &&
        el.parentElement.classList.contains('page') &&
        !el.parentElement.classList.contains('ghost')
      ) {
        const page = el.parentElement;
        if (!selectedPageSet.has(page)) {
          selectedPageSet.add(page);
          selectedPages.push(page);
        }
        if (!selectedChildrenByPage.has(page)) selectedChildrenByPage.set(page, []);
        selectedChildrenByPage.get(page).push(el);
      }
    }
    if (selectedPages.length === 0) return;

    const pagesByBook = new Map();
    for (const page of selectedPages) {
      const bookEl = page.closest('.book');
      if (!bookEl) continue;
      if (!pagesByBook.has(bookEl)) pagesByBook.set(bookEl, []);
      pagesByBook.get(bookEl).push(page);
    }
    if (pagesByBook.size === 0) return;

    recordChange(() => {
      const createdSpreads = [];

      for (const [bookEl, bookPages] of pagesByBook.entries()) {
        const realPages = getRealPages(bookEl);
        const existingSpreadExtras = new Map();
        for (const s of getSpreads(bookEl)) {
          const extras = Array.from(s.children).filter((c) => !c.classList.contains('page'));
          if (extras.length === 0) continue;
          const firstReal = getSpreadPages(s)[0];
          if (firstReal) existingSpreadExtras.set(firstReal, extras);
        }

        const convertedExtras = new Map();
        for (const page of bookPages) {
          const idx = realPages.indexOf(page);
          if (idx === -1) continue;

          const explicitChildren = selectedChildrenByPage.get(page);
          let promotedChildren = [];
          if (explicitChildren && explicitChildren.length > 0) {
            promotedChildren = explicitChildren.filter((c) => c.parentElement === page);
          } else {
            const fallbackChild =
              page.children.length === 1
                ? page.firstElementChild
                : page.querySelector(':scope > img') || null;
            if (fallbackChild) promotedChildren = [fallbackChild];
          }
          for (const child of promotedChildren) child.remove();

          if (idx % 2 === 0) {
            realPages.splice(idx, 0, createPage());
            realPages.splice(idx + 2, 0, createPage());
          } else {
            realPages.splice(idx + 1, 0, createPage());
          }

          convertedExtras.set(page, promotedChildren);
        }

        const previewAll = [null, ...realPages];
        if (realPages.length % 2 === 0) previewAll.push(null);

        const needed = previewAll.length / 2;
        const usedExistingKeys = new Set();
        const newSpreads = [];

        for (let i = 0; i < needed; i++) {
          const leftPage = previewAll[i * 2];
          const rightPage = previewAll[i * 2 + 1];
          const spread = createSpread();

          if (leftPage && convertedExtras.has(leftPage)) {
            const extras = convertedExtras.get(leftPage);
            if (extras.length > 0) spread.append(...extras);
            createdSpreads.push(spread);
          } else {
            let inherited = null;
            if (leftPage && existingSpreadExtras.has(leftPage)) {
              inherited = existingSpreadExtras.get(leftPage);
              usedExistingKeys.add(leftPage);
            } else if (rightPage && existingSpreadExtras.has(rightPage)) {
              inherited = existingSpreadExtras.get(rightPage);
              usedExistingKeys.add(rightPage);
            }
            if (inherited && inherited.length > 0) spread.append(...inherited);
          }

          newSpreads.push(spread);
        }

        const unusedImgs = [];
        for (const [anchorPage, extras] of existingSpreadExtras.entries()) {
          if (usedExistingKeys.has(anchorPage)) continue;
          for (const node of extras) {
            if (node.tagName === 'IMG') unusedImgs.push(node);
          }
        }

        layoutSpreads(bookEl, realPages, newSpreads);
        if (unusedImgs.length > 0) ensureImgsInStorage(unusedImgs);
      }

      if (createdSpreads.length > 0) {
        setSelectedMany(createdSpreads);
      }
    });
  }

  pageToSpreadBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setWritable(null);
    convertSelectedPagesToSpreads();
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

  filenamesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const targets = getSelectedFilenameTargets();
    if (targets.length === 0) {
      syncFilenamesToggleUI();
      return;
    }
    const anyShown = targets.some((t) => t.labels.length > 0);
    recordChange(() => {
      if (anyShown) {
        let removedSelected = false;
        for (const t of targets) {
          for (const label of t.labels) {
            if (selectedEls.includes(label)) removedSelected = true;
            label.remove();
          }
        }
        if (removedSelected) setSelected(null);
      } else {
        for (const t of targets) {
          for (const { img, filename } of t.items) {
            const div = createInputDiv();
            div.dataset.filenameLabel = '1';
            div.textContent = filename;
            if (img.parentElement === t.page) {
              img.after(div);
            } else {
              t.page.appendChild(div);
            }
          }
        }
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

  document.addEventListener('mousedown', (e) => {
    if (isEditorPreview || e.button !== 0 || isTextInsertionMode()) return;

    const el = getTargetAtPoint(e.clientX, e.clientY, {
      hasModifier: false,
      allowCycle: false,
      preferSelected: true,
    });
    if (!el) return;

    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      e.preventDefault();
      return;
    }

    if (el.classList.contains('bookbutton')) {
      const bookEl = getBookForButton(el);
      if (!bookEl || isPristineNewBook(bookEl)) return;
      pendingDragEl = el;
      dragHandleEl = el;
      el.draggable = true;
      return;
    }

    if (
      el.classList.contains('spread') ||
      (el.classList.contains('page') && !el.classList.contains('ghost'))
    ) {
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
      (el.tagName === 'IMG' && (storageContainer.contains(el) || trashContainer.contains(el)))
    ) {
      pendingDragEl = el;
      dragHandleEl = el;
      el.draggable = true;
    } else if (
      el.parentElement &&
      el.parentElement.classList.contains('spread') &&
      !el.classList.contains('page')
    ) {
      pendingDragEl = el;
      dragHandleEl = el.parentElement;
      dragHandleEl.draggable = true;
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
    if (isEditorPreview) return;
    clearPreselected();
    const el = getTargetAtPoint(e.clientX, e.clientY, {
      hasModifier: e.shiftKey || e.metaKey || e.ctrlKey,
      allowCycle: true,
    });
    if (!el || el === writableEl) return;
    if (!selectedEls.includes(el) && !el.classList.contains('selected')) {
      preselectedEl = el;
      preselectedEl.classList.add('preselected');
    }
  });

  document.addEventListener('click', (e) => {
    if (isEditorPreview) return;
    const targetNode = e.target;
    if (
      publishForm.classList.contains('open') &&
      targetNode &&
      !publishForm.contains(targetNode) &&
      targetNode !== publishBtn
    ) {
      closePublishPrompt();
    }
    if (targetNode && (sitePanel.contains(targetNode) || anthologyContainer.contains(targetNode))) return;
    const clickedInput = targetNode && targetNode.closest ? targetNode.closest(INPUT_SELECTOR) : null;
    if (clickedInput && booksContainer.contains(clickedInput) && writableEl === clickedInput) {
      return;
    }

    const clickedClassItem =
      targetNode && targetNode.closest ? targetNode.closest(CLASS_ITEM_SELECTOR) : null;
    if (clickedClassItem && classesContainer.contains(clickedClassItem)) {
      if (writableEl === clickedClassItem) return;

      if (clickedClassItem.classList.contains('newclass')) {
        if (getSelectedClassTargets().length === 0) {
          setSelected(null);
        }
        setWritable(clickedClassItem, 'end');
        return;
      }

      const hasModifier = e.shiftKey || e.metaKey || e.ctrlKey;
      const classTargets = getSelectedClassTargets();
      if (!hasModifier && classTargets.length > 0) {
        const className = clickedClassItem.dataset.className;
        if (className) {
          const allHave = classTargets.every((t) => t.classList.contains(className));
          recordChange(() => {
            classTargets.forEach((t) => {
              if (allHave) t.classList.remove(className);
              else t.classList.add(className);
            });
          });
          return;
        }
      }

      if (!hasModifier && selectedEls.length === 1 && selectedEls[0] === clickedClassItem) {
        writableEl = clickedClassItem;
        writableEl.classList.add('writeable');
        clickedClassItem.classList.remove('selected');
        selectedEls = [];
        selectionAnchor = null;
        selectionFocus = null;
        selectedEl = null;
        selectedInsertBefore = null;
        return;
      }

      setWritable(null);
      handleItemClickSelection(clickedClassItem, e);
      return;
    }

    const bookBtn = targetNode && targetNode.closest ? targetNode.closest('.bookbutton') : null;
    if (bookBtn && bookButtonsContainer.contains(bookBtn)) {
      const bookEl = getBookForButton(bookBtn);
      if (!bookEl) return;

      const hasModifier = e.shiftKey || e.metaKey || e.ctrlKey;
      setWritable(null);

      if (isPristineNewBook(bookEl)) {
        if (hasModifier) return;
        recordChange(
          () => {
            bookEl.classList.remove('newbook');
          },
          () => {
            setCurrentBook(bookEl);
            setSelected(getButtonForBook(bookEl));
          }
        );
        scrollToBookInstant(bookEl);
        return;
      }

      if (!hasModifier) {
        setCurrentBook(bookEl);
      }
      handleItemClickSelection(bookBtn, e);
      if (!hasModifier) {
        scrollToBookInstant(bookEl);
      }
      return;
    }

    if (targetNode && (topLevel.contains(targetNode) || toolsContainer.contains(targetNode))) return;

    const newSpreadBtn = targetNode && targetNode.closest ? targetNode.closest('.newspread') : null;
    if (newSpreadBtn && booksContainer.contains(newSpreadBtn)) {
      e.stopPropagation();
      const ctx = getNewButtonContext(newSpreadBtn);
      if (!ctx) return;

      setWritable(null);
      recordChange(() => {
        const spreads = getSpreads(ctx.bookEl);
        const realPages = getRealPages(ctx.bookEl);
        const newSpread = createSpread();

        if (!ctx.prevSpread) {
          spreads.unshift(newSpread);
          realPages.unshift(createPage(), createPage());
        } else {
          const prevSpreadIdx = spreads.indexOf(ctx.prevSpread);
          const prevRealPages = getSpreadPages(ctx.prevSpread);
          const lastInPrev = prevRealPages[prevRealPages.length - 1];
          const insertAt = lastInPrev ? realPages.indexOf(lastInPrev) + 1 : 0;
          spreads.splice(prevSpreadIdx + 1, 0, newSpread);
          realPages.splice(insertAt, 0, createPage(), createPage());
        }

        layoutSpreads(ctx.bookEl, realPages, spreads);
        setSelected(newSpread);
      });
      return;
    }

    const newPageBtn = targetNode && targetNode.closest ? targetNode.closest('.newpage') : null;
    if (newPageBtn && booksContainer.contains(newPageBtn)) {
      e.stopPropagation();
      const ctx = getNewButtonContext(newPageBtn);
      if (!ctx) return;

      setWritable(null);
      recordChange(() => {
        const realPages = getRealPages(ctx.bookEl);
        const newPage = createPage();

        const selectedPagesInBook = getSelectedElementsInDomOrder().filter(
          (el) =>
            el.classList.contains('page') &&
            !el.classList.contains('ghost') &&
            ctx.bookEl.contains(el)
        );
        const selectedPage =
          selectedPagesInBook.length > 0
            ? selectedPagesInBook[selectedPagesInBook.length - 1]
            : null;

        const selectedPageDirectlyBelow =
          selectedPage && ctx.nextSpread && ctx.nextSpread.contains(selectedPage)
            ? selectedPage
            : null;

        if (selectedPageDirectlyBelow) {
          const insertAt = realPages.indexOf(selectedPageDirectlyBelow) + 1;
          realPages.splice(insertAt > 0 ? insertAt : realPages.length, 0, newPage);
        } else if (!ctx.prevSpread) {
          realPages.unshift(newPage);
        } else {
          const prevRealPages = getSpreadPages(ctx.prevSpread);
          const lastInPrev = prevRealPages[prevRealPages.length - 1];
          const insertAt = lastInPrev ? realPages.indexOf(lastInPrev) + 1 : 0;
          realPages.splice(insertAt, 0, newPage);
        }

        layoutPagesPreservingSpreadExtras(ctx.bookEl, realPages);
        setSelected(newPage);
      });
      return;
    }

    const hasClickModifier = e.shiftKey || e.metaKey || e.ctrlKey;
    const target = getTargetAtPoint(e.clientX, e.clientY, {
      hasModifier: hasClickModifier,
      allowCycle: true,
    });
    if (!target) {
      setSelected(null);
      setWritable(null);
      return;
    }

    if (target.matches(INPUT_SELECTOR)) {
      const hasModifier = e.shiftKey || e.metaKey || e.ctrlKey;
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
    if (isEditorPreview) return;
    const targetNode = e.target;
    const clickedInput =
      targetNode && targetNode.closest ? targetNode.closest(INPUT_SELECTOR) : null;
    if (clickedInput && booksContainer.contains(clickedInput) && writableEl !== clickedInput) {
      setSelected(null);
      setWritable(clickedInput, 'end');
    }
  });

  document.addEventListener('focusout', (e) => {
    const target = e.target;
    if (writableEl && target === writableEl) setWritable(null);
    if (!target || !target.matches) return;

    if (target.matches(CLASS_ITEM_SELECTOR) && classesContainer.contains(target)) {
      if (target.classList.contains('newclass')) {
        if (!isContentEmpty(target)) {
          const classTargets = getSelectedClassTargets();
          recordChange(() => {
            const className = generateUserClassName();
            target.classList.remove('newclass');
            target.classList.add('userclass');
            target.dataset.className = className;
            target.contentEditable = 'false';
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
      syncUserClassStyles();
      syncBookButtons();
      scheduleSaveToDB();
    }
  });

  document.addEventListener('copy', (e) => {
    if (isEditorPreview || isTextInsertionMode()) return;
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
    if (isEditorPreview || isTextInsertionMode() || !canDeleteSelectedElement()) return;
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
    if (isEditorPreview) return;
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
      if (internalClip && internalClip.type === 'img') {
        e.preventDefault();
        recordChange(() => placeContentAtTarget(activeInput, createImgElement(internalClip), 'after'));
        return;
      }

      const extImg = extractExternalImageFromClipboard(dt);
      if (extImg) {
        e.preventDefault();
        const insertImg = (entry) =>
          recordChange(() => placeContentAtTarget(activeInput, createImgElement(entry), 'after'));
        if (extImg.type === 'file') {
          storage.saveBlob(extImg.file).then(insertImg);
        } else {
          insertImg(extImg);
        }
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

    const target = selectedEl;
    if (isTextInsertionMode() || !target || !isManagedElement(target)) return;

    const internalClipId = dt ? dt.getData(CLIPBOARD_MIME) : '';
    if (internalClipId) {
      const rawClip = clipboardPool[internalClipId] || null;
      const internalClip =
        rawClip && rawClip.isCut && currentClipboardId !== internalClipId
          ? { ...rawClip, isCut: false }
          : rawClip;
      if (internalClip && pasteInternalItem(target, internalClip, internalClipId)) {
        e.preventDefault();
        return;
      }
      if (!dt || !(dt.getData('text/plain') || '').trim()) {
        e.preventDefault();
        return;
      }
    }

    const isBookBtn = target.classList.contains('bookbutton');
    const isSpread = target.classList.contains('spread');
    const isPage = target.classList.contains('page') && !target.classList.contains('ghost');
    const isImg = target.tagName === 'IMG';
    const isInput = target.matches(INPUT_SELECTOR);
    const isStorageBox = target === storageContainer;
    const isStorageTarget = isStorageBox || storageContainer.contains(target);
    const isTrashTarget = trashContainer.contains(target);
    if (!isBookBtn && !isSpread && !isPage && !isImg && !isInput && !isStorageBox) return;
    if (isTrashTarget) return;

    const extImg = extractExternalImageFromClipboard(dt);
    if (extImg) {
      e.preventDefault();
      const beforeNode = isPage ? selectedInsertBefore : null;
      const pasteImg = (entry) => {
        recordChange(() => {
          placeContentAtTarget(target, createImgElement(entry), selectedHalf, beforeNode);
        });
        if (!isBookBtn && !isStorageBox) setSelected(null);
      };
      if (extImg.type === 'file') {
        storage.saveBlob(extImg.file).then(pasteImg);
      } else {
        pasteImg(extImg);
      }
      return;
    }

    if (!isStorageTarget && (isBookBtn || isPage || isImg || isInput)) {
      e.preventDefault();
      const text = dt ? dt.getData('text/plain') : '';
      const beforeNode = isPage ? selectedInsertBefore : null;
      let createdInput = null;
      recordChange(() => {
        const input = createInputDiv();
        if (text) input.textContent = text;
        placeContentAtTarget(target, input, selectedHalf, beforeNode);
        setSelected(null);
        createdInput = input;
      });
      if (createdInput) setWritable(createdInput, 'end');
    }
  });

  // Drag & Drop
  document.addEventListener('dragstart', (e) => {
    if (isEditorPreview) return;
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
            e.dataTransfer.setDragImage(draggedEl, 20, 20);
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
    if (isEditorPreview) return;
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
    if (isEditorPreview) return;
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
            : [resolveClassTarget(target)].filter(Boolean);
        if (classNames.length > 0 && classTargets.length > 0) {
          recordChange(() => {
            for (const ct of classTargets) {
              for (const cls of classNames) ct.classList.add(cls);
            }
          });
        }
        return;
      }

      if (movingEls.every((el) => el.classList.contains('bookbutton'))) {
        moveBooksToTarget(
          movingEls.map((el) => getBookForButton(el)).filter(Boolean),
          getBookForButton(target)
        );
      } else if (movingEls.every((el) => el.classList.contains('spread'))) {
        if (target.classList.contains('bookbutton')) {
          moveSpreads(movingEls, getBookForButton(target));
        } else {
          moveSpreads(movingEls, target.closest('.book'), target);
        }
      } else if (movingEls.every((el) => el.classList.contains('page'))) {
        if (target.classList.contains('bookbutton')) {
          movePages(movingEls, getBookForButton(target));
        } else {
          movePages(movingEls, target.closest('.book'), target);
        }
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

    if (document.body.classList.contains('anthology-open')) return;
    const dropTarget = target.classList.contains('bookbutton')
      ? getBookForButton(target) || target
      : target;
    const toStorage = dropTarget === storageContainer || storageContainer.contains(dropTarget);
    const beforeNode = dropTarget.classList.contains('page') ? getPageInsertionRef(dropTarget, x, y) : null;
    const pos = dropTarget.classList.contains('page')
      ? 'after'
      : getHalfAtPoint(dropTarget, x, y, toStorage);

    extractDroppedEntries(e.dataTransfer).then((entries) => {
      if (entries.length > 0) insertDroppedEntriesAtTarget(dropTarget, entries, pos, beforeNode);
    });
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (isEditorPreview) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setEditorPreview(false);
      }
      return;
    }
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
              recordChange(() => {
                const className = generateUserClassName();
                activeClass.classList.remove('newclass');
                activeClass.classList.add('userclass');
                activeClass.dataset.className = className;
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
            setSelected(activeClass);
            activeClass.contentEditable = 'true';
          } else {
            setSelected(null);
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
      if (document.body.classList.contains('anthology-open')) {
        closeAnthologyPreservingPosition();
        return;
      }
      if (document.activeElement && document.activeElement !== document.body) {
        document.activeElement.blur();
      }
      setWritable(null);
      setSelected(null);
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

    const target = selectedEl;
    if (!target || !isManagedElement(target)) return;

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
      selectedEls.length === 1 &&
      e.key === 'Enter' &&
      (target.tagName === 'IMG' || target.matches(INPUT_SELECTOR))
    ) {
      const page = target.closest('.page:not(.ghost)');
      const bookEl = page && page.closest('.book');
      if (page && bookEl) {
        e.preventDefault();
        recordChange(() => {
          const children = Array.from(page.children);
          const startIdx = children.indexOf(target);
          if (startIdx === -1) return;

          const newPage = createPage();
          newPage.append(...children.slice(startIdx));

          const realPages = getRealPages(bookEl);
          const pageIdx = realPages.indexOf(page);
          if (pageIdx === -1) return;

          realPages.splice(pageIdx + 1, 0, newPage);
          layoutPagesPreservingSpreadExtras(bookEl, realPages);
          setSelected(target, 'after', null);
        });
        return;
      }
    }

    const canTypeNewInput =
      selectedEls.length === 1 &&
      ((target.classList.contains('page') && !target.classList.contains('ghost')) ||
        (target.tagName === 'IMG' && Boolean(target.closest('.page:not(.ghost)'))) ||
        target.matches(INPUT_SELECTOR));

    if (!mod && !e.altKey && e.key.length === 1 && canTypeNewInput) {
      e.preventDefault();
      const isPage = target.classList.contains('page');
      const beforeNode = isPage ? selectedInsertBefore : null;
      const pos = selectedHalf;
      const char = e.key;
      let createdInput = null;
      recordChange(() => {
        const input = createInputDiv();
        input.textContent = char;
        placeContentAtTarget(target, input, pos, beforeNode);
        setSelected(null);
        createdInput = input;
      });
      if (createdInput) setWritable(createdInput, 'end');
      return;
    }

    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      deleteSelectedElement();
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

  async function syncWithCloudOnSignIn(user) {
    if (!cloud || !user || !user.emailVerified || !localBootDone) return;
    if (syncedUid === user.uid) return;
    if (isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setOfflineState(true);
      return;
    }
    syncedUid = user.uid;

    try {
      const res = await cloud.loadWorkspace();
      if (res && res.exists && res.data && typeof res.data.booksHtml === 'string' && res.data.booksHtml.trim()) {
        isApplyingCloudState = true;
        try {
          if (!getSavedColorScheme() && res.data.colorScheme) setColorScheme(res.data.colorScheme);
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
          );
          history = [makeSnapshot()];
          historyIndex = 0;
          saveToDB().catch(() => {});
        } finally {
          isApplyingCloudState = false;
        }
        const migrated =
          (await storage.uploadLocalImagesInRoot(booksContainer)) +
          (await storage.uploadLocalImagesInRoot(storageContainer)) +
          (await storage.uploadLocalImagesInRoot(trashContainer));
        if (migrated > 0) {
          syncStorageFromBooks();
          history[historyIndex] = makeSnapshot();
          saveToDB().catch(() => {});
          scheduleCloudSync(true);
        }
      } else {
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
      void storage.optimizeStoredImages([booksContainer, storageContainer, trashContainer]);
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

      applySnapshot(history[historyIndex], true);
      storage.gcOrphanedImages(document.body, history, clipboardPool, saveToDB);
    } else {
      booksContainer.appendChild(createBook(false));
      ensureTrailingBook();
      ensureNewClass();
      syncUserClassStyles();
      syncBookButtons();
      setCurrentBook();
      syncClassSelectionUI();
      syncPageNumbersToggleUI();
      syncFilenamesToggleUI();

      history = [makeSnapshot()];
      historyIndex = 0;
      scheduleSaveToDB();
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
  window.addEventListener('resize', positionR2Tooltip, { passive: true });

  function formatStorageGb(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '-';
    if (bytes <= 0) return '0';
    const gb = bytes / 1_000_000_000;
    if (gb < 0.01) return gb.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    return gb.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  function renderR2Usage(data) {
    if (!data) {
      r2StorageLine.textContent = '-/10 GB';
      r2WritesLine.textContent = '-/1000000 writes';
      r2ReadsLine.textContent = '-/10000000 reads';
      r2TransformsLine.textContent = '-/5000 transforms';
      setR2TooltipText('');
      return;
    }
    const limitGb = Math.round((data.storageLimitBytes || 10_000_000_000) / 1_000_000_000);
    const writesLimit = data.writesLimit || 1_000_000;
    const readsLimit = data.readsLimit || 10_000_000;
    const transformsLimit = data.transformationsLimit || 5_000;

    r2StorageLine.textContent = `${formatStorageGb(data.storageBytes)}/${limitGb} GB`;
    r2WritesLine.textContent = `${typeof data.writes === 'number' ? data.writes : '-'}/${writesLimit} writes`;
    r2ReadsLine.textContent = `${typeof data.reads === 'number' ? data.reads : '-'}/${readsLimit} reads`;
    r2TransformsLine.textContent = `${typeof data.transformations === 'number' ? data.transformations : '-'}/${transformsLimit} transforms`;

    if (data.actions && typeof data.actions === 'object') {
      const entries = Object.entries(data.actions).sort((a, b) => Number(b[1]) - Number(a[1]));
      setR2TooltipText(
        entries.length > 0
          ? entries.map(([k, v]) => `${k}: ${v}`).join('\n')
          : 'no operations in window'
      );
    } else {
      setR2TooltipText('');
    }
  }

  async function refreshR2Usage() {
    if (isSharePreview || document.hidden) return;
    if (isOffline) {
      r2StorageLine.textContent = 'offline';
      r2WritesLine.textContent = '';
      r2ReadsLine.textContent = '';
      r2TransformsLine.textContent = '';
      setR2TooltipText('');
      return;
    }
    lastR2FetchAt = Date.now();
    const data = await storage.getR2Usage();
    if (isOffline) {
      r2StorageLine.textContent = 'offline';
      r2WritesLine.textContent = '';
      r2ReadsLine.textContent = '';
      r2TransformsLine.textContent = '';
      setR2TooltipText('');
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
      if (syncedUid !== user.uid && !pendingCloudSync) {
        await syncWithCloudOnSignIn(user);
      } else {
        syncedUid = user.uid;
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
          authBtn.title = user.email || user.displayName || 'Signed in';
          shareBtn.style.display = '';
          publishBtn.style.display = '';
          siteBtn.style.display = '';
          startR2Polling();
          syncWithCloudOnSignIn(user);
        } else {
          syncedUid = null;
          authBtn.textContent = 'sign in';
          authBtn.title = 'Sign in with Google';
          shareBtn.style.display = 'none';
          publishBtn.style.display = 'none';
          siteBtn.style.display = 'none';
          document.body.classList.remove('site-open');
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
