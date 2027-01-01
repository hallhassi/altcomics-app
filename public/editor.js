(() => {
  const {
    EditorStorage,
    exportPagesToPdf,
    cloud,
    editorUtils,
    createEditorUI,
    createEditorMedia,
    createEditorClasses,
    createEditorPublishing,
    createEditorTrashR2,
    createEditorBackupsShares,
    createEditorCloudSync,
    attachEditorZoom,
  } = window.BookApp;
  const {
    MAX_HISTORY,
    INPUT_SELECTOR,
    CLASS_ITEM_SELECTOR,
    CLIPBOARD_MIME,
    IMG_SRC_START,
    COLOR_SCHEME_STORAGE_KEY,
    VIEW_MODES,
    PUBLISH_SLUG_RE,
    RESERVED_PUBLISH_SLUGS,
    PAGE_NUMBER_CLASS,
    getNotClassName,
    readEditableCssText,
    getClassTargetInfo,
    isImageFile,
    isTextFile,
    readFileAsText,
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
    resolveImgExtKey,
    resolveImgR2Key,
    getImgFilename,
    imagesMatch,
    buildImgLookupIndex,
    removeMatchingImgs,
    findMatchingImg,
    createDivButton,
    splitCssSelectors,
    compileUserClassCss,
    shortenClassCss,
    stripTransientClasses,
    formatStorageGb,
    normalizeBookOriginals,
    resolveOriginalsHref,
    dedupeBookTitle,
  } = editorUtils;

  const shareParam = new URLSearchParams(window.location.search).get('share');
  const isSharePreview = Boolean(shareParam);
  const host = window.location.hostname;
  const isDevHost = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app');

  function getHalfAtPoint(el, x, y, useHorizontal = false) {
    const r =
      el && el.classList && el.classList.contains('signature')
        ? getSignatureRect(el) || el.getBoundingClientRect()
        : el.getBoundingClientRect();
    return useHorizontal
      ? x < r.left + r.width / 2 ? 'before' : 'after'
      : y < r.top + r.height / 2 ? 'before' : 'after';
  }

  function bindActionButton(btn, handler, { combo = null } = {}) {
    if (!btn || typeof handler !== 'function') return btn;
    if (combo) {
      btn.addEventListener('pointerdown', () => {
        if (btn.disabled) return;
        triggerComboHighlight(btn, combo);
      });
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      if (combo) triggerComboHighlight(btn, combo);
      handler(e);
    });
    return btn;
  }

  const initialViewMode = !isSharePreview ? window.__ALTCOMICS_INITIAL_VIEW__ || 'editor' : 'editor';
  let pendingTargetBookKey = !isSharePreview ? (window.__ALTCOMICS_TARGET_BOOK__ || '').trim() : '';
  let pendingTargetView = !isSharePreview ? (window.__ALTCOMICS_TARGET_VIEW__ || '').trim() : '';
  let pendingImportShareId = !isSharePreview ? (window.__ALTCOMICS_IMPORT_SHARE__ || '').trim() : '';
  let pendingImportMode = !isSharePreview && window.__ALTCOMICS_IMPORT_MODE__ === 'group' ? 'group' : 'book';
  let pendingImportAllSharesMode =
    !isSharePreview &&
    (window.__ALTCOMICS_IMPORT_ALL_SHARES__ === 'book' || window.__ALTCOMICS_IMPORT_ALL_SHARES__ === 'group')
      ? window.__ALTCOMICS_IMPORT_ALL_SHARES__
      : '';
  let pendingShareImportRunning = false;
  let cloudSyncPreservedView = null;
  let pendingBootSavedLocation = null;
  let restoringSavedLocation = false;

  const EDITOR_LOCATION_STORAGE_KEY = 'altcomics-loc-editor';
  const ARCHIVES_LOCATION_STORAGE_KEY = 'altcomics-loc-archives';
  const STAGE_LOCATION_STORAGE_KEY = 'altcomics-loc-stage';
  const LIVE_LOCATION_STORAGE_KEY = 'altcomics-loc-live';

  function loadSavedLocationMemory(viewName) {
    if (isSharePreview) return null;
    try {
      const key =
        viewName === 'live'
          ? LIVE_LOCATION_STORAGE_KEY
          : viewName === 'stage'
            ? STAGE_LOCATION_STORAGE_KEY
            : viewName === 'archives'
              ? ARCHIVES_LOCATION_STORAGE_KEY
              : EDITOR_LOCATION_STORAGE_KEY;
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  if (!isSharePreview) {
    if (initialViewMode === 'live') {
      document.body.classList.add('archives-open', 'live-open', 'archive-reader-open');
    } else if (initialViewMode === 'stage') {
      document.body.classList.add('archives-open', 'stage-open', 'archive-reader-open');
    } else if (initialViewMode === 'archives') {
      document.body.classList.add('archives-open');
      if (pendingTargetBookKey) {
        document.body.classList.add('archive-reader-open');
      } else {
        document.body.classList.add('mode-book');
      }
    } else if (initialViewMode === 'system') {
      document.body.classList.add('system-open');
    } else if (initialViewMode === 'storage') {
      document.body.classList.add('storage-open');
    } else if (initialViewMode === 'trash') {
      document.body.classList.add('trash-open');
    } else if (pendingTargetBookKey) {
      document.body.classList.add(pendingTargetView === 'page' ? 'mode-page' : 'mode-spread');
    } else {
      document.body.classList.add('mode-book');
    }
  }

  const storage = new EditorStorage();
  const ui = createEditorUI(isSharePreview, isDevHost);
  const {
    colorSchemeMeta,
    userClassesStyle,
    topLevel,
    breadcrumbNav,
    breadcrumbHomeLink,
    breadcrumbSectionBtn,
    breadcrumbSep2,
    breadcrumbBookLabel,
    pdfBtn,
    darkModeBtn,
    shareBtn,
    authBtn,
    undoBtn,
    redoBtn,
    pasteBeforeBtn,
    pasteBtn,
    selectionActions,
    cutBtn,
    copyBtn,
    deleteBtn,
    seeAllClassBtn,
    bottomDock,
    bottomDeleteRow,
    bottomActionRow,
    menuWrap,
    locationSwitcher,
    locationCol,
    storageBtn,
    trashBtn,
    systemBtn,
    imageFileInput,
    classesBtn,
    spreadBtn,
    pageNumbersBtn,
    classesContainer,
    classesDrawer,
    classesBody,
    topLeftBar,
    topLeftRow,
    toolsContainer,
    booksContainer,
    archiveReaderContainer,
    archiveReaderTimer,
    archiveReaderMeta,
    archiveReaderBooks,
    archiveReaderDescription,
    archivesEmptyEl,
    storageContainer,
    storageClassView,
    trashContainer,
    emptyTrashBtn,
    systemContainer,
    setButtonIcon,
  } = ui;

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
  let shiftKeyHeld = false;
  let selectionLockedForMulti = false;
  let shiftScrollBaseSelection = [];
  let shiftScrollAnchorEl = null;
  let hasScrolledSinceSelection = false;
  let storageClassFilter = null;
  const classResultSourceMap = new WeakMap();

  function isShiftScrollActive() {
    return Boolean(stickyShift || shiftKeyHeld);
  }

  function syncModifierButtonsUI() {
    document.body.classList.toggle('shift-held', isShiftScrollActive());
  }

  function beginShiftScrollSession() {
    shiftScrollBaseSelection = getSelectedElementsInDomOrder(selectedEls);
    const existingFocus =
      (selectionFocus && isManagedElement(selectionFocus) ? selectionFocus : null) ||
      (selectionAnchor && isManagedElement(selectionAnchor) ? selectionAnchor : null) ||
      (selectedEl && isManagedElement(selectedEl) ? selectedEl : null);
    if (existingFocus) {
      shiftScrollAnchorEl = existingFocus;
    } else {
      const curAnchors = getCurrentShiftAnchorElements();
      shiftScrollAnchorEl = curAnchors[0] || null;
    }
  }

  function endShiftScrollKey() {
    if (!shiftKeyHeld && shiftScrollBaseSelection.length === 0 && !shiftScrollAnchorEl) return;
    shiftKeyHeld = false;
    if (!stickyShift) {
      shiftScrollBaseSelection = [];
      shiftScrollAnchorEl = null;
    }
    syncModifierButtonsUI();
  }

  function clearShiftToggle() {
    if (!stickyShift && !shiftKeyHeld && shiftScrollBaseSelection.length === 0 && !shiftScrollAnchorEl) return;
    stickyShift = false;
    shiftKeyHeld = false;
    shiftScrollBaseSelection = [];
    shiftScrollAnchorEl = null;
    syncModifierButtonsUI();
  }

  function isEffectiveShift(e) {
    return Boolean((e && e.shiftKey) || stickyShift || shiftKeyHeld);
  }

  function isEffectiveMod(e) {
    return Boolean(e && (e.metaKey || e.ctrlKey));
  }
  let writableEl = null;
  let droppableEl = null;
  let droppableEls = [];
  let draggedEl = null;
  let draggedEls = [];
  let pendingDragEl = null;
  let pendingDragEls = null;
  let dragHandleEl = null;
  let isBeforeFirst = false;

  let clipboardPool = {};
  let pendingCutState = null;
  let currentClipboardId = null;
  let lastSystemClipId = null;
  let history = [];
  let historyIndex = 0;
  let saveTimer = null;
  let localBootDone = false;
  let pdfExporting = false;

  let viewMode = 'book';
  const OUTER_PAD_Y = 12;
  let customZoomApi = null;

  function getCustomZoomScale() {
    return customZoomApi && typeof customZoomApi.getCustomZoomScale === 'function'
      ? customZoomApi.getCustomZoomScale()
      : 1;
  }

  function resetCustomZoom(opts = {}) {
    return Boolean(
      customZoomApi && typeof customZoomApi.resetCustomZoom === 'function'
        ? customZoomApi.resetCustomZoom(opts)
        : false
    );
  }

  function isCoarseOrMobileViewport() {
    return Boolean(
      (window.matchMedia &&
        window.matchMedia('(max-width: 768px), (hover: none) and (pointer: coarse)').matches) ||
        (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
    );
  }

  let leftPageSinceInternalCopy = false;
  window.addEventListener('blur', () => {
    leftPageSinceInternalCopy = true;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leftPageSinceInternalCopy = true;
  });

  const {
    inertDoc,
    observeTrayImage,
    observeTrayImages,
    hydrateVisibleTrayImages,
    unloadTrayImages,
    getActiveTrayKey,
    getTrayContainer,
    getTrayItems,
    hydrateActiveTray,
    unloadAllTrays,
    parseHtmlForLiveDom,
    getViewportZoomScale,
    setBaseDevicePixelRatio,
    setLowResMode,
    syncZoomLowResMode,
    scheduleZoomCheck,
    createImgElement,
    mirrorExternalImgToR2,
    cloneImgForTray,
    ensureImgsInStorage,
    syncStorageFromBooks,
  } = createEditorMedia({
    storage,
    ui,
    isSharePreview,
    getViewMode: () => viewMode,
    getCustomZoomScale,
    getStorageTopLevelItems: () => getStorageTopLevelItems(),
    getStorageScopeShelf: () => getStorageScopeShelf(),
    onAfterExternalMirror: () => replaceCurrentSnapshot({ syncCloud: true }),
  });

  const {
    getUserClassElements,
    getClassPillByName,
    ensureMarginClass,
    ensureThresholdClass,
    isShowAllClasses,
    setShowAllClasses,
    toggleShowAllClasses,
    generateUserClassName,
    ensureNewClass,
    readUserClassEditorCss,
    getUserClassFullCss,
    getUserClassDisplayName,
    expandUserClassEl,
    collapseUserClassEl,
    isUserClassOverrideEditing,
    expandMarginClassEl,
    collapseMarginClassEl,
    expandThresholdClassEl,
    collapseThresholdClassEl,
    getClassTargetInfoForName,
    getEffectiveClassState,
    getVisibleUserClassElements,
    syncClassGroupsUI,
    syncUserClassUnusedState,
    syncUserClassStyles,
    resolveClassTarget,
    getPairedSpreadImg,
    expandClassTargets,
    getSelectedClassTargets,
    applyClassToElements,
    toggleClassOnElements,
    toggleMarginOnElements,
    toggleThresholdOnElements,
    syncClassSelectionUI,
    isClassUsedByProtectedBook,
    getPublishedClassesCss,
    removeUserClassEverywhere,
    ensureClassPillExists,
    finishEditingClass,
    handleClassEditorEscape,
    findOrEnsurePageNumberClass,
    hoistClassInBook,
    migrateLegacyClassesAndPageNumbers,
  } = createEditorClasses({
    ui,
    getSelectedEls: () => selectedEls,
    getWritableEl: () => writableEl,
    isOverlayOpen: () => isOverlayOpen(),
    getVisibleBooks: () => getVisibleBooks(),
    getAllBooks: () => getBooks(),
    getCurrentBook: () => getCurrentBook(),
    getBookPages: (b) => getBookPages(b),
    getRealPages: (sig) => getRealPages(sig),
    getRealSignatures: (b) => getRealSignatures(b),
    isGroupedSignature: (el) => isGroupedSignature(el),
    getVisualSpreads: (b) => getVisualSpreads(b),
    getEffectiveToggleTargets: () => {
      const selected = getSelectedElementsInDomOrder().filter((el) => !classesContainer.contains(el));
      if (selected.length > 0) return selected;
      return getCurrentActionElements();
    },
    getCurrentScopeElements: () => {
      if (isOverlayOpen()) return [];
      const selected = getSelectedElementsInDomOrder().filter(
        (el) => !classesContainer.contains(el) && booksContainer.contains(el)
      );
      if (selected.length > 0) return selected;

      const curBook = getCurrentBook();
      if (!curBook) return [];

      if (isBookMode()) {
        const explicitPage = curBook.querySelector(
          '.signature:not(.newsignature) > .page.currentpage:not(.ghost)'
        );
        if (explicitPage) return [explicitPage];
        const curSpread = Array.from(
          curBook.querySelectorAll('.signature:not(.newsignature) > .page.currentspread:not(.ghost)')
        );
        if (curSpread.length > 0) return curSpread;
        const sub = getExplicitBookSubunit(curBook);
        return sub ? [sub] : [curBook];
      }

      if (isSpreadMode()) {
        const curSub = getExplicitCurrentSubpage(curBook);
        if (curSub) return [curSub];
        const curPage = getExplicitCurrentPage(curBook);
        if (curPage) return [curPage];
        const explicitSpread = Array.from(curBook.querySelectorAll('.page.currentspread:not(.ghost)'));
        if (explicitSpread.length > 0) return explicitSpread;
        const curSpread = getCurrentSpread(curBook);
        if (curSpread.length > 0) return curSpread;
        const viewPages = getCurrentEditableSpreadPagesInView();
        return viewPages.length > 0 ? viewPages : [];
      }

      const curSub = getExplicitCurrentSubpage(curBook);
      if (curSub) return [curSub];
      const curPage = getExplicitCurrentPage(curBook) || getCurrentPage(curBook);
      return curPage ? [curPage] : [];
    },
    setWritable: (...args) => setWritable(...args),
    recordChange: (...args) => recordChange(...args),
  });

  const {
    syncTimedBookShelves,
    getPublishedSnapshotsStore,
    recordPublishedBookSnapshot,
    getPublishedBookSnapshot,
    applyPublishedSnapshotToBook,
    discardPublishedBookChanges,
    snapshotBookSyncedSignatures,
    getSlugForBook,
    flushBookMetaInputs,
    pushBookStateToWorker,
    scheduleStagedAutoSync,
    trackPublishedAndStagedBookEdits,
    isBookInActiveTimedWindow,
    syncBookMetaUI,
    syncAllBookMetaUI,
    openBookMetaPopover,
    closeBookMetaPopover,
    syncRemoteBookStatusesFromWorker,
    mergeClassesFromCss,
    buildPublishedBookElementFromHtml,
    syncPublishedBooksFromGitHub,
  } = createEditorPublishing({
    ui,
    storage,
    cloud,
    inertDoc,
    isSharePreview,
    getBookSystemClasses: () => BOOK_SYSTEM_CLASSES,
    getIsOffline: () => getIsOffline(),
    getIsApplyingCloudState: () => getIsApplyingCloudState(),
    getLocalBootDone: () => localBootDone,
    getBooks: () => getBooks(),
    getBookStatus: (b) => getBookStatus(b),
    setBookStatus: (b, st) => setBookStatus(b, st),
    getBookTitle: (b) => getBookTitle(b),
    getBookName: (b) => getBookName(b),
    getBookAuthors: (b) => getBookAuthors(b),
    getBookDescription: (b) => getBookDescription(b),
    getBookOriginals: (b) => getBookOriginals(b),
    normalizeBookMetaLine: (raw) => normalizeBookMetaLine(raw),
    normalizeBookDescription: (raw) => normalizeBookDescription(raw),
    parseYYMMDDWindow: (title) => parseYYMMDDWindow(title),
    getCopiedBookFromPaste: (dt) => getCopiedBookFromPaste(dt),
    consumeCutBookForOriginalsPaste: (clipId, targetBookEl, bookItemIndex) =>
      consumeCutBookForOriginalsPaste(clipId, targetBookEl, bookItemIndex),
    getCustomClasses: (el, sys) => getCustomClasses(el, sys),
    getPublishedClassesCss: (b) => getPublishedClassesCss(b),
    parseHtmlForLiveDom: (html) => parseHtmlForLiveDom(html),
    migrateLegacyInputDivs: (root) => migrateLegacyInputDivs(root),
    migrateLegacySpreadImages: (root) => migrateLegacySpreadImages(root),
    migrateLegacySpreadsToPages: (root) => migrateLegacySpreadsToPages(root),
    migrateLegacyPageNumbers: (root) => migrateLegacyPageNumbers(root),
    migrateLegacyClassesAndPageNumbers: (books) => migrateLegacyClassesAndPageNumbers(books),
    buildFlattenedBookElement: (b, opts) => buildFlattenedBookElement(b, opts),
    createSignature: (isNew) => createSignature(isNew),
    ensureAllBooksValid: () => ensureAllBooksValid(),
    ensureNewClass: () => ensureNewClass(),
    ensureClassPillExists: (cls, css) => ensureClassPillExists(cls, css),
    syncBookPageLayout: (b) => syncBookPageLayout(b),
    syncStorageFromBooks: () => syncStorageFromBooks(),
    syncUserClassStyles: () => syncUserClassStyles(),
    syncBookButtons: () => syncBookButtons(),
    syncViewModeButtons: () => syncViewModeButtons(),
    setCurrentSignature: (...args) => setCurrentSignature(...args),
    isBookMode: () => isBookMode(),
    setCurrentBook: (b) => setCurrentBook(b),
    scrollBookCenteredHorizontalInstant: (b) => scrollBookCenteredHorizontalInstant(b),
    sortBooksByTitleDesc: () => sortBooksByTitleDesc(),
    recordChange: (...args) => recordChange(...args),
    replaceCurrentSnapshot: (opts) => replaceCurrentSnapshot(opts),
    scheduleSaveToDB: () => scheduleSaveToDB(),
    isArchivedBook: (b) => isArchivedBook(b),
    isStagedBook: (b) => isStagedBook(b),
    isLiveBook: (b) => isLiveBook(b),
    openBookInShelf: (shelfName, bookEl) => openBookInShelf(shelfName, bookEl),
    reimportArchivedBookToEditor: (b) => reimportArchivedBookToEditor(b),
    ensureUniqueBookName: (rawName, excludeBookEl) => ensureUniqueBookName(rawName, excludeBookEl),
    onBookMetaChanged: (bookEl) => handleBookMetaChanged(bookEl),
  });

  const {
    isEmptyTrashBusy,
    shouldImportR2ForUser,
    resetR2UserState,
    permanentlyDeleteTrashedImages,
    importR2ImagesIntoStorage,
    setR2TooltipText,
    refreshR2Usage,
    startR2Polling,
    stopR2Polling,
  } = createEditorTrashR2({
    ui,
    storage,
    cloud,
    inertDoc,
    isSharePreview,
    getIsOffline: () => getIsOffline(),
    getHistory: () => history,
    getClipboardPool: () => clipboardPool,
    getSelectedEls: () => selectedEls,
    getPublishedSnapshotsStore: () => getPublishedSnapshotsStore(),
    recordChange: (...args) => recordChange(...args),
    clearSelectionKeepCursor: () => clearSelectionKeepCursor(),
    setSelected: (...args) => setSelected(...args),
    setOverlayCursor: (...args) => setOverlayCursor(...args),
    clearSaveTimer: () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
    },
    saveToDB: () => saveToDB(),
    flushCloudSync: () => flushCloudSync(),
    syncSelectionActionsUI: () => syncSelectionActionsUI(),
    createImgElement: (...args) => createImgElement(...args),
    hydrateVisibleTrayImages: (container) => hydrateVisibleTrayImages(container),
    replaceCurrentSnapshot: (opts) => replaceCurrentSnapshot(opts),
  });

  const {
    isShareBusy,
    getShareTarget,
    openSystemOverlay,
    closeSystemOverlay,
    importShares,
  } = createEditorBackupsShares({
    ui,
    storage,
    cloud,
    isSharePreview,
    getIsOffline: () => getIsOffline(),
    getBookSystemClasses: () => BOOK_SYSTEM_CLASSES,
    getSignatureSystemClasses: () => SIGNATURE_SYSTEM_CLASSES,
    isSigMode: () => isBookMode() && isBookModeSubunitContext(),
    getSelectedElementsInDomOrder: () => getSelectedElementsInDomOrder(),
    getCurrentBook: () => getCurrentBook(),
    getCurrentGroupItem: (b) => getCurrentGroupItem(b),
    getCurrentSignature: (b) => getCurrentSignature(b),
    getRealSignatures: (b) => getRealSignatures(b),
    getRealPages: (el) => getRealPages(el),
    getVisibleBooks: () => getVisibleBooks(),
    flushBookMetaInputs: (b) => flushBookMetaInputs(b),
    buildFlattenedBookElement: (b, opts) => buildFlattenedBookElement(b, opts),
    buildFlattenedBookFromPages: (pages, opts) => buildFlattenedBookFromPages(pages, opts),
    parseYYMMDDWindow: (title) => parseYYMMDDWindow(title),
    getBookTitle: (b) => getBookTitle(b),
    getBookStatus: (b) => getBookStatus(b),
    isBookInActiveTimedWindow: (b) => isBookInActiveTimedWindow(b),
    cloneCleanElement: (el) => cloneCleanElement(el),
    getCustomClasses: (el, sys) => getCustomClasses(el, sys),
    hasLeadingSpread: (pages) => hasLeadingSpread(pages),
    migrateLegacyPageNumbers: (root) => migrateLegacyPageNumbers(root),
    migrateLegacyInputDivs: (root) => migrateLegacyInputDivs(root),
    migrateLegacySpreadImages: (root) => migrateLegacySpreadImages(root),
    migrateLegacySpreadsToPages: (root) => migrateLegacySpreadsToPages(root),
    getPublishedClassesCss: (b) => getPublishedClassesCss(b),
    replaceCurrentSnapshot: (opts) => replaceCurrentSnapshot(opts),
    syncViewModeButtons: () => syncViewModeButtons(),
    setCurrentSignature: (...args) => setCurrentSignature(...args),
    isLocalWorkspaceMeaningful: () => isLocalWorkspaceMeaningful(),
    buildCurrentWorkspacePayload: () => buildCurrentWorkspacePayload(),
    setIsApplyingCloudState: (v) => setIsApplyingCloudState(v),
    setColorScheme: (scheme) => setColorScheme(scheme),
    applySnapshot: (...args) => applySnapshot(...args),
    resetHistoryToCurrent: () => {
      history = [makeSnapshot()];
      historyIndex = 0;
    },
    saveToDB: () => saveToDB(),
    clearLocalCloudDirty: () => clearLocalCloudDirty(),
    setSyncedUid: (uid) => setSyncedUid(uid),
    flushCloudSync: () => flushCloudSync(),
    closeTopMenu: () => closeTopMenu(),
    closeStorageClassFilter: () => closeStorageClassFilter(),
    discardPendingNewSignatures: () => discardPendingNewSignatures(),
    setWritable: (el) => setWritable(el),
    setSelected: (...args) => setSelected(...args),
    parseHtmlForLiveDom: (html) => parseHtmlForLiveDom(html),
    layoutPages: (sig, pages) => layoutPages(sig, pages),
    recordChange: (...args) => recordChange(...args),
    mergeClassesFromCss: (css) => mergeClassesFromCss(css),
    applyActiveShelfClass: (b) => applyActiveShelfClass(b),
    createSignature: (isNew) => createSignature(isNew),
    createBook: (...args) => createBook(...args),
    isPristineNewSignature: (sig) => isPristineNewSignature(sig),
    ensureTrailingSignature: (b) => ensureTrailingSignature(b),
    setViewMode: (...args) => setViewMode(...args),
    scheduleCloudSync: (immediate) => scheduleCloudSync(immediate),
    refreshR2Usage: () => refreshR2Usage(),
    getActiveArchiveReaderBook: () => archiveReaderBookEl,
    closeArchiveReader: () => closeArchiveReader(),
    exitArchivesMode: () => {
      if (isArchivesMode()) setArchivesMode(false);
    },
  });

  const {
    getIsOffline,
    getIsApplyingCloudState,
    setIsApplyingCloudState,
    setSyncedUid,
    hasPendingCloudSyncTimer,
    markLocalCloudDirty,
    clearLocalCloudDirty,
    isLocalWorkspaceMeaningful,
    flushCloudSync,
    scheduleCloudSync,
    syncWithCloudOnSignIn,
    start: startCloudSync,
  } = createEditorCloudSync({
    ui,
    storage,
    cloud,
    inertDoc,
    isSharePreview,
    getLocalBootDone: () => localBootDone,
    isShareBusy: () => isShareBusy(),
    setR2TooltipText: (txt) => setR2TooltipText(txt),
    buildCurrentWorkspacePayload: () => buildCurrentWorkspacePayload(),
    getBooks: () => getBooks(),
    getSignatures: (b) => getSignatures(b),
    isPristineEmptyPagesContainer: (el) => isPristineEmptyPagesContainer(el),
    syncStorageFromBooks: () => syncStorageFromBooks(),
    replaceCurrentSnapshot: (opts) => replaceCurrentSnapshot(opts),
    getSavedColorScheme: () => getSavedColorScheme(),
    setColorScheme: (scheme) => setColorScheme(scheme),
    applySnapshot: (...args) => applySnapshot(...args),
    resetHistoryToCurrent: () => {
      history = [makeSnapshot()];
      historyIndex = 0;
    },
    saveToDB: () => saveToDB(),
    isOverlayOpen: () => isOverlayOpen(),
    setViewMode: (...args) => setViewMode(...args),
    determineInitialViewMode: () => determineInitialViewMode(),
    shouldImportR2ForUser: (uid) => shouldImportR2ForUser(uid),
    importR2ImagesIntoStorage: (opts) => importR2ImagesIntoStorage(opts),
    syncPublishedBooksFromGitHub: () => syncPublishedBooksFromGitHub(),
    syncRemoteBookStatusesFromWorker: () => syncRemoteBookStatusesFromWorker(),
    refreshR2Usage: () => refreshR2Usage(),
    startR2Polling: () => startR2Polling(),
    stopR2Polling: () => stopR2Polling(),
    resetR2UserState: () => resetR2UserState(),
    syncAllBookMetaUI: () => syncAllBookMetaUI(),
    closeSystemOverlay: () => closeSystemOverlay(),
    onCloudWorkspaceApplied: () => handlePostCloudWorkspaceApply(),
  });

  const mobileDockMedia =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 768px), (hover: none) and (pointer: coarse)')
      : null;

  function isMobileDockLayout() {
    return Boolean(mobileDockMedia ? mobileDockMedia.matches : window.innerWidth <= 768);
  }

  function syncResponsiveControlsPlacement() {
    if (isSharePreview) return;
    syncBottomDockHeight();
    clampDropdownAboveBottomDock(classesDrawer, classesBody, false);
  }

  let lastBottomDockHeight = -1;
  let lastLayoutVarsKey = '';
  let lastOuterPadX = '';
  let lastOuterPadY = '';
  let pendingViewModeImageSyncRaf = 0;

  function getCachedBottomDockHeight() {
    if (lastBottomDockHeight >= 0) return lastBottomDockHeight;
    return (
      parseFloat(
        (document.documentElement && document.documentElement.style.getPropertyValue('--bottom-dock-height')) ||
          '0'
      ) || 0
    );
  }

  function syncBottomDockHeight({ skipLayoutSync = false } = {}) {
    if (typeof getStableViewportHeight === 'function') {
      getStableViewportHeight();
    }
    const h = isSharePreview || !isMobileDockLayout() ? 0 : bottomDock.offsetHeight || 0;
    if (h !== lastBottomDockHeight) {
      lastBottomDockHeight = h;
      document.documentElement.style.setProperty('--bottom-dock-height', `${h}px`);
    }
    if (!skipLayoutSync && typeof syncLayoutViewWidth === 'function') {
      syncLayoutViewWidth();
    }
    return h;
  }

  function clampDropdownAboveBottomDock(anchorEl, bodyEl, alignLeft = false) {
    if (!anchorEl || !bodyEl) return;
    if (bodyEl === classesBody && !anchorEl.classList.contains('open')) return;
    const dockHeight = syncBottomDockHeight({ skipLayoutSync: true });
    const anchorRect = anchorEl.getBoundingClientRect();
    const effectiveDock = alignLeft ? 0 : dockHeight;
    const bottomLimit = Math.max(0, window.innerHeight - effectiveDock);
    const topEdge = bodyEl === classesBody ? Math.max(0, anchorRect.top) : anchorRect.bottom;
    const available = Math.max(110, Math.floor(bottomLimit - topEdge - 8));
    bodyEl.style.maxHeight = `${available}px`;
    if (bodyEl === classesBody) {
      const classesBtnH = classesBtn ? classesBtn.offsetHeight || 39 : 39;
      const bodyAvail = Math.max(80, available - classesBtnH);
      const availW = Math.max(112, Math.floor(window.innerWidth - 8));
      bodyEl.style.maxHeight = `${bodyAvail}px`;
      bodyEl.style.maxWidth = `${availW}px`;
      classesContainer.style.maxHeight = `${bodyAvail}px`;
    } else if (alignLeft) {
      const availW = Math.max(120, Math.floor(window.innerWidth - anchorRect.left - 8));
      bodyEl.style.maxWidth = `${availW}px`;
    } else {
      const availW = Math.max(120, Math.floor(window.innerWidth - 16));
      bodyEl.style.maxWidth = `${availW}px`;
    }
  }

  function openTopMenu() {}

  function closeTopMenu() {}

  function closeClassesDrawer(collapseAll = false) {
    if (!collapseAll) return;
    if (isShowAllClasses()) {
      setShowAllClasses(false);
    }
    const active = document.activeElement;
    if (active && classesDrawer.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
  }

  const desktopHoverMedia =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: hover) and (pointer: fine)')
      : null;

  function canDesktopHoverExpand() {
    return Boolean(
      !isSharePreview &&
        !isMobileDockLayout() &&
        (desktopHoverMedia ? desktopHoverMedia.matches : true)
    );
  }

  const drawerHoverOpenedAt = new WeakMap();

  function wasJustHoverOpened(drawerEl) {
    const t = drawerHoverOpenedAt.get(drawerEl) || 0;
    return Date.now() - t < 250;
  }

  if (!isSharePreview) {

    syncResponsiveControlsPlacement();
    if (mobileDockMedia) {
      if (typeof mobileDockMedia.addEventListener === 'function') {
        mobileDockMedia.addEventListener('change', syncResponsiveControlsPlacement);
      } else if (typeof mobileDockMedia.addListener === 'function') {
        mobileDockMedia.addListener(syncResponsiveControlsPlacement);
      }
    }
    requestAnimationFrame(syncResponsiveControlsPlacement);
    window.addEventListener('load', syncResponsiveControlsPlacement);
    window.addEventListener('resize', () => {
      const prevAnchor =
        !isOverlayOpen() &&
        isPageMode() &&
        pageModeScrollAnchor &&
        pageModeScrollAnchor.page &&
        document.body.contains(pageModeScrollAnchor.page)
          ? pageModeScrollAnchor
          : null;
      syncResponsiveControlsPlacement();
      if (prevAnchor) {
        const r = prevAnchor.page.getBoundingClientRect();
        if (r.height > 0 && Math.abs(r.height - prevAnchor.height) > 2) {
          const vpH = window.innerHeight || 800;
          const dockH =
            parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bottom-dock-height')) || 0;
          const centerY = Math.max(0, vpH - dockH) / 2;
          const targetScrollY = Math.max(0, window.scrollY + r.top + prevAnchor.relY * r.height - centerY);
          markProgrammaticScroll(200);
          window.scrollTo(window.scrollX, targetScrollY);
          pageModeScrollAnchor = {
            page: prevAnchor.page,
            relY: prevAnchor.relY,
            height: r.height,
          };
        }
      }
      clampDropdownAboveBottomDock(classesDrawer, classesBody, false);
    });
  }

  function syncHistoryButtonsUI() {
    if (isSharePreview) return;
    undoBtn.disabled = historyIndex <= 0;
    redoBtn.disabled = historyIndex >= history.length - 1;
    clampDropdownAboveBottomDock(classesDrawer, classesBody, false);
  }

  function canSelectItemsInCurrentView() {
    if (isSharePreview || isArchivesMode() || isArchiveReaderOpen()) return false;
    if (document.body.classList.contains('system-open')) {
      return false;
    }
    const trayKey = getActiveTrayKey();
    if (trayKey) {
      return getTrayItems(trayKey).length > 0;
    }
    if (isBookMode()) {
      return getVisibleBooks().length > 0;
    }
    const curBook = getCurrentBook();
    if (!curBook) return false;
    if (isElementsMode()) {
      return getBookSubpageItems(curBook).length > 0 || getBookPages(curBook).length > 0;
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
    if (!hasSel && !isTextInsertionMode()) {
      if (stickyShift) {
        stickyShift = false;
        syncModifierButtonsUI();
      }
    }
    const inBlockedPasteOverlay =
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('system-open');
    const hasInternalClip =
      Boolean(currentClipboardId && clipboardPool[currentClipboardId]) && !inBlockedPasteOverlay;
    const hasMobileSystemPaste =
      isCoarseOrMobileViewport() &&
      !inBlockedPasteOverlay &&
      Boolean(resolvePasteAnchor('after')?.anchorEl);
    document.body.classList.toggle('has-clipboard', hasInternalClip || hasMobileSystemPaste);
    pasteBeforeBtn.disabled = !canPasteAt('before');
    pasteBtn.disabled = !canPasteAt('after');
    const effectiveTargets = getEffectiveActionTargets().targets;
    copyBtn.disabled = effectiveTargets.length === 0;
    const canDel = canDeleteSelectedElement();
    cutBtn.disabled = !canDel;
    deleteBtn.disabled = !canDel;
    const isEditingClass = Boolean(getActiveEditableClass());
    document.body.classList.toggle('editing-class', isEditingClass);
    emptyTrashBtn.disabled = isEmptyTrashBusy() || trashContainer.querySelector(':scope > img') === null;
    const exportTarget = !isShareBusy() || !pdfExporting ? getShareTarget() : null;
    if (!isShareBusy()) {
      const shareLabel =
        exportTarget && exportTarget.kind === 'selection' ? 'Share selection' : 'Share';
      shareBtn.setAttribute('aria-label', shareLabel);
      shareBtn.title = shareLabel;
    }
    if (!pdfExporting) {
      const pdfLabel =
        exportTarget && exportTarget.kind === 'signature'
          ? 'Save group to PDF'
          : exportTarget && exportTarget.kind === 'selection'
            ? 'Save selection to PDF'
            : 'Save to PDF';
      pdfBtn.setAttribute('aria-label', pdfLabel);
      pdfBtn.title = pdfLabel;
    }
    syncSpreadToggleUI();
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
    setButtonIcon(darkModeBtn, mode === 'dark' ? 'sun' : 'moon');
    darkModeBtn.setAttribute('aria-label', mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    darkModeBtn.title = mode === 'dark' ? 'Light mode' : 'Dark mode';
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
    if (pendingCutState && pendingCutState.clipId) referenced.add(pendingCutState.clipId);
    for (const snap of history) {
      if (snap && snap.clipboardId) referenced.add(snap.clipboardId);
      if (snap && snap.pendingCut && snap.pendingCut.clipId) referenced.add(snap.pendingCut.clipId);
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

  function buildCurrentWorkspacePayload() {
    return {
      booksHtml: getCleanBooksHTML(),
      classesHtml: getCleanClassesHTML(),
      storageHtml: getCleanStorageHTML(),
      trashHtml: getCleanTrashHTML(),
      colorScheme: colorSchemeMeta.content,
    };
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

  function clearPendingCutState() {
    if (pendingCutState && Array.isArray(pendingCutState.targets)) {
      for (const el of pendingCutState.targets) {
        if (el && el.classList) el.classList.remove('cut-pending');
      }
    }
    pendingCutState = null;
  }

  function setPendingCutState(clipId, targets) {
    clearPendingCutState();
    if (!clipId || !Array.isArray(targets) || targets.length === 0) return;
    const valid = targets.filter((el) => el && el.isConnected);
    if (valid.length === 0) return;
    for (const el of valid) {
      if (el.classList) el.classList.add('cut-pending');
    }
    pendingCutState = { clipId, targets: valid };
  }

  function serializePendingCutTarget(el) {
    if (!el || !el.isConnected) return null;
    if (el.parentElement === storageContainer) {
      const items = Array.from(storageContainer.children).filter(
        (c) => c.tagName === 'IMG' || (c.classList && c.classList.contains('storage-group'))
      );
      const idx = items.indexOf(el);
      return idx >= 0 ? { kind: 'storage', idx } : null;
    }
    if (el.tagName === 'IMG' && trashContainer.contains(el)) {
      const imgs = Array.from(trashContainer.querySelectorAll('img'));
      const idx = imgs.indexOf(el);
      return idx >= 0 ? { kind: 'trash', idx } : null;
    }
    if (el.classList && el.classList.contains('userclass') && classesContainer.contains(el)) {
      const className = el.dataset && el.dataset.className;
      return className ? { kind: 'userclass', className } : null;
    }
    if (!booksContainer.contains(el)) return null;
    const books = getBooks();
    if (el.classList.contains('book')) {
      const bookIdx = books.indexOf(el);
      return bookIdx >= 0 ? { kind: 'book', bookIdx } : null;
    }
    const ownerBook = el.closest('.book');
    const bookIdx = ownerBook ? books.indexOf(ownerBook) : -1;
    if (bookIdx < 0) return null;
    const sigs = getRealSignatures(ownerBook).filter((s) => !s.classList.contains('pending-new-sig'));
    if (el.classList.contains('signature') && !el.classList.contains('newsignature')) {
      const sigIdx = sigs.indexOf(el);
      return sigIdx >= 0 ? { kind: 'signature', bookIdx, sigIdx } : null;
    }
    const ownerSig = el.closest('.signature:not(.newsignature)');
    const sigIdx = ownerSig ? sigs.indexOf(ownerSig) : -1;
    if (sigIdx < 0) return null;
    const pages = getRealPages(ownerSig);
    if (el.classList.contains('page') && !el.classList.contains('ghost')) {
      const pageIdx = pages.indexOf(el);
      return pageIdx >= 0 ? { kind: 'page', bookIdx, sigIdx, pageIdx } : null;
    }
    const ownerPage = el.closest('.page:not(.ghost)');
    const pageIdx = ownerPage ? pages.indexOf(ownerPage) : -1;
    if (pageIdx < 0) return null;
    const subItems = getPageSubpageItems(ownerPage);
    const childIdx = subItems.indexOf(el);
    return childIdx >= 0 ? { kind: 'subpage', bookIdx, sigIdx, pageIdx, childIdx } : null;
  }

  function capturePendingCutState() {
    if (!pendingCutState || !pendingCutState.clipId || !Array.isArray(pendingCutState.targets)) {
      return null;
    }
    const refs = pendingCutState.targets.map(serializePendingCutTarget).filter(Boolean);
    if (refs.length === 0) return null;
    return { clipId: pendingCutState.clipId, refs };
  }

  function resolvePendingCutTarget(ref) {
    if (!ref || typeof ref !== 'object') return null;
    if (ref.kind === 'storage') {
      const items = Array.from(storageContainer.children).filter(
        (c) => c.tagName === 'IMG' || (c.classList && c.classList.contains('storage-group'))
      );
      return items[ref.idx] || null;
    }
    if (ref.kind === 'trash') {
      const imgs = Array.from(trashContainer.querySelectorAll('img'));
      return imgs[ref.idx] || null;
    }
    if (ref.kind === 'userclass') {
      return ref.className ? getClassPillByName(ref.className) : null;
    }
    const books = getBooks();
    const book = books[ref.bookIdx];
    if (!book) return null;
    if (ref.kind === 'book') return book;
    const sigs = getRealSignatures(book).filter((s) => !s.classList.contains('pending-new-sig'));
    const sig = sigs[ref.sigIdx];
    if (!sig) return null;
    if (ref.kind === 'signature') return sig;
    const pages = getRealPages(sig);
    const page = pages[ref.pageIdx];
    if (!page) return null;
    if (ref.kind === 'page') return page;
    if (ref.kind === 'subpage') {
      const subItems = getPageSubpageItems(page);
      return subItems[ref.childIdx] || null;
    }
    return null;
  }

  function restorePendingCutState(saved) {
    clearPendingCutState();
    if (!saved || !saved.clipId || !Array.isArray(saved.refs) || saved.refs.length === 0) return;
    if (!clipboardPool[saved.clipId]) return;
    const targets = saved.refs.map(resolvePendingCutTarget).filter(Boolean);
    if (targets.length === 0) return;
    setPendingCutState(saved.clipId, targets);
  }

  function setClipboard(data) {
    clearPendingCutState();
    if (!data) {
      currentClipboardId = null;
      syncSelectionActionsUI();
      return null;
    }
    const id = 'clip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    clipboardPool[id] = data;
    currentClipboardId = id;
    leftPageSinceInternalCopy = false;
    syncSelectionActionsUI();
    return id;
  }

  function consumeCutClipboard(clipId, clip, insertedNodes = []) {
    if (!clip || !clip.isCut) return;
    const pending =
      pendingCutState && pendingCutState.clipId === clipId ? pendingCutState : null;
    clearPendingCutState();
    if (pending && Array.isArray(pending.targets) && pending.targets.length > 0) {
      const isClassClip =
        clip.type === 'class' ||
        (clip.type === 'multi' &&
          Array.isArray(clip.items) &&
          clip.items.length > 0 &&
          clip.items.every((it) => it && it.type === 'class'));
      if (!isClassClip) {
        removeCutSourceElements(pending.targets, insertedNodes);
      }
    }
    if (currentClipboardId === clipId) setClipboard(null);
  }

  // DOM factories & queries
  function createInputDiv() {
    const input = document.createElement('p');
    input.contentEditable = 'false';
    return input;
  }

  function migrateLegacyInputDivs(root) {
    if (!root || !root.querySelectorAll) return false;
    let migrated = false;
    const ownerDoc = root.ownerDocument || document;
    root.querySelectorAll('div.input').forEach((divEl) => {
      const pEl = ownerDoc.createElement('p');
      for (const cls of Array.from(divEl.classList)) {
        if (cls && cls !== 'input') pEl.classList.add(cls);
      }
      for (const attr of Array.from(divEl.attributes)) {
        if (attr.name === 'class') continue;
        pEl.setAttribute(attr.name, attr.value);
      }
      pEl.contentEditable = 'false';
      while (divEl.firstChild) pEl.appendChild(divEl.firstChild);
      divEl.replaceWith(pEl);
      migrated = true;
    });
    return migrated;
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
    'private',
    'shelf-hidden',
    'selected',
    'preselected',
    'writeable',
    'droppable',
    'moving',
    'cut-pending',
    'start-spread',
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
    'cut-pending',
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
    return Array.from(booksContainer.querySelectorAll(':scope > .book:not(.pending-new-book)'));
  }

  function getPendingNewBooks() {
    return Array.from(booksContainer.querySelectorAll(':scope > .book.pending-new-book'));
  }

  function getActivePendingNewBook() {
    return (
      booksContainer.querySelector(':scope > .book.pending-new-book.currentbook') ||
      getPendingNewBooks()[0] ||
      null
    );
  }

  function getBookModeBooks() {
    return Array.from(booksContainer.querySelectorAll(':scope > .book')).filter(
      (b) => b.classList.contains('pending-new-book') || isBookVisibleInCurrentView(b)
    );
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

  function resolveOwnerSignature(el) {
    if (!el) return null;
    if (el.classList && el.classList.contains('signature')) return el;
    return el.closest ? el.closest('.signature') : null;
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

  function hasLeadingSpread(pages) {
    if (!Array.isArray(pages) || pages.length < 2) return false;
    const leftImg = pages[0] && pages[0].querySelector(':scope > img.spread-left');
    const rightImg = pages[1] && pages[1].querySelector(':scope > img.spread-right');
    return Boolean(leftImg && rightImg && imagesMatch(leftImg, rightImg));
  }

  function getPageGridCol(pageEl) {
    if (!pageEl || !pageEl.classList || !pageEl.classList.contains('page')) return 2;
    const sig = pageEl.closest('.signature:not(.newsignature)');
    const pages = sig
      ? getRealPages(sig)
      : (() => {
          const b = pageEl.closest('.book');
          return b ? Array.from(b.querySelectorAll(':scope > .page:not(.ghost)')) : [];
        })();
    const idx = pages.indexOf(pageEl);
    if (idx === -1) return 2;
    const startsAsSpread = hasLeadingSpread(pages);
    if (startsAsSpread) return idx % 2 === 0 ? 1 : 2;
    if (idx === 0) return 2;
    return idx % 2 === 1 ? 1 : 2;
  }

  function buildSpreadsForPages(pages) {
    if (!pages || pages.length === 0) return [];
    const groups = [];
    let i = 0;
    if (!hasLeadingSpread(pages)) {
      groups.push([pages[0]]);
      i = 1;
    }
    while (i < pages.length) {
      if (i + 1 < pages.length) {
        groups.push([pages[i], pages[i + 1]]);
        i += 2;
      } else {
        groups.push([pages[i]]);
        i += 1;
      }
    }
    return groups;
  }

  var svhProbe = null;
  var stableVpWidth = 0;
  var stableVpHeight = 0;

  function isTouchViewport() {
    return Boolean(
      isMobileDockLayout() ||
        (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
    );
  }

  let pageModeScrollAnchor = null;

  function recordPageModeScrollAnchor(pageEl, centerYOverride = null) {
    if (!pageEl || !document.body.contains(pageEl)) return;
    const r = pageEl.getBoundingClientRect();
    if (r.height <= 0) return;
    const vpH = window.innerHeight || 800;
    const dockH =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bottom-dock-height')) || 0;
    const centerY =
      typeof centerYOverride === 'number' ? centerYOverride : Math.max(0, vpH - dockH) / 2;
    pageModeScrollAnchor = {
      page: pageEl,
      relY: Math.max(0, Math.min(1, (centerY - r.top) / r.height)),
      height: r.height,
    };
  }

  function getStableViewportHeight(forceMeasure = false) {
    const curW = window.innerWidth || 800;
    const curH = window.innerHeight || 800;

    // On mobile/touch viewports, lock viewport height for a given width so browser address bar
    // collapsing/expanding during scroll never scales books, groups, spreads, or pages.
    if (!forceMeasure && typeof stableVpHeight === 'number' && stableVpHeight > 0) {
      if (isPageMode() && typeof getViewportZoomScale === 'function' && getViewportZoomScale() > 1.01) {
        return stableVpHeight;
      }
      if (isTouchViewport()) {
        if (Math.abs(curW - stableVpWidth) <= 2) {
          return stableVpHeight;
        }
      } else if (curW === stableVpWidth && curH === stableVpHeight) {
        return stableVpHeight;
      }
    }

    if (!svhProbe && document.documentElement) {
      svhProbe = document.createElement('div');
      svhProbe.style.cssText =
        'position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none;';
      document.documentElement.appendChild(svhProbe);
    }
    const probed = svhProbe ? svhProbe.getBoundingClientRect().height : 0;
    const measured = probed && probed > 100 ? Math.min(probed, curH) : curH;

    stableVpWidth = curW;
    stableVpHeight = Math.round(measured);
    if (document.documentElement) {
      document.documentElement.style.setProperty('--stable-vh', `${stableVpHeight}px`);
    }
    return stableVpHeight;
  }

  function syncBookViewInnerWidth() {
    syncLayoutViewWidth();
  }

  function syncLayoutViewWidth() {
    if (!booksContainer) return;
    const vpH = getStableViewportHeight();
    const dockH = getCachedBottomDockHeight();
    // Unified book/layout view: groups are up to 80px wide (2 pages * 40px) with outer padding ring outside.
    // Scale page width uniformly across visible books so tallest group fits within viewport height.
    const maxGroupH = Math.max(120, vpH - dockH - 48);
    const maxPageW = 40;
    const padBorderY = 0;

    const books = getBooks();
    let unifiedPageW = maxPageW;
    let unifiedRowGap = 2;
    for (const b of books) {
      if (b.style.length > 0) {
        if (b.style.getPropertyValue('--layout-page-width')) {
          b.style.removeProperty('--layout-page-width');
        }
        if (b.style.getPropertyValue('--layout-row-gap')) {
          b.style.removeProperty('--layout-row-gap');
        }
      }
      const rows = Math.max(1, Number(b.dataset.layoutMaxGroupRows || 1));
      const rowGap = rows * 2 + padBorderY > maxGroupH * 0.4 ? 1 : 2;
      if (rowGap < unifiedRowGap) unifiedRowGap = rowGap;
      const overheadY = padBorderY + Math.max(0, rows - 1) * rowGap;
      const availPagesH = Math.max(12, maxGroupH - overheadY);
      const maxRowH = availPagesH / rows;
      // Single page aspect ratio 8.5 / 11 => width = rowH * 8.5 / 11
      const targetPageW = maxRowH * (8.5 / 11);
      const finalPageW = Math.max(4, Math.min(maxPageW, Math.floor(targetPageW * 10) / 10));
      if (finalPageW < unifiedPageW) unifiedPageW = finalPageW;
    }

    const colW = Math.round(unifiedPageW * 2 * 10) / 10;
    const nextLayoutKey = `${unifiedPageW}|${unifiedRowGap}|${colW}`;
    if (nextLayoutKey !== lastLayoutVarsKey) {
      lastLayoutVarsKey = nextLayoutKey;
      booksContainer.style.setProperty('--layout-page-width', `${unifiedPageW}px`);
      booksContainer.style.setProperty('--layout-row-gap', `${unifiedRowGap}px`);
      booksContainer.style.setProperty('--book-col-width', `${colW}px`);
      booksContainer.style.setProperty('--book-sig-width-draft', `${colW}px`);
      booksContainer.style.setProperty('--book-sig-width-published', `${colW}px`);
      booksContainer.style.setProperty('--book-sig-width-private', `${colW}px`);
    }
    syncOuterPaddingVars();
  }

  function syncOuterPaddingVars() {
    if (!document.documentElement) return;
    const vpW = (document.documentElement && document.documentElement.clientWidth) || window.innerWidth || 800;
    const vpH = getStableViewportHeight();
    const dockH = getCachedBottomDockHeight();
    const curBook = getCurrentBook();
    const EDGE_GAP = 14;
    const maxFullOutlineW = Math.max(80, vpW - EDGE_GAP * 2);
    const maxThirdOutlineW = Math.max(0, vpW / 3 - EDGE_GAP * 2);

    const nextPadY = `${OUTER_PAD_Y}px`;
    if (nextPadY !== lastOuterPadY) {
      lastOuterPadY = nextPadY;
      document.documentElement.style.setProperty('--outer-pad-y', nextPadY);
    }

    let padX = OUTER_PAD_Y;
    if (isBookMode()) {
      const pageW =
        (booksContainer && parseFloat(booksContainer.style.getPropertyValue('--layout-page-width'))) || 40;
      const spreadW = Math.max(8, pageW * 2);
      const targetOutlineW = Math.max(spreadW, Math.min(spreadW * 3, maxThirdOutlineW));
      padX = Math.max(0, Math.round(((targetOutlineW - spreadW) / 2) * 10) / 10);
    } else if (isSpreadMode()) {
      let spreadW = 0;
      if (curBook) {
        const sigs = getRealSignatures(curBook);
        for (let i = 0; i < sigs.length; i++) {
          const s = sigs[i];
          if (s.classList.contains('pending-new-sig')) continue;
          const w = s.getBoundingClientRect().width;
          if (w > 0) {
            spreadW = w;
            break;
          }
        }
      }
      if (!spreadW) {
        const availW = Math.max(80, vpW - (EDGE_GAP + OUTER_PAD_Y) * 2);
        spreadW = Math.min(availW, 800, vpH * 0.84 * (17 / 11)) * 0.35;
      }
      const targetOutlineW = Math.max(spreadW, Math.min(spreadW * 1.5, maxFullOutlineW));
      padX = Math.max(0, Math.round(((targetOutlineW - spreadW) / 2) * 10) / 10);
    } else if (isPageMode()) {
      const scale = typeof getCustomZoomScale === 'function' ? getCustomZoomScale() || 1 : 1;
      let pageW = 0;
      if (curBook) {
        const pages = getBookPages(curBook);
        for (let i = 0; i < pages.length; i++) {
          const w = pages[i].getBoundingClientRect().width;
          if (w > 0) {
            pageW = w / scale;
            break;
          }
        }
      }
      if (!pageW) {
        const availW = Math.max(80, vpW - (EDGE_GAP + OUTER_PAD_Y) * 2);
        const availH = Math.max(120, vpH - dockH - 72);
        pageW = Math.min(availW, availH * (8.5 / 11));
      }
      const targetOutlineW = Math.max(pageW, Math.min(pageW * 1.5, maxFullOutlineW));
      padX = Math.max(0, Math.round(((targetOutlineW - pageW) / 2) * 10) / 10);
    }
    const nextPadX = `${padX}px`;
    if (nextPadX !== lastOuterPadX) {
      lastOuterPadX = nextPadX;
      document.documentElement.style.setProperty('--outer-pad-x', nextPadX);
    }
  }

  function syncBookPageLayout(bookEl = null) {
    const books = bookEl ? [bookEl] : getBooks();
    for (const b of books) {
      const sigs = getRealSignatures(b).filter((s) => !s.classList.contains('pending-new-sig'));
      const allPages = [];
      let totalRows = 0;
      let maxGroupRows = 1;

      if (sigs.length > 0) {
        b.classList.remove('start-spread');
        sigs.forEach((sig) => {
          const sigPages = getRealPages(sig);
          const startsAsSpread = hasLeadingSpread(sigPages);
          sig.classList.toggle('start-spread', startsAsSpread);
          sigPages.forEach((p) => {
            delete p.dataset.bookCol;
            delete p.dataset.bookForceCol;
            delete p.dataset.bookSide;
            delete p.dataset.bookFirst;
            allPages.push(p);
          });
          const sigRows = Math.max(1, buildSpreadsForPages(sigPages).length);
          totalRows += sigRows;
          if (!sig.classList.contains('ungrouped') && sigRows > maxGroupRows) {
            maxGroupRows = sigRows;
          }
        });
      } else {
        const directPages = Array.from(b.querySelectorAll(':scope > .page:not(.ghost)'));
        const bookStartsAsSpread = hasLeadingSpread(directPages);
        b.classList.toggle('start-spread', bookStartsAsSpread);
        directPages.forEach((p) => {
          delete p.dataset.bookCol;
          delete p.dataset.bookForceCol;
          delete p.dataset.bookSide;
          delete p.dataset.bookFirst;
          allPages.push(p);
        });
        totalRows = Math.max(1, buildSpreadsForPages(directPages).length);
      }

      const bookRows = Math.max(1, totalRows);
      b.dataset.bookRows = String(bookRows);
      b.dataset.bookSigs = String(Math.max(1, sigs.length));
      b.dataset.layoutMaxGroupRows = String(Math.max(1, maxGroupRows));
      b.style.setProperty('--book-rows', String(bookRows));

      const len = allPages.length;
      for (let i = 0; i < len; i++) {
        const p = allPages[i];
        if (i < 2 || i >= len - 2) p.dataset.bookEdge = '1';
        else delete p.dataset.bookEdge;
      }

      getSignatures(b).forEach((s) => delete s.dataset.bookCover);
      b.querySelectorAll('.page[data-book-cover]').forEach((p) => delete p.dataset.bookCover);
      if (sigs.length > 0) {
        const coverSig = sigs.find((s) => getRealPages(s).length > 0) || sigs[0];
        coverSig.dataset.bookCover = '1';
        const firstSigPages = getRealPages(coverSig);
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

    syncLayoutViewWidth();
  }

  function getVisualSpreads(containerEl) {
    if (!containerEl) return [];
    if (containerEl.classList.contains('book')) {
      const sigs = getRealSignatures(containerEl).filter(
        (s) => !s.classList.contains('pending-new-sig')
      );
      if (sigs.length > 0) {
        return sigs.flatMap((sig) => buildSpreadsForPages(getRealPages(sig)));
      }
      return buildSpreadsForPages(
        Array.from(containerEl.querySelectorAll(':scope > .page:not(.ghost)'))
      );
    }
    return buildSpreadsForPages(getRealPages(containerEl));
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
      pageNumbersBtn.disabled = true;
      return;
    }

    const anyShown = targets.some((p) => getEffectiveClassState(p, PAGE_NUMBER_CLASS));
    pageNumbersBtn.disabled = false;
    pageNumbersBtn.classList.toggle('selected', anyShown);
  }

  function getSpreadToggleTargetInfo() {
    if (isSharePreview || isOverlayOpen()) {
      return {
        rawSelected: [],
        hasExplicitSelection: false,
        hasNonPageLevel: false,
        pages: [],
        selectedImgsByPage: new Map(),
        allSpread: false,
      };
    }

    const rawSelected = getSelectedElementsInDomOrder().filter((el) =>
      booksContainer.contains(el)
    );
    const hasExplicitSelection = rawSelected.length > 0;
    const rawTargets = hasExplicitSelection
      ? rawSelected
      : getCurrentActionElements().filter((el) => booksContainer.contains(el));

    const pages = [];
    const pageSet = new Set();
    const selectedImgsByPage = new Map();
    let hasNonPageLevel = false;

    const addPage = (p) => {
      if (p && p.classList && p.classList.contains('page') && !p.classList.contains('ghost') && !pageSet.has(p)) {
        pageSet.add(p);
        pages.push(p);
      }
    };

    for (const el of rawTargets) {
      if (el.classList.contains('book')) {
        hasNonPageLevel = true;
        const bookPages = getBookPages(el);
        const imgPages = bookPages.filter((p) => Boolean(p.querySelector(':scope > img')));
        const picked = imgPages.length > 0 ? imgPages : bookPages;
        picked.forEach(addPage);
      } else if (el.classList.contains('signature') && !el.classList.contains('newsignature')) {
        hasNonPageLevel = true;
        const sigPages = getRealPages(el);
        const imgPages = sigPages.filter((p) => Boolean(p.querySelector(':scope > img')));
        const picked = imgPages.length > 0 ? imgPages : sigPages;
        picked.forEach(addPage);
      } else if (el.classList.contains('page') && !el.classList.contains('ghost')) {
        addPage(el);
      } else if (
        el.tagName === 'IMG' &&
        el.parentElement &&
        el.parentElement.classList.contains('page') &&
        !el.parentElement.classList.contains('ghost')
      ) {
        const page = el.parentElement;
        addPage(page);
        if (!selectedImgsByPage.has(page)) selectedImgsByPage.set(page, el);
      }
    }

    const allSpread =
      pages.length > 0 &&
      pages.every((p) => {
        const explicitImg = selectedImgsByPage.get(p);
        if (explicitImg) return isSpreadImg(explicitImg);
        return Boolean(getSpreadImgInPage(p));
      });

    return {
      rawSelected,
      hasExplicitSelection,
      hasNonPageLevel,
      pages,
      selectedImgsByPage,
      allSpread,
    };
  }

  function syncSpreadToggleUI() {
    if (isSharePreview) return;
    const { pages, allSpread } = getSpreadToggleTargetInfo();
    if (pages.length === 0) {
      spreadBtn.classList.remove('selected');
      spreadBtn.disabled = true;
      return;
    }
    spreadBtn.disabled = false;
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

  const YYMMDD_RE = /^(\d{2})(\d{2})(\d{2})$/;

  function chicagoMidnightPlusOneSecMs(year, month, day) {
    // Find exact UTC ms corresponding to YYYY-MM-DD 00:00:01 in America/Chicago (handles CST & CDT)
    const approxUtc = Date.UTC(year, month - 1, day, 6, 0, 1);
    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      const getPartsMs = (ms) => {
        const parts = fmt.formatToParts(new Date(ms));
        const num = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
        const h = num('hour') === 24 ? 0 : num('hour');
        return Date.UTC(num('year'), num('month') - 1, num('day'), h, num('minute'), num('second'));
      };
      const targetWall = Date.UTC(year, month - 1, day, 0, 0, 1);
      let guess = approxUtc;
      for (let i = 0; i < 3; i++) {
        const wall = getPartsMs(guess);
        const diff = targetWall - wall;
        if (diff === 0) break;
        guess += diff;
      }
      return guess;
    } catch (_) {
      return approxUtc;
    }
  }

  function parseYYMMDDWindow(rawTitle) {
    const trimmed = String(rawTitle || '').trim();
    const m = YYMMDD_RE.exec(trimmed);
    if (!m) return null;
    const year = 2000 + Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    const releaseMs = chicagoMidnightPlusOneSecMs(year, month, day);
    const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
    const expiresMs = chicagoMidnightPlusOneSecMs(
      nextDate.getUTCFullYear(),
      nextDate.getUTCMonth() + 1,
      nextDate.getUTCDate()
    );
    return {
      slug: trimmed,
      year,
      month,
      day,
      releaseMs,
      expiresMs,
      releaseIso: new Date(releaseMs).toISOString(),
      expiresIso: new Date(expiresMs).toISOString(),
    };
  }

  function getBookTitle(bookEl) {
    if (!bookEl || !bookEl.dataset) return '';
    return String(bookEl.dataset.bookTitle || '').trim();
  }

  function normalizeBookMetaLine(raw) {
    return String(raw || '')
      .replace(/[\r\n\u2028\u2029]+/g, ' ')
      .trim()
      .slice(0, 200);
  }

  function getBookName(bookEl) {
    if (!bookEl || !bookEl.dataset) return '';
    return normalizeBookMetaLine(bookEl.dataset.bookName);
  }

  function getBookAuthors(bookEl) {
    if (!bookEl || !bookEl.dataset) return '';
    return normalizeBookMetaLine(bookEl.dataset.bookAuthors);
  }

  function normalizeBookDescription(raw) {
    return String(raw || '')
      .replace(/\r\n?|\u2028|\u2029/g, '\n')
      .trim()
      .slice(0, 2000);
  }

  function getBookDescription(bookEl) {
    if (!bookEl || !bookEl.dataset) return '';
    return normalizeBookDescription(bookEl.dataset.bookDescription);
  }

  function getBookOriginals(bookEl) {
    if (!bookEl || !bookEl.dataset) return '';
    return normalizeBookOriginals(bookEl.dataset.bookOriginals);
  }

  function ensureUniqueBookName(rawName, excludeBookEl = null) {
    const clean = normalizeBookMetaLine(rawName);
    if (!clean) return '';
    const existing = [];
    for (const b of getBooks()) {
      if (!b || b === excludeBookEl || b.classList.contains('pending-new-book')) continue;
      const otherName = getBookName(b);
      if (otherName) existing.push(otherName);
    }
    return dedupeBookTitle(clean, existing);
  }

  function ensureAllUniqueBookNames() {
    const used = [];
    let changed = false;
    for (const b of getBooks()) {
      if (!b || b.classList.contains('pending-new-book')) continue;
      const rawName = getBookName(b);
      if (!rawName) continue;
      const unique = dedupeBookTitle(rawName, used);
      used.push(unique);
      if (unique !== rawName) {
        b.dataset.bookName = unique;
        changed = true;
      }
    }
    return changed;
  }

  function getBookBreadcrumbTitle(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return '';
    const used = [];
    const books = getBooks().filter((b) => !b.classList.contains('pending-new-book'));
    for (const b of books) {
      const explicitName = getBookName(b);
      const rawTitle = getBookTitle(b);
      const base =
        explicitName ||
        (rawTitle && !isDefaultOrEmptyBookTitle(rawTitle) ? rawTitle : 'untitled');
      const unique = dedupeBookTitle(base, used);
      used.push(unique);
      if (b === bookEl) return unique;
    }
    const fallbackName = getBookName(bookEl);
    const fallbackDate = getBookTitle(bookEl);
    return fallbackName || (fallbackDate && !isDefaultOrEmptyBookTitle(fallbackDate) ? fallbackDate : 'untitled');
  }

  function handleBookMetaChanged(bookEl) {
    if (!bookEl) return;
    if (isArchiveReaderOpen() && archiveReaderBookEl === bookEl) {
      renderArchiveReaderMeta(bookEl);
    }
    syncBreadcrumbUI();
  }

  function navigateToIndex() {
    if (isSharePreview) return;
    closeBookMetaPopover({ commit: true });
    saveLocationMemoryNow();
    window.location.assign('./');
  }

  function getCopiedBookFromPaste(clipboardData) {
    const internalClipId = clipboardData ? clipboardData.getData(CLIPBOARD_MIME) : '';
    const plainText = clipboardData ? (clipboardData.getData('text/plain') || '').trim() : '';
    const canFallbackToInternal =
      !plainText || (!leftPageSinceInternalCopy && !resolveOriginalsHref(plainText));
    const clipId = internalClipId || (canFallbackToInternal ? currentClipboardId : '');
    const clip = resolveClipboardForPaste(clipId);
    if (!clip) return null;
    if (clip.type === 'book' && typeof clip.html === 'string') {
      return { html: clip.html, clipId, isCut: Boolean(clip.isCut), bookItemIndex: 0 };
    }
    if (clip.type === 'multi' && Array.isArray(clip.items)) {
      const idx = clip.items.findIndex(
        (it) => it && it.type === 'book' && typeof it.html === 'string'
      );
      if (idx >= 0) {
        return {
          html: clip.items[idx].html,
          clipId,
          isCut: Boolean(clip.isCut),
          bookItemIndex: idx,
        };
      }
    }
    return null;
  }

  function consumeCutBookForOriginalsPaste(clipId, targetBookEl, bookItemIndex = 0) {
    if (!clipId) return false;
    const clip = resolveClipboardForPaste(clipId);
    if (!clip || !clip.isCut) return false;
    const pending =
      pendingCutState && pendingCutState.clipId === clipId ? pendingCutState : null;
    const protectedNodes = targetBookEl ? [targetBookEl] : [];
    let removedAny = false;
    let removedWasCurrent = false;
    let removedWasSelected = false;

    const inspectBookTargets = (bookEls) => {
      for (const el of bookEls) {
        if (!el) continue;
        if (el.classList && el.classList.contains('currentbook')) removedWasCurrent = true;
        if (selectedEls.some((s) => s === el || (el.contains && el.contains(s)))) {
          removedWasSelected = true;
        }
      }
    };

    if (pending && Array.isArray(pending.targets) && pending.targets.length > 0) {
      if (clip.type === 'multi' && pending.targets.length > 1) {
        const bookTarget = pending.targets[bookItemIndex];
        if (
          bookTarget &&
          bookTarget !== targetBookEl &&
          bookTarget.classList &&
          bookTarget.classList.contains('book') &&
          booksContainer.contains(bookTarget) &&
          canDeleteSingleElement(bookTarget)
        ) {
          inspectBookTargets([bookTarget]);
          const remaining = pending.targets.filter(
            (el) => el && el !== bookTarget && el.isConnected
          );
          removedAny = removeCutSourceElements([bookTarget], protectedNodes);
          if (remaining.length > 0) {
            setPendingCutState(clipId, remaining);
          } else {
            clearPendingCutState();
            if (currentClipboardId === clipId) setClipboard(null);
          }
        }
      } else {
        const removableBooks = pending.targets.filter(
          (el) =>
            el &&
            el !== targetBookEl &&
            el.classList &&
            el.classList.contains('book') &&
            booksContainer.contains(el) &&
            canDeleteSingleElement(el)
        );
        if (removableBooks.length > 0) {
          inspectBookTargets(removableBooks);
          clearPendingCutState();
          removedAny = removeCutSourceElements(removableBooks, protectedNodes);
          if (currentClipboardId === clipId) setClipboard(null);
        } else {
          clearPendingCutState();
          if (currentClipboardId === clipId) setClipboard(null);
        }
      }
    } else {
      consumeCutClipboard(clipId, clip, protectedNodes);
    }

    if (removedAny) {
      if (removedWasSelected) {
        setSelected(null);
      }
      if (removedWasCurrent && targetBookEl && booksContainer.contains(targetBookEl)) {
        setCurrentBook(targetBookEl);
      } else if (removedWasCurrent) {
        ensureCurrentElement();
      }
    }
    return removedAny;
  }

  function getBookStatus(bookEl) {
    if (!bookEl) return 'unpublished';
    if (bookEl.classList.contains('private') || bookEl.dataset.bookStatus === 'private') return 'private';
    if (bookEl.classList.contains('published') || bookEl.dataset.bookStatus === 'published') return 'published';
    if (bookEl.dataset.explicitUnpublished === '1') return 'unpublished';
    if (bookEl.dataset.bookStatus === 'staged' || Boolean(bookEl.dataset.timedRelease)) return 'staged';
    return 'unpublished';
  }

  function setBookStatus(bookEl, status) {
    if (!bookEl) return;
    const normalized =
      status === 'published' || status === 'private' || status === 'staged'
        ? status
        : 'unpublished';
    bookEl.classList.remove('published', 'private');
    if (normalized === 'published') bookEl.classList.add('published');
    else if (normalized === 'private') bookEl.classList.add('private');
    if (normalized === 'unpublished') {
      delete bookEl.dataset.bookStatus;
      delete bookEl.dataset.timedRelease;
      delete bookEl.dataset.timedExpires;
      delete bookEl.dataset.bookCountdown;
    } else {
      delete bookEl.dataset.explicitUnpublished;
      bookEl.dataset.bookStatus = normalized;
    }
  }

  const DEFAULT_BOOK_TITLE = 'untitled';
  let firstViewNewBook = null;

  function isDefaultOrEmptyBookTitle(title) {
    const t = String(title || '').trim().toLowerCase();
    return t.length === 0 || t === DEFAULT_BOOK_TITLE;
  }

  function isBookContentEmpty(bookEl) {
    if (!bookEl) return true;
    const pages = getBookPages(bookEl);
    if (pages.length === 0) return true;
    return pages.every((p) => isBlankPage(p));
  }

  function generateBookDocId() {
    return `book_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function ensureBookDocIds() {
    const used = new Set();
    getBooks().forEach((bookEl, idx) => {
      let id = (bookEl.dataset.bookId || '').trim();
      if (!/^[a-zA-Z0-9_\-]{1,64}$/.test(id) || used.has(id)) {
        const hint = (bookEl.dataset.publishSlug || bookEl.dataset.bookTitle || '')
          .trim()
          .replace(/[^a-zA-Z0-9_\-]+/g, '_')
          .slice(0, 48);
        const base = hint ? `book_${hint}` : `book_${idx}_${Date.now().toString(36)}`;
        id = base;
        let suffix = 2;
        while (used.has(id)) {
          id = `${base.slice(0, 56)}_${suffix++}`;
        }
        bookEl.dataset.bookId = id;
      }
      used.add(id);
    });
  }

  function createBook(withInitialSignature = true, { title } = {}) {
    const bookEl = document.createElement('div');
    bookEl.className = 'book';
    bookEl.dataset.bookId = generateBookDocId();
    const resolvedTitle = title !== undefined ? String(title).trim() : '';
    if (resolvedTitle && !isDefaultOrEmptyBookTitle(resolvedTitle)) {
      bookEl.dataset.bookTitle = resolvedTitle;
    }
    if (withInitialSignature) {
      bookEl.appendChild(createSignature(false));
    }
    bookEl.appendChild(createSignature(true));
    return bookEl;
  }

  function isBlankPage(pageEl) {
    if (
      !pageEl ||
      !pageEl.classList ||
      !pageEl.classList.contains('page') ||
      pageEl.classList.contains('ghost') ||
      (pageEl.closest && pageEl.closest('.signature.newsignature, .signature.pending-new-sig'))
    ) {
      return false;
    }
    for (const child of Array.from(pageEl.children)) {
      if (!child.classList || !child.classList.contains('blank-page-ui')) {
        return false;
      }
    }
    for (const node of Array.from(pageEl.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE && (node.nodeValue || '').trim().length > 0) {
        return false;
      }
    }
    return true;
  }

  function removeBlankPageUI(pageEl) {
    if (!pageEl || !pageEl.querySelectorAll) return;
    pageEl.querySelectorAll(':scope > .blank-page-ui').forEach((n) => n.remove());
  }

  function isPristineEmptyPagesContainer(el) {
    const realPages = getRealPages(el);
    if (realPages.length !== 1 && realPages.length !== 2) {
      return false;
    }
    return realPages.every((p) => {
      for (const child of Array.from(p.children)) {
        if (!child.classList || !child.classList.contains('blank-page-ui')) return false;
      }
      for (const node of Array.from(p.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE && (node.nodeValue || '').trim().length > 0) return false;
      }
      return true;
    });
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
    const realSigs = updated.filter((s) => !s.classList.contains('newsignature'));
    if (realSigs.length === 0) {
      const firstSig = createSignature(false);
      const trailing = updated.find((s) => s.classList.contains('newsignature'));
      if (trailing) trailing.before(firstSig);
      else bookEl.appendChild(firstSig);
    }

    const refreshed = getSignatures(bookEl);
    const lastSig = refreshed[refreshed.length - 1];
    if (!lastSig || !lastSig.classList.contains('newsignature')) {
      const metaEl = bookEl.querySelector(':scope > .book-meta');
      const newSig = createSignature(true);
      if (metaEl) metaEl.before(newSig);
      else bookEl.appendChild(newSig);
    }
  }

  function ensureInitialBookTitlesAndSchedule() {
    const books = getBooks();
    if (books.length === 0) return false;
    let changed = false;

    for (const b of books) {
      if (
        b.dataset.explicitUnpublished === '1' &&
        !b.classList.contains('published') &&
        !b.classList.contains('private') &&
        b.dataset.bookStatus !== 'published' &&
        b.dataset.bookStatus !== 'private'
      ) {
        if (
          b.dataset.bookStatus ||
          b.dataset.timedRelease ||
          b.dataset.timedExpires ||
          b.dataset.bookCountdown
        ) {
          setBookStatus(b, 'unpublished');
          changed = true;
        }
        continue;
      }

      const slug = (b.dataset.publishSlug || '').trim();
      const title = getBookTitle(b);
      if (slug === '260918') {
        if (title !== '260918') {
          b.dataset.bookTitle = '260918';
          changed = true;
        }
        if (getBookStatus(b) === 'unpublished' && b.dataset.explicitUnpublished !== '1') {
          setBookStatus(b, 'published');
          b.dataset.bookPermanent = '1';
          b.dataset.bookEverLive = '1';
          changed = true;
        }
      } else if (slug && !title) {
        b.dataset.bookTitle = slug;
        changed = true;
      }
    }

    return changed;
  }

  function sortBooksByTitleDesc() {
    const books = getBooks();
    if (books.length <= 1) return false;
    const sorted = books.slice().sort((a, b) => {
      const ta = getBookTitle(a);
      const tb = getBookTitle(b);
      if (!ta && !tb) return 0;
      if (!ta) return -1;
      if (!tb) return 1;
      const aTilde = ta.startsWith('~');
      const bTilde = tb.startsWith('~');
      if (aTilde !== bTilde) return aTilde ? -1 : 1;
      const aKey = aTilde ? ta.slice(1) : ta;
      const bKey = bTilde ? tb.slice(1) : tb;
      return bKey.localeCompare(aKey, undefined, { numeric: true, sensitivity: 'base' });
    });
    let changed = false;
    for (let i = 0; i < sorted.length; i++) {
      if (books[i] !== sorted[i]) {
        changed = true;
        break;
      }
    }
    if (!changed) return false;
    const activeEl = document.activeElement;
    const trailingPending = booksContainer.querySelector(':scope > .book.pending-new-book:last-child');
    for (const b of sorted) {
      if (trailingPending && trailingPending.parentElement === booksContainer) {
        trailingPending.before(b);
      } else {
        booksContainer.appendChild(b);
      }
    }
    if (activeEl && booksContainer.contains(activeEl) && typeof activeEl.focus === 'function') {
      activeEl.focus({ preventScroll: true });
    }
    return true;
  }

  function insertBookAtLeft(bookEl) {
    if (!bookEl) return;
    const firstReal = getBooks()[0] || null;
    if (firstReal && firstReal !== bookEl && booksContainer.contains(firstReal)) {
      firstReal.before(bookEl);
    } else {
      const trailingPending = booksContainer.querySelector(':scope > .book.pending-new-book:last-child');
      if (trailingPending && trailingPending.parentElement === booksContainer) {
        trailingPending.before(bookEl);
      } else {
        booksContainer.appendChild(bookEl);
      }
    }
  }

  function hasBookTitle(bookEl) {
    if (!bookEl) return false;
    return !isDefaultOrEmptyBookTitle(getBookTitle(bookEl));
  }

  function isAutoDeletableEmptyBook(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return false;
    if (bookEl === firstViewNewBook) return false;
    if (getBookStatus(bookEl) !== 'unpublished') return false;
    if (hasBookTitle(bookEl)) return false;
    if (
      getBookName(bookEl) ||
      getBookAuthors(bookEl) ||
      getBookDescription(bookEl) ||
      getBookOriginals(bookEl)
    ) {
      return false;
    }
    return isBookContentEmpty(bookEl);
  }

  function pruneFirstViewNewBookIfLeaving({ nextMode = viewMode, nextBook = null } = {}) {
    if (!firstViewNewBook) return { removed: false, removedBook: null };
    const candidate = firstViewNewBook;
    if (!booksContainer.contains(candidate) || !isBookContentEmpty(candidate)) {
      firstViewNewBook = null;
      return { removed: false, removedBook: null };
    }
    const stayingOnNewPageView =
      (nextMode === 'spread' || nextMode === 'page') &&
      (!nextBook || nextBook === candidate);
    if (stayingOnNewPageView) {
      return { removed: false, removedBook: null };
    }
    firstViewNewBook = null;
    if (getBooks().filter((b) => isEditorBook(b)).length > 1 && isAutoDeletableEmptyBook(candidate)) {
      candidate.remove();
      ensureAllBooksValid();
      syncBookButtons();
      replaceCurrentSnapshot({ syncCloud: true });
      return { removed: true, removedBook: candidate };
    }
    return { removed: false, removedBook: null };
  }

  function ensureAllBooksValid() {
    if (
      firstViewNewBook &&
      (!booksContainer.contains(firstViewNewBook) || !isBookContentEmpty(firstViewNewBook))
    ) {
      firstViewNewBook = null;
    }

    let books = getBooks();
    if (books.filter((b) => isEditorBook(b)).length === 0) {
      booksContainer.prepend(createBook(true));
      books = getBooks();
    }

    // Automatically remove empty books that have no custom title (keep at least 1 editor book,
    // and preserve a brand-new book during its first view of its new page)
    for (const b of books.slice()) {
      if (getBooks().filter((bookEl) => isEditorBook(bookEl)).length <= 1) break;
      if (isAutoDeletableEmptyBook(b)) {
        b.remove();
      }
    }

    getBooks().forEach((b) => ensureTrailingSignature(b));
    ensureInitialBookTitlesAndSchedule();
    ensureAllUniqueBookNames();
    ensureBookDocIds();
    sortBooksByTitleDesc();
    syncBookShelfVisibility();
    syncBookPageLayout();
  }

  function removeBookIfEmpty(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return false;
    if (bookEl === firstViewNewBook || getBookStatus(bookEl) !== 'unpublished' || !isEditorBook(bookEl)) {
      return false;
    }
    const hasTitle = hasBookTitle(bookEl);
    const noRealSigs = getRealSignatures(bookEl).length === 0;

    if (hasTitle) {
      if (noRealSigs) {
        ensureTrailingSignature(bookEl);
      }
      return false;
    }

    const contentEmpty = noRealSigs || isBookContentEmpty(bookEl);
    if (contentEmpty) {
      if (getBooks().filter((b) => isEditorBook(b)).length > 1) {
        bookEl.remove();
        return true;
      }
      ensureTrailingSignature(bookEl);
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

      const isPrivate = b.classList.contains('private');
      const isPublished = !isPrivate && (b.classList.contains('published') || (Boolean(b.dataset.publishSlug) && !b.dataset.timedRelease));
      if (isPrivate || isPublished) {
        const shelfBook = document.createElement('div');
        shelfBook.className = isPrivate ? 'book private' : 'book published';
        if (b.dataset.publishSlug) shelfBook.dataset.publishSlug = b.dataset.publishSlug;
        if (b.dataset.timedRelease) shelfBook.dataset.timedRelease = b.dataset.timedRelease;
        if (b.dataset.timedExpires) shelfBook.dataset.timedExpires = b.dataset.timedExpires;
        shelfBook.appendChild(sigEl);
        shelfBook.appendChild(createSignature(true));
        publishedBooks.push(shelfBook);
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

  let storageReturnState = null;

  function getStorageScopeShelf() {
    return 'home';
  }

  const storageViewMemory = {
    default: { scrollY: 0, cursorEl: null },
    trash: { scrollY: 0, cursorEl: null },
  };

  function getStorageShelfMemoryKey() {
    return document.body.classList.contains('trash-open') ? 'trash' : 'default';
  }

  function saveCurrentStorageViewMemory() {
    const inStorage =
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter');
    const inTrash = document.body.classList.contains('trash-open');
    if (!inStorage && !inTrash) return;
    const key = inTrash ? 'trash' : 'default';
    const activeContainer = inTrash ? trashContainer : storageContainer;
    const curCursor =
      overlayCursorEl && activeContainer.contains(overlayCursorEl)
        ? overlayCursorEl
        : null;
    storageViewMemory[key] = {
      scrollY: window.scrollY,
      cursorEl: curCursor,
    };
  }

  function restoreStorageViewMemory() {
    const inStorage =
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter');
    const inTrash = document.body.classList.contains('trash-open');
    if (!inStorage && !inTrash) return;
    const key = inTrash ? 'trash' : 'default';
    const activeContainer = inTrash ? trashContainer : storageContainer;
    const mem = storageViewMemory[key];
    const targetScrollY = mem && typeof mem.scrollY === 'number' ? Math.max(0, mem.scrollY) : 0;
    const savedCursor =
      mem && mem.cursorEl && activeContainer.contains(mem.cursorEl)
        ? mem.cursorEl
        : null;
    if (savedCursor) {
      setOverlayCursor(savedCursor);
    } else {
      setOverlayCursor(null);
      ensureCurrentElement();
    }
    markProgrammaticScroll(240);
    window.scrollTo({ top: targetScrollY, behavior: 'instant' });
    requestAnimationFrame(() => {
      const stillMatches =
        (key === 'trash' && document.body.classList.contains('trash-open')) ||
        (key !== 'trash' &&
          document.body.classList.contains('storage-open') &&
          !document.body.classList.contains('storage-class-filter'));
      if (stillMatches) {
        if (Math.abs(window.scrollY - targetScrollY) > 2) {
          markProgrammaticScroll(160);
          window.scrollTo({ top: targetScrollY, behavior: 'instant' });
        }
        hydrateVisibleTrayImages(activeContainer);
      }
    });
  }

  function captureStorageReturnState() {
    if (isOverlayOpen()) return;
    saveCurrentModeMemory();
    const curBook = getCurrentBook();
    const curSig = curBook ? getCurrentSignature(curBook) : null;
    const curItem = curBook ? getCurrentGroupItem(curBook) : null;
    const curSpread = curBook ? getExplicitCurrentGroupSpread(curBook) : [];
    const curPage = curBook
      ? getExplicitCurrentPage(curBook) ||
        (curSpread.length > 0 ? curSpread[0] : null) ||
        getCurrentPage(curBook)
      : null;
    const curSub = getExplicitCurrentSubpage();
    storageReturnState = {
      shelf: 'home',
      viewMode,
      bookEl: curBook,
      sigEl: curSig,
      itemEl: curItem,
      pageEl: curPage,
      subEl: curSub,
      scrollY: window.scrollY,
      scrollLeft: booksContainer.scrollLeft,
    };
  }

  function closeStorageToSavedView() {
    saveCurrentStorageViewMemory();
    setOverlayCursor(null);
    closeStorageClassFilter();
    document.body.classList.remove(
      'storage-open',
      'trash-open',
      'system-open'
    );

    const savedReturn = storageReturnState;
    const targetMode =
      (savedReturn && savedReturn.viewMode) || viewMode || determineInitialViewMode();
    const targetBook =
      savedReturn &&
      savedReturn.bookEl &&
      booksContainer.contains(savedReturn.bookEl)
        ? savedReturn.bookEl
        : null;
    const targetSubpage =
      savedReturn &&
      savedReturn.subEl &&
      booksContainer.contains(savedReturn.subEl)
        ? savedReturn.subEl
        : null;
    const mem = modeMemory[targetMode];
    const hasValidPageMem =
      (targetMode === 'spread' || targetMode === 'page') &&
      mem &&
      mem.bookEl === targetBook &&
      mem.pageEl &&
      targetBook &&
      targetBook.contains(mem.pageEl);
    const fallbackPage =
      !hasValidPageMem &&
      (targetMode === 'spread' || targetMode === 'page') &&
      savedReturn &&
      savedReturn.pageEl &&
      targetBook &&
      targetBook.contains(savedReturn.pageEl)
        ? savedReturn.pageEl
        : null;

    setViewMode(targetMode, {
      targetBook,
      targetPage: fallbackPage,
      targetSubpage,
      useMemory: true,
      skipSaveMemory: true,
    });
    if (savedReturn && targetBook && booksContainer.contains(targetBook)) {
      if (targetMode === 'book') {
        if (typeof savedReturn.scrollLeft === 'number') {
          markProgrammaticScroll(240);
          booksContainer.scrollTo({ left: savedReturn.scrollLeft, behavior: 'instant' });
        }
        if (typeof savedReturn.scrollY === 'number') {
          markProgrammaticScroll(240);
          window.scrollTo({ top: savedReturn.scrollY, behavior: 'instant' });
        }
      } else if (
        (targetMode === 'spread' || targetMode === 'page') &&
        typeof savedReturn.scrollY === 'number'
      ) {
        markProgrammaticScroll(240);
        window.scrollTo({ top: savedReturn.scrollY, behavior: 'instant' });
      }
    }
    syncViewModeButtons();
    syncClassSelectionUI();
  }

  function toggleStorageView() {
    if (
      document.body.classList.contains('storage-open') ||
      document.body.classList.contains('trash-open')
    ) {
      closeStorageToSavedView();
      return true;
    }
    switchLocation('storage');
    return true;
  }

  let archiveReaderBookEl = null;
  let archiveReaderTimerId = null;

  function getBookWindow(bookEl) {
    if (!bookEl || !bookEl.dataset) return null;
    const fromTitle = parseYYMMDDWindow(getBookTitle(bookEl));
    if (fromTitle) return fromTitle;
    const fromSlug = parseYYMMDDWindow(bookEl.dataset.publishSlug || '');
    if (fromSlug) return fromSlug;
    const releaseMs = Date.parse(bookEl.dataset.timedRelease || '');
    const expiresMs = Date.parse(bookEl.dataset.timedExpires || '');
    if (Number.isFinite(releaseMs) && Number.isFinite(expiresMs) && expiresMs > releaseMs) {
      return { releaseMs, expiresMs };
    }
    return null;
  }

  function getBookShelf(bookEl, now = Date.now()) {
    if (!bookEl || !bookEl.classList || bookEl.classList.contains('pending-new-book')) {
      return 'editor';
    }
    const st = getBookStatus(bookEl);
    const win = getBookWindow(bookEl);
    const explicitPrivate = bookEl.dataset && bookEl.dataset.explicitPrivate === '1';
    const isPermanent = bookEl.dataset && bookEl.dataset.bookPermanent === '1';
    const everLive = bookEl.dataset && bookEl.dataset.bookEverLive === '1';
    if (!explicitPrivate && win && now >= win.releaseMs && now < win.expiresMs) {
      if (st === 'published' || st === 'staged') {
        return 'live';
      }
    }
    if (!explicitPrivate && st === 'staged' && (!win || now < win.releaseMs)) {
      return 'stage';
    }
    if (st === 'private' || st === 'published' || everLive || isPermanent || explicitPrivate) {
      return 'archives';
    }
    return 'editor';
  }

  function isLiveBook(bookEl) {
    return getBookShelf(bookEl) === 'live';
  }

  function isStagedBook(bookEl) {
    return getBookShelf(bookEl) === 'stage';
  }

  function isArchivedBook(bookEl) {
    return getBookShelf(bookEl) === 'archives';
  }

  function isEditorBook(bookEl) {
    return getBookShelf(bookEl) === 'editor';
  }

  function isStageMode() {
    return document.body.classList.contains('stage-open');
  }

  function isLiveMode() {
    return document.body.classList.contains('live-open');
  }

  function isArchivesMode() {
    return document.body.classList.contains('archives-open');
  }

  function getCurrentShelfMode() {
    if (isLiveMode()) return 'live';
    if (isStageMode()) return 'stage';
    if (isArchivesMode()) return 'archives';
    return 'editor';
  }

  function isReaderShelfMode(shelfName = getCurrentShelfMode()) {
    return shelfName === 'live' || shelfName === 'stage' || shelfName === 'archives';
  }

  function isArchiveReaderOpen() {
    return document.body.classList.contains('archive-reader-open');
  }

  function getDefaultBookForShelf(shelfName) {
    const books = getBooks().filter(
      (b) => !b.classList.contains('pending-new-book') && getBookShelf(b) === shelfName
    );
    if (books.length === 0) return null;
    if (shelfName === 'stage' || shelfName === 'live') {
      return books
        .slice()
        .sort((a, b) => {
          const wa = getBookWindow(a);
          const wb = getBookWindow(b);
          const ra = wa && Number.isFinite(wa.releaseMs) ? wa.releaseMs : Infinity;
          const rb = wb && Number.isFinite(wb.releaseMs) ? wb.releaseMs : Infinity;
          return ra - rb;
        })[0];
    }
    return books[0];
  }

  function formatReader24hRemaining(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
    if (totalSec > 86400) {
      const days = Math.floor(totalSec / 86400);
      const hours = Math.floor((totalSec % 86400) / 3600);
      const minutes = Math.floor((totalSec % 3600) / 60);
      const seconds = totalSec % 60;
      return `${days}d ${pad2(hours)}h ${pad2(minutes)}m ${pad2(seconds)}s`;
    }
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    if (hours > 0) return `${hours}h ${pad2(minutes)}m ${pad2(seconds)}s`;
    if (minutes > 0) return `${minutes}m ${pad2(seconds)}s`;
    return `${seconds}s`;
  }

  function stopArchiveReaderTimer() {
    if (archiveReaderTimerId !== null) {
      clearInterval(archiveReaderTimerId);
      archiveReaderTimerId = null;
    }
    if (archiveReaderTimer) {
      archiveReaderTimer.hidden = true;
      archiveReaderTimer.textContent = '';
      archiveReaderTimer.classList.remove('is-paused');
    }
  }

  function syncArchiveReaderTimer(bookEl) {
    stopArchiveReaderTimer();
    if (!archiveReaderTimer || !bookEl || !booksContainer.contains(bookEl)) return;
    const shelf = getCurrentShelfMode();
    if (shelf === 'stage') {
      archiveReaderTimer.textContent = '24h 00m 00s';
      archiveReaderTimer.classList.add('is-paused');
      archiveReaderTimer.hidden = false;
      return;
    }
    if (shelf === 'live') {
      const win = getBookWindow(bookEl);
      if (!win || !Number.isFinite(win.expiresMs)) return;
      const tick = () => {
        if (!isLiveMode() || !isArchiveReaderOpen() || archiveReaderBookEl !== bookEl) {
          stopArchiveReaderTimer();
          return;
        }
        const rem = win.expiresMs - Date.now();
        if (rem <= 0) {
          stopArchiveReaderTimer();
          if (typeof syncTimedBookShelves === 'function') {
            syncTimedBookShelves({ persist: true });
          }
          return;
        }
        archiveReaderTimer.textContent = formatReader24hRemaining(rem);
      };
      archiveReaderTimer.classList.remove('is-paused');
      archiveReaderTimer.hidden = false;
      tick();
      archiveReaderTimerId = setInterval(tick, 1000);
    }
  }

  function syncViewUrl(modeName, { targetBook = null, view = '' } = {}) {
    if (
      isSharePreview ||
      typeof window === 'undefined' ||
      !window.history ||
      typeof window.history.replaceState !== 'function'
    ) {
      return;
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('edit');
      url.searchParams.delete('archives');
      url.searchParams.delete('stage');
      url.searchParams.delete('live');
      url.searchParams.delete('system');
      url.searchParams.delete('storage');
      url.searchParams.delete('trash');
      url.searchParams.delete('target');
      url.searchParams.delete('view');
      url.searchParams.delete('importShare');
      url.searchParams.delete('importMode');
      url.searchParams.delete('importAllShares');
      const targetKey =
        typeof targetBook === 'string'
          ? targetBook.trim()
          : targetBook
            ? getBookStableKey(targetBook)
            : '';
      if (modeName === 'live') {
        url.searchParams.set('live', '');
        if (targetKey) url.searchParams.set('target', targetKey);
      } else if (modeName === 'stage') {
        url.searchParams.set('stage', '');
        if (targetKey) url.searchParams.set('target', targetKey);
      } else if (modeName === 'archives') {
        url.searchParams.set('archives', '');
        if (targetKey) url.searchParams.set('target', targetKey);
      } else if (modeName === 'system') {
        url.searchParams.set('edit', '');
        url.searchParams.set('system', '1');
      } else if (modeName === 'storage') {
        url.searchParams.set('edit', '');
        url.searchParams.set('storage', '');
      } else if (modeName === 'trash') {
        url.searchParams.set('edit', '');
        url.searchParams.set('trash', '');
      } else {
        url.searchParams.set('edit', '');
        if (targetKey) {
          url.searchParams.set('target', targetKey);
          if (view === 'page') url.searchParams.set('view', 'page');
        }
      }
      const cleanSearch = url.search.replace(/=(?=&|$)/g, '');
      window.history.replaceState(null, '', `${url.pathname}${cleanSearch}${url.hash}`);
    } catch (_) {}
  }

  function syncCurrentViewUrl() {
    if (
      isSharePreview ||
      pendingTargetBookKey ||
      pendingImportShareId ||
      pendingImportAllSharesMode ||
      (typeof getIsApplyingCloudState === 'function' && getIsApplyingCloudState())
    ) {
      return;
    }
    if (document.body.classList.contains('system-open')) {
      syncViewUrl('system');
      return;
    }
    const shelf = getCurrentShelfMode();
    if (isReaderShelfMode(shelf)) {
      if (isArchiveReaderOpen() && !archiveReaderBookEl) {
        return;
      }
      syncViewUrl(shelf, {
        targetBook: isArchiveReaderOpen() ? archiveReaderBookEl : null,
      });
      return;
    }
    if (document.body.classList.contains('storage-open')) {
      syncViewUrl('storage');
      return;
    }
    if (document.body.classList.contains('trash-open')) {
      syncViewUrl('trash');
      return;
    }
    if (viewMode === 'spread' || viewMode === 'page') {
      syncViewUrl('editor', {
        targetBook: getCurrentBook(),
        view: viewMode === 'page' ? 'page' : '',
      });
      return;
    }
    syncViewUrl('editor');
  }

  let saveLocationMemoryTimer = null;
  let cancelPendingScrollRestore = null;

  function saveLocationMemoryNow() {
    if (
      isSharePreview ||
      !localBootDone ||
      restoringSavedLocation ||
      (typeof getIsApplyingCloudState === 'function' && getIsApplyingCloudState())
    ) {
      return;
    }
    try {
      const shelf = getCurrentShelfMode();
      if (isReaderShelfMode(shelf)) {
        const activeBook = archiveReaderBookEl || getCurrentBook();
        const payload = {
          shelfMode: shelf,
          archiveReaderOpen: isArchiveReaderOpen(),
          bookKey: getBookStableKey(activeBook),
          scrollX: Math.round(booksContainer.scrollLeft || 0),
          scrollY: Math.round(window.scrollY || 0),
          savedAt: Date.now(),
        };
        const storageKey =
          shelf === 'live'
            ? LIVE_LOCATION_STORAGE_KEY
            : shelf === 'stage'
              ? STAGE_LOCATION_STORAGE_KEY
              : ARCHIVES_LOCATION_STORAGE_KEY;
        localStorage.setItem(storageKey, JSON.stringify(payload));
      } else {
        const curLoc = getCurrentLocation();
        const activeBook = getCurrentBook();
        const activePage = activeBook ? getCurrentPage(activeBook) : null;
        const pages = activeBook ? getBookPages(activeBook) : [];
        const pageIndex = activePage ? pages.indexOf(activePage) : -1;
        const payload = {
          shelfMode: 'editor',
          location: curLoc,
          viewMode,
          bookKey: getBookStableKey(activeBook),
          pageIndex,
          scrollX: Math.round(booksContainer.scrollLeft || 0),
          scrollY: Math.round(window.scrollY || 0),
          savedAt: Date.now(),
        };
        localStorage.setItem(EDITOR_LOCATION_STORAGE_KEY, JSON.stringify(payload));
      }
    } catch (_) {}
  }

  function scheduleSaveLocationMemory() {
    if (
      isSharePreview ||
      !localBootDone ||
      restoringSavedLocation ||
      (typeof getIsApplyingCloudState === 'function' && getIsApplyingCloudState())
    ) {
      return;
    }
    if (saveLocationMemoryTimer) clearTimeout(saveLocationMemoryTimer);
    saveLocationMemoryTimer = setTimeout(() => {
      saveLocationMemoryTimer = null;
      saveLocationMemoryNow();
    }, 180);
  }

  function restoreSavedScrollPosition({ scrollX = null, scrollY = null } = {}) {
    if (typeof cancelPendingScrollRestore === 'function') {
      cancelPendingScrollRestore();
      cancelPendingScrollRestore = null;
    }
    const wantX = typeof scrollX === 'number' && Number.isFinite(scrollX) && scrollX >= 0;
    const wantY = typeof scrollY === 'number' && Number.isFinite(scrollY) && scrollY >= 0;
    if (!wantX && !wantY) return;

    let canceled = false;
    let timerId = 0;
    const cancel = () => {
      if (canceled) return;
      canceled = true;
      if (timerId) {
        clearTimeout(timerId);
        timerId = 0;
      }
      restoringSavedLocation = false;
      window.removeEventListener('wheel', cancel, { passive: true });
      window.removeEventListener('touchstart', cancel, { passive: true });
      window.removeEventListener('pointerdown', cancel, { passive: true });
      window.removeEventListener('keydown', cancel);
      if (cancelPendingScrollRestore === cancel) cancelPendingScrollRestore = null;
    };
    cancelPendingScrollRestore = cancel;
    restoringSavedLocation = true;
    window.addEventListener('wheel', cancel, { passive: true });
    window.addEventListener('touchstart', cancel, { passive: true });
    window.addEventListener('pointerdown', cancel, { passive: true });
    window.addEventListener('keydown', cancel);

    const applyOnce = () => {
      if (canceled) return;
      markProgrammaticScroll(240);
      if (wantX) {
        const maxX = Math.max(0, booksContainer.scrollWidth - booksContainer.clientWidth);
        booksContainer.scrollLeft = Math.min(scrollX, maxX);
      }
      if (wantY) {
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: Math.min(scrollY, maxY), behavior: 'instant' });
      }
    };

    requestAnimationFrame(() => {
      applyOnce();
      requestAnimationFrame(() => {
        applyOnce();
        timerId = setTimeout(() => {
          applyOnce();
          cancel();
        }, 180);
      });
    });
  }

  function applySavedViewState(saved, { viewName = null, restoreArchiveReader = false } = {}) {
    if (!saved || typeof saved !== 'object') return false;
    const mode = viewName || saved.shelfMode || (saved.archivesMode ? 'archives' : 'editor');

    if (mode === 'live' || mode === 'stage') {
      const matched = saved.bookKey
        ? findBookByTargetKey(saved.bookKey, { shelf: mode })
        : null;
      const resolved = matched || getDefaultBookForShelf(mode);
      if (resolved && (restoreArchiveReader || saved.archiveReaderOpen !== false)) {
        setShelfMode(mode, { targetBook: resolved, skipUrlUpdate: true, keepReaderOpen: true });
        openArchiveReader(resolved);
        if (matched && typeof saved.scrollY === 'number' && saved.scrollY > 0) {
          restoreSavedScrollPosition({ scrollY: saved.scrollY });
        }
        return true;
      }
      setShelfMode(mode, { targetBook: resolved, skipUrlUpdate: true });
      return Boolean(resolved);
    }

    if (mode === 'archives') {
      const matched = saved.bookKey
        ? findBookByTargetKey(saved.bookKey, { shelf: 'archives' })
        : null;
      if (restoreArchiveReader && saved.archiveReaderOpen && matched) {
        setShelfMode('archives', { targetBook: matched, skipUrlUpdate: true, keepReaderOpen: true });
        openArchiveReader(matched);
        if (typeof saved.scrollY === 'number' && saved.scrollY > 0) {
          restoreSavedScrollPosition({ scrollY: saved.scrollY });
        }
        return true;
      }
      const fallbackBook = matched || getDefaultBookForShelf('archives');
      setShelfMode('archives', { targetBook: fallbackBook, skipUrlUpdate: true });
      if (matched || (typeof saved.scrollX === 'number' && saved.scrollX > 0)) {
        restoreSavedScrollPosition({ scrollX: saved.scrollX, scrollY: saved.scrollY });
      }
      return Boolean(matched || !saved.bookKey);
    }

    const matched = saved.bookKey
      ? findBookByTargetKey(saved.bookKey, { shelf: 'editor' })
      : null;
    const targetPages = matched ? getBookPages(matched) : [];
    const targetPage =
      matched &&
      typeof saved.pageIndex === 'number' &&
      saved.pageIndex >= 0 &&
      saved.pageIndex < targetPages.length
        ? targetPages[saved.pageIndex]
        : null;
    const targetMode =
      saved.viewMode === 'page' || saved.viewMode === 'spread' || saved.viewMode === 'book'
        ? saved.viewMode
        : determineInitialViewMode();

    if (saved.location === 'storage' || saved.location === 'trash') {
      setViewMode(targetMode, {
        targetBook: matched || getVisibleBooks()[0] || null,
        targetPage,
        skipSaveMemory: true,
      });
      switchLocation(saved.location);
      restoreSavedScrollPosition({ scrollY: saved.scrollY });
      return true;
    }

    if (saved.bookKey && !matched) {
      return false;
    }

    setViewMode(targetMode, {
      targetBook: matched || getVisibleBooks()[0] || null,
      targetPage,
      skipSaveMemory: true,
    });
    restoreSavedScrollPosition({
      scrollX: targetMode === 'book' ? saved.scrollX : null,
      scrollY: targetMode !== 'book' ? saved.scrollY : saved.scrollY,
    });
    return true;
  }

  async function processPendingShareImport() {
    if (isSharePreview || pendingShareImportRunning) return false;
    if (!pendingImportShareId && !pendingImportAllSharesMode) return false;
    if (!cloud || typeof importShares !== 'function') return false;

    const user = typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
    if (pendingImportAllSharesMode && (!user || !user.emailVerified)) return false;

    pendingShareImportRunning = true;
    try {
      let sharesToImport = [];
      let targetMode = 'book';
      if (pendingImportShareId) {
        const shareId = pendingImportShareId;
        targetMode = pendingImportMode;
        const loaded = typeof cloud.loadShare === 'function' ? await cloud.loadShare(shareId) : null;
        if (!loaded || !loaded.bookHtml) return false;
        sharesToImport = [
          {
            id: shareId,
            title: loaded.title || 'Shared Book',
            bookHtml: loaded.bookHtml,
            classesCss: loaded.classesCss || '',
          },
        ];
        pendingImportShareId = '';
      } else if (pendingImportAllSharesMode) {
        targetMode = pendingImportAllSharesMode;
        const listed = typeof cloud.listShares === 'function' ? await cloud.listShares(100) : [];
        if (!listed || listed.length === 0) {
          pendingImportAllSharesMode = '';
          syncViewUrl('editor');
          return false;
        }
        sharesToImport = listed;
        pendingImportAllSharesMode = '';
      }

      syncViewUrl('editor');
      await importShares(sharesToImport, targetMode);
      return true;
    } catch (err) {
      console.error('Failed to process share import from URL:', err);
      return false;
    } finally {
      pendingShareImportRunning = false;
    }
  }

  function schedulePendingShareImportCheck() {
    if (!pendingImportShareId && !pendingImportAllSharesMode) return;
    let attempts = 0;
    const tryImport = async () => {
      if (!pendingImportShareId && !pendingImportAllSharesMode) return;
      const done = await processPendingShareImport();
      if (done || (!pendingImportShareId && !pendingImportAllSharesMode)) return;
      attempts += 1;
      if (attempts < 20) {
        setTimeout(() => {
          void tryImport();
        }, 400);
      }
    };
    void tryImport();
  }

  function getBookStableKey(bookEl) {
    if (!bookEl || !bookEl.dataset) return '';
    const direct =
      (bookEl.dataset.bookId || '').trim() ||
      (bookEl.dataset.publishSlug || '').trim() ||
      (bookEl.dataset.bookTitle || '').trim();
    if (direct) return direct;
    const shelf = getBookShelf(bookEl);
    const pool = getBooks().filter(
      (b) => !b.classList.contains('pending-new-book') && getBookShelf(b) === shelf
    );
    const idx = pool.indexOf(bookEl);
    return idx >= 0 ? `book_${idx}` : '';
  }

  function findBookByTargetKey(targetKey, { shelf = null, archivedOnly = false, editorOnly = false } = {}) {
    const key = String(targetKey || '').trim();
    if (!key) return null;
    const targetShelf = shelf || (archivedOnly ? 'archives' : editorOnly ? 'editor' : null);
    const candidates = getBooks().filter((b) => {
      if (b.classList.contains('pending-new-book')) return false;
      if (targetShelf && getBookShelf(b) !== targetShelf) return false;
      return true;
    });
    const direct =
      candidates.find((b) => (b.dataset.bookId || '').trim() === key) ||
      candidates.find((b) => (b.dataset.publishSlug || '').trim() === key) ||
      candidates.find((b) => (b.dataset.bookTitle || '').trim() === key) ||
      null;
    if (direct) return direct;
    const idxMatch = /^book_(\d+)$/.exec(key);
    if (idxMatch) {
      const idx = Number(idxMatch[1]);
      if (Number.isInteger(idx) && idx >= 0 && idx < candidates.length) {
        return candidates[idx];
      }
    }
    return null;
  }

  function applyPendingTargetBook({ viewName = null } = {}) {
    if (!pendingTargetBookKey) return false;
    const mode = viewName || getCurrentShelfMode();
    if (isReaderShelfMode(mode)) {
      const matched = findBookByTargetKey(pendingTargetBookKey, { shelf: mode });
      if (!matched) return false;
      const matchedKey = getBookStableKey(matched);
      setShelfMode(mode, { targetBook: matched, skipUrlUpdate: true, keepReaderOpen: true });
      pendingTargetBookKey = '';
      pendingTargetView = '';
      openArchiveReader(matched);
      syncViewUrl(mode, { targetBook: matched });
      const savedLoc = loadSavedLocationMemory(mode);
      if (
        savedLoc &&
        savedLoc.archiveReaderOpen &&
        savedLoc.bookKey === matchedKey &&
        typeof savedLoc.scrollY === 'number' &&
        savedLoc.scrollY > 0
      ) {
        restoreSavedScrollPosition({ scrollY: savedLoc.scrollY });
      }
      scheduleSaveLocationMemory();
      return true;
    }
    const matched = findBookByTargetKey(pendingTargetBookKey, { shelf: 'editor' });
    if (!matched) return false;
    const matchedKey = getBookStableKey(matched);
    const savedLoc = loadSavedLocationMemory('editor');
    const matchesSavedBook = Boolean(savedLoc && savedLoc.bookKey === matchedKey);
    const targetMode =
      pendingTargetView === 'page'
        ? 'page'
        : pendingTargetView === 'spread'
          ? 'spread'
          : matchesSavedBook && savedLoc.viewMode === 'page'
            ? 'page'
            : 'spread';
    const targetPages = getBookPages(matched);
    const targetPage =
      matchesSavedBook &&
      typeof savedLoc.pageIndex === 'number' &&
      savedLoc.pageIndex >= 0 &&
      savedLoc.pageIndex < targetPages.length
        ? targetPages[savedLoc.pageIndex]
        : null;
    pendingTargetBookKey = '';
    pendingTargetView = '';
    setViewMode(targetMode, { targetBook: matched, targetPage, skipSaveMemory: true });
    syncViewUrl('editor', {
      targetBook: matched,
      view: targetMode === 'page' ? 'page' : '',
    });
    if (matchesSavedBook && typeof savedLoc.scrollY === 'number' && savedLoc.scrollY > 0) {
      restoreSavedScrollPosition({ scrollY: savedLoc.scrollY });
    }
    scheduleSaveLocationMemory();
    return true;
  }

  function handlePostCloudWorkspaceApply() {
    const preserved = cloudSyncPreservedView;
    cloudSyncPreservedView = null;
    const deferredBoot = pendingBootSavedLocation;
    pendingBootSavedLocation = null;

    const finish = () => {
      void processPendingShareImport();
    };

    if (applyPendingTargetBook()) {
      finish();
      return;
    }

    if (deferredBoot) {
      if (
        applySavedViewState(deferredBoot.saved, {
          viewName: deferredBoot.viewName,
          restoreArchiveReader: Boolean(deferredBoot.restoreArchiveReader),
        })
      ) {
        finish();
        return;
      }
    }

    const preservedShelf =
      preserved && (preserved.shelfMode || (preserved.archivesMode ? 'archives' : 'editor'));
    if (preserved && isReaderShelfMode(preservedShelf)) {
      syncBookShelfVisibility();
      applySavedViewState(preserved, { viewName: preservedShelf, restoreArchiveReader: true });
      finish();
      return;
    }
    const currentShelf = getCurrentShelfMode();
    if (isReaderShelfMode(currentShelf)) {
      syncBookShelfVisibility();
      if (!isArchiveReaderOpen()) {
        if (currentShelf === 'stage' || currentShelf === 'live') {
          const defaultBook = getDefaultBookForShelf(currentShelf);
          if (defaultBook) {
            openArchiveReader(defaultBook);
          } else {
            setViewMode('book', { targetBook: null, skipSaveMemory: true });
          }
        } else {
          setViewMode('book', { targetBook: getVisibleBooks()[0] || null, skipSaveMemory: true });
        }
      }
      finish();
      return;
    }
    if (preserved) {
      if (applySavedViewState(preserved, { viewName: 'editor' })) {
        finish();
        return;
      }
    }
    setViewMode(determineInitialViewMode());
    finish();
  }

  function syncBookShelfVisibility() {
    if (isSharePreview) return;
    const allBooks = getBooks();
    let visibleCount = 0;
    const revealedBooks = [];
    for (const b of allBooks) {
      const wasHidden = b.classList.contains('shelf-hidden');
      const visible = isBookVisibleInCurrentView(b);
      b.classList.toggle('shelf-hidden', !visible);
      if (visible) {
        visibleCount += 1;
        if (wasHidden) revealedBooks.push(b);
      }
    }
    if (revealedBooks.length > 0 && isBookMode()) {
      for (const b of revealedBooks) {
        storage.hydrateImages(b);
      }
    }
    const shelf = getCurrentShelfMode();
    const inReaderShelf = isReaderShelfMode(shelf);
    document.body.classList.toggle('archives-is-empty', inReaderShelf && visibleCount === 0);
    if (archivesEmptyEl) {
      archivesEmptyEl.textContent =
        shelf === 'live'
          ? 'no live book'
          : shelf === 'stage'
            ? 'no staged books'
            : 'no archived books';
    }
    if (
      inReaderShelf &&
      isArchiveReaderOpen() &&
      !(typeof getIsApplyingCloudState === 'function' && getIsApplyingCloudState())
    ) {
      if (!archiveReaderBookEl || !booksContainer.contains(archiveReaderBookEl)) {
        closeArchiveReader({ restoreScroll: false });
      } else {
        const actualShelf = getBookShelf(archiveReaderBookEl);
        if (actualShelf !== shelf) {
          if (shelf === 'stage' && actualShelf === 'live') {
            openBookInShelf('live', archiveReaderBookEl);
          } else if (shelf === 'live' && actualShelf === 'archives') {
            openBookInShelf('archives', archiveReaderBookEl);
          } else {
            closeArchiveReader({ restoreScroll: false });
          }
        }
      }
    }
  }

  function renderArchiveReaderMeta(bookEl) {
    if (!archiveReaderMeta) return;
    if (!bookEl || !booksContainer.contains(bookEl)) {
      archiveReaderMeta.replaceChildren();
      archiveReaderMeta.hidden = true;
      if (archiveReaderDescription) {
        archiveReaderDescription.textContent = '';
        archiveReaderDescription.hidden = true;
      }
      return;
    }

    const titleSlug = getBookTitle(bookEl);
    const status = getBookStatus(bookEl);
    const hasListedStatus = status === 'published' || status === 'private' || status === 'staged';
    const win = parseYYMMDDWindow(titleSlug) || parseYYMMDDWindow(bookEl.dataset.publishSlug || '');
    const dateYYMMDD = win ? win.slug : '';
    const displayDate = dateYYMMDD
      ? dateYYMMDD
      : hasListedStatus && !isDefaultOrEmptyBookTitle(titleSlug)
        ? titleSlug
        : !isDefaultOrEmptyBookTitle(titleSlug)
          ? titleSlug
          : '...';
    const nameText = getBookName(bookEl);
    const authorsText = getBookAuthors(bookEl);
    const descText = getBookDescription(bookEl);
    const originalsVal = getBookOriginals(bookEl);
    const originalsHref = resolveOriginalsHref(originalsVal);

    archiveReaderMeta.replaceChildren();

    const topRow = document.createElement('div');
    topRow.className = 'archive-reader-meta-top';

    const dateBtn = document.createElement('button');
    dateBtn.type = 'button';
    dateBtn.className = 'book-meta-date archive-reader-meta-date';
    dateBtn.textContent = displayDate;
    dateBtn.classList.toggle('is-empty', displayDate === '...');
    dateBtn.setAttribute('aria-haspopup', 'dialog');
    dateBtn.setAttribute('aria-expanded', 'false');
    dateBtn.title = 'Click to edit book details';
    dateBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    dateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof openBookMetaPopover === 'function') {
        openBookMetaPopover(bookEl, dateBtn);
      }
    });
    topRow.appendChild(dateBtn);
    archiveReaderMeta.appendChild(topRow);

    if (nameText) {
      const titleEl = document.createElement('div');
      titleEl.className = 'archive-reader-meta-title';
      titleEl.textContent = nameText;
      archiveReaderMeta.appendChild(titleEl);
    }

    if (authorsText) {
      const authorsEl = document.createElement('div');
      authorsEl.className = 'archive-reader-meta-authors';
      authorsEl.textContent = authorsText;
      archiveReaderMeta.appendChild(authorsEl);
    }

    if (originalsHref) {
      const originalsRow = document.createElement('div');
      originalsRow.className = 'archive-reader-meta-originals';
      const origLink = document.createElement('a');
      origLink.href = originalsHref;
      origLink.target = '_blank';
      origLink.rel = 'noopener noreferrer';
      origLink.textContent = 'originals';
      originalsRow.appendChild(origLink);
      archiveReaderMeta.appendChild(originalsRow);
    }

    archiveReaderMeta.hidden = false;

    if (archiveReaderDescription) {
      if (descText) {
        archiveReaderDescription.textContent = descText;
        archiveReaderDescription.hidden = false;
      } else {
        archiveReaderDescription.textContent = '';
        archiveReaderDescription.hidden = true;
      }
    }
  }

  function openArchiveReader(bookEl) {
    const shelf = getCurrentShelfMode();
    if (
      !bookEl ||
      !booksContainer.contains(bookEl) ||
      !isReaderShelfMode(shelf) ||
      getBookShelf(bookEl) !== shelf
    ) {
      return false;
    }
    closeTopMenu();
    closeBookMetaPopover({ commit: true });
    setWritable(null);
    setSelected(null);
    resetCustomZoom({ preserveScroll: false });
    archiveReaderBookEl = bookEl;
    setCurrentBook(bookEl);

    const flatBook = buildFlattenedBookElement(bookEl, {
      includeSignatureMarkers: true,
      forPublish: false,
    });
    if (!flatBook) {
      archiveReaderBookEl = null;
      return false;
    }
    flatBook.querySelectorAll('.blank-page-ui, :scope > .book-description').forEach((n) => n.remove());
    flatBook.querySelectorAll(`${INPUT_SELECTOR}[data-filename-label]`).forEach((el) => {
      delete el.dataset.filenameLabel;
    });
    flatBook.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    flatBook.querySelectorAll('img').forEach((img) => {
      img.draggable = false;
    });
    storage.hydrateImages(flatBook);
    renderArchiveReaderMeta(bookEl);
    archiveReaderBooks.replaceChildren(flatBook);
    if (window.BookApp && window.BookApp.reader) {
      if (typeof window.BookApp.reader.applyPublishedImageUrls === 'function') {
        window.BookApp.reader.applyPublishedImageUrls(flatBook);
      }
      if (typeof window.BookApp.reader.syncReaderPageNumberBounds === 'function') {
        window.BookApp.reader.syncReaderPageNumberBounds(flatBook);
      }
      if (typeof window.BookApp.reader.attachZoomHighResLoader === 'function') {
        window.BookApp.reader.attachZoomHighResLoader(archiveReaderBooks);
      }
    }

    document.body.classList.remove('mode-book');
    document.body.classList.add('archive-reader-open');
    syncArchiveReaderTimer(bookEl);
    window.scrollTo({ top: 0, behavior: 'instant' });
    syncViewModeButtons();
    syncSelectionActionsUI();
    syncCurrentViewUrl();
    scheduleSaveLocationMemory();
    return true;
  }

  function closeArchiveReader({ restoreScroll = true, skipUrlUpdate = false } = {}) {
    stopArchiveReaderTimer();
    if (!isArchiveReaderOpen() && !archiveReaderBookEl) return false;
    closeBookMetaPopover({ commit: true });
    const prevBook = archiveReaderBookEl;
    archiveReaderBookEl = null;
    document.body.classList.remove('archive-reader-open');
    if (viewMode === 'book') {
      document.body.classList.add('mode-book');
    }
    if (archiveReaderMeta) {
      archiveReaderMeta.replaceChildren();
      archiveReaderMeta.hidden = true;
    }
    if (archiveReaderDescription) {
      archiveReaderDescription.textContent = '';
      archiveReaderDescription.hidden = true;
    }
    archiveReaderBooks.replaceChildren();
    syncViewModeButtons({ skipUrlSync: skipUrlUpdate });
    syncSelectionActionsUI();
    if (
      restoreScroll &&
      prevBook &&
      booksContainer.contains(prevBook) &&
      isBookVisibleInCurrentView(prevBook)
    ) {
      setCurrentBook(prevBook);
      scrollBookCenteredHorizontalInstant(prevBook);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    if (!skipUrlUpdate) {
      syncCurrentViewUrl();
    }
    scheduleSaveLocationMemory();
    return true;
  }

  function setShelfMode(shelfName, { targetBook = null, skipUrlUpdate = false, keepReaderOpen = false } = {}) {
    const nextShelf =
      shelfName === 'live' || shelfName === 'stage' || shelfName === 'archives'
        ? shelfName
        : 'editor';
    const nextReaderShelf = nextShelf !== 'editor';
    closeTopMenu();
    closeBookMetaPopover({ commit: true });
    if (!keepReaderOpen) {
      closeArchiveReader({ restoreScroll: false, skipUrlUpdate });
    }
    closeStorageClassFilter();
    closeClassesDrawer(true);
    clearShiftToggle();
    resetCustomZoom({ preserveScroll: false });
    if (isBookMode()) {
      discardPendingNewBooks({ preserveScroll: true });
      discardPendingNewSignatures();
    }
    unloadAllTrays();
    document.body.classList.remove('trash-open', 'storage-open', 'system-open');
    document.body.classList.toggle('archives-open', nextReaderShelf);
    document.body.classList.toggle('stage-open', nextShelf === 'stage');
    document.body.classList.toggle('live-open', nextShelf === 'live');
    setWritable(null);
    setSelected(null);
    syncBookShelfVisibility();
    syncBlankPageUI();
    if (!skipUrlUpdate) {
      syncViewUrl(nextShelf);
    }
    const resolvedTarget =
      targetBook && booksContainer.contains(targetBook) && isBookVisibleInCurrentView(targetBook)
        ? targetBook
        : getDefaultBookForShelf(nextShelf) || getVisibleBooks()[0] || null;
    if (keepReaderOpen) {
      viewMode = 'book';
      if (resolvedTarget) {
        setCurrentBook(resolvedTarget);
      }
      syncViewModeButtons({ skipUrlSync: true });
      syncSelectionActionsUI();
      return;
    }
    setViewMode('book', { targetBook: resolvedTarget, skipSaveMemory: true, skipUrlUpdate });
    syncViewModeButtons({ skipUrlSync: skipUrlUpdate });
    syncSelectionActionsUI();
    scheduleSaveLocationMemory();
  }

  function setArchivesMode(open, { targetBook = null, skipUrlUpdate = false, keepReaderOpen = false } = {}) {
    setShelfMode(open ? 'archives' : 'editor', { targetBook, skipUrlUpdate, keepReaderOpen });
  }

  function openBookInShelf(shelfName, bookEl = null) {
    const nextShelf =
      shelfName === 'live' || shelfName === 'stage' || shelfName === 'archives'
        ? shelfName
        : 'editor';
    if (nextShelf === 'editor') {
      const target =
        bookEl && booksContainer.contains(bookEl) && isEditorBook(bookEl)
          ? bookEl
          : getDefaultBookForShelf('editor');
      setShelfMode('editor', { targetBook: target });
      return true;
    }
    const resolved =
      bookEl && booksContainer.contains(bookEl) && getBookShelf(bookEl) === nextShelf
        ? bookEl
        : getDefaultBookForShelf(nextShelf);
    if (resolved) {
      setShelfMode(nextShelf, { targetBook: resolved, skipUrlUpdate: true, keepReaderOpen: true });
      openArchiveReader(resolved);
      syncViewUrl(nextShelf, { targetBook: resolved });
      return true;
    }
    setShelfMode(nextShelf, { targetBook: null });
    return false;
  }

  function reimportArchivedBookToEditor(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return null;
    flushBookMetaInputs(bookEl);
    const cleanCopy = inertDoc.importNode(bookEl, true);
    stripTransientClasses(cleanCopy);
    cleanCopy
      .querySelectorAll(
        ':scope > .book-meta, :scope > .url, :scope > .publish, :scope > .signature.pending-new-sig, .blank-page-ui'
      )
      .forEach((n) => n.remove());
    cleanCopy.classList.remove(
      'published',
      'private',
      'currentbook',
      'selected',
      'preselected',
      'writeable',
      'shelf-hidden'
    );
    cleanCopy
      .querySelectorAll('.currentsignature, .selected, .preselected, .writeable')
      .forEach((el) => {
        el.classList.remove('currentsignature', 'selected', 'preselected', 'writeable');
      });
    cleanCopy.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    cleanCopy.querySelectorAll('img').forEach((img) => {
      img.draggable = false;
    });

    delete cleanCopy.dataset.bookStatus;
    delete cleanCopy.dataset.bookTitle;
    delete cleanCopy.dataset.publishSlug;
    delete cleanCopy.dataset.timedRelease;
    delete cleanCopy.dataset.timedExpires;
    delete cleanCopy.dataset.bookCountdown;
    delete cleanCopy.dataset.bookPermanent;
    delete cleanCopy.dataset.bookEverLive;
    delete cleanCopy.dataset.explicitPrivate;
    delete cleanCopy.dataset.explicitUnpublished;
    delete cleanCopy.dataset.publishedDirty;
    delete cleanCopy.dataset.shareId;
    cleanCopy.dataset.bookId = generateBookDocId();
    cleanCopy.querySelectorAll('[data-share-id]').forEach((el) => {
      delete el.dataset.shareId;
    });

    const name = getBookName(bookEl);
    const uniqueName = name ? ensureUniqueBookName(name, null) : '';
    if (uniqueName) cleanCopy.dataset.bookName = uniqueName;
    else delete cleanCopy.dataset.bookName;
    const authors = getBookAuthors(bookEl);
    if (authors) cleanCopy.dataset.bookAuthors = authors;
    else delete cleanCopy.dataset.bookAuthors;
    const desc = getBookDescription(bookEl);
    if (desc) cleanCopy.dataset.bookDescription = desc;
    else delete cleanCopy.dataset.bookDescription;
    const originals = getBookOriginals(bookEl);
    if (originals) cleanCopy.dataset.bookOriginals = originals;
    else delete cleanCopy.dataset.bookOriginals;

    const importedBook = document.importNode(cleanCopy, true);
    ensureTrailingSignature(importedBook);

    recordChange(
      () => {
        const firstEditorBook = getBooks().find(
          (b) => !b.classList.contains('pending-new-book') && isEditorBook(b)
        );
        if (firstEditorBook && booksContainer.contains(firstEditorBook)) {
          firstEditorBook.before(importedBook);
        } else {
          booksContainer.prepend(importedBook);
        }
        storage.hydrateImages(importedBook);
        syncBookPageLayout(importedBook);
      },
      () => {
        if (booksContainer.contains(importedBook)) {
          setShelfMode('editor', { targetBook: importedBook });
        }
      }
    );
    saveToDB().catch(() => {});
    scheduleCloudSync(true);
    return importedBook;
  }

  function applyActiveShelfClass(bookEl) {
    if (!bookEl) return;
    bookEl.classList.remove('published', 'private');
    delete bookEl.dataset.bookStatus;
  }

  function isBookInShelf(bookEl, shelf = null) {
    if (!bookEl || !booksContainer.contains(bookEl)) return false;
    if (isSharePreview) return true;
    const targetShelf = shelf || getCurrentShelfMode();
    if (bookEl.classList.contains('pending-new-book')) {
      return targetShelf === 'editor';
    }
    return getBookShelf(bookEl) === targetShelf;
  }

  function isBookVisibleInCurrentView(bookEl) {
    return isBookInShelf(bookEl);
  }

  function getVisibleBooks() {
    return getBooks().filter(isBookVisibleInCurrentView);
  }

  const modeMemory = {
    page: { bookEl: null, pageEl: null, subEl: null, viewportTop: null },
    spread: { bookEl: null, pageEl: null, subEl: null, viewportTop: null },
    layout: { bookEl: null, itemEl: null, sigEl: null, scrollY: 0 },
    book: { bookEl: null, scrollLeft: 0, scrollY: 0 },
  };

  function isOverlayOpen() {
    return (
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('storage-open') ||
      document.body.classList.contains('system-open')
    );
  }

  function isPageMode() {
    return viewMode === 'page';
  }

  function isSpreadMode() {
    return viewMode === 'spread';
  }

  function isElementsMode() {
    return viewMode === 'spread' || viewMode === 'page';
  }

  function isSubpageMode() {
    return viewMode === 'spread' || viewMode === 'page';
  }

  function isPageOrSpreadMode() {
    return viewMode === 'spread' || viewMode === 'page';
  }

  function isLayoutMode() {
    return false;
  }

  function isGroupMode() {
    return false;
  }

  function isSigMode() {
    return false;
  }

  function isBookMode() {
    return viewMode === 'book';
  }

  function getAvailableViewModes() {
    return ['book', 'spread', 'page'];
  }

  function resolveAvailableViewMode(rawMode) {
    return normalizeViewModeName(rawMode);
  }

  function determineInitialViewMode() {
    return 'book';
  }

  function ensureValidViewMode() {
    if (isSharePreview || isOverlayOpen()) return false;
    syncViewModeButtons();
    return false;
  }

  function syncBreadcrumbUI() {
    if (isSharePreview || !breadcrumbSectionBtn || !breadcrumbSep2 || !breadcrumbBookLabel) return;
    const isTrash = document.body.classList.contains('trash-open');
    const isStorage = document.body.classList.contains('storage-open');
    const isSystem = document.body.classList.contains('system-open');
    const shelf = getCurrentShelfMode();
    const inReaderShelf = isReaderShelfMode(shelf);
    const inArchiveReader = inReaderShelf && isArchiveReaderOpen();
    const inEditorBook = !inReaderShelf && !isSystem && !isStorage && !isTrash && !isBookMode();

    const sectionLabel =
      shelf === 'live'
        ? 'live'
        : shelf === 'stage'
          ? 'stage'
          : shelf === 'archives'
            ? 'archive'
            : 'edit';
    breadcrumbSectionBtn.textContent = sectionLabel;

    let leafLabel = '';
    let sectionClickable = false;

    if (isSystem) {
      leafLabel = 'system';
      sectionClickable = true;
    } else if (isStorage || isTrash) {
      leafLabel = '';
      sectionClickable = true;
    } else if (inArchiveReader) {
      leafLabel = getBookBreadcrumbTitle(archiveReaderBookEl);
      sectionClickable = shelf === 'archives' || getVisibleBooks().length > 1;
    } else if (inEditorBook) {
      leafLabel = getBookBreadcrumbTitle(getCurrentBook());
      sectionClickable = true;
    }

    breadcrumbSectionBtn.disabled = !sectionClickable;
    breadcrumbSectionBtn.classList.toggle('is-current', !sectionClickable);
    if (!sectionClickable) {
      breadcrumbSectionBtn.setAttribute('aria-current', 'page');
      breadcrumbSectionBtn.removeAttribute('title');
    } else {
      breadcrumbSectionBtn.removeAttribute('aria-current');
      breadcrumbSectionBtn.title = `Back to ${sectionLabel}`;
    }

    const showLeaf = Boolean(leafLabel);
    breadcrumbSep2.hidden = !showLeaf;
    breadcrumbBookLabel.hidden = !showLeaf;
    breadcrumbBookLabel.textContent = leafLabel;
    breadcrumbBookLabel.title = leafLabel;
    if (showLeaf) {
      breadcrumbBookLabel.setAttribute('aria-current', 'page');
    } else {
      breadcrumbBookLabel.removeAttribute('aria-current');
    }
  }

  function syncViewModeButtons({ skipUrlSync = false, skipLayoutSync = false } = {}) {
    const isTrash = document.body.classList.contains('trash-open');
    const isStorage = document.body.classList.contains('storage-open');
    const isSystem = document.body.classList.contains('system-open');
    storageBtn.setAttribute('aria-pressed', isStorage ? 'true' : 'false');
    trashBtn.setAttribute('aria-pressed', isTrash ? 'true' : 'false');
    systemBtn.setAttribute('aria-pressed', isSystem ? 'true' : 'false');
    syncBreadcrumbUI();
    syncBottomDockHeight({ skipLayoutSync });
    if (localBootDone && !skipUrlSync) {
      syncCurrentViewUrl();
    }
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
    const firstPage = pages[0];
    let r = firstPage && firstPage.getBoundingClientRect ? firstPage.getBoundingClientRect() : null;
    if (!r || r.height <= 0) r = getVisualSpreadRect(pages);
    if (!r || r.height <= 0) return;
    const vpH = window.innerHeight || 800;
    const targetY = Math.max(0, window.scrollY + r.top + r.height / 2 - vpH / 2);
    markProgrammaticScroll();
    window.scrollTo({ top: targetY, behavior: 'instant' });
  }

  function getScrollAnchorRect(el) {
    if (!el) return null;
    if (el.classList && el.classList.contains('book')) {
      const firstPage = getBookPages(el)[0] || null;
      if (firstPage) {
        const firstRect = firstPage.getBoundingClientRect();
        if (firstRect && firstRect.height > 0) return firstRect;
      }
      return el.getBoundingClientRect();
    }
    if (el.classList && el.classList.contains('signature')) {
      if (isBookMode()) {
        return getSignatureRect(el);
      }
      const firstPage = getRealPages(el)[0] || null;
      if (firstPage) {
        const firstRect = firstPage.getBoundingClientRect();
        if (firstRect && firstRect.height > 0) return firstRect;
      }
      return getSignatureRect(el);
    }
    return el.getBoundingClientRect();
  }

  function scrollElementCenteredVerticalInstant(el) {
    if (!el) return;
    const r = getScrollAnchorRect(el);
    if (!r || r.height <= 0) return;
    const vpH = window.innerHeight || 800;
    const targetY = Math.max(0, window.scrollY + r.top + r.height / 2 - vpH / 2);
    markProgrammaticScroll();
    window.scrollTo({ top: targetY, behavior: 'instant' });
  }

  function scrollElementCenterToViewportYInstant(el, viewportY) {
    if (!el) return;
    const r = getScrollAnchorRect(el);
    if (!r || r.height <= 0) return;
    const targetY = Math.max(0, window.scrollY + r.top + r.height / 2 - viewportY);
    markProgrammaticScroll();
    window.scrollTo({ top: targetY, behavior: 'instant' });
  }

  let bookWheelSnapTimer = 0;
  let bookWheelReleaseTimer = 0;
  let bookWheelGestureActive = false;
  let bookWheelStartBook = null;
  let bookWheelDeltaAccum = 0;

  function cancelBookWheelSnap() {
    if (bookWheelSnapTimer) {
      clearTimeout(bookWheelSnapTimer);
      bookWheelSnapTimer = 0;
    }
    if (bookWheelReleaseTimer) {
      clearTimeout(bookWheelReleaseTimer);
      bookWheelReleaseTimer = 0;
    }
    bookWheelGestureActive = false;
    bookWheelStartBook = null;
    bookWheelDeltaAccum = 0;
    booksContainer.classList.remove('wheel-scrolling');
  }

  function scrollBookCenteredHorizontalInstant(el) {
    if (!el || !booksContainer.contains(el)) return;
    cancelBookWheelSnap();
    const containerRect = booksContainer.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    if (elRect && elRect.width > 0 && containerRect && containerRect.width > 0) {
      const targetLeft = Math.max(
        0,
        booksContainer.scrollLeft +
          (elRect.left + elRect.width / 2) -
          (containerRect.left + containerRect.width / 2)
      );
      markProgrammaticScroll();
      booksContainer.scrollTo({ left: targetLeft, behavior: 'instant' });
      return;
    }
    markProgrammaticScroll();
    try {
      el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
    } catch (_) {
      try {
        el.scrollIntoView({ inline: 'center', block: 'nearest' });
      } catch (__) {}
    }
  }

  function getBeforeFirstAnchors() {
    if (isOverlayOpen()) return [];
    if (isBookMode()) {
      const curBook = getCurrentBook();
      if (curBook && isBookModeSubunitContext(curBook)) {
        const firstItem = getGroupViewItems(curBook)[0] || null;
        return firstItem ? [firstItem] : [];
      }
      const firstBook = getVisibleBooks()[0] || null;
      return firstBook ? [firstBook] : [];
    }
    const curBook = getCurrentBook();
    if (!curBook) return [];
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
    const addCount = Math.max(1, count | 0);
    const curBook = getCurrentBook();
    let anchorPage = null;
    let anchorGroupSig = null;

    if (forceFirst) {
      if (isBookMode()) {
        const firstItem = curBook ? getGroupViewItems(curBook)[0] || null : null;
        if (firstItem && isUngroupedPage(firstItem)) anchorPage = firstItem;
        else if (firstItem && firstItem.classList.contains('signature')) anchorGroupSig = firstItem;
      } else {
        anchorPage = curBook ? getBookPages(curBook)[0] || null : null;
      }
    }

    const ordered = getSelectedElementsInDomOrder().filter((el) => booksContainer.contains(el));
    if (!anchorPage && !anchorGroupSig && ordered.length > 0) {
      const refEl = position === 'before' ? ordered[0] : ordered[ordered.length - 1];
      if (refEl.classList.contains('page') && !refEl.classList.contains('ghost')) {
        anchorPage = refEl;
      } else if (isBookMode() && isGroupedSignature(refEl)) {
        anchorGroupSig = refEl;
      } else if (refEl.closest) {
        anchorPage = refEl.closest('.page:not(.ghost)');
      }
    }

    if (!anchorPage && !anchorGroupSig && isBookMode()) {
      const curSpread = curBook ? getExplicitCurrentGroupSpread(curBook) : [];
      if (curSpread.length > 0) {
        anchorPage = position === 'before' ? curSpread[0] : curSpread[curSpread.length - 1];
      } else {
        const curItem = getCurrentGroupItem(curBook);
        if (curItem && isUngroupedPage(curItem)) anchorPage = curItem;
        else if (curItem && curItem.classList.contains('signature')) anchorGroupSig = curItem;
      }
    }

    if (!anchorPage && isElementsMode()) {
      anchorPage = getExplicitCurrentPage(curBook);
      if (!anchorPage && isSpreadMode()) {
        const sp = getExplicitCurrentSpread(curBook);
        const activeSp = sp.length > 0 ? sp : getCurrentSpread(curBook);
        if (activeSp.length > 0) {
          anchorPage = position === 'before' ? activeSp[0] : activeSp[activeSp.length - 1];
        }
      }
      if (!anchorPage) {
        anchorPage = getCurrentPage(curBook);
      }
    }
    if (!anchorPage && !anchorGroupSig && !isBookMode()) {
      const viewPages = getCurrentEditableSpreadPagesInView();
      if (viewPages.length === 0) return;
      anchorPage = position === 'before' ? viewPages[0] : viewPages[viewPages.length - 1];
    }

    // When inserting a full 2-page spread, anchor on the outer edge of the current spread so we don't split it
    if (anchorPage && addCount === 2 && !forceFirst) {
      if (isElementsMode() && !isPageMode()) {
        const spreadPages = getSpreadPagesForPage(anchorPage);
        if (spreadPages.length > 0) {
          anchorPage = position === 'before' ? spreadPages[0] : spreadPages[spreadPages.length - 1];
        }
      } else if (isBookMode() && anchorPage) {
        const ownerSig = anchorPage.closest('.signature');
        const spreadPages = getSpreadPagesForPage(anchorPage).filter(
          (p) => p.closest('.signature') === ownerSig
        );
        if (spreadPages.length > 0) {
          anchorPage = position === 'before' ? spreadPages[0] : spreadPages[spreadPages.length - 1];
        }
      }
    }

    if (isBookMode() && !anchorPage) {
      if (!curBook) return;
      if (getPendingNewSignatures(curBook).length > 0) {
        const committed = commitPendingNewSignatures(false, addCount);
        if (committed) {
          scrollElementCenteredVerticalInstant(committed);
          return;
        }
      }
      let createdPages = [];
      setWritable(null);
      setBeforeFirst(false);
      recordChange(
        () => {
          createdPages = Array.from({ length: addCount }, () => createPage());
          if (anchorGroupSig && curBook.contains(anchorGroupSig)) {
            const adjacent =
              position === 'before'
                ? anchorGroupSig.previousElementSibling
                : anchorGroupSig.nextElementSibling;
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
              if (position === 'before') anchorGroupSig.before(ungroupedSig);
              else anchorGroupSig.after(ungroupedSig);
            }
          } else {
            const ungroupedSig = document.createElement('div');
            ungroupedSig.className = 'signature ungrouped';
            layoutPages(ungroupedSig, createdPages);
            const trailing = curBook.querySelector(':scope > .signature.newsignature');
            if (trailing) trailing.before(ungroupedSig);
            else curBook.appendChild(ungroupedSig);
          }
        },
        () => {
          if (createdPages.length > 0 && booksContainer.contains(createdPages[0])) {
            setCurrentGroupItem(createdPages[0]);
            scrollElementCenteredVerticalInstant(createdPages[0]);
          }
        }
      );
      return;
    }

    const sigEl = anchorPage && anchorPage.closest('.signature');
    if (!sigEl) return;

    const wasSpreadContext =
      isSpreadMode() &&
      Boolean(curBook) &&
      !getExplicitCurrentPage(curBook) &&
      Boolean(curBook.querySelector('.page.currentspread:not(.ghost)'));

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
          setSelected(null);
          if (isBookMode()) {
            setCurrentGroupItem(createdPages[0]);
            scrollElementCenteredVerticalInstant(createdPages[0]);
          } else {
            setCurrentSubpage(null);
            if (isSpreadMode() && wasSpreadContext) {
              const newSpread = getSpreadPagesForPage(createdPages[0]);
              setCurrentPage(null);
              setCurrentSpread(newSpread, true);
              scrollSpreadPagesIntoViewInstant(newSpread);
            } else {
              setCurrentSpread([]);
              setCurrentPage(createdPages[0]);
              scrollSpreadPagesIntoViewInstant(
                isPageMode() ? [createdPages[0]] : getSpreadPagesForPage(createdPages[0])
              );
            }
          }
        }
      }
    );
  }

  function getPendingNewSignatures(root = booksContainer) {
    return Array.from(root.querySelectorAll('.signature.pending-new-sig'));
  }

  function discardPendingNewSignatures(root = booksContainer) {
    const pending = getPendingNewSignatures(root);
    if (pending.length === 0) return false;
    for (const sigEl of pending) {
      if (selectedEls.includes(sigEl)) {
        setSelected(null);
      }
      sigEl.remove();
    }
    return true;
  }

  function commitPendingNewSignatures(selectCommitted = false, pageCount = 1) {
    const pending = getPendingNewSignatures();
    if (pending.length === 0) return null;
    const addCount = Math.max(1, pageCount | 0);
    let firstCommitted = null;
    recordChange(() => {
      for (const sigEl of pending) {
        sigEl.classList.remove('pending-new-sig', 'newsignature');
        if (getRealPages(sigEl).length === 0) {
          const pages = Array.from({ length: addCount }, () => createPage());
          layoutPages(sigEl, pages);
        }
        if (!firstCommitted) firstCommitted = sigEl;
      }
    });
    if (firstCommitted && booksContainer.contains(firstCommitted)) {
      setCurrentSignature(firstCommitted);
      if (selectCommitted) setSelected(firstCommitted);
    }
    return firstCommitted;
  }

  function showPendingNewSignatureAtTop(bookEl) {
    if (!bookEl) return null;
    setBeforeFirst(false);
    const firstReal = getRealSignatures(bookEl)[0] || null;
    let pendingSig =
      firstReal && firstReal.classList.contains('pending-new-sig') ? firstReal : null;
    if (!pendingSig) {
      discardPendingNewSignatures(bookEl);
      const topReal = getRealSignatures(bookEl)[0] || null;
      pendingSig = document.createElement('div');
      pendingSig.className = 'signature pending-new-sig';
      if (topReal && bookEl.contains(topReal)) {
        topReal.before(pendingSig);
      } else {
        const trailing = bookEl.querySelector(':scope > .signature.newsignature');
        if (trailing) trailing.before(pendingSig);
        else bookEl.appendChild(pendingSig);
      }
    }
    setSelected(null);
    setCurrentSignature(pendingSig);
    scrollElementCenteredVerticalInstant(pendingSig);
    syncSelectionActionsUI();
    return pendingSig;
  }

  function showPendingNewSignatureAtBottom(bookEl) {
    if (!bookEl) return null;
    setBeforeFirst(false);
    const realSigs = getRealSignatures(bookEl);
    const lastReal = realSigs[realSigs.length - 1] || null;
    let pendingSig =
      lastReal && lastReal.classList.contains('pending-new-sig') ? lastReal : null;
    if (!pendingSig) {
      discardPendingNewSignatures(bookEl);
      const freshRealSigs = getRealSignatures(bookEl);
      const bottomReal = freshRealSigs[freshRealSigs.length - 1] || null;
      pendingSig = document.createElement('div');
      pendingSig.className = 'signature pending-new-sig';
      if (bottomReal && bookEl.contains(bottomReal)) {
        bottomReal.after(pendingSig);
      } else {
        const trailing = bookEl.querySelector(':scope > .signature.newsignature');
        if (trailing) trailing.before(pendingSig);
        else bookEl.appendChild(pendingSig);
      }
    }
    setSelected(null);
    setCurrentSignature(pendingSig);
    scrollElementCenteredVerticalInstant(pendingSig);
    syncSelectionActionsUI();
    return pendingSig;
  }

  function discardPendingNewBooks({ preserveScroll = false } = {}) {
    const pending = getPendingNewBooks();
    if (pending.length === 0) return false;
    const realBooks = getVisibleBooks();
    const firstReal = realBooks[0] || null;
    const lastReal = realBooks[realBooks.length - 1] || null;
    const hadLeading = Boolean(
      firstReal &&
        pending.some(
          (p) => Boolean(p.compareDocumentPosition(firstReal) & Node.DOCUMENT_POSITION_FOLLOWING)
        )
    );
    const hadCurrentPending = pending.some((p) => p.classList.contains('currentbook'));
    const beforeLeft =
      preserveScroll && hadLeading && firstReal ? firstReal.getBoundingClientRect().left : null;

    for (const bookEl of pending) {
      if (selectedEls.includes(bookEl)) {
        setSelected(null);
      }
      bookEl.remove();
    }

    if (beforeLeft !== null && firstReal && booksContainer.contains(firstReal)) {
      const afterLeft = firstReal.getBoundingClientRect().left;
      const diff = afterLeft - beforeLeft;
      if (Math.abs(diff) > 0.5) {
        markProgrammaticScroll(120);
        booksContainer.scrollLeft = Math.max(0, booksContainer.scrollLeft + diff);
      }
    }

    if (hadCurrentPending && !getVisibleBooks().some((b) => b.classList.contains('currentbook'))) {
      const fallback = hadLeading ? firstReal : lastReal || firstReal;
      if (fallback && booksContainer.contains(fallback)) {
        setCurrentBook(fallback);
        clearBookSubunitPreselect(fallback);
      }
    }
    return true;
  }

  function showPendingNewBookAtStart() {
    if (!isBookMode() || isOverlayOpen()) return null;
    setBeforeFirst(false);
    discardPendingNewSignatures();
    const allBooks = getBookModeBooks();
    const firstBook = allBooks[0] || null;
    let pendingBook =
      firstBook && firstBook.classList.contains('pending-new-book') ? firstBook : null;
    if (!pendingBook) {
      discardPendingNewBooks({ preserveScroll: true });
      const topReal = getVisibleBooks()[0] || null;
      pendingBook = document.createElement('div');
      pendingBook.className = 'book pending-new-book';
      if (topReal && booksContainer.contains(topReal)) {
        topReal.before(pendingBook);
      } else {
        booksContainer.appendChild(pendingBook);
      }
    }
    getBooks().forEach((b) => b.classList.remove('currentbook'));
    pendingBook.classList.add('currentbook');
    setSelected(null);
    markProgrammaticScroll(260);
    scrollBookCenteredHorizontalInstant(pendingBook);
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
    syncSelectionActionsUI();
    return pendingBook;
  }

  function showPendingNewBookAtEnd() {
    if (!isBookMode() || isOverlayOpen()) return null;
    setBeforeFirst(false);
    discardPendingNewSignatures();
    const allBooks = getBookModeBooks();
    const lastBook = allBooks[allBooks.length - 1] || null;
    let pendingBook =
      lastBook && lastBook.classList.contains('pending-new-book') ? lastBook : null;
    if (!pendingBook) {
      discardPendingNewBooks({ preserveScroll: true });
      const realBooks = getVisibleBooks();
      const endReal = realBooks[realBooks.length - 1] || null;
      pendingBook = document.createElement('div');
      pendingBook.className = 'book pending-new-book';
      if (endReal && booksContainer.contains(endReal)) {
        endReal.after(pendingBook);
      } else {
        booksContainer.appendChild(pendingBook);
      }
    }
    getBooks().forEach((b) => b.classList.remove('currentbook'));
    pendingBook.classList.add('currentbook');
    setSelected(null);
    markProgrammaticScroll(260);
    scrollBookCenteredHorizontalInstant(pendingBook);
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
    syncSelectionActionsUI();
    return pendingBook;
  }

  function commitPendingNewBook({ enterSpread = true, selectCommitted = false } = {}) {
    const pending = getPendingNewBooks();
    if (pending.length === 0) return null;
    let createdBook = null;
    recordChange(
      () => {
        discardPendingNewBooks();
        createdBook = createBook(true);
        if (enterSpread) {
          firstViewNewBook = createdBook;
        }
        applyActiveShelfClass(createdBook);
        insertBookAtLeft(createdBook);
      },
      () => {
        if (createdBook && booksContainer.contains(createdBook)) {
          if (enterSpread) {
            const firstPage = getBookPages(createdBook)[0] || null;
            setViewMode('spread', { targetBook: createdBook, targetPage: firstPage });
          } else {
            setCurrentBook(createdBook);
            clearBookSubunitPreselect(createdBook);
            if (selectCommitted) setSelected(createdBook);
            else setSelected(null);
            scrollBookCenteredHorizontalInstant(createdBook);
            syncSelectionActionsUI();
          }
        }
      }
    );
    return createdBook;
  }

  function switchBookInLayout(delta) {
    if (!isBookMode() || isOverlayOpen() || !delta) return false;
    return navigateBooksByDelta(delta > 0 ? 1 : -1, false);
  }

  function addPendingNewSignature(position = 'after', forceFirst = false) {
    const bookEl = getCurrentBook();
    if (!bookEl) return;
    if (getPendingNewSignatures(bookEl).length > 0) {
      const committed = commitPendingNewSignatures(false, 1);
      if (committed && isBookMode()) {
        scrollElementCenteredVerticalInstant(committed);
      }
      return;
    }
    setBeforeFirst(false);

    const orderedInBook = getSelectedElementsInDomOrder().filter((el) => bookEl.contains(el));
    const orderedSigs = orderedInBook
      .map((el) =>
        el.classList.contains('signature') && !el.classList.contains('newsignature')
          ? el
          : el.closest && el.closest('.signature:not(.newsignature)')
      )
      .filter((el) => el && bookEl.contains(el));
    const curItem = getCurrentGroupItem(bookEl);
    const curItemSig = curItem
      ? curItem.classList.contains('signature') && !curItem.classList.contains('newsignature')
        ? curItem
        : curItem.closest && curItem.closest('.signature:not(.newsignature)')
      : null;
    const refSig = forceFirst
      ? getRealSignatures(bookEl)[0] || null
      : orderedSigs.length > 0
        ? position === 'before'
          ? orderedSigs[0]
          : orderedSigs[orderedSigs.length - 1]
        : curItemSig || getCurrentSignature(bookEl);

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

    if (booksContainer.contains(pendingSig)) {
      if (!isBookMode()) {
        setViewMode('book', { targetBook: bookEl, targetSig: pendingSig });
      } else {
        setCurrentSignature(pendingSig);
        setSelected(null);
        scrollBookCenteredHorizontalInstant(bookEl);
        scrollElementCenteredVerticalInstant(pendingSig);
        syncSelectionActionsUI();
      }
    }
  }

  function addNewBookInBookMode(position = 'after', forceFirst = false) {
    discardPendingNewSignatures();
    setBeforeFirst(false);
    let createdBook = null;
    recordChange(
      () => {
        createdBook = createBook(true);
        firstViewNewBook = createdBook;
        applyActiveShelfClass(createdBook);
        insertBookAtLeft(createdBook);
      },
      () => {
        if (createdBook && booksContainer.contains(createdBook)) {
          const firstPage = getBookPages(createdBook)[0] || null;
          setViewMode('spread', { targetBook: createdBook, targetPage: firstPage });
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
    storageReturnState = null;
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
      const bookEl = getCurrentBook();
      if (bookEl && (isBookModeSubunitContext(bookEl) || getPendingNewSignatures(bookEl).length > 0)) {
        const pendingSig = getPendingNewSignatures(bookEl)[0] || null;
        const pendingNext = pendingSig ? pendingSig.nextElementSibling : null;
        discardPendingNewSignatures(bookEl);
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
            if (pendingSig) {
              if (pendingNext && bookEl.contains(pendingNext)) pendingNext.before(createdSig);
              else bookEl.appendChild(createdSig);
            } else if (refSig && bookEl.contains(refSig)) {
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
              scrollBookCenteredHorizontalInstant(bookEl);
              scrollElementCenteredVerticalInstant(createdSig);
            }
          }
        );
        return true;
      }
      discardPendingNewSignatures();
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
          applyActiveShelfClass(createdBook);
          insertBookAtLeft(createdBook);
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
    } else if (isBookMode()) {
      if (getActivePendingNewBook()) {
        commitPendingNewBook({ enterSpread: true });
        return;
      }
      const curBook = getCurrentBook();
      if (curBook && getPendingNewSignatures(curBook).length > 0) {
        const committed = commitPendingNewSignatures(false, 1);
        if (committed) {
          scrollElementCenteredVerticalInstant(committed);
        }
        return;
      }
      if (curBook && isBookModeSubunitContext(curBook)) {
        const ordered = getSelectedElementsInDomOrder().filter((el) => curBook.contains(el));
        const refItem = forceFirst
          ? getGroupViewItems(curBook)[0] || null
          : ordered.length > 0
            ? effectivePos === 'before'
              ? ordered[0]
              : ordered[ordered.length - 1]
            : getExplicitBookSubunit(curBook) || getCurrentGroupItem(curBook);
        if (refItem && isUngroupedPage(refItem)) {
          addPageRelativeToSelectionOrView(effectivePos, 1, forceFirst);
        } else {
          addPendingNewSignature(effectivePos, forceFirst);
        }
        return;
      }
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
    if (viewMode === 'spread' || viewMode === 'page') {
      const anchor = curBook ? getViewportAnchor(curBook) : null;
      const curPage = getCurrentPage(curBook) || (anchor ? anchor.page : null);
      const curSub = getCurrentSubpage(curBook, curPage);
      modeMemory[viewMode] = {
        bookEl: curBook,
        pageEl: curPage,
        subEl: curSub,
        viewportTop: anchor ? anchor.viewportTop : null,
      };
    } else if (viewMode === 'book') {
      const selBook =
        selectedEl && selectedEl.classList.contains('book') && booksContainer.contains(selectedEl)
          ? selectedEl
          : curBook;
      const curItem =
        selectedEl &&
        booksContainer.contains(selectedEl) &&
        (isGroupedSignature(selectedEl) || isUngroupedPage(selectedEl))
          ? selectedEl
          : getExplicitBookSubunit(selBook);
      if (selBook && curItem && selBook.contains(curItem)) {
        selBook._lastLayoutItem = curItem;
      }
      modeMemory.book = {
        bookEl: selBook,
        itemEl: curItem,
        scrollLeft: booksContainer.scrollLeft,
        scrollY: window.scrollY,
      };
    }
  }

  function scrollSpreadGroupToViewportY(pages, anchorViewportY = null) {
    if (!pages || pages.length === 0) return;
    if (typeof anchorViewportY === 'number' && Number.isFinite(anchorViewportY)) {
      const firstPage = pages[0];
      let r = firstPage && firstPage.getBoundingClientRect ? firstPage.getBoundingClientRect() : null;
      if (!r || r.height <= 0) r = getVisualSpreadRect(pages);
      if (r && r.height > 0) {
        const targetY = Math.max(0, window.scrollY + r.top + r.height / 2 - anchorViewportY);
        markProgrammaticScroll();
        window.scrollTo({ top: targetY, behavior: 'instant' });
        return;
      }
    }
    scrollSpreadPagesIntoViewInstant(pages);
  }

  function normalizeViewModeName(mode) {
    if (mode === 'group' || mode === 'layout') return 'book';
    if (mode === 'elements') return 'spread';
    return mode;
  }

  function setViewMode(rawNextMode, opts = {}) {
    const targetBookForCheck =
      opts.targetBook && booksContainer.contains(opts.targetBook) ? opts.targetBook : null;
    let nextMode = resolveAvailableViewMode(rawNextMode, targetBookForCheck);
    if (!VIEW_MODES.includes(nextMode)) return;
    if (
      document.activeElement &&
      document.activeElement !== document.body &&
      typeof document.activeElement.blur === 'function'
    ) {
      document.activeElement.blur();
    }
    const pruned = pruneFirstViewNewBookIfLeaving({
      nextMode,
      nextBook: targetBookForCheck,
    });
    if (pruned.removed) {
      if (opts.targetBook === pruned.removedBook) {
        opts = {
          ...opts,
          targetBook: null,
          targetSig: null,
          targetPage: null,
          targetSubpage: null,
        };
      }
    }
    markProgrammaticScroll(240);
    locationSwitcher.classList.remove('open');
    closeTopMenu();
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
    if (viewMode === 'book' && nextMode !== 'book') {
      discardPendingNewSignatures();
      discardPendingNewBooks();
    }
    if (nextMode !== 'page') {
      resetCustomZoom({ preserveScroll: true });
    }
    if (!opts.skipSaveMemory) {
      saveCurrentModeMemory();
    }

    document.body.classList.remove(
      'trash-open',
      'storage-open',
      'system-open',
      'mode-book',
      'mode-layout',
      'mode-spread',
      'mode-page',
      'mode-group',
      'mode-elements',
      'native-zoomed'
    );
    clearShiftToggle();
    if (pendingViewModeImageSyncRaf) {
      cancelAnimationFrame(pendingViewModeImageSyncRaf);
      pendingViewModeImageSyncRaf = 0;
    }
    viewMode = nextMode;
    document.body.classList.add(`mode-${viewMode}`);
    document.body.classList.toggle('native-zoomed', false);
    syncViewModeButtons({ skipUrlSync: true, skipLayoutSync: true });
    if (!opts.skipUrlUpdate) {
      syncCurrentViewUrl();
    }
    scheduleSaveLocationMemory();

    const applyPostModeSelection = () => {
      if (preservedClassSelection.length > 0) {
        setSelectedMany(preservedClassSelection);
      } else {
        setSelected(null);
      }
      syncClassSelectionUI();
      clampDropdownAboveBottomDock(classesDrawer, classesBody, false);
    };

    if (nextMode === 'spread' || nextMode === 'page') {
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
        if (nextMode === 'page') {
          setCurrentSpread([]);
          setCurrentPage(resolvedPage);
        } else {
          setCurrentPage(null);
          setCurrentSpread(getSpreadPagesForPage(resolvedPage), true);
        }
        const targetSub =
          opts.targetSubpage && curBook.contains(opts.targetSubpage)
            ? opts.targetSubpage
            : null;
        setCurrentSubpage(targetSub);
      } else {
        setCurrentSpread([]);
        setCurrentPage(null);
        setCurrentSubpage(null);
      }
      ensureCurrentElement();
      syncBlankPageUI();
      syncSelectionActionsUI();
      syncOuterPaddingVars();

      const scrollToPageGroup = (pageEl) => {
        if (!pageEl || !curBook || !curBook.contains(pageEl)) return false;
        const groups = getViewportVisualGroups(curBook);
        const match = groups.find((g) => g.includes(pageEl));
        scrollSpreadGroupToViewportY(match || [pageEl], opts.anchorViewportY);
        if (nextMode === 'page') recordPageModeScrollAnchor(pageEl);
        return true;
      };

      let scrolled = false;
      if (opts.targetPage && scrollToPageGroup(opts.targetPage)) {
        scrolled = true;
      } else if (opts.targetSig && resolvedPage && scrollToPageGroup(resolvedPage)) {
        scrolled = true;
      } else if (
        opts.useMemory &&
        mem &&
        mem.bookEl === curBook &&
        mem.pageEl &&
        curBook &&
        curBook.contains(mem.pageEl) &&
        typeof mem.viewportTop === 'number'
      ) {
        if (scrollPageToViewportTop(mem.pageEl, mem.viewportTop)) {
          if (nextMode === 'page') recordPageModeScrollAnchor(mem.pageEl);
          scrolled = true;
        }
      }
      if (!scrolled) {
        if (resolvedPage) scrollToPageGroup(resolvedPage);
        else {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      }
      syncZoomLowResMode();
      return;
    }

    if (nextMode === 'book') {
      syncBlankPageUI();
      syncLayoutViewWidth();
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
        modeMemory.book.bookEl === targetBook &&
        modeMemory.book.itemEl &&
        targetBook &&
        targetBook.contains(modeMemory.book.itemEl)
      ) {
        targetItem = modeMemory.book.itemEl;
      }

      setCurrentSpread([]);
      setCurrentPage(null);
      setCurrentSubpage(null);
      if (targetBook) {
        const targetSig =
          targetItem && targetItem.classList.contains('signature')
            ? targetItem
            : (targetItem && targetItem.closest && targetItem.closest('.signature:not(.newsignature)')) || null;
        setCurrentBook(targetBook, targetSig);
        if (targetItem) {
          if (targetItem.classList.contains('page') && isUngroupedPage(targetItem)) {
            setCurrentPage(null);
            setCurrentSpread(getSpreadPagesForPage(targetItem), true);
          } else {
            setCurrentGroupItem(targetItem);
          }
        } else {
          clearBookSubunitPreselect(targetBook);
        }
        applyPostModeSelection();

        if (opts.useMemory && modeMemory.book.bookEl === targetBook && !opts.targetSig && !opts.targetPage) {
          markProgrammaticScroll();
          booksContainer.scrollTo({ left: modeMemory.book.scrollLeft || 0, behavior: 'instant' });
          window.scrollTo({ top: modeMemory.book.scrollY || 0, behavior: 'instant' });
        } else {
          scrollBookCenteredHorizontalInstant(targetBook);
          if (
            opts.anchorToSpreadPage &&
            opts.targetPage &&
            targetBook.contains(opts.targetPage)
          ) {
            const spreadPages = getSpreadPagesForPage(opts.targetPage);
            scrollSpreadGroupToViewportY(spreadPages, opts.anchorViewportY);
          } else if (targetItem) {
            if (typeof opts.anchorViewportY === 'number' && Number.isFinite(opts.anchorViewportY)) {
              scrollElementCenterToViewportYInstant(targetItem, opts.anchorViewportY);
            } else {
              scrollElementCenteredVerticalInstant(targetItem);
            }
          } else {
            window.scrollTo({ top: 0, behavior: 'instant' });
          }
        }
      } else {
        applyPostModeSelection();
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      if (typeof syncAllBookMetaUI === 'function') {
        syncAllBookMetaUI();
      }
      ensureCurrentElement();
      pendingViewModeImageSyncRaf = requestAnimationFrame(() => {
        pendingViewModeImageSyncRaf = 0;
        syncZoomLowResMode();
      });
    }
  }

  function cycleViewMode() {
    const available = getAvailableViewModes();
    if (available.length <= 1) return;
    const idx = available.indexOf(viewMode);
    const nextMode = available[(idx + 1) % available.length];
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

  function getCurrentSpreadOrPage(bookEl) {
    if (!bookEl) return null;
    const explicitPage = getExplicitCurrentPage(bookEl);
    if (explicitPage) return explicitPage;
    const curSpread = bookEl.querySelector('.page.currentspread:not(.ghost)');
    if (curSpread) return curSpread;
    const inView = getCurrentEditableSpreadPagesInView()[0] || null;
    if (inView) return inView;
    return getCurrentPage(bookEl);
  }

  function getBookAndItemAtPoint(x, y) {
    const { padX, padY } = getActiveViewOuterPadPx();
    for (const bookEl of getVisibleBooks()) {
      const br = bookEl.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0) continue;
      const hitBookRect = expandRectByPad(br, padX, padY);
      if (!isPointInRect(x, y, hitBookRect)) continue;
      let hitItem = null;
      const items = getGroupViewItems(bookEl);
      for (const item of items) {
        const ir = item.classList.contains('signature')
          ? isBookMode()
            ? getBookModeGroupHitRect(item, padX, padY)
            : getSignatureRect(item)
          : item.getBoundingClientRect();
        if (ir && ir.width > 0 && ir.height > 0 && isPointInRect(x, y, ir)) {
          if (isGroupedSignature(item)) {
            const sigPages = getRealPages(item);
            const hitPage = sigPages.find((p) => isPointInRect(x, y, p.getBoundingClientRect()));
            hitItem = hitPage || item;
          } else {
            hitItem = item;
          }
          break;
        }
      }
      if (!hitItem && items.length > 0) {
        let bestDist = Infinity;
        for (const item of items) {
          const ir = item.classList.contains('signature')
            ? getSignatureRect(item)
            : item.getBoundingClientRect();
          if (!ir || ir.height <= 0) continue;
          const dist = Math.abs((ir.top + ir.bottom) / 2 - y);
          if (dist < bestDist) {
            bestDist = dist;
            hitItem = item;
          }
        }
      }
      return { bookEl, itemEl: hitItem };
    }
    return null;
  }

  function stepViewMode(direction, clientX = null, clientY = null, opts = {}) {
    const hasPoint = typeof clientX === 'number' && typeof clientY === 'number';
    if (isArchiveReaderOpen()) {
      if (direction < 0) {
        return closeArchiveReader();
      }
      return false;
    }
    if (isArchivesMode()) {
      if (direction > 0) {
        let targetBook = null;
        if (hasPoint) {
          const hit = getBookAndItemAtPoint(clientX, clientY);
          if (hit && hit.bookEl && isBookVisibleInCurrentView(hit.bookEl)) {
            targetBook = hit.bookEl;
          }
        }
        targetBook = targetBook || getCurrentBook() || getVisibleBooks()[0] || null;
        return targetBook ? openArchiveReader(targetBook) : false;
      }
      return false;
    }
    const curBook = getCurrentBook();

    if (direction > 0) {
      if (viewMode === 'book') {
        let targetBook = null;
        let targetSig = null;
        let targetPage = null;
        if (hasPoint) {
          const hit = getBookAndItemAtPoint(clientX, clientY);
          if (hit && hit.bookEl) {
            targetBook = hit.bookEl;
            if (hit.itemEl) {
              if (hit.itemEl.classList.contains('signature')) {
                targetSig = hit.itemEl;
              } else if (hit.itemEl.classList.contains('page')) {
                targetPage = hit.itemEl;
                targetSig = hit.itemEl.closest('.signature:not(.newsignature)');
              }
            }
          }
        }
        if (!targetBook && selectedEl && booksContainer.contains(selectedEl)) {
          if (selectedEl.classList.contains('book')) targetBook = selectedEl;
          else if (selectedEl.closest('.book')) {
            targetBook = selectedEl.closest('.book');
            if (selectedEl.classList.contains('signature')) targetSig = selectedEl;
            else if (selectedEl.classList.contains('page')) {
              targetPage = selectedEl;
              targetSig = selectedEl.closest('.signature:not(.newsignature)');
            }
          }
        }
        const activePendingBook = getActivePendingNewBook();
        if (
          (targetBook && targetBook.classList.contains('pending-new-book')) ||
          (!targetBook && activePendingBook)
        ) {
          commitPendingNewBook({ enterSpread: true });
          return true;
        }
        const resolvedBook = targetBook || curBook;
        if (resolvedBook && !targetSig && !targetPage) {
          const explicitSub = getExplicitBookSubunit(resolvedBook);
          const rememberedItem =
            modeMemory.book.bookEl === resolvedBook &&
            modeMemory.book.itemEl &&
            resolvedBook.contains(modeMemory.book.itemEl)
              ? modeMemory.book.itemEl
              : resolvedBook._lastLayoutItem && resolvedBook.contains(resolvedBook._lastLayoutItem)
                ? resolvedBook._lastLayoutItem
                : null;
          const preselectedItem = explicitSub || rememberedItem || getCurrentGroupItem(resolvedBook);
          if (preselectedItem) {
            if (preselectedItem.classList.contains('signature')) {
              targetSig = preselectedItem;
            } else if (preselectedItem.classList.contains('page')) {
              targetPage = preselectedItem;
              targetSig = preselectedItem.closest('.signature:not(.newsignature)');
            }
          }
        }
        if (targetSig && targetSig.classList.contains('pending-new-sig')) {
          const committed = commitPendingNewSignatures(false, 1);
          if (committed) {
            targetSig = committed;
            targetPage = getRealPages(committed)[0] || null;
          }
        }
        const available = getAvailableViewModes(resolvedBook);
        const nextMode = available.find((m) => VIEW_MODES.indexOf(m) > VIEW_MODES.indexOf('book'));
        if (!nextMode) return false;
        setViewMode(nextMode, {
          targetBook: resolvedBook,
          targetSig,
          targetPage,
        });
        return true;
      }

      if (viewMode === 'spread') {
        const hitPage = hasPoint && curBook ? getPageAtPoint(curBook, clientX, clientY) : null;
        const selPage =
          selectedEl && selectedEl.closest ? selectedEl.closest('.page:not(.ghost)') : null;
        const refPage = hitPage || selPage || getCurrentSpreadOrPage(curBook);
        const targetSubpage =
          selectedEl && curBook && curBook.contains(selectedEl) &&
          (selectedEl.tagName === 'IMG' || (selectedEl.matches && selectedEl.matches(INPUT_SELECTOR)))
            ? selectedEl
            : getExplicitCurrentSubpage(curBook);
        setViewMode('page', {
          targetBook: curBook,
          targetPage: refPage,
          targetSubpage,
        });
        return true;
      }

      return false;
    }

    // Zooming out (direction < 0): step to the nearest higher available view mode
    const available = getAvailableViewModes(curBook);
    const curModeIdx = VIEW_MODES.indexOf(viewMode);
    const prevMode = [...available].reverse().find((m) => VIEW_MODES.indexOf(m) < curModeIdx);
    if (!prevMode) return false;

    if (prevMode === 'book') {
      const hitPage = hasPoint && curBook ? getPageAtPoint(curBook, clientX, clientY) : null;
      const selPage =
        selectedEl && selectedEl.closest ? selectedEl.closest('.page:not(.ghost)') : null;
      const refPage = hitPage || selPage || getCurrentSpreadOrPage(curBook);
      const targetSig =
        (refPage && refPage.closest('.signature:not(.newsignature)')) ||
        getCurrentSignature(curBook);
      setViewMode('book', {
        targetBook: curBook,
        targetSig,
        targetPage: refPage,
        anchorToSpreadPage: Boolean(refPage),
      });
      return true;
    }

    if (prevMode === 'spread') {
      const hitPage = hasPoint && curBook ? getPageAtPoint(curBook, clientX, clientY) : null;
      const selPage =
        selectedEl && selectedEl.closest ? selectedEl.closest('.page:not(.ghost)') : null;
      const refPage = hitPage || selPage || getCurrentSpreadOrPage(curBook);
      const targetSubpage =
        selectedEl && curBook && curBook.contains(selectedEl) &&
        (selectedEl.tagName === 'IMG' || (selectedEl.matches && selectedEl.matches(INPUT_SELECTOR)))
          ? selectedEl
          : getExplicitCurrentSubpage(curBook);
      setViewMode('spread', {
        targetBook: curBook,
        targetPage: refPage,
        targetSubpage,
      });
      return true;
    }

    return false;
  }

  function applySignatureClassesToPage(pageEl, sigCustomClasses) {
    if (!pageEl || !Array.isArray(sigCustomClasses) || sigCustomClasses.length === 0) return;
    for (const cls of sigCustomClasses) {
      if (!cls) continue;
      if (cls.startsWith('not-')) {
        const baseCls = cls.slice(4);
        if (baseCls && !pageEl.classList.contains(baseCls)) {
          pageEl.classList.add(cls);
        }
      } else {
        const notCls = `not-${cls}`;
        if (!pageEl.classList.contains(notCls)) {
          pageEl.classList.add(cls);
        }
      }
    }
  }

  function cloneCleanedPageForExport(p, { stripSignatureMarkers = false } = {}) {
    const clone = p.cloneNode(true);
    clone.querySelectorAll('.blank-page-ui').forEach((n) => n.remove());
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
    delete clone.dataset.bookCol;
    delete clone.dataset.bookForceCol;
    delete clone.dataset.bookSide;
    delete clone.dataset.bookEdge;
    delete clone.dataset.bookCover;
    delete clone.dataset.spreadPos;
    if (stripSignatureMarkers) {
      delete clone.dataset.signatureStart;
      delete clone.dataset.signatureStartSpread;
      delete clone.dataset.signatureClass;
    }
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
    return clone;
  }

  function prepareExportedBookForPublish(flatBook) {
    migrateLegacyPageNumbers(flatBook);
    flatBook.querySelectorAll('img').forEach((img) => {
      if (img.dataset.r2Url) {
        const isSpread =
          img.classList.contains('spread-left') || img.classList.contains('spread-right');
        img.setAttribute(
          'src',
          storage.getPublishedDisplayUrl(img.dataset.r2Url, { spread: isSpread })
        );
      } else if (img.dataset.extFull || img.dataset.extThumb) {
        img.setAttribute('src', img.dataset.extFull || img.dataset.extThumb);
      }
      delete img.dataset.imgId;
      delete img.dataset.r2Key;
      delete img.dataset.r2RawFallback;
      delete img.dataset.extThumb;
      delete img.dataset.extFull;
      delete img.dataset.extSource;
      delete img.dataset.extFallbackTried;
      delete img.dataset.filename;
      img.removeAttribute('draggable');
    });
    flatBook.querySelectorAll(`${INPUT_SELECTOR}[data-filename-label]`).forEach((el) => {
      delete el.dataset.filenameLabel;
    });
  }

  function buildFlattenedBookFromPages(
    rawPages,
    { forPublish = false, wrapInSignature = false } = {}
  ) {
    const pages = [];
    const seen = new Set();
    for (const p of rawPages || []) {
      if (
        p &&
        p.classList &&
        p.classList.contains('page') &&
        !p.classList.contains('ghost') &&
        !seen.has(p)
      ) {
        seen.add(p);
        pages.push(p);
      }
    }
    if (pages.length === 0) return null;

    const ownerBooks = [];
    const ownerBookSet = new Set();
    for (const p of pages) {
      const b = p.closest('.book');
      if (b && !ownerBookSet.has(b)) {
        ownerBookSet.add(b);
        ownerBooks.push(b);
      }
    }
    const singleOwnerBook = ownerBooks.length === 1 ? ownerBooks[0] : null;
    const bookCustomClasses = singleOwnerBook
      ? getCustomClasses(singleOwnerBook, BOOK_SYSTEM_CLASSES)
      : [];

    const builtPages = [];
    for (const p of pages) {
      const clone = cloneCleanedPageForExport(p, { stripSignatureMarkers: true });
      const sigEl = p.closest('.signature');
      if (
        sigEl &&
        !sigEl.classList.contains('newsignature') &&
        !sigEl.classList.contains('pending-new-sig')
      ) {
        const sigCustomClasses = getCustomClasses(sigEl, SIGNATURE_SYSTEM_CLASSES);
        applySignatureClassesToPage(clone, sigCustomClasses);
      }
      if (!singleOwnerBook) {
        const ownerBook = p.closest('.book');
        if (ownerBook) {
          const pageBookCustomClasses = getCustomClasses(ownerBook, BOOK_SYSTEM_CLASSES);
          applySignatureClassesToPage(clone, pageBookCustomClasses);
        }
      }
      builtPages.push(clone);
    }

    const flatBook = document.createElement('div');
    flatBook.className = ['book', 'currentbook', ...bookCustomClasses].join(' ');
    if (wrapInSignature) {
      const sigEl = document.createElement('div');
      sigEl.className = [
        'signature',
        ...(hasLeadingSpread(builtPages) ? ['start-spread'] : []),
      ].join(' ');
      sigEl.append(...builtPages);
      flatBook.appendChild(sigEl);
    } else {
      flatBook.append(...builtPages);
    }
    syncBookPageLayout(flatBook);

    if (forPublish) {
      prepareExportedBookForPublish(flatBook);
    }

    return flatBook;
  }

  function buildFlattenedBookElement(
    bookEl,
    { includeSignatureMarkers = false, forPublish = false, flattenGroups = false } = {}
  ) {
    if (!bookEl) return null;

    syncBookPageLayout(bookEl);
    const realSigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));
    const builtSigs = [];
    const builtFlatPages = [];

    const cloneCleanedPage = (p) =>
      cloneCleanedPageForExport(p, { stripSignatureMarkers: flattenGroups });

    if (realSigs.length > 0) {
      realSigs.forEach((sigEl) => {
        const sigCustomClasses = getCustomClasses(sigEl, SIGNATURE_SYSTEM_CLASSES);
        const sigPages = getRealPages(sigEl);
        if (sigPages.length === 0) return;

        if (flattenGroups) {
          for (const p of sigPages) {
            const clone = cloneCleanedPage(p);
            applySignatureClassesToPage(clone, sigCustomClasses);
            builtFlatPages.push(clone);
          }
          return;
        }

        const startsAsSpread = hasLeadingSpread(sigPages);
        const sigClone = document.createElement('div');
        sigClone.className = [
          'signature',
          ...(startsAsSpread ? ['start-spread'] : []),
          ...sigCustomClasses,
        ].join(' ');

        for (const p of sigPages) {
          sigClone.appendChild(cloneCleanedPage(p));
        }

        builtSigs.push(sigClone);
      });
    } else if (flattenGroups) {
      const directPages = Array.from(bookEl.querySelectorAll(':scope > .page:not(.ghost)'));
      for (const p of directPages) {
        builtFlatPages.push(cloneCleanedPage(p));
      }
    }

    if (flattenGroups ? builtFlatPages.length === 0 : builtSigs.length === 0) return null;

    const bookCustomClasses = getCustomClasses(bookEl, BOOK_SYSTEM_CLASSES);
    const flatBook = document.createElement('div');
    flatBook.className = ['book', 'currentbook', ...bookCustomClasses].join(' ');
    if (flattenGroups) {
      flatBook.append(...builtFlatPages);
    } else {
      flatBook.append(...builtSigs);
    }
    syncBookPageLayout(flatBook);

    if (forPublish) {
      migrateLegacyPageNumbers(flatBook);
      flatBook.querySelectorAll('img').forEach((img) => {
        if (img.dataset.r2Url) {
          const isSpread =
            img.classList.contains('spread-left') || img.classList.contains('spread-right');
          img.setAttribute(
            'src',
            storage.getPublishedDisplayUrl(img.dataset.r2Url, { spread: isSpread })
          );
        } else if (img.dataset.extFull || img.dataset.extThumb) {
          img.setAttribute('src', img.dataset.extFull || img.dataset.extThumb);
        }
        delete img.dataset.imgId;
        delete img.dataset.r2Key;
        delete img.dataset.r2RawFallback;
        delete img.dataset.extThumb;
        delete img.dataset.extFull;
        delete img.dataset.extSource;
        delete img.dataset.extFallbackTried;
        delete img.dataset.filename;
        img.removeAttribute('draggable');
      });
      flatBook.querySelectorAll(`${INPUT_SELECTOR}[data-filename-label]`).forEach((el) => {
        delete el.dataset.filenameLabel;
      });
      const bookTitle = getBookTitle(bookEl);
      if (bookTitle && !isDefaultOrEmptyBookTitle(bookTitle)) {
        flatBook.dataset.bookTitle = bookTitle;
      }
      const bookName = getBookName(bookEl);
      if (bookName) {
        flatBook.dataset.bookName = bookName;
      }
      const bookAuthors = getBookAuthors(bookEl);
      if (bookAuthors) {
        flatBook.dataset.bookAuthors = bookAuthors;
      }
      const bookOriginals = getBookOriginals(bookEl);
      if (bookOriginals) {
        flatBook.dataset.bookOriginals = bookOriginals;
      }
      const bookDesc = getBookDescription(bookEl);
      if (bookDesc) {
        flatBook.dataset.bookDescription = bookDesc;
      }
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
    syncBlankPageUI();
    syncBreadcrumbUI();
    if (!isArchivesMode() && (viewMode === 'spread' || viewMode === 'page')) {
      syncCurrentViewUrl();
    }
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
    if (itemEl.classList.contains('page') && !itemEl.classList.contains('ghost')) {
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

  function getExplicitCurrentSpread(bookEl = null) {
    const targetBook = bookEl || getCurrentBook();
    if (!targetBook) return [];
    const curMarked = targetBook.querySelector('.page.currentspread:not(.ghost)');
    if (!curMarked) return [];
    const spreads = getViewportVisualGroups(targetBook);
    const match = spreads.find((g) => g.includes(curMarked));
    return match || [curMarked];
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
    const curPage = targetBook.querySelector('.page.currentpage:not(.ghost)');
    if (curPage) {
      const match = spreads.find((g) => g.includes(curPage));
      if (match) return match;
    }
    return spreads[0];
  }

  function setCurrentSpread(pages, exact = false) {
    let cleared = false;
    booksContainer.querySelectorAll('.page.currentspread').forEach((p) => {
      p.classList.remove('currentspread');
      cleared = true;
    });
    const valid = (pages || []).filter(
      (p) => p && p.classList && p.classList.contains('page') && !p.classList.contains('ghost') && booksContainer.contains(p)
    );
    if (valid.length === 0) {
      if (cleared) syncClassSelectionUI();
      return [];
    }
    const fullSpread = exact
      ? valid
      : isPageMode()
        ? [valid[0]]
        : getSpreadPagesForPage(valid[0]);
    fullSpread.forEach((p) => p.classList.add('currentspread'));
    const ownerSig = fullSpread[0].closest('.signature:not(.newsignature)');
    if (ownerSig && booksContainer.contains(ownerSig)) {
      setCurrentSignature(ownerSig);
    } else {
      syncClassSelectionUI();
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
    let cleared = false;
    booksContainer.querySelectorAll('.page.currentpage').forEach((p) => {
      p.classList.remove('currentpage');
      cleared = true;
    });
    if (
      !pageEl ||
      !pageEl.classList ||
      !pageEl.classList.contains('page') ||
      pageEl.classList.contains('ghost') ||
      !booksContainer.contains(pageEl)
    ) {
      if (cleared) syncClassSelectionUI();
      return null;
    }
    pageEl.classList.add('currentpage');
    const ownerSig = pageEl.closest('.signature:not(.newsignature)');
    if (ownerSig && booksContainer.contains(ownerSig)) {
      setCurrentSignature(ownerSig);
    } else {
      syncClassSelectionUI();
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
    let cleared = false;
    booksContainer.querySelectorAll('.currentsubpage').forEach((el) => {
      el.classList.remove('currentsubpage');
      cleared = true;
    });
    if (
      !subEl ||
      !booksContainer.contains(subEl) ||
      !(subEl.tagName === 'IMG' || (subEl.matches && subEl.matches(INPUT_SELECTOR)))
    ) {
      if (cleared) syncClassSelectionUI();
      return null;
    }
    const parentPage = subEl.closest('.page:not(.ghost)');
    if (!parentPage) {
      if (cleared) syncClassSelectionUI();
      return null;
    }
    subEl.classList.add('currentsubpage');
    setCurrentSpread([]);
    setCurrentPage(parentPage);
    return subEl;
  }

  function findClosestItemToViewportCenter(items, centerY) {
    const measured = [];
    for (const item of items) {
      if (!item) continue;
      const r =
        item.classList && item.classList.contains('signature')
          ? getSignatureRect(item)
          : item.getBoundingClientRect();
      if (!r || (r.width <= 0 && r.height <= 0)) continue;
      measured.push({
        item,
        top: r.top,
        bottom: r.bottom,
        height: Math.max(1, r.bottom - r.top),
        midY: (r.top + r.bottom) / 2,
      });
    }
    if (measured.length === 0) return null;

    const rows = [];
    for (const m of measured) {
      const lastRow = rows[rows.length - 1];
      const tol = lastRow ? Math.max(10, Math.min(lastRow.avgHeight, m.height) * 0.45) : 0;
      if (lastRow && Math.abs(m.midY - lastRow.midY) <= tol) {
        lastRow.items.push(m.item);
        lastRow.top = Math.min(lastRow.top, m.top);
        lastRow.bottom = Math.max(lastRow.bottom, m.bottom);
        const n = lastRow.items.length;
        lastRow.midY = (lastRow.midY * (n - 1) + m.midY) / n;
        lastRow.avgHeight = (lastRow.avgHeight * (n - 1) + m.height) / n;
      } else {
        rows.push({
          items: [m.item],
          top: m.top,
          bottom: m.bottom,
          midY: m.midY,
          avgHeight: m.height,
        });
      }
    }

    let bestRow = null;
    let bestEdgeDist = Infinity;
    let bestMidDist = Infinity;
    for (const row of rows) {
      const edgeDist =
        centerY < row.top ? row.top - centerY : centerY > row.bottom ? centerY - row.bottom : 0;
      const midDist = Math.abs(row.midY - centerY);
      if (
        edgeDist < bestEdgeDist - 0.5 ||
        (Math.abs(edgeDist - bestEdgeDist) <= 0.5 && midDist < bestMidDist)
      ) {
        bestEdgeDist = edgeDist;
        bestMidDist = midDist;
        bestRow = row;
      }
    }
    if (!bestRow) return null;
    if (bestRow.items.length === 1) return bestRow.items[0];

    const rowHeight = Math.max(1, bestRow.bottom - bestRow.top);
    const clampedT = Math.max(0, Math.min(0.9999, (centerY - bestRow.top) / rowHeight));
    return bestRow.items[Math.floor(clampedT * bestRow.items.length)];
  }

  function getOverlayItemsForSelection() {
    return getTrayItems();
  }

  function getCurrentSelectionCandidate() {
    if (isSharePreview) return null;
    if (document.body.classList.contains('system-open')) {
      return null;
    }
    const centerY = (window.innerHeight || 800) / 2;
    const centerX = (window.innerWidth || 800) / 2;
    const trayKey = getActiveTrayKey();
    if (trayKey) {
      const items = getTrayItems(trayKey);
      if (items.length === 0) return null;
      return findClosestItemToViewportCenter(items, centerY, centerX) || items[0];
    }
    if (isBookMode()) {
      const curBook = getCurrentBook() || getVisibleBooks()[0] || null;
      if (curBook && isBookModeSubunitContext(curBook)) {
        const explicitPage = getExplicitCurrentPage(curBook);
        if (explicitPage) return explicitPage;
        const hasGroupedPageSel =
          selectedEls.length > 0 &&
          selectedEls.every(
            (el) => el.classList && el.classList.contains('page') && !el.classList.contains('ghost')
          ) &&
          selectedEls.some((el) => !isUngroupedPage(el));
        if (hasGroupedPageSel) {
          const pages = getBookPages(curBook);
          return findClosestItemToViewportCenter(pages, centerY) || pages[0] || null;
        }
        const curSpread = getExplicitCurrentGroupSpread(curBook);
        if (curSpread.length > 0) return curSpread[0];
        const sub = getExplicitBookSubunit(curBook);
        if (sub) return sub;
      }
      return curBook;
    }
    const curBook = getCurrentBook();
    if (!curBook) return null;
    if (isSpreadMode()) {
      const explicitPage = getExplicitCurrentPage(curBook);
      if (explicitPage) return explicitPage;
      const curSpread = getCurrentSpread(curBook);
      if (curSpread.length > 0) return curSpread[0];
      return getCurrentPage(curBook);
    }
    if (isPageMode()) {
      const curSub = getExplicitCurrentSubpage(curBook);
      if (curSub) return curSub;
      return getExplicitCurrentPage(curBook) || getCurrentPage(curBook);
    }
    return null;
  }

  function getCurrentShiftAnchorElements() {
    if (isSharePreview) return [];
    if (document.body.classList.contains('system-open')) {
      return [];
    }
    const trayKey = getActiveTrayKey();
    if (trayKey) {
      const items = getTrayItems(trayKey);
      const cur =
        (overlayCursorEl && items.includes(overlayCursorEl) ? overlayCursorEl : null) ||
        getCurrentSelectionCandidate();
      return cur ? [cur] : [];
    }
    ensureCurrentElement();
    if (isBookMode()) {
      const curBook = getCurrentBook() || getVisibleBooks()[0] || null;
      if (!curBook) return [];
      if (isBookModeSubunitContext(curBook)) {
        if (isGroupModePageContext(curBook)) {
          const explicitPage = getExplicitCurrentPage(curBook);
          if (explicitPage) return [explicitPage];
        }
        const curSpread = getExplicitCurrentGroupSpread(curBook);
        if (curSpread.length > 0) return curSpread;
        const sub = getExplicitBookSubunit(curBook);
        if (sub) return [sub];
      }
      return [curBook];
    }
    const curBook = getCurrentBook();
    if (!curBook) return [];
    if (isSpreadMode()) {
      if (isSpreadModePageContext(curBook)) {
        const explicitPage = getExplicitCurrentPage(curBook);
        if (explicitPage) return [explicitPage];
      }
      const curSpread = getCurrentSpread(curBook);
      if (curSpread.length > 0) return curSpread;
      const curPage = getCurrentPage(curBook);
      return curPage ? [curPage] : [];
    }
    if (isPageMode()) {
      const curSub = getExplicitCurrentSubpage(curBook);
      if (curSub) return [curSub];
      const curPage = getExplicitCurrentPage(curBook) || getCurrentPage(curBook);
      return curPage ? [curPage] : [];
    }
    return [];
  }

  function applyShiftScrollUnits(units, targetUnitIdx, restoreCursor = null) {
    if (!Array.isArray(units) || units.length === 0 || targetUnitIdx < 0 || targetUnitIdx >= units.length) {
      return;
    }
    const allItems = units.flat();
    let anchorUnitIdx = shiftScrollAnchorEl
      ? units.findIndex((u) => u.includes(shiftScrollAnchorEl))
      : -1;
    if (anchorUnitIdx === -1 && selectionAnchor) {
      anchorUnitIdx = units.findIndex((u) => u.includes(selectionAnchor));
    }
    if (anchorUnitIdx === -1) {
      anchorUnitIdx = targetUnitIdx;
      shiftScrollAnchorEl = units[targetUnitIdx][0] || null;
    }
    const lo = Math.min(anchorUnitIdx, targetUnitIdx);
    const hi = Math.max(anchorUnitIdx, targetUnitIdx);
    const sweepItems = units.slice(lo, hi + 1).flat();
    const sweepSet = new Set(sweepItems);
    const baseCompatible = shiftScrollBaseSelection.filter((el) => allItems.includes(el));
    const baseSet = new Set(baseCompatible);
    const nextEls = allItems.filter((el) => sweepSet.has(el) || baseSet.has(el));
    const anchorUnit = units[anchorUnitIdx];
    const targetUnit = units[targetUnitIdx];
    const nextAnchor =
      shiftScrollAnchorEl && nextEls.includes(shiftScrollAnchorEl)
        ? shiftScrollAnchorEl
        : targetUnitIdx < anchorUnitIdx
          ? anchorUnit[anchorUnit.length - 1]
          : anchorUnit[0];
    const nextFocus =
      targetUnitIdx >= anchorUnitIdx ? targetUnit[targetUnit.length - 1] : targetUnit[0];
    applySelectedState(nextEls, nextAnchor, nextFocus, 'after', null);
    if (nextEls.length > 0) selectionLockedForMulti = true;
    if (typeof restoreCursor === 'function') restoreCursor();
  }

  function syncCurrentFromViewportCenter() {
    if (
      isSharePreview ||
      isTextInsertionMode() ||
      Date.now() < programmaticScrollUntil ||
      booksContainer.classList.contains('zooming')
    ) {
      return;
    }

    const centerY = (window.innerHeight || 800) / 2;
    const centerX = (window.innerWidth || 800) / 2;

    if (isOverlayOpen()) {
      if (
        isShiftScrollActive() &&
        (document.body.classList.contains('storage-open') ||
          document.body.classList.contains('trash-open')) &&
        !document.body.classList.contains('system-open')
      ) {
        const items = getOverlayItemsForSelection();
        const bestOverlay = findClosestItemToViewportCenter(items, centerY, centerX);
        if (bestOverlay) {
          setOverlayCursor(bestOverlay);
          const idx = items.indexOf(bestOverlay);
          if (idx !== -1) {
            applyShiftScrollUnits(
              items.map((el) => [el]),
              idx,
              () => setOverlayCursor(bestOverlay)
            );
          }
        }
      }
      return;
    }

    if (isBeforeFirst) {
      setBeforeFirst(false);
    }

    const clearStaleClassModeSelection = () => {};

    if (isBookMode()) {
      const books = getBookModeBooks();
      if (books.length === 0) return;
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
      if (!bestBook) return;
      if (bestBook.classList.contains('pending-new-book')) {
        getBooks().forEach((b) => b.classList.remove('currentbook'));
        bestBook.classList.add('currentbook');
        syncSelectionActionsUI();
        return;
      }
      if (getPendingNewBooks().length > 0) {
        discardPendingNewBooks({ preserveScroll: true });
      }
      const switchedBook = bestBook !== getCurrentBook();
      if (switchedBook) {
        clearStaleClassModeSelection();
        discardPendingNewSignatures();
        setCurrentBook(bestBook);
        clearBookSubunitPreselect(bestBook);
        syncSelectionActionsUI();
      }
      if (!switchedBook && isGroupModePageContext(bestBook)) {
        const pages = getBookPages(bestBook);
        const bestPage = findClosestItemToViewportCenter(pages, centerY);
        if (bestPage) {
          if (bestPage !== getExplicitCurrentPage(bestBook)) {
            clearStaleClassModeSelection();
            setCurrentGroupItem(bestPage);
            syncSelectionActionsUI();
          }
          if (isShiftScrollActive()) {
            const idx = pages.indexOf(bestPage);
            if (idx !== -1) {
              applyShiftScrollUnits(
                pages.map((p) => [p]),
                idx,
                () => setCurrentGroupItem(bestPage)
              );
            }
          }
        }
        return;
      }
      if (!switchedBook && isBookModeSubunitContext(bestBook)) {
        const units = getGroupViewSpreadUnits(bestBook);
        if (units.length > 0) {
          let bestUnit = null;
          let bestUnitIdx = -1;
          let bestUnitDist = Infinity;
          for (let i = 0; i < units.length; i += 1) {
            const u = units[i];
            const r =
              u.kind === 'spread'
                ? getVisualSpreadRect(u.pages)
                : u.anchor && u.anchor.getBoundingClientRect
                  ? u.anchor.getBoundingClientRect()
                  : null;
            if (!r || r.height <= 0 || r.width <= 0) continue;
            const dist = Math.abs((r.top + r.bottom) / 2 - centerY);
            if (dist < bestUnitDist - 4) {
              bestUnitDist = dist;
              bestUnit = u;
              bestUnitIdx = i;
            }
          }
          if (bestUnit) {
            const restoreUnitCursor = () => {
              if (bestUnit.kind === 'spread') {
                setCurrentPage(null);
                setCurrentSpread(bestUnit.pages, true);
              } else {
                setCurrentGroupItem(bestUnit.el);
              }
            };
            if (bestUnit.kind === 'spread') {
              const curSpread = getExplicitCurrentGroupSpread(bestBook);
              const sameSpread =
                curSpread.length === bestUnit.pages.length &&
                bestUnit.pages.every((p, i) => curSpread[i] === p);
              if (!sameSpread || getExplicitCurrentPage(bestBook)) {
                clearStaleClassModeSelection();
                restoreUnitCursor();
                syncSelectionActionsUI();
              }
            } else if (
              bestUnit.el !== getCurrentGroupItem(bestBook) ||
              getExplicitCurrentGroupSpread(bestBook).length > 0
            ) {
              clearStaleClassModeSelection();
              restoreUnitCursor();
              syncSelectionActionsUI();
            }
            if (isShiftScrollActive() && bestUnitIdx !== -1) {
              applyShiftScrollUnits(
                units.map((u) => u.items),
                bestUnitIdx,
                restoreUnitCursor
              );
            }
            const pendingSigs = getPendingNewSignatures(bestBook);
            if (
              pendingSigs.length > 0 &&
              !(bestUnit.kind === 'group' && bestUnit.el && bestUnit.el.classList.contains('pending-new-sig'))
            ) {
              const pendingRect = pendingSigs[0].getBoundingClientRect();
              const pendingCenter = pendingRect.top + pendingRect.height / 2;
              if (Math.abs(pendingCenter - centerY) > (window.innerHeight || 600) * 0.45) {
                discardPendingNewSignatures(bestBook);
                syncSelectionActionsUI();
              }
            }
          }
        }
        return;
      }
      if (isShiftScrollActive()) {
        const realBooks = getVisibleBooks();
        const idx = realBooks.indexOf(bestBook);
        if (idx !== -1) {
          applyShiftScrollUnits(
            realBooks.map((b) => [b]),
            idx,
            () => {
              setCurrentBook(bestBook);
              clearBookSubunitPreselect(bestBook);
            }
          );
        }
      }
      return;
    }

    const curBook = getCurrentBook();
    if (!curBook) return;

    if (isSpreadMode()) {
      if (isSpreadModePageContext(curBook)) {
        const pages = getBookPages(curBook);
        const bestPage = findClosestItemToViewportCenter(pages, centerY, centerX);
        if (bestPage) {
          if (bestPage !== getExplicitCurrentPage(curBook) || curBook.querySelector('.page.currentspread')) {
            clearStaleClassModeSelection();
            setCurrentPage(bestPage);
            setCurrentSpread([]);
            setCurrentSubpage(null);
            syncSelectionActionsUI();
          }
          if (isShiftScrollActive()) {
            const idx = pages.indexOf(bestPage);
            if (idx !== -1) {
              applyShiftScrollUnits(
                pages.map((p) => [p]),
                idx,
                () => {
                  setCurrentPage(bestPage);
                  setCurrentSpread([]);
                  setCurrentSubpage(null);
                }
              );
            }
          }
        }
        return;
      }

      const groups = getViewportVisualGroups(curBook);
      if (groups.length === 0) return;
      let bestGroup = null;
      let bestGroupIdx = -1;
      let bestGroupDist = Infinity;
      for (let i = 0; i < groups.length; i += 1) {
        const g = groups[i];
        const firstPage = g[0];
        let r = firstPage && firstPage.getBoundingClientRect ? firstPage.getBoundingClientRect() : null;
        if (!r || r.height <= 0) r = getVisualSpreadRect(g);
        if (!r || r.height <= 0) continue;
        const dist = Math.abs((r.top + r.bottom) / 2 - centerY);
        if (dist < bestGroupDist - 4) {
          bestGroupDist = dist;
          bestGroup = g;
          bestGroupIdx = i;
        }
      }
      if (!bestGroup || bestGroup.length === 0) return;

      const curSpread = getCurrentSpread(curBook);
      const sameSpread =
        curSpread.length === bestGroup.length &&
        bestGroup.every((p, i) => curSpread[i] === p);
      if (getExplicitCurrentSubpage(curBook) || getExplicitCurrentPage(curBook) || !sameSpread) {
        clearStaleClassModeSelection();
        setCurrentPage(null);
        setCurrentSpread(bestGroup, true);
        setCurrentSubpage(null);
        syncSelectionActionsUI();
      }
      if (isShiftScrollActive() && bestGroupIdx !== -1) {
        applyShiftScrollUnits(groups, bestGroupIdx, () => {
          setCurrentPage(null);
          setCurrentSpread(bestGroup, true);
          setCurrentSubpage(null);
        });
      }
      return;
    }

    if (isPageMode()) {
      const groups = getViewportVisualGroups(curBook);
      if (groups.length === 0) return;
      let bestGroup = null;
      let bestGroupDist = Infinity;
      for (const g of groups) {
        const firstPage = g[0];
        let r = firstPage && firstPage.getBoundingClientRect ? firstPage.getBoundingClientRect() : null;
        if (!r || r.height <= 0) r = getVisualSpreadRect(g);
        if (!r || r.height <= 0) continue;
        const dist = Math.abs((r.top + r.bottom) / 2 - centerY);
        if (dist < bestGroupDist - 4) {
          bestGroupDist = dist;
          bestGroup = g;
        }
      }
      if (!bestGroup || bestGroup.length === 0) return;
      if (bestGroup[0]) recordPageModeScrollAnchor(bestGroup[0], centerY);

      const inElementContext = Boolean(
        getExplicitCurrentSubpage(curBook) ||
          (selectedEls.length > 0 &&
            selectedEls.every(
              (el) => el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR))
            ))
      );

      if (inElementContext) {
        const allSubEls = getBookSubpageItems(curBook);
        const subEls = bestGroup.flatMap((p) =>
          Array.from(p.children).filter(
            (c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))
          )
        );
        if (subEls.length > 0) {
          const bestEl = findClosestItemToViewportCenter(subEls, centerY);
          if (bestEl) {
            if (bestEl !== getExplicitCurrentSubpage(curBook)) {
              clearStaleClassModeSelection();
              setCurrentSubpage(bestEl);
              syncSelectionActionsUI();
            }
            if (isShiftScrollActive()) {
              const idx = allSubEls.indexOf(bestEl);
              if (idx !== -1) {
                applyShiftScrollUnits(
                  allSubEls.map((el) => [el]),
                  idx,
                  () => setCurrentSubpage(bestEl)
                );
              }
            }
          }
          return;
        }
      }

      const bestPage = bestGroup[0];
      if (bestPage) {
        const pages = getBookPages(curBook);
        const curPage = getExplicitCurrentPage(curBook);
        if (getExplicitCurrentSubpage(curBook) || !curPage || curPage !== bestPage) {
          clearStaleClassModeSelection();
          setCurrentPage(bestPage);
          setCurrentSpread([]);
          setCurrentSubpage(null);
          syncSelectionActionsUI();
        }
        if (isShiftScrollActive()) {
          const idx = pages.indexOf(bestPage);
          if (idx !== -1) {
            applyShiftScrollUnits(
              pages.map((p) => [p]),
              idx,
              () => {
                setCurrentPage(bestPage);
                setCurrentSpread([]);
                setCurrentSubpage(null);
              }
            );
          }
        }
      }
    }
  }

  function scheduleSyncCurrentFromViewport() {
    if (Date.now() >= programmaticScrollUntil) {
      hasScrolledSinceSelection = true;
    }
    if (!isOverlayOpen() && (viewMode === 'book' || viewMode === 'layout')) {
      scheduleZoomCheck(180);
    }
    if (viewportCurrentRaf) return;
    viewportCurrentRaf = requestAnimationFrame(() => {
      viewportCurrentRaf = 0;
      syncCurrentFromViewportCenter();
    });
  }

  function syncBookButtons() {
    syncBookShelfVisibility();
    syncBookPageLayout();
    if (typeof syncAllBookMetaUI === 'function') {
      syncAllBookMetaUI();
    }
    syncBlankPageUI();
  }

  // Snapshots & Undo/Redo
  function getCleanBooksHTML() {
    const clone = inertDoc.importNode(booksContainer, true);
    stripTransientClasses(clone);
    migrateLegacyInputDivs(clone);
    migrateLegacyPageNumbers(clone);
    storage.dehydrateImages(clone);
    clone
      .querySelectorAll('.book.pending-new-book, .book > .book-meta, .book > .url, .book > .publish, .signature > .url, .signature > .publish, .new, .signature.pending-new-sig, .blank-page-ui')
      .forEach((n) => n.remove());
    clone.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    return clone.innerHTML;
  }

  function getCleanClassesHTML() {
    if (writableEl && writableEl.classList.contains('userclass') && classesContainer.contains(writableEl)) {
      writableEl.dataset.cssText = readUserClassEditorCss(writableEl);
    }
    const clone = inertDoc.importNode(classesContainer, true);
    clone.querySelectorAll('.class-group-header, .marginclass, .thresholdclass, .spreadtoggle').forEach((h) => h.remove());
    stripTransientClasses(clone);
    clone.querySelectorAll('.selected, .writeable').forEach((el) => {
      el.classList.remove('selected', 'writeable');
    });
    clone.querySelectorAll('.userclass').forEach((el) => {
      const clsName = el.dataset.className;
      if (
        typeof el.dataset.editOriginalCss === 'string' &&
        clsName &&
        isClassUsedByProtectedBook(clsName)
      ) {
        el.textContent = el.dataset.editOriginalCss.trim();
        if (typeof el.dataset.editOriginalDisplayName === 'string') {
          if (el.dataset.editOriginalDisplayName) el.dataset.displayName = el.dataset.editOriginalDisplayName;
          else delete el.dataset.displayName;
        }
        delete el.dataset.cssText;
        delete el.dataset.editSelector;
        delete el.dataset.editOriginalCss;
        delete el.dataset.editOriginalDisplayName;
        delete el.dataset.editMode;
        delete el.dataset.invalidEscapeKey;
      } else if (typeof el.dataset.cssText === 'string') {
        el.textContent = el.dataset.cssText;
        delete el.dataset.cssText;
        delete el.dataset.editSelector;
        delete el.dataset.editOriginalCss;
        delete el.dataset.editOriginalDisplayName;
        delete el.dataset.editMode;
        delete el.dataset.invalidEscapeKey;
      }
    });
    clone.querySelectorAll('.newclass').forEach((el) => {
      el.replaceChildren();
      delete el.dataset.cssText;
      delete el.dataset.editSelector;
      delete el.dataset.editOriginalCss;
      delete el.dataset.editOriginalDisplayName;
      delete el.dataset.editMode;
      delete el.dataset.displayName;
      delete el.dataset.invalidEscapeKey;
    });
    clone.querySelectorAll(CLASS_ITEM_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    return clone.innerHTML;
  }

  function sanitizeTrayImgClone(clone) {
    clone.classList.remove('selected', 'preselected', 'droppable', 'moving', 'cut-pending', 'storage-shelf-hidden');
    clone.removeAttribute('draggable');
    clone.removeAttribute('loading');
    clone.removeAttribute('decoding');
    if (clone.dataset.r2Url && clone.dataset.r2Key) {
      if (deriveR2KeyFromUrl(clone.dataset.r2Url) === clone.dataset.r2Key) {
        delete clone.dataset.r2Key;
      }
    }
    if (clone.dataset.r2Url || clone.dataset.imgId || clone.dataset.extFull || clone.dataset.extThumb) {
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
        if (child.dataset && child.dataset.shelf) {
          groupClone.dataset.shelf = child.dataset.shelf;
        }
        if (child.dataset && child.dataset.extSource) {
          groupClone.dataset.extSource = child.dataset.extSource;
        }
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

    if (!isBookMode() || isBookModeSubunitContext(curBook)) {
      const curGroupSpread = getExplicitCurrentGroupSpread(curBook);
      if (curGroupSpread.length > 0) {
        state.groupModeKind = 'spread';
        state.groupSpreadPageIdxs = curGroupSpread
          .map((p) => bookPages.indexOf(p))
          .filter((i) => i >= 0);
        state.groupItemIdx = groupItems.indexOf(curGroupSpread[0]);
      } else {
        const curGroupItem = getExplicitBookSubunit(curBook) || (!isBookMode() ? getCurrentGroupItem(curBook) : null);
        if (curGroupItem) {
          state.groupModeKind = isGroupedSignature(curGroupItem) ? 'group' : 'item';
          state.groupItemIdx = groupItems.indexOf(curGroupItem);
        }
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
          scrollSpreadPagesIntoViewInstant(resolved);
        } else if (groupItems.length > 0) {
          const fallbackIdx = Math.max(0, Math.min(cs.groupItemIdx >= 0 ? cs.groupItemIdx : 0, groupItems.length - 1));
          setCurrentGroupItem(groupItems[fallbackIdx]);
          scrollElementCenteredVerticalInstant(groupItems[fallbackIdx]);
        }
      } else if (cs.groupModeKind && cs.groupItemIdx >= 0 && groupItems.length > 0) {
        const idx = Math.max(0, Math.min(cs.groupItemIdx, groupItems.length - 1));
        const item = groupItems[idx];
        if (item) {
          setCurrentGroupItem(item);
          scrollElementCenteredVerticalInstant(item);
        }
      } else {
        clearBookSubunitPreselect(targetBook);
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
      pendingCut: capturePendingCutState(),
      currentState: captureCurrentState(),
    };
  }

  function replaceCurrentSnapshot({
    save = true,
    immediateSave = false,
    syncCloud = false,
    immediateCloud = false,
  } = {}) {
    if (history.length > 0 && historyIndex >= 0 && historyIndex < history.length) {
      history[historyIndex] = makeSnapshot();
    }
    if (save) {
      if (immediateSave) saveToDB().catch(() => {});
      else scheduleSaveToDB();
    }
    if (syncCloud) {
      scheduleCloudSync(immediateCloud);
    }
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
    ensureValidViewMode();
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
    if (typeof trackPublishedAndStagedBookEdits === 'function') {
      trackPublishedAndStagedBookEdits();
    }
    scheduleSaveToDB();
    scheduleZoomCheck(120);
  }

  function applySnapshot(snap, runCleanupOnBooks = false) {
    if (typeof getIsApplyingCloudState === 'function' && getIsApplyingCloudState()) {
      const activeBook = archiveReaderBookEl || getCurrentBook();
      const activePage = activeBook ? getCurrentPage(activeBook) : null;
      const pages = activeBook ? getBookPages(activeBook) : [];
      const pageIndex = activePage ? pages.indexOf(activePage) : -1;
      cloudSyncPreservedView = {
        shelfMode: getCurrentShelfMode(),
        archivesMode: isArchivesMode(),
        archiveReaderOpen: isArchiveReaderOpen(),
        location: getCurrentLocation(),
        viewMode,
        bookKey: getBookStableKey(activeBook) || pendingTargetBookKey || '',
        pageIndex,
        scrollX: Math.round(booksContainer.scrollLeft || 0),
        scrollY: Math.round(window.scrollY || 0),
      };
    }
    booksContainer.replaceChildren(parseHtmlForLiveDom(snap.html || ''));
    stripTransientClasses(booksContainer);
    const inputMigrated = migrateLegacyInputDivs(booksContainer);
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
        el.textContent = getUserClassDisplayName(el, full);
      }
    });
    ensureMarginClass();
    ensureThresholdClass();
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
      trashContainer.replaceChildren(...trashedImgs);
      observeTrayImages(trashContainer);
      if (document.body.classList.contains('trash-open')) {
        requestAnimationFrame(() => hydrateVisibleTrayImages(trashContainer));
      }
    } else if (runCleanupOnBooks) {
      trashContainer.replaceChildren();
    }

    const migrated = migrateLegacyBooksStructure();
    const spreadImgMigrated = migrateLegacySpreadImages(booksContainer);
    const spreadUnwrapped = migrateLegacySpreadsToPages(booksContainer);
    if (runCleanupOnBooks || migrated || spreadImgMigrated || spreadUnwrapped) {
      ensureAllBooksValid();
    }
    getBooks().forEach((b) => {
      migrateLegacyBookUrl(b);
      if (
        b.dataset.publishSlug &&
        !b.classList.contains('published') &&
        !b.classList.contains('private') &&
        !b.dataset.timedRelease
      ) {
        b.classList.add('published');
      }
      getSignatures(b).forEach((s) => {
        migrateLegacyBookUrl(s);
        migrateLegacyPageNumbers(s);
      });
    });
    syncTimedBookShelves({ persist: false });
    booksContainer.querySelectorAll('.page img').forEach((img) => {
      img.draggable = false;
    });
    const classesMigrated = migrateLegacyClassesAndPageNumbers();
    syncStorageFromBooks();
    if (
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter')
    ) {
      requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
    }

    clearPendingCutState();
    document.querySelectorAll('.cut-pending').forEach((el) => el.classList.remove('cut-pending'));
    currentClipboardId = snap.clipboardId || null;
    restorePendingCutState(snap.pendingCut);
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
          if (el.classList.contains('book')) return isBookVisibleInCurrentView(el);
          if (isGroupedSignature(el) || (el.classList.contains('page') && !el.classList.contains('ghost'))) {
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
      if (isElementsMode()) {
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
    return migrated || spreadImgMigrated || spreadUnwrapped || inputMigrated || classesMigrated;
  }

  function restoreHistory(index) {
    if (index < 0 || index >= history.length) return;
    historyIndex = index;
    applySnapshot(history[historyIndex]);
    ensureValidViewMode();
    ensureCurrentElement();
    syncHistoryButtonsUI();
    syncSelectionActionsUI();
    if (typeof snapshotBookSyncedSignatures === 'function') {
      snapshotBookSyncedSignatures();
    }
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
    if ((isGroupMode() || isBookMode()) && (isGroupedSignature(el) || isUngroupedPage(el))) {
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
    if (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR))) {
      return {
        key: `book:${bookIdx}:subpage`,
        chain: getBookSubpageItems(parentBook),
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
        if (prev.classList && prev.classList.contains('page')) {
          prev.classList.remove('currentpage', 'currentspread', 'preselected');
          if (preselectedEl === prev) preselectedEl = null;
          preselectedEls = preselectedEls.filter((el) => el !== prev);
        }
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
    if (nextEls.length === 0) selectionLockedForMulti = false;
    hasScrolledSinceSelection = false;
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
      if (el.matches && el.matches(INPUT_SELECTOR)) {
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
        if (isBookMode()) {
          clearBookSubunitPreselect(selectedEl);
        }
      } else if (
        isBookMode() &&
        (isGroupedSignature(selectedEl) ||
          (selectedEl.classList.contains('page') && !selectedEl.classList.contains('ghost')))
      ) {
        const ownerBook = selectedEl.closest('.book');
        if (ownerBook && ownerBook !== getCurrentBook()) {
          setCurrentBook(ownerBook);
        }
        setCurrentGroupItem(selectedEl);
      } else if (selectedEl.classList.contains('signature') && !selectedEl.classList.contains('newsignature')) {
        setCurrentSignature(selectedEl);
      } else if (selectedEl.classList.contains('page') && !selectedEl.classList.contains('ghost')) {
        const ownerBook = selectedEl.closest('.book');
        const spreadPages = isSpreadMode() ? getSpreadPagesForPage(selectedEl) : [];
        const hasExplicitPage = Boolean(ownerBook && getExplicitCurrentPage(ownerBook));
        const hasExplicitSpread = Boolean(
          ownerBook && ownerBook.querySelector('.page.currentspread:not(.ghost)')
        );
        const isWholeSpreadSelected =
          isSpreadMode() &&
          spreadPages.length > 0 &&
          spreadPages.every((sp) => nextSet.has(sp)) &&
          !hasExplicitPage &&
          (spreadPages.length >= 2 || hasExplicitSpread);
        if (isWholeSpreadSelected) {
          setCurrentPage(null);
          setCurrentSpread(spreadPages, true);
        } else {
          setCurrentSpread([]);
          setCurrentPage(selectedEl);
        }
      } else if (
        booksContainer.contains(selectedEl) &&
        (selectedEl.tagName === 'IMG' || (selectedEl.matches && selectedEl.matches(INPUT_SELECTOR)))
      ) {
        setCurrentSubpage(selectedEl);
      } else if (
        storageContainer.contains(selectedEl) ||
        storageClassView.contains(selectedEl) ||
        trashContainer.contains(selectedEl)
      ) {
        setOverlayCursor(selectedEl);
      } else {
        const ownerSig = resolveOwnerSignature(selectedEl);
        if (ownerSig && !ownerSig.classList.contains('newsignature')) {
          setCurrentSignature(ownerSig);
        }
      }
    } else {
      ensureCurrentElement();
    }

    syncClassSelectionUI();
    syncSpreadToggleUI();
    syncPageNumbersToggleUI();
    syncSelectionActionsUI();
  }

  function clearSelectionKeepCursor() {
    if (selectedEls.length === 0) {
      selectionLockedForMulti = false;
      return;
    }
    resetClassClickCycle();
    lastToggleSpreadPages = null;
    for (const prev of selectedEls) {
      prev.classList.remove('selected');
      if (
        prev.matches &&
        (prev.matches(INPUT_SELECTOR) || prev.matches(CLASS_ITEM_SELECTOR)) &&
        prev !== writableEl
      ) {
        prev.contentEditable = 'false';
      }
    }
    selectedEls = [];
    selectionLockedForMulti = false;
    hasScrolledSinceSelection = false;
    selectionAnchor = null;
    selectionFocus = null;
    selectedEl = null;
    selectedHalf = 'after';
    selectedInsertBefore = null;
    syncClassSelectionUI();
    syncSpreadToggleUI();
    syncPageNumbersToggleUI();
    syncSelectionActionsUI();
  }

  function setSelected(el, half = 'after', insertBefore = null) {
    selectionLockedForMulti = false;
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

  function resolveSharedSelectionDomain(existingEls, target) {
    const targetDomain = getSelectionDomain(target);
    if (!targetDomain || targetDomain.key === 'singleton') return null;
    if (!existingEls || existingEls.length === 0) return targetDomain;
    const firstDomain = getSelectionDomain(existingEls[0]);
    if (firstDomain && firstDomain.key === targetDomain.key) return targetDomain;
    if (
      isBookMode() &&
      target.classList.contains('page') &&
      !target.classList.contains('ghost') &&
      existingEls.every((el) => el && el.classList && el.classList.contains('page') && !el.classList.contains('ghost'))
    ) {
      const targetBook = target.closest && target.closest('.book');
      const existingBook = existingEls[0].closest && existingEls[0].closest('.book');
      if (targetBook && targetBook === existingBook && booksContainer.contains(targetBook)) {
        const bookIdx = getBooks().indexOf(targetBook);
        return { key: `book:${bookIdx}:page`, chain: getBookPages(targetBook) };
      }
    }
    return null;
  }

  function selectRangeTo(target, half = 'after', insertBefore = null, additive = false) {
    if (!target || !isManagedElement(target)) {
      setSelected(null);
      return;
    }
    const anchor =
      selectionAnchor && isManagedElement(selectionAnchor) ? selectionAnchor : selectedEl;
    const existingValid = getSelectedElementsInDomOrder(selectedEls);
    const sharedDomain = anchor
      ? resolveSharedSelectionDomain(existingValid.length > 0 ? existingValid : [anchor], target)
      : null;

    if (!anchor || !sharedDomain || sharedDomain.key === 'singleton') {
      setSelected(target, half, insertBefore);
      return;
    }

    const aIdx = sharedDomain.chain.indexOf(anchor);
    const tIdx = sharedDomain.chain.indexOf(target);
    if (aIdx === -1 || tIdx === -1) {
      setSelected(target, half, insertBefore);
      return;
    }

    const rangeSlice = sharedDomain.chain.slice(Math.min(aIdx, tIdx), Math.max(aIdx, tIdx) + 1);
    let nextEls = rangeSlice;
    if (additive && selectedEls.length > 0) {
      const rangeSet = new Set(rangeSlice);
      const existingSet = new Set(selectedEls);
      nextEls = sharedDomain.chain.filter((el) => rangeSet.has(el) || existingSet.has(el));
    }

    applySelectedState(nextEls, anchor, target, half, insertBefore);
    if (nextEls.length > 0) selectionLockedForMulti = true;
  }

  function toggleSelectedItem(target, half = 'after', insertBefore = null) {
    if (!target || !isManagedElement(target)) {
      setSelected(null);
      return;
    }
    const existingValid = getSelectedElementsInDomOrder(selectedEls);
    const sharedDomain = resolveSharedSelectionDomain(existingValid, target);
    if (!sharedDomain || sharedDomain.key === 'singleton') {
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
      selectionLockedForMulti = true;
      return;
    }

    const existingSet = new Set(existingValid);
    const merged = sharedDomain.chain.filter((el) => el === target || existingSet.has(el));
    applySelectedState(merged, target, target, half, insertBefore);
    if (merged.length > 0) selectionLockedForMulti = true;
  }

  let overlayCursorEl = null;

  function setOverlayCursor(el) {
    if (overlayCursorEl && overlayCursorEl !== el && overlayCursorEl.classList) {
      overlayCursorEl.classList.remove('currentoverlay');
    }
    overlayCursorEl = el && el.isConnected ? el : null;
    if (overlayCursorEl && overlayCursorEl.classList) {
      overlayCursorEl.classList.add('currentoverlay');
    }
  }

  function getExplicitBookSubunit(bookEl = null) {
    const curBook = bookEl || getCurrentBook();
    if (!curBook) return null;
    const curPage = curBook.querySelector('.page.currentpage:not(.ghost)');
    if (curPage) return curPage;
    const curSpreadPage = curBook.querySelector('.page.currentspread:not(.ghost)');
    if (curSpreadPage) return curSpreadPage;
    const curSig = curBook.querySelector('.signature.currentsignature:not(.newsignature):not(.ungrouped)');
    if (curSig) return curSig;
    const curPendingSig = curBook.querySelector('.signature.currentsignature.pending-new-sig');
    if (curPendingSig) return curPendingSig;
    return null;
  }

  function isBookModeSubunitContext(bookEl = null) {
    if (!isBookMode()) return false;
    const curBook = bookEl || getCurrentBook();
    if (!curBook) return false;
    if (
      selectedEls.some(
        (el) =>
          el &&
          el !== curBook &&
          curBook.contains(el) &&
          (isGroupedSignature(el) || (el.classList.contains('page') && !el.classList.contains('ghost')))
      )
    ) {
      return true;
    }
    return Boolean(getExplicitBookSubunit(curBook));
  }

  function clearBookSubunitPreselect(bookEl = null) {
    const curBook = bookEl || getCurrentBook();
    if (!curBook) return;
    let cleared = false;
    curBook
      .querySelectorAll('.signature.currentsignature, .page.currentpage, .page.currentspread')
      .forEach((el) => {
        el.classList.remove('currentsignature', 'currentpage', 'currentspread');
        cleared = true;
      });
    if (cleared) syncClassSelectionUI();
  }

  function isGroupModePageContext(bookEl = null) {
    if (!isBookMode()) return false;
    const curBook = bookEl || getCurrentBook();
    if (!curBook) return false;
    if (
      selectedEls.some(
        (el) =>
          el &&
          el.classList &&
          el.classList.contains('page') &&
          !el.classList.contains('ghost') &&
          !isUngroupedPage(el) &&
          curBook.contains(el)
      )
    ) {
      return true;
    }
    if (
      curBook.querySelector(
        '.signature:not(.newsignature):not(.ungrouped) > .page.currentpage:not(.ghost)'
      )
    ) {
      return true;
    }
    if (
      curBook.querySelector(
        '.signature:not(.newsignature):not(.ungrouped) > .page.currentspread:not(.ghost)'
      )
    ) {
      return true;
    }
    return false;
  }

  function isSpreadModePageContext(bookEl = null) {
    if (!isSpreadMode()) return false;
    const curBook = bookEl || getCurrentBook();
    if (!curBook) return false;
    if (getExplicitCurrentPage(curBook) && !curBook.querySelector('.page.currentspread:not(.ghost)')) {
      return true;
    }
    if (
      selectedEls.length === 1 &&
      selectedEls[0] &&
      selectedEls[0].classList &&
      selectedEls[0].classList.contains('page') &&
      !selectedEls[0].classList.contains('ghost') &&
      curBook.contains(selectedEls[0])
    ) {
      const sp = getSpreadPagesForPage(selectedEls[0]);
      if (sp.length > 1) return true;
    }
    return false;
  }

  function resetToViewLevelPreselect() {
    if (isOverlayOpen()) return false;
    const curBook = getCurrentBook();
    if (!curBook) {
      ensureCurrentElement();
      return false;
    }
    if (isBookMode()) {
      const curGroupedPage = curBook.querySelector(
        '.signature:not(.newsignature):not(.ungrouped) > .page:is(.currentpage, .currentspread):not(.ghost)'
      );
      if (curGroupedPage) {
        const ownerSig = curGroupedPage.closest('.signature:not(.newsignature):not(.ungrouped)');
        setCurrentPage(null);
        setCurrentSpread([]);
        if (ownerSig) setCurrentSignature(ownerSig);
        ensureCurrentElement();
        return true;
      }
      const hadSub = isBookModeSubunitContext(curBook);
      clearBookSubunitPreselect(curBook);
      ensureCurrentElement();
      return hadSub;
    }
    if (isSpreadMode()) {
      const curSub = getExplicitCurrentSubpage(curBook);
      const curPage =
        (curSub && curSub.closest && curSub.closest('.page:not(.ghost)')) ||
        getExplicitCurrentPage(curBook);
      const hasSpreadPreselect = Boolean(curBook.querySelector('.page.currentspread:not(.ghost)'));
      if (curSub || (curPage && !hasSpreadPreselect)) {
        const sp = curPage ? getSpreadPagesForPage(curPage) : [];
        setCurrentSubpage(null);
        setCurrentPage(null);
        if (sp.length > 0) {
          setCurrentSpread(sp, true);
        }
        ensureCurrentElement();
        // Single-page spread (has ghost page): treat as already at spread level for Esc
        if (!curSub && sp.length <= 1) {
          return false;
        }
        return true;
      }
      ensureCurrentElement();
      return false;
    }
    if (isPageMode()) {
      const curSub = getExplicitCurrentSubpage(curBook);
      if (curSub) {
        const ownerPage =
          (curSub.closest && curSub.closest('.page:not(.ghost)')) || getCurrentPage(curBook);
        setCurrentSubpage(null);
        if (ownerPage) {
          setCurrentPage(ownerPage);
          setCurrentSpread([]);
        }
        ensureCurrentElement();
        return true;
      }
      ensureCurrentElement();
      return false;
    }
    ensureCurrentElement();
    return false;
  }

  function extendSelectionRangeOnChain(chain, anchorEl, prevFocusEl, nextEl, preserveOutside = true) {
    if (!Array.isArray(chain) || chain.length === 0 || !nextEl) return;
    const aIdx = chain.indexOf(anchorEl);
    const nIdx = chain.indexOf(nextEl);
    if (aIdx === -1 || nIdx === -1) {
      setSelected(nextEl, 'after', null);
      return;
    }
    const newRange = chain.slice(Math.min(aIdx, nIdx), Math.max(aIdx, nIdx) + 1);
    const newRangeSet = new Set(newRange);
    let nextEls = newRange;
    if (preserveOutside && selectedEls.length > 0) {
      const compatibleExisting = selectedEls.filter((el) => chain.includes(el));
      if (compatibleExisting.length > 0) {
        const fIdx = prevFocusEl ? chain.indexOf(prevFocusEl) : -1;
        const prevRangeSet =
          fIdx !== -1
            ? new Set(chain.slice(Math.min(aIdx, fIdx), Math.max(aIdx, fIdx) + 1))
            : new Set();
        const existingSet = new Set(compatibleExisting);
        nextEls = chain.filter(
          (el) => newRangeSet.has(el) || (existingSet.has(el) && !prevRangeSet.has(el))
        );
      }
    }
    applySelectedState(nextEls, anchorEl, nextEl, 'after', null);
    if (nextEls.length > 0) selectionLockedForMulti = true;
  }

  function toggleSelectElements(targets, restoreCursor = null) {
    const validTargets = (targets || []).filter((el) => el && isManagedElement(el));
    if (validTargets.length === 0) return false;

    const existingValid = getSelectedElementsInDomOrder(selectedEls);
    const allAlreadySelected = validTargets.every((t) => existingValid.includes(t));

    if (allAlreadySelected) {
      const targetSet = new Set(validTargets);
      const remaining = existingValid.filter((el) => !targetSet.has(el));
      if (remaining.length === 0) {
        setSelected(null);
      } else {
        const nextAnchor = remaining.includes(selectionAnchor)
          ? selectionAnchor
          : remaining[remaining.length - 1];
        const nextFocus = remaining.includes(selectionFocus)
          ? selectionFocus
          : remaining[remaining.length - 1];
        applySelectedState(remaining, nextAnchor, nextFocus, 'after', null);
        selectionLockedForMulti = true;
      }
      if (typeof restoreCursor === 'function') restoreCursor();
      return true;
    }

    let merged = null;
    if (existingValid.length > 0) {
      const sharedDomain = resolveSharedSelectionDomain(existingValid, validTargets[0]);
      if (
        sharedDomain &&
        sharedDomain.key !== 'singleton' &&
        validTargets.every((t) => sharedDomain.chain.includes(t))
      ) {
        const mergedSet = new Set([...existingValid, ...validTargets]);
        merged = sharedDomain.chain.filter((el) => mergedSet.has(el));
      }
    }

    const lastTarget = validTargets[validTargets.length - 1];
    if (merged && merged.length > 0) {
      applySelectedState(merged, lastTarget, lastTarget, 'after', null);
    } else if (validTargets.length === 1) {
      setSelected(validTargets[0], 'after', null);
    } else {
      setSelectedMany(validTargets, validTargets[0], lastTarget);
    }
    selectionLockedForMulti = true;
    return true;
  }

  function toggleSelectCurrentItem() {
    if (isSharePreview || isTextInsertionMode()) return false;

    if (isOverlayOpen()) {
      if (document.body.classList.contains('system-open')) {
        return false;
      }
      const items = getOverlayGridItems();
      if (items.length === 0) return false;
      const curOverlay =
        (overlayCursorEl && items.includes(overlayCursorEl) ? overlayCursorEl : null) ||
        (selectionFocus && items.includes(selectionFocus) ? selectionFocus : null) ||
        (selectedEl && items.includes(selectedEl) ? selectedEl : null) ||
        getCurrentSelectionCandidate();
      if (curOverlay && items.includes(curOverlay)) {
        setOverlayCursor(curOverlay);
        return toggleSelectElements([curOverlay], () => setOverlayCursor(curOverlay));
      }
      return false;
    }

    ensureCurrentElement();

    // Ctrl selects/toggles at the sublevel if currently in sublevel context (j/k or clicked sublevel),
    // otherwise at the current view level (book / group / spread / page).
    if (isBookMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return false;
      const explicitPage = curBook.querySelector(
        '.signature:not(.newsignature) > .page.currentpage:not(.ghost)'
      );
      if (explicitPage) {
        return toggleSelectElements([explicitPage], () => setCurrentGroupItem(explicitPage));
      }
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      if (curSpread.length > 0) {
        return toggleSelectElements(curSpread, () => {
          setCurrentPage(null);
          setCurrentSpread(curSpread, true);
        });
      }
      const sub = getExplicitBookSubunit(curBook);
      if (sub) {
        return toggleSelectElements([sub], () => setCurrentGroupItem(sub));
      }
      return toggleSelectElements([curBook], () => {
        setCurrentBook(curBook);
        clearBookSubunitPreselect(curBook);
      });
    }

    if (isSpreadMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return false;
      const explicitPage = getExplicitCurrentPage(curBook);
      if (explicitPage && !curBook.querySelector('.page.currentspread:not(.ghost)')) {
        return toggleSelectElements([explicitPage], () => {
          setCurrentPage(explicitPage);
          setCurrentSpread([]);
          setCurrentSubpage(null);
        });
      }
      const curSpread = getCurrentSpread(curBook);
      if (curSpread.length > 0) {
        return toggleSelectElements(curSpread, () => {
          setCurrentPage(null);
          setCurrentSpread(curSpread, true);
          setCurrentSubpage(null);
        });
      }
      return false;
    }

    if (isPageMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return false;
      const curSub = getExplicitCurrentSubpage(curBook);
      if (curSub) {
        return toggleSelectElements([curSub], () => setCurrentSubpage(curSub));
      }
      const curPage = getExplicitCurrentPage(curBook) || getCurrentPage(curBook);
      if (curPage) {
        return toggleSelectElements([curPage], () => {
          setCurrentPage(curPage);
          setCurrentSpread([]);
          setCurrentSubpage(null);
        });
      }
      return false;
    }

    return false;
  }

  function getPageSubpageItems(pageEl) {
    if (!pageEl || pageEl.classList.contains('ghost')) return [];
    return Array.from(pageEl.children).filter(
      (c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))
    );
  }

  function selectAllAtFocusLevel() {
    if (isSharePreview || isTextInsertionMode()) return false;

    const existingValid = getSelectedElementsInDomOrder(selectedEls);

    if (
      !isOverlayOpen() &&
      existingValid.length > 0 &&
      existingValid.every((el) => el.classList.contains('userclass') && classesContainer.contains(el))
    ) {
      const classes = getVisibleUserClassElements();
      if (classes.length === 0) return false;
      setSelectedMany(classes, classes[0], classes[classes.length - 1]);
      selectionLockedForMulti = true;
      return true;
    }

    if (isOverlayOpen()) {
      if (document.body.classList.contains('system-open')) {
        return false;
      }
      const items = getOverlayGridItems();
      if (items.length === 0) return false;
      setSelectedMany(items, items[0], items[items.length - 1]);
      return true;
    }

    ensureCurrentElement();

    if (isBookMode()) {
      const curBook = getCurrentBook();
      const selSub = existingValid.find(
        (el) =>
          booksContainer.contains(el) &&
          !el.classList.contains('book') &&
          (isGroupedSignature(el) || (el.classList.contains('page') && !el.classList.contains('ghost')))
      );
      const focusBook = (selSub && selSub.closest('.book')) || curBook;
      if (focusBook) {
        const selGroupedPage = existingValid.find(
          (el) =>
            focusBook.contains(el) &&
            el.classList.contains('page') &&
            !el.classList.contains('ghost') &&
            !isUngroupedPage(el)
        );
        const curGroupedPage = focusBook.querySelector(
          '.signature:not(.newsignature):not(.ungrouped) > .page:is(.currentpage, .currentspread):not(.ghost)'
        );
        const innerPage = selGroupedPage || (existingValid.length === 0 ? curGroupedPage : null);
        if (innerPage) {
          const ownerSig = innerPage.closest('.signature:not(.newsignature):not(.ungrouped)');
          if (ownerSig) {
            const sigPages = getRealPages(ownerSig);
            if (sigPages.length > 0) {
              setCurrentBook(focusBook);
              setSelectedMany(sigPages, sigPages[0], sigPages[sigPages.length - 1]);
              return true;
            }
          }
        }
        if (selSub || isBookModeSubunitContext(focusBook)) {
          const subunits = getGroupViewItems(focusBook).filter(
            (el) => !el.classList.contains('pending-new-sig')
          );
          if (subunits.length > 0) {
            setCurrentBook(focusBook);
            setSelectedMany(subunits, subunits[0], subunits[subunits.length - 1]);
            return true;
          }
        }
      }
      const books = getVisibleBooks();
      if (books.length === 0) return false;
      setSelectedMany(books, books[0], books[books.length - 1]);
      return true;
    }

    const curBook = getCurrentBook();
    if (!curBook) return false;

    if (isSpreadMode()) {
      const selSub = existingValid.find(
        (el) =>
          curBook.contains(el) &&
          (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR)))
      );
      const curSub = existingValid.length === 0 ? getExplicitCurrentSubpage(curBook) : null;
      const focusSub = selSub || curSub;
      if (focusSub) {
        const ownerPage = focusSub.closest && focusSub.closest('.page:not(.ghost)');
        const subItems = getPageSubpageItems(ownerPage);
        if (subItems.length > 0) {
          setSelectedMany(subItems, subItems[0], subItems[subItems.length - 1]);
          return true;
        }
      }

      if (isSpreadModePageContext(curBook)) {
        const focusPage =
          (existingValid.length === 1 && existingValid[0].classList.contains('page')
            ? existingValid[0]
            : null) || getExplicitCurrentPage(curBook);
        const spreadPages = focusPage ? getSpreadPagesForPage(focusPage) : [];
        if (spreadPages.length > 0) {
          setSelectedMany(spreadPages, spreadPages[0], spreadPages[spreadPages.length - 1]);
          setCurrentPage(null);
          setCurrentSpread(spreadPages, true);
          setCurrentSubpage(null);
          return true;
        }
      }

      const allPages = getBookPages(curBook);
      if (allPages.length === 0) return false;
      setSelectedMany(allPages, allPages[0], allPages[allPages.length - 1]);
      return true;
    }

    if (isPageMode()) {
      const selSub = existingValid.find(
        (el) =>
          curBook.contains(el) &&
          (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR)))
      );
      const curSub = existingValid.length === 0 ? getExplicitCurrentSubpage(curBook) : null;
      const focusSub = selSub || curSub;
      if (focusSub) {
        const ownerPage = focusSub.closest && focusSub.closest('.page:not(.ghost)');
        const subItems = getPageSubpageItems(ownerPage);
        if (subItems.length > 0) {
          setSelectedMany(subItems, subItems[0], subItems[subItems.length - 1]);
          return true;
        }
      }

      const allPages = getBookPages(curBook);
      if (allPages.length === 0) return false;
      setSelectedMany(allPages, allPages[0], allPages[allPages.length - 1]);
      return true;
    }

    return false;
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
      if (prevWritable.classList.contains('userclass') && !isUserClassOverrideEditing(prevWritable)) {
        prevWritable.dataset.cssText = readUserClassEditorCss(prevWritable);
      }
      prevWritable.classList.remove('writeable');
      if (
        (prevWritable.matches(INPUT_SELECTOR) || prevWritable.matches(CLASS_ITEM_SELECTOR)) &&
        !(prevWritable.matches(INPUT_SELECTOR) && selectedEls.length === 1 && selectedEls[0] === prevWritable)
      ) {
        prevWritable.contentEditable = 'false';
      }
      if (
        document.activeElement &&
        (document.activeElement === prevWritable || prevWritable.contains(document.activeElement)) &&
        typeof document.activeElement.blur === 'function'
      ) {
        document.activeElement.blur();
      }
    }

    writableEl = el;
    if (
      prevWritable &&
      prevWritable !== el &&
      (prevWritable.classList.contains('userclass') || prevWritable.classList.contains('newclass'))
    ) {
      collapseUserClassEl(prevWritable);
    } else if (prevWritable && prevWritable !== el && prevWritable.classList.contains('marginclass')) {
      collapseMarginClassEl(prevWritable);
    } else if (prevWritable && prevWritable !== el && prevWritable.classList.contains('thresholdclass')) {
      collapseThresholdClassEl(prevWritable);
    }

    if (writableEl) {
      const isEditableMargin = writableEl.classList.contains('marginclass');
      const isEditableThreshold = writableEl.classList.contains('thresholdclass');
      const isEditableClass =
        writableEl.classList.contains('userclass') || writableEl.classList.contains('newclass');
      if (isEditableMargin) {
        expandMarginClassEl(writableEl);
      } else if (isEditableThreshold) {
        expandThresholdClassEl(writableEl);
      } else if (isEditableClass) {
        expandUserClassEl(writableEl);
      }
      writableEl.classList.add('writeable');
      if (writableEl.matches(INPUT_SELECTOR)) {
        writableEl.contentEditable = 'true';
      } else if (isEditableClass || isEditableMargin || isEditableThreshold) {
        writableEl.contentEditable = 'false';
      }
      const ownerSig = resolveOwnerSignature(writableEl);
      if (ownerSig && !ownerSig.classList.contains('newsignature')) {
        setCurrentSignature(ownerSig);
      }
      if (isEditableMargin) {
        const firstInput = writableEl.querySelector('.margin-val-input');
        if (firstInput) {
          firstInput.focus();
          try {
            firstInput.select();
          } catch (_) {}
        }
      } else if (isEditableThreshold) {
        const firstInput = writableEl.querySelector('.threshold-val-input');
        if (firstInput) {
          firstInput.focus();
          try {
            firstInput.select();
          } catch (_) {}
        }
      } else if (isEditableClass) {
        const isNewClass = writableEl.classList.contains('newclass');
        const isThresholdEdit = writableEl.dataset && writableEl.dataset.editMode === 'threshold';
        const firstInput = isThresholdEdit
          ? writableEl.querySelector('.class-threshold-input')
          : isNewClass
            ? writableEl.querySelector('.class-kv-key') || writableEl.querySelector('.class-kv-val')
            : writableEl.querySelector('.class-name-input') ||
              writableEl.querySelector('.class-kv-key') ||
              writableEl.querySelector('.class-kv-val');
        if (firstInput) {
          firstInput.focus();
          if (isThresholdEdit) {
            try {
              firstInput.select();
            } catch (_) {}
          } else {
            const len = firstInput.value.length;
            try {
              firstInput.setSelectionRange(len, len);
            } catch (_) {}
          }
        }
      } else if (caretMode === 'end' || caretMode === 'start') {
        placeCaret(writableEl, caretMode);
      } else {
        writableEl.focus();
      }
    }
    if (
      (prevWritable &&
        (prevWritable.classList.contains('userclass') ||
          prevWritable.classList.contains('marginclass') ||
          prevWritable.classList.contains('thresholdclass'))) ||
      (writableEl &&
        (writableEl.classList.contains('userclass') ||
          writableEl.classList.contains('marginclass') ||
          writableEl.classList.contains('thresholdclass')))
    ) {
      syncClassSelectionUI();
    }
    syncSelectionActionsUI();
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
    pendingDragEls = null;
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

  function getActiveViewOuterPadPx() {
    const cs = getComputedStyle(document.documentElement);
    const rawX = parseFloat(cs.getPropertyValue('--outer-pad-x'));
    const rawY = parseFloat(cs.getPropertyValue('--outer-pad-y'));
    const padX = Number.isFinite(rawX) && rawX >= 0 ? rawX : OUTER_PAD_Y;
    const padY = Number.isFinite(rawY) && rawY >= 0 ? rawY : OUTER_PAD_Y;
    const scale = isPageMode() && typeof getCustomZoomScale === 'function' ? getCustomZoomScale() : 1;
    return { padX: padX * scale, padY: padY * scale };
  }

  function expandRectByPad(r, padX, padY) {
    if (!r) return null;
    return {
      left: r.left - padX,
      right: r.right + padX,
      top: r.top - padY,
      bottom: r.bottom + padY,
      width: r.width + padX * 2,
      height: r.height + padY * 2,
    };
  }

  function getBookModeGroupHitRect(sigEl, outerPadX, outerPadY) {
    const base = getSignatureRect(sigEl);
    if (!base || base.width <= 0 || base.height <= 0) return base;
    if (!isGroupedSignature(sigEl) || sigEl.classList.contains('pending-new-sig')) {
      return base;
    }
    const cs = booksContainer ? getComputedStyle(booksContainer) : null;
    const colW = (cs && parseFloat(cs.getPropertyValue('--book-col-width'))) || base.width || 80;
    const desiredPadX = Math.max(0, colW * 0.5);
    const padX =
      typeof outerPadX === 'number' && outerPadX > 0
        ? Math.min(desiredPadX, Math.max(0, outerPadX - 4))
        : desiredPadX;
    const padY = typeof outerPadY === 'number' && outerPadY >= 0 ? outerPadY : OUTER_PAD_Y;
    return expandRectByPad(base, padX, padY);
  }

  function getActiveViewHitUnits() {
    if (isBookMode()) {
      return getBookModeBooks().map((bookEl) => ({
        outerEls: [bookEl],
        outerRect: bookEl.getBoundingClientRect(),
        innerItems: bookEl.classList.contains('pending-new-book') ? [] : getGroupViewItems(bookEl),
        hasOuterPad: !bookEl.classList.contains('pending-new-book'),
      }));
    }

    const curBook = getCurrentBook();
    if (!curBook) return [];

    if (isSpreadMode() || isPageMode()) {
      return getViewportVisualGroups(curBook).map((pages) => ({
        outerEls: pages,
        outerRect: getVisualSpreadRect(pages),
        innerItems: isSpreadMode() ? pages : null,
        hasOuterPad: true,
      }));
    }

    return [];
  }

  function resolveViewHitAtPoint(x, y, options = {}) {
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
      (topLeftBar.contains(topEl) ||
        locationSwitcher.contains(topEl) ||
        topLevel.contains(topEl) ||
        toolsContainer.contains(topEl) ||
        classesDrawer.contains(topEl) ||
        bottomDock.contains(topEl))
    ) {
      if (!isOverlayOpen()) {
        const classItem = topEl.closest && topEl.closest(CLASS_ITEM_SELECTOR);
        if (classItem && classesContainer.contains(classItem)) {
          return { level: 'ui', els: [classItem], primary: classItem };
        }
      }
      return null;
    }

    if (topEl && storageClassView.contains(topEl)) {
      const resultItem = topEl.closest && topEl.closest('.class-result-item');
      if (resultItem && storageClassView.contains(resultItem)) {
        return { level: 'ui', els: [resultItem], primary: resultItem };
      }
      return null;
    }

    if (topEl && storageContainer.contains(topEl)) {
      const storageGroup = topEl.closest && topEl.closest('.storage-group');
      if (storageGroup && storageGroup.parentElement === storageContainer) {
        return { level: 'ui', els: [storageGroup], primary: storageGroup };
      }
      const storageImg = topEl.closest && topEl.closest('img');
      if (storageImg && storageImg.parentElement === storageContainer) {
        return { level: 'ui', els: [storageImg], primary: storageImg };
      }
      return { level: 'ui', els: [storageContainer], primary: storageContainer };
    }

    if (topEl && trashContainer.contains(topEl)) {
      const trashImg = topEl.closest && topEl.closest('img');
      if (trashImg && trashContainer.contains(trashImg)) {
        return { level: 'ui', els: [trashImg], primary: trashImg };
      }
      return null;
    }

    if (isOverlayOpen()) {
      return null;
    }

    // Unified hit loop across Book, Layout, Spread, and Page views:
    // clicking anywhere inside the outer outline selects the outer-level unit unless it lands on an inner element.
    const { padX, padY } = getActiveViewOuterPadPx();
    for (const unit of getActiveViewHitUnits()) {
      const r = unit.outerRect;
      if (!r || r.width <= 0 || r.height <= 0) continue;
      const hitRect = unit.hasOuterPad ? expandRectByPad(r, padX, padY) : r;
      if (!isPointInRect(x, y, hitRect)) continue;

      if (unit.innerItems) {
        for (const inner of unit.innerItems) {
          const ir = inner.classList.contains('signature')
            ? isBookMode()
              ? getBookModeGroupHitRect(inner, padX, padY)
              : getSignatureRect(inner)
            : inner.getBoundingClientRect();
          if (ir && ir.width > 0 && ir.height > 0 && isPointInRect(x, y, ir)) {
            if (isBookMode() && isGroupedSignature(inner)) {
              const isSigSelected = selectedEls.length === 1 && selectedEls[0] === inner;
              const hasSelectedPageInSig = selectedEls.some(
                (el) => el !== inner && inner.contains(el) && el.classList && el.classList.contains('page')
              );
              const hasAnySelectedGroupedPage = selectedEls.some(
                (el) =>
                  el.classList &&
                  el.classList.contains('page') &&
                  !el.classList.contains('ghost') &&
                  !isUngroupedPage(el) &&
                  booksContainer.contains(el)
              );
              const shouldCheckSigPages =
                (opts.allowCycle && !opts.hasModifier && (isSigSelected || hasSelectedPageInSig)) ||
                (opts.preferSelected && hasSelectedPageInSig) ||
                (opts.hasModifier && hasAnySelectedGroupedPage);
              if (shouldCheckSigPages) {
                for (const p of getRealPages(inner)) {
                  const pr = p.getBoundingClientRect();
                  if (pr && pr.width > 0 && pr.height > 0 && isPointInRect(x, y, pr)) {
                    return { level: 'inner', els: [p], primary: p };
                  }
                }
              }
            }
            if (isSpreadMode() && inner.classList.contains('page') && !inner.classList.contains('ghost')) {
              const isPageSelected = selectedEls.length === 1 && selectedEls[0] === inner;
              const hasSelectedChildInPage = selectedEls.some(
                (el) => el !== inner && inner.contains(el)
              );
              const hasAnySelectedSubpage = selectedEls.some(
                (el) =>
                  (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR))) &&
                  booksContainer.contains(el)
              );
              const shouldCheckChildren =
                (opts.allowCycle && !opts.hasModifier && (isPageSelected || hasSelectedChildInPage)) ||
                (opts.preferSelected && hasSelectedChildInPage) ||
                (opts.hasModifier && hasAnySelectedSubpage);
              if (shouldCheckChildren) {
                const candidates = getBookChildCandidatesAtPoint(inner, x, y);
                if (candidates.length > 0) {
                  const picked = pickChildCandidate(candidates, opts);
                  if (picked) {
                    return { level: 'inner', els: [picked], primary: picked };
                  }
                }
              }
            }
            return { level: 'inner', els: [inner], primary: inner };
          }
        }
      } else if (isPageMode() && unit.outerEls[0] && isPointInRect(x, y, r)) {
        const candidates = getBookChildCandidatesAtPoint(unit.outerEls[0], x, y);
        if (candidates.length > 0) {
          const picked = pickChildCandidate(candidates, opts);
          if (picked) return { level: 'inner', els: [picked], primary: picked };
        }
      }

      return { level: 'outer', els: unit.outerEls, primary: unit.outerEls[0] };
    }

    return null;
  }

  function getTargetAtPoint(x, y, options = {}) {
    const hit = resolveViewHitAtPoint(x, y, options);
    return hit ? hit.primary : null;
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
        if (isPointInRect(x, y, br) && !draggedBooks.includes(bookEl)) {
          return bookEl;
        }
      }
      return null;
    }

    if (draggedSig) {
      if (!isBookMode()) return null;
      const el = getTargetAtPoint(x, y, { hasModifier: false, allowCycle: false });
      const targetSig =
        el && el.classList.contains('signature')
          ? el
          : el && el.closest
            ? el.closest('.signature:not(.newsignature)')
            : null;
      if (
        targetSig &&
        targetSig.classList.contains('signature') &&
        !targetSig.classList.contains('newsignature') &&
        !draggedSigs.includes(targetSig)
      ) {
        return targetSig;
      }
      return null;
    }

    const isExternalDrop = !dragged && movingList.length === 0;
    const isPointOverUiChrome = () => {
      const topEl = document.elementFromPoint(x, y);
      return Boolean(
        topEl &&
          (topLeftBar.contains(topEl) ||
            locationSwitcher.contains(topEl) ||
            topLevel.contains(topEl) ||
            toolsContainer.contains(topEl) ||
            bottomDock.contains(topEl))
      );
    };
    const canDropOnBackground = () =>
      isExternalDrop && !isOverlayOpen() && !isSharePreview && !isPointOverUiChrome();

    const hit = resolveViewHitAtPoint(x, y, {
      hasModifier: false,
      allowCycle: false,
      allowPageFallback: true,
    });
    let el = hit ? hit.primary : null;
    if (hit && hit.els.some((node) => movingSet.has(node))) return null;
    if (el && movingSet.has(el)) return null;

    if (el && trashContainer.contains(el)) return null;

    if (el && (el === storageContainer || storageContainer.contains(el))) {
      if (
        movingList.length === 0 ||
        movingList.every((m) => m.tagName === 'IMG' || m.classList.contains('storage-group'))
      ) {
        return el;
      }
      return null;
    }

    if (dragged && dragged.classList.contains('page')) {
      if (!el) return null;
      const targetPage =
        el.classList.contains('page') && !el.classList.contains('ghost')
          ? el
          : el.closest('.page:not(.ghost)');
      return targetPage && booksContainer.contains(targetPage) && !movingSet.has(targetPage)
        ? targetPage
        : null;
    }

    if (isBookMode()) {
      if (isExternalDrop) {
        if (el) {
          if (el.classList.contains('book')) return el;
          if (el.classList.contains('signature') && !el.classList.contains('newsignature')) {
            return el;
          }
          if (el.classList.contains('page') && !el.classList.contains('ghost')) {
            const parentSig = el.closest('.signature:not(.newsignature)');
            return isGroupedSignature(parentSig) ? parentSig : el;
          }
          const ownerBook = el.closest && el.closest('.book');
          if (ownerBook && booksContainer.contains(ownerBook)) {
            return ownerBook;
          }
        }
        return canDropOnBackground() ? booksContainer : null;
      }
      return null;
    }

    if (!el) {
      return canDropOnBackground() ? booksContainer : null;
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
      isPristineNewSignature(sigEl) ||
      isPristineEmptyPagesContainer(sigEl) ||
      sigEl.classList.contains('pending-new-sig');
    const realPages = isFresh ? [] : getRealPages(sigEl);
    realPages.push(...newPages);
    if (isFresh) sigEl.classList.remove('newsignature', 'pending-new-sig');
    layoutPages(sigEl, realPages);
  }

  function splicePagesReplacingBlankAnchor(realPages, refPage, newPages, insertBefore) {
    const idx = refPage ? realPages.indexOf(refPage) : -1;
    if (idx !== -1 && !insertBefore && isBlankPage(realPages[idx])) {
      let blankRun = 0;
      while (idx + blankRun < realPages.length && isBlankPage(realPages[idx + blankRun])) {
        blankRun++;
      }
      const replaceCount = Math.min(newPages.length, blankRun);
      realPages.splice(idx, replaceCount, ...newPages);
      return;
    }
    const insertAt =
      idx === -1
        ? insertBefore
          ? 0
          : realPages.length
        : insertBefore
          ? idx
          : idx + 1;
    realPages.splice(insertAt, 0, ...newPages);
  }

  function createSignatureInBookWithPages(bookEl, pages) {
    const newSig = createSignature(false);
    layoutPages(newSig, pages);
    const trailing = bookEl.querySelector(':scope > .signature.newsignature');
    if (trailing) trailing.before(newSig);
    else bookEl.appendChild(newSig);
    return newSig;
  }

  function insertPagesIntoBook(bookEl, pages, position = 'after') {
    if (!bookEl || !Array.isArray(pages) || pages.length === 0) return null;
    const realSigs = getRealSignatures(bookEl);
    if (
      realSigs.length === 1 &&
      (isPristineEmptyPagesContainer(realSigs[0]) ||
        realSigs[0].classList.contains('pending-new-sig'))
    ) {
      realSigs[0].classList.remove('newsignature', 'pending-new-sig');
      layoutPages(realSigs[0], pages);
      return realSigs[0];
    }
    if (position === 'before') {
      const firstSig = bookEl.querySelector(':scope > .signature:not(.newsignature)');
      if (firstSig && firstSig.classList.contains('ungrouped')) {
        const existing = getRealPages(firstSig);
        existing.unshift(...pages);
        layoutPages(firstSig, existing);
        return firstSig;
      }
      const ungroupedSig = document.createElement('div');
      ungroupedSig.className = 'signature ungrouped';
      layoutPages(ungroupedSig, pages);
      const anchorSig = firstSig || bookEl.querySelector(':scope > .signature');
      if (anchorSig) anchorSig.before(ungroupedSig);
      else bookEl.appendChild(ungroupedSig);
      return ungroupedSig;
    }
    const lastSig = realSigs[realSigs.length - 1] || null;
    if (lastSig && lastSig.classList.contains('ungrouped')) {
      const existing = getRealPages(lastSig);
      existing.push(...pages);
      layoutPages(lastSig, existing);
      return lastSig;
    }
    const ungroupedSig = document.createElement('div');
    ungroupedSig.className = 'signature ungrouped';
    layoutPages(ungroupedSig, pages);
    const trailing = bookEl.querySelector(':scope > .signature.newsignature');
    if (trailing) trailing.before(ungroupedSig);
    else bookEl.appendChild(ungroupedSig);
    return ungroupedSig;
  }

  function insertNewBookWithPagesAtPreselected(
    pages,
    { position = 'after', preserveEmptySelection = true, onBeforeCommit = null } = {}
  ) {
    if (!Array.isArray(pages) || pages.length === 0) return false;
    const activePending = getActivePendingNewBook();
    const forceFirst = !activePending && isBeforeFirst;
    let createdBook = null;
    recordChange(
      () => {
        createdBook = createBook(false);
        applyActiveShelfClass(createdBook);
        createSignatureInBookWithPages(createdBook, pages);
        discardPendingNewBooks();
        insertBookAtLeft(createdBook);
        if (onBeforeCommit) onBeforeCommit();
      },
      () => {
        if (forceFirst) setBeforeFirst(false);
        if (createdBook && booksContainer.contains(createdBook)) {
          if (preserveEmptySelection) setSelected(null);
          setCurrentBook(createdBook);
          clearBookSubunitPreselect(createdBook);
          if (!preserveEmptySelection && isBookMode()) setSelected(createdBook);
          if (isBookMode()) scrollBookCenteredHorizontalInstant(createdBook);
        }
      }
    );
    return true;
  }

  function insertNewGroupWithPagesAtPreselected(
    curBook,
    pages,
    { position = 'after', preserveEmptySelection = true, onBeforeCommit = null } = {}
  ) {
    if (!curBook || !Array.isArray(pages) || pages.length === 0) return false;
    const forceFirst = isBeforeFirst;
    const effectivePos = forceFirst ? 'before' : position === 'before' ? 'before' : 'after';
    const curSpread = forceFirst ? [] : getExplicitCurrentGroupSpread(curBook);
    const curItem = forceFirst
      ? getGroupViewItems(curBook)[0] || null
      : getCurrentGroupItem(curBook);

    let createdSig = null;
    recordChange(
      () => {
        const realSigs = getRealSignatures(curBook);
        if (!forceFirst && curItem && curItem.classList && curItem.classList.contains('pending-new-sig')) {
          createdSig = curItem;
          appendPagesToSignature(createdSig, pages);
        } else if (realSigs.length === 1 && isPristineEmptyPagesContainer(realSigs[0])) {
          createdSig = realSigs[0];
          appendPagesToSignature(createdSig, pages);
        } else {
          createdSig = document.createElement('div');
          createdSig.className = 'signature';
          layoutPages(createdSig, pages);

          if (forceFirst) {
            const anchorSig = curItem
              ? curItem.classList.contains('signature')
                ? curItem
                : curItem.closest('.signature:not(.newsignature)')
              : getRealSignatures(curBook)[0] || null;
            if (anchorSig && curBook.contains(anchorSig)) {
              anchorSig.before(createdSig);
            } else {
              const trailing = curBook.querySelector(':scope > .signature.newsignature');
              if (trailing) trailing.before(createdSig);
              else curBook.appendChild(createdSig);
            }
          } else if (curSpread.length > 0 || (curItem && isUngroupedPage(curItem))) {
            const spanPages = curSpread.length > 0 ? curSpread : [curItem];
            const ungroupedSig = spanPages[0].closest('.signature.ungrouped');
            if (ungroupedSig && curBook.contains(ungroupedSig)) {
              const realPages = getRealPages(ungroupedSig);
              const firstIdx = realPages.indexOf(spanPages[0]);
              const lastIdx = realPages.indexOf(spanPages[spanPages.length - 1]);
              if (effectivePos === 'before') {
                if (firstIdx <= 0) {
                  ungroupedSig.before(createdSig);
                } else {
                  const beforePages = realPages.slice(0, firstIdx);
                  const afterPages = realPages.slice(firstIdx);
                  layoutPages(ungroupedSig, beforePages);
                  const afterSig = document.createElement('div');
                  afterSig.className = 'signature ungrouped';
                  layoutPages(afterSig, afterPages);
                  ungroupedSig.after(createdSig, afterSig);
                }
              } else if (lastIdx === -1 || lastIdx >= realPages.length - 1) {
                ungroupedSig.after(createdSig);
              } else {
                const beforePages = realPages.slice(0, lastIdx + 1);
                const afterPages = realPages.slice(lastIdx + 1);
                layoutPages(ungroupedSig, beforePages);
                const afterSig = document.createElement('div');
                afterSig.className = 'signature ungrouped';
                layoutPages(afterSig, afterPages);
                ungroupedSig.after(createdSig, afterSig);
              }
            } else {
              const trailing = curBook.querySelector(':scope > .signature.newsignature');
              if (trailing) trailing.before(createdSig);
              else curBook.appendChild(createdSig);
            }
          } else {
            const refSig =
              (curItem &&
                (curItem.classList.contains('signature')
                  ? curItem
                  : curItem.closest('.signature:not(.newsignature)'))) ||
              getCurrentSignature(curBook);
            if (refSig && curBook.contains(refSig)) {
              if (effectivePos === 'before') refSig.before(createdSig);
              else refSig.after(createdSig);
            } else {
              const trailing = curBook.querySelector(':scope > .signature.newsignature');
              if (trailing) trailing.before(createdSig);
              else curBook.appendChild(createdSig);
            }
          }
        }
        if (onBeforeCommit) onBeforeCommit();
      },
      () => {
        if (forceFirst) setBeforeFirst(false);
        if (createdSig && booksContainer.contains(createdSig)) {
          if (preserveEmptySelection) setSelected(null);
          setCurrentGroupItem(createdSig);
          if (!preserveEmptySelection) setSelected(createdSig);
          scrollElementCenteredVerticalInstant(createdSig);
        }
      }
    );
    return true;
  }

  function insertPagesIntoCurrentLevelAtPreselected(
    curBook,
    pages,
    { position = 'after', preserveEmptySelection = true, onBeforeCommit = null } = {}
  ) {
    if (!curBook || !Array.isArray(pages) || pages.length === 0) return false;
    const forceFirst = isBeforeFirst;
    const effectivePos = forceFirst ? 'before' : position === 'before' ? 'before' : 'after';

    const wasSpreadContext =
      isSpreadMode() &&
      !getExplicitCurrentPage(curBook) &&
      Boolean(curBook.querySelector('.page.currentspread:not(.ghost)'));

    let refPage = null;
    if (forceFirst) {
      refPage = getBookPages(curBook)[0] || null;
    } else {
      const curSub = getExplicitCurrentSubpage(curBook);
      if (curSub) {
        refPage = curSub.closest('.page:not(.ghost)');
      }
      if (!refPage) {
        refPage = getExplicitCurrentPage(curBook);
      }
      if (!refPage && isSpreadMode()) {
        const explicitSpread = Array.from(curBook.querySelectorAll('.page.currentspread:not(.ghost)'));
        if (explicitSpread.length > 0) {
          const allBlank = explicitSpread.every((p) => isBlankPage(p));
          refPage =
            effectivePos === 'before' || allBlank
              ? explicitSpread[0]
              : explicitSpread[explicitSpread.length - 1];
        }
      }
      if (!refPage) {
        if (isSpreadMode()) {
          const sp = getCurrentSpread(curBook);
          if (sp.length > 0) {
            const allBlank = sp.every((p) => isBlankPage(p));
            refPage = effectivePos === 'before' || allBlank ? sp[0] : sp[sp.length - 1];
          }
        } else {
          refPage = getCurrentPage(curBook);
        }
      }
    }

    const sigEl =
      (refPage && refPage.closest('.signature')) ||
      getCurrentSignature(curBook) ||
      getRealSignatures(curBook)[0] ||
      null;
    if (!sigEl) return false;

    recordChange(
      () => {
        if (
          isPristineNewSignature(sigEl) ||
          isPristineEmptyPagesContainer(sigEl) ||
          sigEl.classList.contains('pending-new-sig')
        ) {
          appendPagesToSignature(sigEl, pages);
        } else {
          const realPages = getRealPages(sigEl);
          splicePagesReplacingBlankAnchor(realPages, refPage, pages, effectivePos === 'before');
          layoutPages(sigEl, realPages);
        }
        if (onBeforeCommit) onBeforeCommit();
      },
      () => {
        if (forceFirst) setBeforeFirst(false);
        const livePages = pages.filter((p) => booksContainer.contains(p));
        if (livePages.length > 0) {
          if (preserveEmptySelection) {
            setSelected(null);
          } else {
            selectionLockedForMulti = false;
            setSelectedMany(livePages);
          }
          setCurrentSubpage(null);
          if (isSpreadMode() && wasSpreadContext) {
            const newSpread = getSpreadPagesForPage(livePages[0]);
            setCurrentPage(null);
            setCurrentSpread(newSpread, true);
            scrollSpreadPagesIntoViewInstant(newSpread);
          } else {
            setCurrentSpread([]);
            setCurrentPage(livePages[0]);
            scrollSpreadPagesIntoViewInstant(
              isPageMode() ? [livePages[0]] : getSpreadPagesForPage(livePages[0])
            );
          }
        }
      }
    );
    return true;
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

    const hasDeferredUploads = filteredEntries.some(
      (entry) => entry.kind === 'img' && entry.imgId && !entry.r2Url
    );
    const kickDeferredUploads = () => {
      if (hasDeferredUploads) enqueueBackgroundR2Upload();
    };

    const buildPagesFromEntries = () =>
      filteredEntries.map((entry) => {
        const page = createPage();
        page.appendChild(createElementFromEntry(entry));
        return page;
      });

    // If the original drop target was detached (e.g. a discarded pending-new-sig), fall back cleanly
    if (
      target !== booksContainer &&
      target !== storageContainer &&
      !booksContainer.contains(target) &&
      !storageContainer.contains(target)
    ) {
      target = isStorageTarget ? storageContainer : booksContainer;
      beforeNode = null;
    }

    if (target && target.classList && target.classList.contains('pending-new-book')) {
      discardPendingNewBooks();
      target = booksContainer;
      beforeNode = null;
    }

    if (target === booksContainer) {
      const createdPages = buildPagesFromEntries();
      const bgPos = isBeforeFirst ? 'before' : position;
      if (isBookMode()) {
        const curBook = getCurrentBook();
        if (curBook && isBookModeSubunitContext(curBook)) {
          insertNewGroupWithPagesAtPreselected(curBook, createdPages, {
            position: bgPos,
            preserveEmptySelection: true,
          });
        } else {
          insertNewBookWithPagesAtPreselected(createdPages, {
            position: bgPos,
            preserveEmptySelection: true,
          });
        }
      } else {
        insertPagesIntoCurrentLevelAtPreselected(getCurrentBook(), createdPages, {
          position: bgPos,
          preserveEmptySelection: true,
        });
      }
      kickDeferredUploads();
      return;
    }

    if (target.classList.contains('book')) {
      const newPages = buildPagesFromEntries();
      recordChange(
        () => {
          insertPagesIntoBook(target, newPages, position);
        },
        () => {
          if (booksContainer.contains(target)) {
            setSelected(null);
            setCurrentBook(target);
            clearBookSubunitPreselect(target);
          }
        }
      );
      kickDeferredUploads();
      return;
    }

    if (target.classList.contains('signature')) {
      const newPages = buildPagesFromEntries();
      recordChange(
        () => {
          if (position === 'before' && !isPristineNewSignature(target) && !target.classList.contains('pending-new-sig')) {
            const realPages = getRealPages(target);
            realPages.unshift(...newPages);
            layoutPages(target, realPages);
          } else {
            appendPagesToSignature(target, newPages);
          }
        },
        () => {
          if (booksContainer.contains(target)) {
            setSelected(null);
            if (isBookMode()) setCurrentGroupItem(target);
            else setCurrentSignature(target);
          }
        }
      );
      kickDeferredUploads();
      return;
    }

    if (target.classList.contains('page') && isBookMode()) {
      const sigEl = target.closest('.signature');
      if (!sigEl) return;
      const newPages = buildPagesFromEntries();
      recordChange(
        () => {
          const realPages = getRealPages(sigEl);
          const idx = realPages.indexOf(target);
          const insertAt =
            idx === -1 ? realPages.length : position === 'before' ? idx : idx + 1;
          realPages.splice(insertAt, 0, ...newPages);
          layoutPages(sigEl, realPages);
        },
        () => {
          if (newPages.length > 0 && booksContainer.contains(newPages[0])) {
            setSelected(null);
            setCurrentGroupItem(newPages[0]);
            scrollElementCenteredVerticalInstant(newPages[0]);
          }
        }
      );
      kickDeferredUploads();
      return;
    }

    recordChange(() => {
      if (target === storageContainer) {
        for (const entry of filteredEntries) {
          placeContentAtTarget(storageContainer, createElementFromEntry(entry), 'after');
        }
        return;
      }

      if (target.classList.contains('page')) {
        removeBlankPageUI(target);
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
    });
    if (isStorageTarget && document.body.classList.contains('storage-open')) {
      requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
    }
    kickDeferredUploads();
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
          if (isBookMode()) {
            setCurrentGroupItem(movedOrder[0]);
            setSelectedMany(movedOrder.filter((s) => booksContainer.contains(s)));
          } else {
            setCurrentSignature(movedOrder[0]);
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

  let bgR2UploadRunning = false;
  let bgR2UploadRequested = false;

  function enqueueBackgroundR2Upload() {
    if (isSharePreview) return;
    bgR2UploadRequested = true;
    if (bgR2UploadRunning) return;
    bgR2UploadRunning = true;
    (async () => {
      try {
        while (bgR2UploadRequested) {
          bgR2UploadRequested = false;
          const uploaded =
            (await storage.uploadLocalImagesInRoot(booksContainer)) +
            (await storage.uploadLocalImagesInRoot(storageContainer)) +
            (await storage.uploadLocalImagesInRoot(trashContainer));
          if (uploaded > 0) {
            syncStorageFromBooks();
            replaceCurrentSnapshot({ immediateSave: true, syncCloud: true });
            refreshR2Usage();
          }
        }
      } catch (err) {
        console.warn('Background R2 upload failed:', err);
      } finally {
        bgR2UploadRunning = false;
        if (bgR2UploadRequested) {
          enqueueBackgroundR2Upload();
        }
      }
    })();
  }

  async function saveImageFilesLocallyUpfront(files) {
    if (!Array.isArray(files) || files.length === 0) return [];
    // Kick off all arrayBuffer reads immediately before any async storage/network waits
    // so browser DataTransfer File handles cannot expire mid-batch.
    const readResults = await Promise.allSettled(
      files.map(async (file) => {
        const buffer = await file.arrayBuffer();
        if (!buffer || buffer.byteLength === 0) {
          throw new Error('Empty image file');
        }
        const blob = new Blob([buffer], { type: file.type || '' });
        try {
          Object.defineProperty(blob, 'name', { value: file.name || '', configurable: true });
        } catch (_) {}
        return { blob, filename: file.name || '' };
      })
    );

    const savedList = [];
    for (let i = 0; i < readResults.length; i++) {
      const res = readResults[i];
      if (res.status !== 'fulfilled') {
        console.warn(
          'Skipping unreadable image file:',
          files[i] && files[i].name ? files[i].name : `#${i}`,
          res.reason
        );
        continue;
      }
      try {
        const saved = await storage.saveBlob(res.value.blob, { deferUpload: true });
        savedList.push({
          kind: 'img',
          imgId: saved.imgId,
          url: saved.url,
          r2Url: saved.r2Url || null,
          r2Key: saved.r2Key || null,
          filename: saved.filename || res.value.filename || '',
        });
      } catch (err) {
        console.warn('Failed to save dropped image locally:', res.value.filename, err);
      }
    }
    return savedList;
  }

  async function extractDroppedEntries(dt) {
    if (!dt) return [];
    const extGalleryEntries = extractExternalGalleryImagesFromDataTransfer(dt);
    if (extGalleryEntries.length > 0) return extGalleryEntries;

    // Capture files and fallback URLs synchronously while DataTransfer is still live
    const dirNames = new Set();
    if (dt.items) {
      for (const item of Array.from(dt.items)) {
        if (typeof item.webkitGetAsEntry === 'function') {
          try {
            const entry = item.webkitGetAsEntry();
            if (entry && entry.isDirectory && entry.name) dirNames.add(entry.name);
          } catch (_) {}
        }
      }
    }

    const files = Array.from(dt.files || []).filter((f) => {
      if (!f) return false;
      if (dirNames.has(f.name) && f.size === 0 && !f.type) return false;
      return isImageFile(f) || isTextFile(f);
    });
    const fallbackUrls = files.length === 0 ? extractImageUrlsFromDataTransfer(dt) : [];

    if (files.length > 0) {
      // Read all files upfront in parallel so DataTransfer handles never expire mid-loop
      const readResults = await Promise.allSettled(
        files.map(async (file) => {
          if (isImageFile(file)) {
            const buffer = await file.arrayBuffer();
            if (!buffer || buffer.byteLength === 0) {
              throw new Error('Empty image file');
            }
            const blob = new Blob([buffer], { type: file.type || '' });
            try {
              Object.defineProperty(blob, 'name', { value: file.name || '', configurable: true });
            } catch (_) {}
            return { kind: 'img', blob, filename: file.name || '' };
          }
          return { kind: 'text', text: await readFileAsText(file), filename: file.name || '' };
        })
      );

      const entries = [];
      for (let i = 0; i < readResults.length; i++) {
        const res = readResults[i];
        if (res.status !== 'fulfilled') {
          console.warn(
            'Skipping unreadable dropped file:',
            files[i] && files[i].name ? files[i].name : `#${i}`,
            res.reason
          );
          continue;
        }
        const item = res.value;
        if (item.kind === 'img') {
          try {
            const saved = await storage.saveBlob(item.blob, { deferUpload: true });
            entries.push({
              kind: 'img',
              imgId: saved.imgId,
              url: saved.url,
              r2Url: saved.r2Url || null,
              r2Key: saved.r2Key || null,
              filename: saved.filename || item.filename || '',
            });
          } catch (err) {
            console.warn('Failed to store dropped image locally:', item.filename, err);
          }
        } else {
          entries.push({ kind: 'text', text: item.text });
        }
      }
      return entries;
    }

    return fallbackUrls.map((src) => ({
      kind: 'img',
      src,
      mirrorToR2: false,
    }));
  }

  function extractExternalImagesFromClipboard(dt) {
    if (!dt) return [];
    const extGalleryItems = extractExternalGalleryImagesFromDataTransfer(dt);
    if (extGalleryItems.length > 0) return extGalleryItems;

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
      mirrorToR2: false,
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
      let imgEntries = null;
      let consumedLen = 0;
      if (match) {
        imgEntries = [{ src: match[0], mirrorToR2: false }];
        consumedLen = match[0].length;
      } else {
        const parsedCands = extractImageCandidatesFromText(trimmed);
        if (parsedCands.length > 0 && parsedCands.every((c) => c.explicitImage && c.kind === 'http')) {
          imgEntries = parsedCands.map((c) =>
            c.extThumb || c.extFull
              ? {
                  extThumb: c.extThumb,
                  extFull: c.extFull,
                  extSource: c.extSource || 'kevin',
                  alt: c.alt || '',
                }
              : {
                  src: c.url,
                  alt: c.alt || '',
                  mirrorToR2: false,
                }
          );
          consumedLen = trimmed.length;
        }
      }
      if (!imgEntries || imgEntries.length === 0) continue;

      let nextInput = null;
      recordChange(() => {
        if (candidate.nodeType === Node.TEXT_NODE) {
          const lead = (candidate.nodeValue || '').length - trimmed.length;
          candidate.nodeValue = (candidate.nodeValue || '').slice(lead + consumedLen);
        } else {
          removeLeadingText(candidate, consumedLen);
          if (candidate !== inputEl && !(candidate.textContent || '').trim() && !candidate.querySelector('img')) {
            candidate.remove();
          }
        }

        const imgs = imgEntries.map((entry) => createImgElement(entry));
        nextInput = createInputDiv();
        inputEl.after(...imgs, nextInput);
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
      'cut-pending',
      'newbook',
      'pending-new-book',
      'newsignature',
      'pending-new-sig',
      'published',
      'private',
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
    delete clone.dataset.timedRelease;
    delete clone.dataset.timedExpires;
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
      .querySelectorAll('.book > .url, .book > .publish, .signature > .url, .signature > .publish, .blank-page-ui')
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
      if (target.classList.contains('pending-new-book')) return null;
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
      const extThumb = target.dataset.extThumb || null;
      const extFull = target.dataset.extFull || null;
      const extSource = target.dataset.extSource || null;
      return {
        type: 'img',
        imgId,
        r2Url,
        r2Key,
        extThumb,
        extFull,
        extSource,
        src: imgId ? null : r2Url || extFull || extThumb || target.src,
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

  let ensuringCurrentElement = false;
  function ensureCurrentElement() {
    if (ensuringCurrentElement || isSharePreview) return;
    if (document.body.classList.contains('system-open')) {
      return;
    }
    ensuringCurrentElement = true;
    try {
      const trayKey = getActiveTrayKey();
      if (trayKey) {
        const items = getTrayItems(trayKey);
        if (items.length > 0 && (!overlayCursorEl || !items.includes(overlayCursorEl))) {
          setOverlayCursor(items[0]);
        }
        return;
      }
      if (isOverlayOpen()) return;

      const visibleBooks = getVisibleBooks();
      if (visibleBooks.length === 0) return;

      let curBook = visibleBooks.find((b) => b.classList.contains('currentbook')) || null;
      if (!curBook) {
        curBook = setCurrentBook(visibleBooks[0]);
        if (isBookMode() && curBook) {
          clearBookSubunitPreselect(curBook);
        }
      }
      if (!curBook) return;

      if (isBookMode()) {
        return;
      }

      if (isSpreadMode()) {
        const hasSub = Boolean(getExplicitCurrentSubpage(curBook));
        const hasSpread = Boolean(curBook.querySelector('.page.currentspread:not(.ghost)'));
        const hasPage = Boolean(getExplicitCurrentPage(curBook));
        if (!hasSub && !hasSpread && !hasPage) {
          const pages =
            getCurrentSpreadPagesInView(curBook).length > 0
              ? getCurrentSpreadPagesInView(curBook)
              : getViewportVisualGroups(curBook)[0] || [];
          if (pages.length > 0) {
            setCurrentPage(null);
            setCurrentSpread(pages, true);
            setCurrentSubpage(null);
          }
        }
        return;
      }

      if (isPageMode()) {
        const hasSub = Boolean(getExplicitCurrentSubpage(curBook));
        const hasPage = Boolean(getExplicitCurrentPage(curBook));
        if (!hasSub && !hasPage) {
          const fallbackPage =
            getCurrentSpreadPagesInView(curBook)[0] || getBookPages(curBook)[0] || null;
          if (fallbackPage) {
            setCurrentPage(fallbackPage);
            setCurrentSpread([]);
            setCurrentSubpage(null);
          }
        }
      }
    } finally {
      ensuringCurrentElement = false;
    }
  }

  function getCurrentActionElements() {
    ensureCurrentElement();
    const trayKey = getActiveTrayKey();
    if (trayKey) {
      const items = getTrayItems(trayKey);
      if (overlayCursorEl && items.includes(overlayCursorEl)) return [overlayCursorEl];
      return items[0] ? [items[0]] : [];
    }
    if (isOverlayOpen()) return [];

    if (isBookMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return [];
      const explicitPage = curBook.querySelector(
        '.signature:not(.newsignature) > .page.currentpage:not(.ghost)'
      );
      if (explicitPage) return [explicitPage];
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      if (curSpread.length > 0) return curSpread;
      const sub = getExplicitBookSubunit(curBook);
      if (sub) return [sub];
      return [curBook];
    }

    const curBook = getCurrentBook();
    if (!curBook) return [];

    if (!arePagesInView()) return [];

    if (isSpreadMode()) {
      const curSub = getExplicitCurrentSubpage(curBook);
      if (curSub) return [curSub];
      const curPage = getExplicitCurrentPage(curBook);
      if (curPage) return [curPage];
      const explicitSpread = Array.from(curBook.querySelectorAll('.page.currentspread:not(.ghost)'));
      if (explicitSpread.length > 0) return explicitSpread;
      const curSpread = getCurrentSpread(curBook);
      if (curSpread.length > 0) return curSpread;
      const viewPages = getCurrentEditableSpreadPagesInView();
      return viewPages.length > 0 ? viewPages : [];
    }

    const curSub = getExplicitCurrentSubpage(curBook);
    if (curSub) return [curSub];

    const curPage = getExplicitCurrentPage(curBook) || getCurrentPage(curBook);
    return curPage ? [curPage] : [];
  }

  function getEffectiveActionTargets() {
    const selected = getSelectedElementsInDomOrder();
    if (selected.length > 0) {
      return { targets: selected, fromViewport: false };
    }
    const currentTargets = getCurrentActionElements();
    return currentTargets.length > 0
      ? { targets: currentTargets, fromViewport: true }
      : { targets: [], fromViewport: false };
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
      if (target.classList.contains('pending-new-book')) return false;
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
    if (isArchivesMode() || isArchiveReaderOpen()) return false;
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
      clearSelectionKeepCursor();
      targets.forEach((t) => t.remove());
      moveImgsToTrash(imgsToTrash);
      const nextItem = remaining[Math.min(firstIdx, remaining.length - 1)] || null;
      if (nextItem && storageContainer.contains(nextItem)) {
        setOverlayCursor(nextItem);
      }
      return { removed: true };
    }

    if (targets.every((t) => t.tagName === 'IMG' && trashContainer.contains(t))) {
      const imgs = Array.from(trashContainer.querySelectorAll(':scope > img'));
      const firstIdx = Math.min(...targets.map((t) => imgs.indexOf(t)).filter((i) => i >= 0));
      const remaining = imgs.filter((img) => !targetSet.has(img));
      clearSelectionKeepCursor();
      targets.forEach((t) => t.remove());
      const nextImg = remaining[Math.min(firstIdx, remaining.length - 1)] || null;
      if (nextImg && trashContainer.contains(nextImg)) {
        setOverlayCursor(nextImg);
      }
      return { removed: true };
    }

    if (targets.every((t) => t.classList.contains('userclass') && classesContainer.contains(t))) {
      setSelected(null);
      let anyChanged = false;
      for (const t of targets) {
        const res = removeUserClassEverywhere(t.dataset.className);
        if (res && res.canRemovePill) {
          t.remove();
          anyChanged = true;
        } else if (res && res.removedFromBooks) {
          anyChanged = true;
        }
      }
      syncUserClassStyles();
      return { removed: anyChanged };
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
      const visibleBooks = getVisibleBooks();
      const firstBookIdx = visibleBooks.indexOf(parentBook);
      const allBookPages = getBookPages(parentBook);
      const firstBookPageIdx = Math.min(
        ...targets.map((t) => allBookPages.indexOf(t)).filter((i) => i >= 0)
      );
      const allGroupItems = getGroupViewItems(parentBook);
      const deletedGroupedPage = targets.some((t) => !isUngroupedPage(t));
      const firstGroupIdx = Math.min(
        ...targets
          .map((t) => {
            const directIdx = allGroupItems.indexOf(t);
            if (directIdx >= 0) return directIdx;
            const ownerSig = t.closest && t.closest('.signature:not(.newsignature)');
            return ownerSig ? allGroupItems.indexOf(ownerSig) : -1;
          })
          .filter((i) => i >= 0)
      );
      const removedImgs = targets.flatMap((p) => Array.from(p.querySelectorAll('img')));

      const wasSpreadContext =
        isSpreadMode() &&
        !getExplicitCurrentPage(parentBook) &&
        (getExplicitCurrentSpread(parentBook).length > 0 || targets.length > 1);

      const bySig = new Map();
      for (const page of targets) {
        const sigEl = page.closest('.signature');
        if (!sigEl) continue;
        if (!bySig.has(sigEl)) bySig.set(sigEl, []);
        bySig.get(sigEl).push(page);
      }

      syncBookPageLayout(parentBook);
      clearSelectionKeepCursor();
      const sigsToCheck = Array.from(bySig.keys());
      for (const sigEl of sigsToCheck) {
        const oldRealPages = getRealPages(sigEl);
        const remainingPages = oldRealPages.filter((p) => !targetSet.has(p));
        if (remainingPages.length > 0) {
          const deletedFirstSoloPage =
            oldRealPages.length >= 3 &&
            targetSet.has(oldRealPages[0]) &&
            !hasLeadingSpread(oldRealPages);
          const nextPairIsSpread = hasLeadingSpread(remainingPages);
          if (deletedFirstSoloPage && nextPairIsSpread) {
            sigEl.classList.add('start-spread');
          }
          layoutPages(sigEl, remainingPages);
        } else {
          const otherSigs = getRealSignatures(parentBook).filter(
            (s) => s !== sigEl && !s.classList.contains('pending-new-sig')
          );
          if (otherSigs.length > 0 || (isBookMode() && getBooks().length > 1)) {
            sigEl.remove();
          } else {
            sigEl.classList.remove('start-spread');
            layoutPages(sigEl, [createPage()]);
          }
        }
      }
      normalizeAdjacentUngroupedSignatures(parentBook);
      ensureImgsInStorage(removedImgs);
      if (isBookMode()) {
        removeBookIfEmpty(parentBook);
        if (!booksContainer.contains(parentBook)) {
          return { removed: true, deletedBookIdx: firstBookIdx >= 0 ? firstBookIdx : 0, fromViewport };
        }
        return {
          removed: true,
          deletedGroupBook: parentBook,
          deletedGroupIdx: Number.isFinite(firstGroupIdx) ? firstGroupIdx : 0,
          deletedGroupPageIdx:
            deletedGroupedPage && Number.isFinite(firstBookPageIdx) ? firstBookPageIdx : null,
          fromViewport,
        };
      }
      return {
        removed: true,
        deletedPagesBook: parentBook,
        deletedPageIdx: Number.isFinite(firstBookPageIdx) ? firstBookPageIdx : 0,
        wasSpreadContext,
        fromViewport,
      };
    }

    const firstTarget = targets[0];
    const nextTarget = getPostRemovePageTarget(firstTarget, targetSet);
    const removedBookImgs = targets.filter((t) => t.tagName === 'IMG' && booksContainer.contains(t));
    clearSelectionKeepCursor();
    targets.forEach((t) => t.remove());
    if (removedBookImgs.length) ensureImgsInStorage(removedBookImgs);
    if (nextTarget && booksContainer.contains(nextTarget)) {
      if (nextTarget.classList.contains('page')) {
        setCurrentSpread([]);
        setCurrentPage(nextTarget);
        setCurrentSubpage(null);
      } else {
        setCurrentSubpage(nextTarget);
      }
    }
    return { removed: true };
  }

  function removeCutSourceElements(rawTargets, insertedNodes = []) {
    const insertedList = Array.isArray(insertedNodes)
      ? insertedNodes.filter((n) => n && n.nodeType === 1)
      : [];
    const overlapsInserted = (el) =>
      insertedList.some((ins) => ins === el || (el.contains && el.contains(ins)));
    const targets = (rawTargets || []).filter(
      (el) =>
        el &&
        el.isConnected &&
        el !== storageContainer &&
        !el.classList.contains('newclass') &&
        !overlapsInserted(el)
    );
    if (targets.length === 0) return false;

    const targetSet = new Set(targets);

    if (
      targets.every(
        (t) =>
          t.parentElement === storageContainer &&
          (t.tagName === 'IMG' || t.classList.contains('storage-group'))
      )
    ) {
      targets.forEach((t) => t.remove());
      return true;
    }

    if (targets.every((t) => t.tagName === 'IMG' && trashContainer.contains(t))) {
      targets.forEach((t) => t.remove());
      return true;
    }

    if (targets.every((t) => t.classList.contains('book'))) {
      const bookEls = targets.filter((b) => booksContainer.contains(b));
      if (bookEls.length === 0) return false;
      const removedImgs = bookEls.flatMap((b) => Array.from(b.querySelectorAll('img')));
      bookEls.forEach((b) => b.remove());
      ensureImgsInStorage(removedImgs);
      return true;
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
      const sigTargets = targets.filter((t) => t.classList.contains('signature') && !isPristineNewSignature(t));
      const pageTargets = targets.filter((t) => t.classList.contains('page'));
      const affectedBooks = new Set(
        targets.map((t) => t.closest && t.closest('.book')).filter(Boolean)
      );
      const removedImgs = [
        ...sigTargets.flatMap((s) => Array.from(s.querySelectorAll('img'))),
        ...pageTargets.flatMap((p) => Array.from(p.querySelectorAll('img'))),
      ];
      sigTargets.forEach((s) => s.remove());
      const bySig = new Map();
      for (const p of pageTargets) {
        if (!p.isConnected) continue;
        const s = p.closest('.signature');
        if (!s || !booksContainer.contains(s)) continue;
        if (!bySig.has(s)) bySig.set(s, []);
        bySig.get(s).push(p);
      }
      for (const [s] of bySig.entries()) {
        const rem = getRealPages(s).filter((p) => !targetSet.has(p));
        if (rem.length > 0) layoutPages(s, rem);
        else s.remove();
      }
      ensureImgsInStorage(removedImgs);
      for (const b of affectedBooks) {
        if (!booksContainer.contains(b)) continue;
        normalizeAdjacentUngroupedSignatures(b);
        removeBookIfEmpty(b);
      }
      return true;
    }

    if (targets.every((t) => t.classList.contains('signature') && !t.classList.contains('newsignature'))) {
      const sigEls = targets.filter((s) => s && !isPristineNewSignature(s));
      if (sigEls.length === 0) return false;
      const affectedBooks = new Set(sigEls.map((s) => s.closest('.book')).filter(Boolean));
      const removedImgs = sigEls.flatMap((s) => Array.from(s.querySelectorAll('img')));
      sigEls.forEach((s) => s.remove());
      ensureImgsInStorage(removedImgs);
      for (const b of affectedBooks) {
        if (!booksContainer.contains(b)) continue;
        normalizeAdjacentUngroupedSignatures(b);
        removeBookIfEmpty(b);
      }
      return true;
    }

    if (targets.every((t) => t.classList.contains('page') && !t.classList.contains('ghost'))) {
      const removedImgs = targets.flatMap((p) => Array.from(p.querySelectorAll('img')));
      const bySig = new Map();
      const affectedBooks = new Set();
      for (const page of targets) {
        const sigEl = page.closest('.signature');
        const parentBook = page.closest('.book');
        if (!sigEl || !parentBook) continue;
        affectedBooks.add(parentBook);
        if (!bySig.has(sigEl)) bySig.set(sigEl, []);
        bySig.get(sigEl).push(page);
      }
      for (const b of affectedBooks) syncBookPageLayout(b);
      for (const [sigEl] of bySig.entries()) {
        const parentBook = sigEl.closest('.book');
        if (!parentBook || !booksContainer.contains(sigEl)) continue;
        const oldRealPages = getRealPages(sigEl);
        const remainingPages = oldRealPages.filter((p) => !targetSet.has(p));
        if (remainingPages.length > 0) {
          const deletedFirstSoloPage =
            oldRealPages.length >= 3 &&
            targetSet.has(oldRealPages[0]) &&
            !hasLeadingSpread(oldRealPages);
          const nextPairIsSpread = hasLeadingSpread(remainingPages);
          if (deletedFirstSoloPage && nextPairIsSpread) {
            sigEl.classList.add('start-spread');
          }
          layoutPages(sigEl, remainingPages);
        } else {
          const otherSigs = getRealSignatures(parentBook).filter(
            (s) => s !== sigEl && !s.classList.contains('pending-new-sig')
          );
          if (otherSigs.length > 0 || (isBookMode() && getBooks().length > 1)) {
            sigEl.remove();
          } else {
            sigEl.classList.remove('start-spread');
            layoutPages(sigEl, [createPage()]);
          }
        }
      }
      ensureImgsInStorage(removedImgs);
      for (const b of affectedBooks) {
        if (!booksContainer.contains(b)) continue;
        normalizeAdjacentUngroupedSignatures(b);
        if (isBookMode()) removeBookIfEmpty(b);
      }
      return true;
    }

    const removedBookImgs = targets.filter((t) => t.tagName === 'IMG' && booksContainer.contains(t));
    targets.forEach((t) => t.remove());
    if (removedBookImgs.length) ensureImgsInStorage(removedBookImgs);
    return true;
  }

  function applyPostDeleteBookSelection(result) {
    if (!result) return;
    if (result.deletedPagesBook && booksContainer.contains(result.deletedPagesBook)) {
      const updatedBookPages = getBookPages(result.deletedPagesBook);
      if (updatedBookPages.length > 0) {
        const nextIdx = Math.max(0, Math.min(result.deletedPageIdx || 0, updatedBookPages.length - 1));
        const nextPage = updatedBookPages[nextIdx] || null;
        if (nextPage) {
          setCurrentSubpage(null);
          if (isSpreadMode() && result.wasSpreadContext) {
            const nextSpread = getSpreadPagesForPage(nextPage);
            setCurrentPage(null);
            setCurrentSpread(nextSpread, true);
            scrollSpreadPagesIntoViewInstant(nextSpread);
          } else {
            setCurrentSpread([]);
            setCurrentPage(nextPage);
            scrollSpreadPagesIntoViewInstant(
              isPageMode() ? [nextPage] : getSpreadPagesForPage(nextPage)
            );
          }
        }
      }
      return;
    }
    if (result.deletedGroupBook && booksContainer.contains(result.deletedGroupBook)) {
      if (typeof result.deletedGroupPageIdx === 'number') {
        const remPages = getBookPages(result.deletedGroupBook);
        if (remPages.length > 0) {
          const nextPage =
            remPages[Math.max(0, Math.min(result.deletedGroupPageIdx, remPages.length - 1))];
          setCurrentGroupItem(nextPage);
          if (isBookMode()) {
            scrollElementCenteredVerticalInstant(nextPage);
          }
          return;
        }
      }
      const remItems = getGroupViewItems(result.deletedGroupBook);
      if (remItems.length > 0) {
        const nextItem = remItems[Math.min(result.deletedGroupIdx || 0, remItems.length - 1)];
        setCurrentGroupItem(nextItem);
        if (isBookMode()) {
          scrollElementCenteredVerticalInstant(nextItem);
        }
        return;
      }
    }
    if (result.deletedSigBook && booksContainer.contains(result.deletedSigBook)) {
      const remSigs = getRealSignatures(result.deletedSigBook);
      if (remSigs.length > 0) {
        const nextSig = remSigs[Math.min(result.deletedSigIdx || 0, remSigs.length - 1)];
        setCurrentGroupItem(nextSig);
        if (isBookMode()) {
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
      clearBookSubunitPreselect(nextBook);
      scrollBookCenteredHorizontalInstant(nextBook);
    }
    ensureCurrentElement();
  }

  function deleteSelectedElement() {
    if (!canDeleteSelectedElement()) return false;
    const effective = getEffectiveActionTargets();
    const deleteTargets = effective.targets.filter(
      (el) => el !== storageContainer && !el.classList.contains('newclass')
    );
    if (
      deleteTargets.length > 0 &&
      deleteTargets.every((t) => t.tagName === 'IMG' && trashContainer.contains(t))
    ) {
      void permanentlyDeleteTrashedImages(deleteTargets, { updateCursor: true });
      return true;
    }
    let result = null;
    recordChange(
      () => {
        result = removeSelectedElementInPlace();
      },
      () => {
        applyPostDeleteBookSelection(result);
        ensureCurrentElement();
      }
    );
    return Boolean(result && result.removed);
  }


  function parseHydratedElement(html) {
    if (!html) return null;
    const temp = document.createElement('div');
    temp.appendChild(parseHtmlForLiveDom(html));
    migrateLegacyInputDivs(temp);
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
      const scopeShelf = getStorageScopeShelf();
      for (const el of list) {
        const existing = findMatchingImg(storageContainer, el);
        const nodeToPlace = existing && existing !== el ? existing : el;
        nodeToPlace.classList.remove('spread-left', 'spread-right', 'storage-shelf-hidden');
        nodeToPlace.dataset.shelf = scopeShelf;
        storageContainer.appendChild(nodeToPlace);
        storage.hydrateImage(nodeToPlace, true);
        removeMatchingImgs(trashContainer, nodeToPlace);
        placed.push(nodeToPlace);
      }
      return placed;
    }

    if (target.tagName === 'IMG' && storageContainer.contains(target)) {
      const scopeShelf = getStorageScopeShelf();
      let anchor = target;
      for (const el of list) {
        const existing = findMatchingImg(storageContainer, el);
        const nodeToPlace = existing && existing !== el ? existing : el;
        nodeToPlace.classList.remove('spread-left', 'spread-right', 'storage-shelf-hidden');
        nodeToPlace.dataset.shelf = scopeShelf;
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
      insertPagesIntoBook(target, newPages, position);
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
      removeBlankPageUI(target);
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
      document.body.classList.contains('system-open')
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
    if (isBookMode() && getActivePendingNewBook()) {
      return { anchorEl: booksContainer, hasExplicitSelection: false, forceBefore: false };
    }
    const currentTargets = getCurrentActionElements();
    if (currentTargets.length > 0) {
      const allBlankPages =
        currentTargets.length > 1 && currentTargets.every((el) => isBlankPage(el));
      const anchorEl =
        position === 'before' || allBlankPages
          ? currentTargets[0]
          : currentTargets[currentTargets.length - 1];
      if (anchorEl && isManagedElement(anchorEl)) {
        return { anchorEl, hasExplicitSelection: false, forceBefore };
      }
    }
    if (isBookMode()) {
      return { anchorEl: booksContainer, hasExplicitSelection: false, forceBefore };
    }
    return null;
  }

  function materializeSignatureElement(html) {
    const newSig = parseHydratedElement(html);
    if (!newSig) return null;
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
    migrateLegacyBookUrl(newSig);
    migrateLegacySpreadImages(newSig);
    migrateLegacySpreadsToPages(newSig);
    migrateLegacyPageNumbers(newSig);
    return newSig;
  }

  function materializeBookAsSignature(html) {
    const newBook = parseHydratedElement(html);
    if (!newBook) return null;
    const bookCustomClasses = getCustomClasses(newBook, BOOK_SYSTEM_CLASSES).filter(
      (c) => c !== 'pending-new-book' && c !== 'start-spread'
    );
    const realSigs = Array.from(newBook.querySelectorAll(':scope > .signature:not(.newsignature)'));
    realSigs.forEach((s) => {
      migrateLegacyBookUrl(s);
      migrateLegacySpreadImages(s);
      migrateLegacySpreadsToPages(s);
      migrateLegacyPageNumbers(s);
    });
    const allPages = [];
    if (realSigs.length > 0) {
      for (const s of realSigs) {
        const sigPages = getRealPages(s);
        if (realSigs.length > 1) {
          const sigCustom = getCustomClasses(s, SIGNATURE_SYSTEM_CLASSES);
          if (sigCustom.length > 0) {
            sigPages.forEach((p) => sigCustom.forEach((c) => p.classList.add(c)));
          }
        }
        allPages.push(...sigPages);
      }
    } else {
      allPages.push(...Array.from(newBook.querySelectorAll(':scope > .page:not(.ghost)')));
    }
    if (allPages.length === 0) return null;

    const sig = document.createElement('div');
    sig.className = 'signature';
    if (
      (realSigs.length > 0 && realSigs[0].classList.contains('start-spread')) ||
      newBook.classList.contains('start-spread')
    ) {
      sig.classList.add('start-spread');
    }
    if (realSigs.length === 1) {
      getCustomClasses(realSigs[0], SIGNATURE_SYSTEM_CLASSES).forEach((c) => sig.classList.add(c));
    }
    bookCustomClasses.forEach((c) => sig.classList.add(c));
    layoutPages(sig, allPages);
    return sig;
  }

  function insertSignatureBlocksIntoBook(
    refBook,
    blocks,
    { anchorEl, anchorIsBook, anchorIsSig, anchorIsPendingSig, explicitPosition }
  ) {
    if (!refBook || !Array.isArray(blocks) || blocks.length === 0) return [];
    const existingRealSigs = getRealSignatures(refBook);
    const singlePristineSig =
      existingRealSigs.length === 1 && isPristineEmptyPagesContainer(existingRealSigs[0])
        ? existingRealSigs[0]
        : null;
    if (singlePristineSig) {
      const inserted = [];
      for (const block of blocks) {
        singlePristineSig.before(block);
        inserted.push(block);
      }
      singlePristineSig.remove();
      return inserted;
    }
    const refSig = anchorIsBook
      ? explicitPosition === 'before'
        ? refBook.querySelector(':scope > .signature')
        : refBook.querySelector(':scope > .signature.newsignature')
      : anchorIsSig
        ? anchorEl
        : anchorEl.closest('.signature') || refBook.querySelector(':scope > .signature.newsignature');
    const insertBeforeRef = Boolean(
      refSig &&
        (explicitPosition === 'before' ||
          anchorIsBook ||
          isPristineNewSignature(refSig) ||
          refSig.classList.contains('pending-new-sig'))
    );
    let cursorSig = refSig;
    const inserted = [];
    for (const block of blocks) {
      if (insertBeforeRef && refSig) {
        refSig.before(block);
      } else if (cursorSig) {
        cursorSig.after(block);
        cursorSig = block;
      } else {
        const tr = refBook.querySelector(':scope > .signature.newsignature');
        if (tr) tr.before(block);
        else refBook.appendChild(block);
        cursorSig = block;
      }
      inserted.push(block);
    }
    if (anchorIsPendingSig && inserted.length > 0 && refSig) {
      refSig.remove();
    }
    return inserted;
  }

  function insertPagesAtAnchor(anchorEl, pages, opts = {}) {
    if (!anchorEl || !Array.isArray(pages) || pages.length === 0) return false;
    const explicitPosition =
      opts.position === 'before' || opts.position === 'after' ? opts.position : null;
    const position = explicitPosition || 'after';
    const preserveEmptySelection = Boolean(opts.preserveEmptySelection);
    const selectImages = Boolean(opts.selectImages);
    const splitGroupedSigInLayout = Boolean(opts.splitGroupedSigInLayout);
    const preferBeforeOnCut = Boolean(opts.preferBeforeOnCut);
    const onBeforeCommit = typeof opts.onBeforeCommit === 'function' ? opts.onBeforeCommit : null;

    if (anchorEl === booksContainer || anchorEl.classList.contains('pending-new-book')) {
      let createdBook = null;
      recordChange(
        () => {
          createdBook = createBook(false);
          applyActiveShelfClass(createdBook);
          createSignatureInBookWithPages(createdBook, pages);
          discardPendingNewBooks();
          insertBookAtLeft(createdBook);
          if (onBeforeCommit) onBeforeCommit();
        },
        () => {
          if (createdBook && booksContainer.contains(createdBook)) {
            setCurrentBook(createdBook);
            clearBookSubunitPreselect(createdBook);
            if (!preserveEmptySelection && isBookMode()) setSelected(createdBook);
            else setSelected(null);
            if (isBookMode()) scrollBookCenteredHorizontalInstant(createdBook);
          }
        }
      );
      return true;
    }

    if (anchorEl.classList.contains('book')) {
      recordChange(
        () => {
          insertPagesIntoBook(anchorEl, pages, position);
          if (onBeforeCommit) onBeforeCommit();
        },
        () => {
          if (booksContainer.contains(anchorEl)) setCurrentBook(anchorEl);
        }
      );
      return true;
    }

    if (anchorEl.classList.contains('signature')) {
      const isFresh =
        isPristineNewSignature(anchorEl) ||
        isPristineEmptyPagesContainer(anchorEl) ||
        anchorEl.classList.contains('pending-new-sig');
      if (isFresh) {
        recordChange(
          () => {
            appendPagesToSignature(anchorEl, pages);
            if (onBeforeCommit) onBeforeCommit();
          },
          () => {
            if (booksContainer.contains(anchorEl)) {
              if (isBookMode()) setCurrentGroupItem(anchorEl);
              else setCurrentSignature(anchorEl);
              if (!preserveEmptySelection) {
                selectionLockedForMulti = false;
                setSelected(anchorEl);
              }
            }
          }
        );
        return true;
      }

      if (splitGroupedSigInLayout && isBookMode() && !anchorEl.classList.contains('ungrouped')) {
        recordChange(
          () => {
            const adjacent =
              position === 'before' ? anchorEl.previousElementSibling : anchorEl.nextElementSibling;
            if (
              adjacent &&
              adjacent.classList &&
              adjacent.classList.contains('signature') &&
              adjacent.classList.contains('ungrouped')
            ) {
              const adjPages = getRealPages(adjacent);
              if (position === 'before') adjPages.push(...pages);
              else adjPages.unshift(...pages);
              layoutPages(adjacent, adjPages);
            } else {
              const ungroupedSig = document.createElement('div');
              ungroupedSig.className = 'signature ungrouped';
              layoutPages(ungroupedSig, pages);
              if (position === 'before') anchorEl.before(ungroupedSig);
              else anchorEl.after(ungroupedSig);
            }
            if (onBeforeCommit) onBeforeCommit();
          },
          () => {
            if (pages.length > 0 && booksContainer.contains(pages[0])) {
              if (!preserveEmptySelection) {
                selectionLockedForMulti = false;
                setSelectedMany(pages);
              }
              setCurrentGroupItem(pages[0]);
              scrollElementCenteredVerticalInstant(pages[0]);
            }
          }
        );
        return true;
      }

      recordChange(
        () => {
          if (position === 'before') {
            const realPages = getRealPages(anchorEl);
            realPages.unshift(...pages);
            layoutPages(anchorEl, realPages);
          } else {
            appendPagesToSignature(anchorEl, pages);
          }
          if (onBeforeCommit) onBeforeCommit();
        },
        () => {
          if (pages.length > 0 && booksContainer.contains(pages[0])) {
            if (isBookMode()) {
              if (preserveEmptySelection) {
                setSelected(null);
                setCurrentGroupItem(anchorEl);
              } else {
                selectionLockedForMulti = false;
                setSelectedMany(pages);
                setCurrentGroupItem(pages[0]);
                scrollElementCenteredVerticalInstant(pages[0]);
              }
            } else if (selectImages) {
              const liveImgs = pages.map((p) => p.querySelector(':scope > img')).filter(Boolean);
              if (preserveEmptySelection) {
                setSelected(null);
              } else {
                selectionLockedForMulti = false;
                setSelectedMany(liveImgs);
              }
              setCurrentSpread([]);
              setCurrentPage(pages[0]);
              if (liveImgs[0]) setCurrentSubpage(liveImgs[0]);
              if (arePagesInView()) {
                scrollSpreadPagesIntoViewInstant(
                  isPageMode() ? [pages[0]] : getSpreadPagesForPage(pages[0])
                );
              }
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

    const parentBook = refPage.closest('.book');
    const wasSpreadContext =
      isSpreadMode() &&
      Boolean(parentBook) &&
      !getExplicitCurrentPage(parentBook) &&
      (Boolean(parentBook.querySelector('.page.currentspread:not(.ghost)')) ||
        (pages.length > 1 && !preserveEmptySelection));

    recordChange(
      () => {
        if (
          isPristineNewSignature(sigEl) ||
          isPristineEmptyPagesContainer(sigEl) ||
          sigEl.classList.contains('pending-new-sig')
        ) {
          appendPagesToSignature(sigEl, pages);
        } else {
          const realPages = getRealPages(sigEl);
          const insertBefore =
            explicitPosition === 'before' ||
            (!explicitPosition && preferBeforeOnCut && !preserveEmptySelection);
          splicePagesReplacingBlankAnchor(realPages, refPage, pages, insertBefore);
          layoutPages(sigEl, realPages);
        }
        if (onBeforeCommit) onBeforeCommit();
      },
      () => {
        const livePages = pages.filter((p) => booksContainer.contains(p));
        if (livePages.length === 0) return;
        if (isBookMode()) {
          if (preserveEmptySelection) {
            setSelected(null);
            setCurrentGroupItem(isUngroupedSignature(sigEl) ? livePages[0] : sigEl);
          } else {
            selectionLockedForMulti = false;
            setSelectedMany(livePages);
            setCurrentGroupItem(livePages[0]);
          }
          scrollElementCenteredVerticalInstant(livePages[0]);
        } else if (selectImages) {
          const liveImgs = livePages.map((p) => p.querySelector(':scope > img')).filter(Boolean);
          if (preserveEmptySelection) {
            setSelected(null);
          } else {
            selectionLockedForMulti = false;
            setSelectedMany(liveImgs);
          }
          setCurrentSpread([]);
          setCurrentPage(livePages[0]);
          if (liveImgs[0]) setCurrentSubpage(liveImgs[0]);
          if (arePagesInView()) {
            scrollSpreadPagesIntoViewInstant(
              isPageMode() ? [livePages[0]] : getSpreadPagesForPage(livePages[0])
            );
          }
        } else if (isElementsMode()) {
          if (preserveEmptySelection) {
            setSelected(null);
          } else {
            selectionLockedForMulti = false;
            setSelectedMany(livePages);
          }
          setCurrentSubpage(null);
          if (isSpreadMode() && wasSpreadContext) {
            const newSpread = getSpreadPagesForPage(livePages[0]);
            setCurrentPage(null);
            setCurrentSpread(newSpread, true);
            scrollSpreadPagesIntoViewInstant(newSpread);
          } else {
            setCurrentSpread([]);
            setCurrentPage(livePages[0]);
            scrollSpreadPagesIntoViewInstant(
              isPageMode() ? [livePages[0]] : getSpreadPagesForPage(livePages[0])
            );
          }
        }
      }
    );
    return true;
  }

  function pasteImagesAsPages(anchorEl, imgNodes, opts = {}) {
    if (!anchorEl || !Array.isArray(imgNodes) || imgNodes.length === 0) return false;
    const position = opts.position === 'before' ? 'before' : 'after';
    const preserveEmptySelection = Boolean(opts.preserveEmptySelection);
    const hasExplicitSelection =
      opts.hasExplicitSelection !== undefined
        ? Boolean(opts.hasExplicitSelection)
        : !preserveEmptySelection;
    const onBeforeCommit = typeof opts.onBeforeCommit === 'function' ? opts.onBeforeCommit : null;

    const isStorageTarget = anchorEl === storageContainer || storageContainer.contains(anchorEl);
    if (isStorageTarget) {
      const targetAnchor = anchorEl;
      let placed = [];
      recordChange(() => {
        if (targetAnchor.classList && targetAnchor.classList.contains('storage-group')) {
          const scopeShelf = getStorageScopeShelf();
          const frag = document.createDocumentFragment();
          for (const img of imgNodes) {
            const existing = findMatchingImg(storageContainer, img);
            const nodeToPlace = existing && existing !== img ? existing : img;
            nodeToPlace.classList.remove('spread-left', 'spread-right', 'storage-shelf-hidden');
            nodeToPlace.dataset.shelf = scopeShelf;
            storage.hydrateImage(nodeToPlace, true);
            removeMatchingImgs(trashContainer, nodeToPlace);
            frag.appendChild(nodeToPlace);
            placed.push(nodeToPlace);
          }
          if (position === 'before') targetAnchor.before(frag);
          else targetAnchor.after(frag);
        } else {
          placed = placeOrderedElementsAtTarget(targetAnchor, imgNodes, position, null, false);
        }
        if (!preserveEmptySelection && placed.length > 0) {
          selectionLockedForMulti = false;
          setSelectedMany(placed);
        }
        if (onBeforeCommit) onBeforeCommit(placed);
      });
      if (document.body.classList.contains('storage-open')) {
        requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
      }
      return placed.length > 0;
    }

    const createdPages = imgNodes.map((img) => {
      img.classList.remove('spread-left', 'spread-right');
      const page = createPage();
      page.appendChild(img);
      storage.hydrateImage(img, false);
      return page;
    });
    const commitCreatedPages = onBeforeCommit ? () => onBeforeCommit(createdPages) : null;

    if (!hasExplicitSelection) {
      if (isBookMode()) {
        const curBook = getCurrentBook();
        if (curBook && isBookModeSubunitContext(curBook)) {
          return insertNewGroupWithPagesAtPreselected(curBook, createdPages, {
            position,
            preserveEmptySelection: true,
            onBeforeCommit: commitCreatedPages,
          });
        }
        return insertNewBookWithPagesAtPreselected(createdPages, {
          position,
          preserveEmptySelection: true,
          onBeforeCommit: commitCreatedPages,
        });
      }
      if (isElementsMode()) {
        return insertPagesIntoCurrentLevelAtPreselected(getCurrentBook(), createdPages, {
          position,
          preserveEmptySelection: true,
          onBeforeCommit: commitCreatedPages,
        });
      }
    }

    const anchorIsPage = Boolean(
      anchorEl.classList && anchorEl.classList.contains('page') && !anchorEl.classList.contains('ghost')
    );
    return insertPagesAtAnchor(anchorEl, createdPages, {
      position,
      preserveEmptySelection,
      selectImages: isElementsMode() && !anchorIsPage,
      splitGroupedSigInLayout: false,
      onBeforeCommit: commitCreatedPages,
    });
  }

  function pasteInternalItem(anchorEl, clip, clipId, opts = {}) {
    const preserveEmptySelection = Boolean(opts && opts.preserveEmptySelection);
    const hasExplicitSelection = Boolean(opts && opts.hasExplicitSelection);
    const explicitPosition =
      opts && (opts.position === 'before' || opts.position === 'after') ? opts.position : null;
    const isMulti = clip.type === 'multi' && Array.isArray(clip.items) && clip.items.length > 0;
    const items = isMulti ? clip.items : [clip];
    if (items.length === 0 || !anchorEl) return false;

    if (items.every((it) => it.type === 'class')) {
      if (!isPageOrSpreadMode()) return false;
      const selectedRaw = selectedEls.filter(
        (el) => el && !classesContainer.contains(el) && booksContainer.contains(el)
      );
      const rawTargets = selectedRaw.length > 0 ? selectedRaw : [anchorEl];
      if (rawTargets.length === 0 || !items.some((it) => it.className)) return false;
      recordChange(() => {
        for (const it of items) {
          if (!it.className) continue;
          ensureClassPillExists(it.className, it.css);
          applyClassToElements(it.className, rawTargets, { record: false });
        }
        consumeCutClipboard(clipId, clip);
      });
      return true;
    }

    const anchorIsPendingBook = anchorEl.classList.contains('pending-new-book');
    const anchorIsNewBookSlot = anchorEl === booksContainer || anchorIsPendingBook;
    const anchorIsBook = anchorEl.classList.contains('book') && !anchorIsPendingBook;
    const anchorIsSig = anchorEl.classList.contains('signature');
    const anchorIsPendingSig = anchorIsSig && anchorEl.classList.contains('pending-new-sig');

    if (items.every((it) => it.type === 'book')) {
      const refBook = anchorIsNewBookSlot
        ? null
        : anchorIsBook
          ? anchorEl
          : anchorEl.closest('.book');
      if (!anchorIsNewBookSlot && !refBook) return false;
      if (!items.some((it) => it.html)) return false;

      if (hasExplicitSelection && refBook) {
        let createdSigs = [];
        recordChange(
          () => {
            const blocks = items.map((it) => materializeBookAsSignature(it.html)).filter(Boolean);
            createdSigs = insertSignatureBlocksIntoBook(refBook, blocks, {
              anchorEl,
              anchorIsBook,
              anchorIsSig,
              anchorIsPendingSig,
              explicitPosition,
            });
            consumeCutClipboard(clipId, clip, createdSigs);
          },
          () => {
            if (createdSigs.length > 0) {
              if (isBookMode()) {
                if (!preserveEmptySelection) {
                  selectionLockedForMulti = false;
                  setSelectedMany(createdSigs.filter((s) => booksContainer.contains(s)));
                }
                setCurrentBook(refBook);
                setCurrentGroupItem(createdSigs[0]);
                scrollBookCenteredHorizontalInstant(refBook);
                scrollElementCenteredVerticalInstant(createdSigs[0]);
              } else {
                setCurrentSignature(createdSigs[0]);
              }
            }
          }
        );
        return createdSigs.length > 0;
      }

      const createdBooks = [];
      recordChange(
        () => {
          const insertBeforeTarget = getBooks()[0] || null;
          for (const it of items) {
            const newBook = parseHydratedElement(it.html);
            if (!newBook) continue;
            newBook.classList.remove('newbook', 'currentbook', 'published', 'private');
            applyActiveShelfClass(newBook);
            delete newBook.dataset.bookId;
            delete newBook.dataset.publishSlug;
            delete newBook.dataset.timedRelease;
            delete newBook.dataset.timedExpires;
            delete newBook.dataset.shareId;
            delete newBook.dataset.bookStatus;
            delete newBook.dataset.bookCountdown;
            delete newBook.dataset.bookPermanent;
            delete newBook.dataset.bookEverLive;
            delete newBook.dataset.explicitPrivate;
            delete newBook.dataset.publishedDirty;
            delete newBook.dataset.bookTitle;
            let bookToInsert = newBook;
            if (!newBook.querySelector(':scope > .signature')) {
              const wrapped = createBook(false);
              applyActiveShelfClass(wrapped);
              const sig = document.createElement('div');
              sig.className = 'signature';
              while (newBook.firstChild) sig.appendChild(newBook.firstChild);
              const tr = wrapped.querySelector(':scope > .signature.newsignature');
              if (tr) tr.before(sig);
              else wrapped.appendChild(sig);
              bookToInsert = wrapped;
            }
            if (insertBeforeTarget && booksContainer.contains(insertBeforeTarget)) {
              insertBeforeTarget.before(bookToInsert);
            } else {
              booksContainer.appendChild(bookToInsert);
            }
            getSignatures(bookToInsert).forEach((s) => {
              migrateLegacySpreadImages(s);
              migrateLegacySpreadsToPages(s);
              migrateLegacyPageNumbers(s);
            });
            ensureTrailingSignature(bookToInsert);
            createdBooks.push(bookToInsert);
          }
          if (anchorIsNewBookSlot) discardPendingNewBooks();
          consumeCutClipboard(clipId, clip, createdBooks);
        },
        () => {
          if (createdBooks.length > 0) {
            if (isBookMode()) {
              if (!preserveEmptySelection) {
                selectionLockedForMulti = false;
                setSelectedMany(createdBooks.filter((b) => booksContainer.contains(b)));
              } else {
                setSelected(null);
              }
              setCurrentBook(createdBooks[0]);
              clearBookSubunitPreselect(createdBooks[0]);
              scrollBookCenteredHorizontalInstant(createdBooks[0]);
            } else {
              setCurrentBook(createdBooks[0]);
            }
          }
        }
      );
      return createdBooks.length > 0;
    }

    if (items.every((it) => it.type === 'signature')) {
      if (anchorIsNewBookSlot) {
        if (!items.some((it) => it.html)) return false;
        let createdBook = null;
        recordChange(
          () => {
            const blocks = items.map((it) => materializeSignatureElement(it.html)).filter(Boolean);
            if (blocks.length === 0) return;
            createdBook = createBook(false);
            applyActiveShelfClass(createdBook);
            const trailing = createdBook.querySelector(':scope > .signature.newsignature');
            for (const block of blocks) {
              if (trailing) trailing.before(block);
              else createdBook.appendChild(block);
            }
            discardPendingNewBooks();
            insertBookAtLeft(createdBook);
            consumeCutClipboard(clipId, clip, createdBook ? [createdBook] : []);
          },
          () => {
            if (createdBook && booksContainer.contains(createdBook)) {
              setCurrentBook(createdBook);
              clearBookSubunitPreselect(createdBook);
              if (!preserveEmptySelection && isBookMode()) setSelected(createdBook);
              else setSelected(null);
              if (isBookMode()) scrollBookCenteredHorizontalInstant(createdBook);
            }
          }
        );
        return Boolean(createdBook);
      }

      const refBook = anchorIsBook ? anchorEl : anchorEl.closest('.book');
      if (!refBook || !items.some((it) => it.html)) return false;

      let createdSigs = [];
      recordChange(
        () => {
          const blocks = items.map((it) => materializeSignatureElement(it.html)).filter(Boolean);
          createdSigs = insertSignatureBlocksIntoBook(refBook, blocks, {
            anchorEl,
            anchorIsBook,
            anchorIsSig,
            anchorIsPendingSig,
            explicitPosition,
          });
          consumeCutClipboard(clipId, clip, createdSigs);
        },
        () => {
          if (createdSigs.length > 0) {
            if (isBookMode()) {
              if (!preserveEmptySelection) {
                selectionLockedForMulti = false;
                setSelectedMany(createdSigs.filter((s) => booksContainer.contains(s)));
              }
              setCurrentGroupItem(createdSigs[0]);
              scrollElementCenteredVerticalInstant(createdSigs[0]);
            } else {
              setCurrentSignature(createdSigs[0]);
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
      return insertPagesAtAnchor(anchorEl, newPages, {
        position: explicitPosition,
        preserveEmptySelection,
        onBeforeCommit: () => consumeCutClipboard(clipId, clip, newPages),
      });
    }

    if (items.every((it) => it.type === 'page')) {
      if (!items.some((it) => it.html)) return false;
      const newPages = items.map((it) => parseHydratedElement(it.html)).filter(Boolean);
      return insertPagesAtAnchor(anchorEl, newPages, {
        position: explicitPosition,
        preserveEmptySelection,
        preferBeforeOnCut: Boolean(clip.isCut),
        onBeforeCommit: () => consumeCutClipboard(clipId, clip, newPages),
      });
    }

    if (items.every((it) => it.type === 'signature' || it.type === 'page' || it.type === 'spread')) {
      const buildMixedBlocks = () => {
        const blocks = [];
        let pendingPages = [];
        const flushPages = () => {
          if (pendingPages.length === 0) return;
          const ungroupedSig = document.createElement('div');
          ungroupedSig.className = 'signature ungrouped';
          layoutPages(ungroupedSig, pendingPages);
          blocks.push(ungroupedSig);
          pendingPages = [];
        };
        for (const it of items) {
          if (it.type === 'signature' && it.html) {
            flushPages();
            const newSig = materializeSignatureElement(it.html);
            if (newSig) blocks.push(newSig);
          } else if (it.type === 'page' && it.html) {
            const p = parseHydratedElement(it.html);
            if (p) pendingPages.push(p);
          } else if (it.type === 'spread') {
            const parsed = (it.pageHTMLs || []).map(parseHydratedElement).filter(Boolean);
            pendingPages.push(...(parsed.length > 0 ? parsed : [createPage(), createPage()]));
          }
        }
        flushPages();
        return blocks;
      };

      if (anchorIsNewBookSlot) {
        let createdBook = null;
        recordChange(
          () => {
            const blocks = buildMixedBlocks();
            if (blocks.length === 0) return;
            createdBook = createBook(false);
            applyActiveShelfClass(createdBook);
            const trailing = createdBook.querySelector(':scope > .signature.newsignature');
            for (const block of blocks) {
              if (trailing) trailing.before(block);
              else createdBook.appendChild(block);
            }
            discardPendingNewBooks();
            insertBookAtLeft(createdBook);
            consumeCutClipboard(clipId, clip, createdBook ? [createdBook] : []);
          },
          () => {
            if (createdBook && booksContainer.contains(createdBook)) {
              setCurrentBook(createdBook);
              clearBookSubunitPreselect(createdBook);
              if (!preserveEmptySelection && isBookMode()) setSelected(createdBook);
              else setSelected(null);
              if (isBookMode()) scrollBookCenteredHorizontalInstant(createdBook);
            }
          }
        );
        return Boolean(createdBook);
      }

      const refBook = anchorIsBook ? anchorEl : anchorEl.closest('.book');
      if (!refBook) return false;

      let createdBlocks = [];
      recordChange(
        () => {
          const blocks = buildMixedBlocks();
          createdBlocks = insertSignatureBlocksIntoBook(refBook, blocks, {
            anchorEl,
            anchorIsBook,
            anchorIsSig,
            anchorIsPendingSig,
            explicitPosition,
          });
          consumeCutClipboard(clipId, clip, createdBlocks);
        },
        () => {
          if (booksContainer.contains(refBook)) {
            if (anchorIsBook) setCurrentBook(refBook);
            else if (createdBlocks.length > 0 && isBookMode()) {
              const firstItem = createdBlocks[0].classList.contains('ungrouped')
                ? getRealPages(createdBlocks[0])[0] || createdBlocks[0]
                : createdBlocks[0];
              if (!preserveEmptySelection) {
                const selItems = createdBlocks.flatMap((b) =>
                  b.classList.contains('ungrouped') ? getRealPages(b) : [b]
                );
                if (selItems.length > 0) {
                  selectionLockedForMulti = false;
                  setSelectedMany(selItems);
                }
              }
              setCurrentGroupItem(firstItem);
            }
          }
        }
      );
      return createdBlocks.length > 0;
    }

    if (items.every((it) => it.type === 'img')) {
      const imgNodes = items.map((it) => createImgElement(it));
      return pasteImagesAsPages(anchorEl, imgNodes, {
        position: explicitPosition || 'after',
        preserveEmptySelection,
        hasExplicitSelection:
          opts && opts.hasExplicitSelection !== undefined
            ? Boolean(opts.hasExplicitSelection)
            : !preserveEmptySelection,
        onBeforeCommit: (placedNodes) => consumeCutClipboard(clipId, clip, placedNodes || imgNodes),
      });
    }

    if (items.every((it) => it.type === 'input' || it.type === 'img')) {
      const isStorageTarget =
        anchorEl === storageContainer || storageContainer.contains(anchorEl);
      const hasInput = items.some((it) => it.type === 'input');
      if (isStorageTarget && !items.some((it) => it.type === 'img')) return false;
      if (!isStorageTarget && anchorIsNewBookSlot) {
        if (!isMulti && clip.type === 'input' && !clip.html) return false;
        const page = createPage();
        for (const it of items) {
          if (it.type === 'img') {
            const img = createImgElement(it);
            img.classList.remove('spread-left', 'spread-right');
            storage.hydrateImage(img, false);
            page.appendChild(img);
          } else if (it.type === 'input' && it.html) {
            const newInput = parseHydratedElement(it.html);
            if (newInput) page.appendChild(newInput);
          }
        }
        if (page.children.length === 0) return false;
        return insertPagesAtAnchor(anchorEl, [page], {
          position: explicitPosition || 'after',
          preserveEmptySelection,
          onBeforeCommit: () => consumeCutClipboard(clipId, clip, [page]),
        });
      }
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
            selectionLockedForMulti = false;
            setSelectedMany(placed);
          }
          consumeCutClipboard(clipId, clip, placed);
        },
        anchorIsPendingSig
          ? () => {
              if (isBookMode()) setCurrentGroupItem(anchorEl);
              else setCurrentSignature(anchorEl);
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
    if (isBookMode() && parentBook && (isGroupedSignature(el) || isUngroupedPage(el))) {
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

    if (isBookMode() && !extend && getPendingNewSignatures().length > 0) {
      discardPendingNewSignatures();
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
        if (isBookMode()) clearBookSubunitPreselect(next);
        scrollBookCenteredHorizontalInstant(next);
      } else if (isBookMode() && (isGroupedSignature(next) || isUngroupedPage(next))) {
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
      } else if (isBookMode() && (isGroupedSignature(next) || isUngroupedPage(next))) {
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
    discardPendingNewSignatures();
    const resetVerticalToTop = () => {
      if ((window.scrollY || 0) > 0) {
        markProgrammaticScroll(250);
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    };
    if (extend) {
      discardPendingNewBooks({ preserveScroll: true });
      setBeforeFirst(false);
      const hasBookSelection =
        selectedEls.length > 0 &&
        selectedEls.every((el) => el.classList.contains('book') && books.includes(el));
      const curBook =
        getCurrentBook() ||
        (hasBookSelection && selectionFocus && books.includes(selectionFocus) ? selectionFocus : null) ||
        books[0];
      const curIdx = Math.max(0, books.indexOf(curBook));
      const nextBook = books[Math.max(0, Math.min(books.length - 1, curIdx + delta))];
      if (nextBook) {
        const continuingFromFocus = hasBookSelection && selectionFocus === curBook;
        const anchorEl =
          continuingFromFocus && selectionAnchor && books.includes(selectionAnchor)
            ? selectionAnchor
            : curBook;
        const prevFocusEl = continuingFromFocus ? selectionFocus : null;
        extendSelectionRangeOnChain(books, anchorEl, prevFocusEl, nextBook, true);
        setCurrentBook(nextBook);
        clearBookSubunitPreselect(nextBook);
        resetVerticalToTop();
        scrollBookCenteredHorizontalInstant(nextBook);
      }
      return true;
    }
    const activePending = getActivePendingNewBook();
    if (activePending) {
      const isLeading = Boolean(
        books[0] &&
          (activePending.compareDocumentPosition(books[0]) & Node.DOCUMENT_POSITION_FOLLOWING)
      );
      if (isLeading && delta > 0) {
        discardPendingNewBooks();
        setCurrentBook(books[0]);
        clearBookSubunitPreselect(books[0]);
        resetVerticalToTop();
        scrollBookCenteredHorizontalInstant(books[0]);
        syncSelectionActionsUI();
        return true;
      }
      if (!isLeading && delta < 0) {
        discardPendingNewBooks();
        const lastBook = books[books.length - 1];
        setCurrentBook(lastBook);
        clearBookSubunitPreselect(lastBook);
        resetVerticalToTop();
        scrollBookCenteredHorizontalInstant(lastBook);
        syncSelectionActionsUI();
        return true;
      }
      resetVerticalToTop();
      scrollBookCenteredHorizontalInstant(activePending);
      return true;
    }
    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        setCurrentBook(books[0]);
        clearBookSubunitPreselect(books[0]);
        resetVerticalToTop();
        scrollBookCenteredHorizontalInstant(books[0]);
      }
      return true;
    }
    const target = selectedEl && isManagedElement(selectedEl) ? selectedEl : null;
    const refBook =
      getCurrentBook() ||
      (selectionFocus && books.includes(selectionFocus) ? selectionFocus : null) ||
      (target && books.includes(target) ? target : null);
    const curIdx = refBook ? books.indexOf(refBook) : 0;
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      resetVerticalToTop();
      showPendingNewBookAtStart();
      return true;
    }
    if (safeIdx === books.length - 1 && delta > 0) {
      resetVerticalToTop();
      showPendingNewBookAtEnd();
      return true;
    }
    const nextBook = books[Math.max(0, Math.min(books.length - 1, safeIdx + delta))];
    if (nextBook) {
      setCurrentBook(nextBook);
      clearBookSubunitPreselect(nextBook);
      resetVerticalToTop();
      scrollBookCenteredHorizontalInstant(nextBook);
    }
    return true;
  }

  function navigateBookSubunitsByDelta(delta, extend = false) {
    const curBook = getCurrentBook();
    if (!curBook) return false;
    const items = getGroupViewItems(curBook);
    if (items.length === 0) return false;

    const explicitSub = getExplicitBookSubunit(curBook);
    if (!explicitSub) {
      const entry = delta < 0 ? items[0] : items[items.length - 1];
      if (extend) {
        setBeforeFirst(false);
        extendSelectionRangeOnChain(items, entry, null, entry, true);
      }
      setCurrentGroupItem(entry);
      scrollBookCenteredHorizontalInstant(curBook);
      syncSelectionActionsUI();
      return true;
    }

    const curItem =
      (explicitSub && items.includes(explicitSub) ? explicitSub : null) ||
      (selectionFocus && items.includes(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && items.includes(selectedEl) ? selectedEl : null) ||
      items[0];
    const curIdx = Math.max(0, items.indexOf(curItem));
    const nextItem = items[Math.max(0, Math.min(items.length - 1, curIdx + delta))];
    if (!nextItem) return true;

    if (extend) {
      setBeforeFirst(false);
      const hasItemSel = selectedEls.length > 0 && selectedEls.every((el) => items.includes(el));
      const continuingFromFocus = hasItemSel && selectionFocus === curItem;
      const anchorEl =
        continuingFromFocus && selectionAnchor && items.includes(selectionAnchor)
          ? selectionAnchor
          : curItem;
      const prevFocusEl = continuingFromFocus ? selectionFocus : null;
      extendSelectionRangeOnChain(items, anchorEl, prevFocusEl, nextItem, true);
    }
    setCurrentGroupItem(nextItem);
    scrollBookCenteredHorizontalInstant(curBook);
    syncSelectionActionsUI();
    return true;
  }

  function navigateGroupItemsByDelta(delta, extend = false) {
    const curBook = getCurrentBook();
    if (!curBook) return false;
    const pendingSigs = !extend ? getPendingNewSignatures(curBook) : [];
    if (pendingSigs.length > 0) {
      const pSig = pendingSigs[0];
      const realSigs = getRealSignatures(curBook);
      const pIdx = realSigs.indexOf(pSig);
      const atTop = pIdx === 0;
      const atBottom = pIdx === realSigs.length - 1;
      if ((atTop && delta < 0) || (atBottom && delta > 0)) {
        scrollElementCenteredVerticalInstant(pSig);
        return true;
      }
      const neighborSig = delta < 0 ? realSigs[pIdx - 1] : realSigs[pIdx + 1];
      discardPendingNewSignatures(curBook);
      const pages = getBookPages(curBook);
      if (pages.length === 0) return false;
      const neighborPages = neighborSig ? getRealPages(neighborSig) : [];
      const targetPage =
        neighborPages.length > 0
          ? delta < 0
            ? neighborPages[neighborPages.length - 1]
            : neighborPages[0]
          : delta < 0
            ? pages[pages.length - 1]
            : pages[0];
      setCurrentGroupItem(targetPage);
      scrollElementCenteredVerticalInstant(targetPage);
      syncSelectionActionsUI();
      return true;
    }
    const pages = getBookPages(curBook);
    if (pages.length === 0) return false;

    const explicitPage = getExplicitCurrentPage(curBook);
    if (!explicitPage) {
      if (!extend && isBeforeFirst) {
        if (delta > 0) {
          setBeforeFirst(false);
          setCurrentGroupItem(pages[0]);
          scrollElementCenteredVerticalInstant(pages[0]);
          syncSelectionActionsUI();
        }
        return true;
      }
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      if (curSpread.length > 1) {
        const entryPage = delta < 0 ? curSpread[0] : curSpread[curSpread.length - 1];
        if (entryPage && pages.includes(entryPage)) {
          if (extend) {
            setBeforeFirst(false);
            extendSelectionRangeOnChain(pages, entryPage, null, entryPage, true);
          }
          setCurrentGroupItem(entryPage);
          scrollElementCenteredVerticalInstant(entryPage);
          syncSelectionActionsUI();
          return true;
        }
      }
      const curItem = getCurrentGroupItem(curBook);
      if (curItem && isGroupedSignature(curItem)) {
        const sigPages = getRealPages(curItem);
        if (sigPages.length > 0) {
          const entryPage = delta < 0 ? sigPages[0] : sigPages[sigPages.length - 1];
          if (extend) {
            setBeforeFirst(false);
            extendSelectionRangeOnChain(pages, entryPage, null, entryPage, true);
          }
          setCurrentGroupItem(entryPage);
          scrollElementCenteredVerticalInstant(entryPage);
          syncSelectionActionsUI();
          return true;
        }
      }
    }

    const curSpread = getExplicitCurrentGroupSpread(curBook);
    const curItem = getCurrentGroupItem(curBook);
    const curItemFallbackPage =
      curItem && curItem.classList.contains('page') && pages.includes(curItem)
        ? curItem
        : curItem && isGroupedSignature(curItem)
          ? getRealPages(curItem)[0] || null
          : null;
    const curPage =
      (explicitPage && pages.includes(explicitPage) ? explicitPage : null) ||
      (curSpread.length > 0 && pages.includes(curSpread[0]) ? curSpread[0] : null) ||
      (selectionFocus && pages.includes(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && pages.includes(selectedEl) ? selectedEl : null) ||
      curItemFallbackPage ||
      pages[0];
    const curIdx = Math.max(0, pages.indexOf(curPage));

    if (extend) {
      setBeforeFirst(false);
      const nextPage = pages[Math.max(0, Math.min(pages.length - 1, curIdx + delta))];
      if (nextPage) {
        const hasPageSel = selectedEls.length > 0 && selectedEls.every((el) => pages.includes(el));
        const continuingFromFocus = hasPageSel && selectionFocus === curPage;
        const anchorEl =
          continuingFromFocus && selectionAnchor && pages.includes(selectionAnchor)
            ? selectionAnchor
            : curPage;
        const prevFocusEl = continuingFromFocus ? selectionFocus : null;
        extendSelectionRangeOnChain(pages, anchorEl, prevFocusEl, nextPage, true);
        setCurrentGroupItem(nextPage);
        scrollElementCenteredVerticalInstant(nextPage);
      }
      syncSelectionActionsUI();
      return true;
    }

    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        setCurrentGroupItem(pages[0]);
        scrollElementCenteredVerticalInstant(pages[0]);
        syncSelectionActionsUI();
      }
      return true;
    }

    if (curIdx === 0 && delta < 0) {
      showPendingNewSignatureAtTop(curBook);
      return true;
    }
    if (curIdx === pages.length - 1 && delta > 0) {
      showPendingNewSignatureAtBottom(curBook);
      return true;
    }

    const nextPage = pages[Math.max(0, Math.min(pages.length - 1, curIdx + delta))];
    if (nextPage) {
      setCurrentGroupItem(nextPage);
      scrollElementCenteredVerticalInstant(nextPage);
      syncSelectionActionsUI();
    }
    return true;
  }

  function navigateGroupSpreadsByDelta(delta, extend = false) {
    const curBook = getCurrentBook();
    if (!curBook || curBook.classList.contains('pending-new-book')) return false;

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
      scrollBookCenteredHorizontalInstant(curBook);
      if (unit.kind === 'spread') {
        scrollSpreadPagesIntoViewInstant(unit.pages);
      } else {
        scrollElementCenteredVerticalInstant(unit.anchor);
      }
    };

    if (!isBookModeSubunitContext(curBook) && !isBeforeFirst) {
      let entryUnit = units[0];
      if ((window.scrollY || 0) > 40) {
        const centerY = (window.innerHeight || 800) / 2;
        let bestDist = Infinity;
        for (const u of units) {
          const r =
            u.kind === 'spread'
              ? getVisualSpreadRect(u.pages)
              : u.anchor && u.anchor.getBoundingClientRect
                ? u.anchor.getBoundingClientRect()
                : null;
          if (!r || r.height <= 0) continue;
          const dist = Math.abs((r.top + r.bottom) / 2 - centerY);
          if (dist < bestDist) {
            bestDist = dist;
            entryUnit = u;
          }
        }
      }
      if (extend) {
        setBeforeFirst(false);
        setSelectedMany(entryUnit.items, entryUnit.items[0], entryUnit.items[entryUnit.items.length - 1]);
        selectionLockedForMulti = true;
      }
      activateUnit(entryUnit);
      scrollUnitCentered(entryUnit);
      syncSelectionActionsUI();
      return true;
    }

    if (extend) {
      setBeforeFirst(false);
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      const curItem =
        getExplicitCurrentPage(curBook) ||
        (curSpread.length > 0 ? curSpread[0] : null) ||
        getCurrentGroupItem(curBook);
      const allItems = getGroupViewItems(curBook);
      const hasSel = selectedEls.length > 0 && selectedEls.every((el) => allItems.includes(el));
      const curUnitIdx = findUnitIdx(curItem || units[0].anchor);
      const focusUnitIdx = hasSel && selectionFocus ? findUnitIdx(selectionFocus) : -1;
      const continuingFromFocus = hasSel && focusUnitIdx !== -1 && focusUnitIdx === curUnitIdx;
      const anchorEl =
        continuingFromFocus && selectionAnchor && allItems.includes(selectionAnchor)
          ? selectionAnchor
          : curItem || units[0].anchor;
      const aIdx = Math.max(0, findUnitIdx(anchorEl));
      const fIdx = Math.max(0, curUnitIdx);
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

      let nextEls = rangeItems;
      if (hasSel) {
        const rangeSet = new Set(rangeItems);
        const prevRangeSet = continuingFromFocus
          ? new Set(
              units
                .slice(Math.min(aIdx, fIdx), Math.max(aIdx, fIdx) + 1)
                .flatMap((u) => u.items)
            )
          : new Set();
        const existingSet = new Set(selectedEls);
        nextEls = allItems.filter(
          (el) => rangeSet.has(el) || (existingSet.has(el) && !prevRangeSet.has(el))
        );
      }

      setSelectedMany(nextEls, nextAnchor, focusItem);
      if (nextEls.length > 0) selectionLockedForMulti = true;
      activateUnit(focusUnit);
      scrollUnitCentered(focusUnit);
      syncSelectionActionsUI();
      return true;
    }

    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        activateUnit(units[0]);
        scrollUnitCentered(units[0]);
        syncSelectionActionsUI();
      }
      return true;
    }

    const curSpread = getExplicitCurrentGroupSpread(curBook);
    const refItem =
      getExplicitCurrentPage(curBook) ||
      (curSpread.length > 0 ? curSpread[0] : null) ||
      getCurrentGroupItem(curBook) ||
      (selectionFocus && curBook.contains(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && curBook.contains(selectedEl) ? selectedEl : null);
    const curIdx = findUnitIdx(refItem);
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    const curUnit = units[safeIdx];

    if (curUnit && curUnit.kind === 'group' && curUnit.el && curUnit.el.classList.contains('pending-new-sig')) {
      const nextIdx = safeIdx + delta;
      if (nextIdx < 0 || nextIdx >= units.length) {
        scrollElementCenteredVerticalInstant(curUnit.el);
        return true;
      }
      const nextUnit = units[nextIdx];
      discardPendingNewSignatures(curBook);
      if (nextUnit) {
        activateUnit(nextUnit);
        scrollUnitCentered(nextUnit);
        syncSelectionActionsUI();
      }
      return true;
    }

    if (getPendingNewSignatures(curBook).length > 0) {
      discardPendingNewSignatures(curBook);
      const freshUnits = getGroupViewSpreadUnits(curBook);
      const freshIdx = Math.max(
        0,
        freshUnits.findIndex((u) => u.items.includes(refItem) || u.el === refItem || u.pages.includes(refItem))
      );
      if (freshIdx === 0 && delta < 0) {
        showPendingNewSignatureAtTop(curBook);
        return true;
      }
      if (freshIdx === freshUnits.length - 1 && delta > 0) {
        showPendingNewSignatureAtBottom(curBook);
        return true;
      }
      const nextUnit = freshUnits[Math.max(0, Math.min(freshUnits.length - 1, freshIdx + delta))];
      if (nextUnit) {
        activateUnit(nextUnit);
        scrollUnitCentered(nextUnit);
        syncSelectionActionsUI();
      }
      return true;
    }

    if (safeIdx === 0 && delta < 0) {
      showPendingNewSignatureAtTop(curBook);
      return true;
    }
    if (safeIdx === units.length - 1 && delta > 0) {
      showPendingNewSignatureAtBottom(curBook);
      return true;
    }
    const nextUnit = units[Math.max(0, Math.min(units.length - 1, safeIdx + delta))];
    if (nextUnit) {
      activateUnit(nextUnit);
      scrollUnitCentered(nextUnit);
      syncSelectionActionsUI();
    }
    return true;
  }

  function navigateElementsSpreadsByDelta(delta, extend = false) {
    const curBook = getCurrentBook();
    const spreads = curBook ? getViewportVisualGroups(curBook) : [];
    if (spreads.length === 0) return false;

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
      const allSpreadPages = spreads.flat();
      const hasSel = selectedEls.length > 0 && selectedEls.every((el) => allSpreadPages.includes(el));
      const curSpreadRef = getExplicitCurrentSpread(curBook)[0] || null;
      const curCursorEl =
        getExplicitCurrentSubpage(curBook) ||
        curSpreadRef ||
        getExplicitCurrentPage(curBook) ||
        getCurrentSpread(curBook)[0] ||
        getCurrentPage(curBook);
      const curCursorIdx = findSpreadIndexForEl(curCursorEl);
      const focusIdx = hasSel && selectionFocus ? findSpreadIndexForEl(selectionFocus) : -1;
      const continuingFromFocus = hasSel && focusIdx !== -1 && focusIdx === curCursorIdx;
      const curEl = curCursorEl || (hasSel ? selectionFocus : null);
      const anchorEl =
        continuingFromFocus && selectionAnchor && curBook.contains(selectionAnchor)
          ? selectionAnchor
          : curEl;
      const aIdx = Math.max(0, findSpreadIndexForEl(anchorEl));
      const fIdx = Math.max(0, findSpreadIndexForEl(curEl));
      const nextIdx = Math.max(0, Math.min(spreads.length - 1, fIdx + delta));
      const lo = Math.min(aIdx, nextIdx);
      const hi = Math.max(aIdx, nextIdx);
      const nextSpread = spreads[nextIdx];
      const anchorSpread = spreads[aIdx];
      const rangePages = spreads.slice(lo, hi + 1).flat();
      if (rangePages.length > 0) {
        const nextAnchor =
          anchorEl && rangePages.includes(anchorEl)
            ? anchorEl
            : nextIdx < aIdx
              ? anchorSpread[anchorSpread.length - 1]
              : anchorSpread[0];
        const focusEl =
          nextIdx >= aIdx ? nextSpread[nextSpread.length - 1] : nextSpread[0];
        let nextEls = rangePages;
        if (hasSel) {
          const rangeSet = new Set(rangePages);
          const prevRangeSet = continuingFromFocus
            ? new Set(spreads.slice(Math.min(aIdx, fIdx), Math.max(aIdx, fIdx) + 1).flat())
            : new Set();
          const existingSet = new Set(selectedEls);
          nextEls = allSpreadPages.filter(
            (el) => rangeSet.has(el) || (existingSet.has(el) && !prevRangeSet.has(el))
          );
        }
        setSelectedMany(nextEls, nextAnchor, focusEl);
        if (nextEls.length > 0) selectionLockedForMulti = true;
      }
      setCurrentPage(null);
      setCurrentSpread(nextSpread, true);
      setCurrentSubpage(null);
      scrollSpreadPagesIntoViewInstant(nextSpread);
      syncSelectionActionsUI();
      return true;
    }

    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        const firstSpread = spreads[0];
        setCurrentPage(null);
        setCurrentSpread(firstSpread, true);
        setCurrentSubpage(null);
        scrollSpreadPagesIntoViewInstant(firstSpread);
        syncSelectionActionsUI();
      }
      return true;
    }

    const refEl =
      getExplicitCurrentSubpage(curBook) ||
      getExplicitCurrentSpread(curBook)[0] ||
      getExplicitCurrentPage(curBook) ||
      getCurrentSpread(curBook)[0] ||
      getCurrentPage(curBook) ||
      (selectionFocus && curBook.contains(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && curBook.contains(selectedEl) ? selectedEl : null);
    const curIdx = findSpreadIndexForEl(refEl);
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      setBeforeFirst(true);
      scrollSpreadPagesIntoViewInstant(spreads[0]);
      syncSelectionActionsUI();
      return true;
    }
    const nextSpread = spreads[Math.max(0, Math.min(spreads.length - 1, safeIdx + delta))];
    if (nextSpread) {
      setCurrentPage(null);
      setCurrentSpread(nextSpread, true);
      setCurrentSubpage(null);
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

    const explicitPage = getExplicitCurrentPage(curBook);
    const activeSpread = isSpreadMode()
      ? Array.from(curBook.querySelectorAll('.page.currentspread:not(.ghost)'))
      : [];

    if (isSpreadMode() && !explicitPage) {
      if (!extend && isBeforeFirst) {
        if (delta > 0) {
          setBeforeFirst(false);
          setCurrentPage(pages[0]);
          setCurrentSpread([]);
          setCurrentSubpage(null);
          scrollPageSpreadCentered(pages[0]);
          syncSelectionActionsUI();
        }
        return true;
      }
      if (activeSpread.length > 1) {
        const entryPage = delta < 0 ? activeSpread[0] : activeSpread[activeSpread.length - 1];
        if (entryPage && pages.includes(entryPage)) {
          if (extend) {
            setBeforeFirst(false);
            extendSelectionRangeOnChain(pages, entryPage, null, entryPage, true);
          }
          setCurrentPage(entryPage);
          setCurrentSpread([]);
          setCurrentSubpage(null);
          scrollPageSpreadCentered(entryPage);
          syncSelectionActionsUI();
          return true;
        }
      }
    }

    if (extend) {
      setBeforeFirst(false);
      const hasPageSel = selectedEls.length > 0 && selectedEls.every((el) => pages.includes(el));
      const curPage =
        explicitPage ||
        (activeSpread.length > 0 ? activeSpread[0] : null) ||
        resolvePageForEl(getExplicitCurrentSubpage(curBook)) ||
        getCurrentPage(curBook) ||
        (hasPageSel && selectionFocus && pages.includes(selectionFocus) ? selectionFocus : null) ||
        pages[0];
      const fIdx = Math.max(0, pages.indexOf(curPage));
      const nextIdx = Math.max(0, Math.min(pages.length - 1, fIdx + delta));
      const nextPage = pages[nextIdx];
      const continuingFromFocus = hasPageSel && selectionFocus === curPage;
      const anchorPage =
        continuingFromFocus && selectionAnchor && pages.includes(selectionAnchor)
          ? selectionAnchor
          : curPage;
      const prevFocusPage = continuingFromFocus ? selectionFocus : null;
      extendSelectionRangeOnChain(pages, anchorPage, prevFocusPage, nextPage, true);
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
        scrollPageSpreadCentered(pages[0]);
        syncSelectionActionsUI();
      }
      return true;
    }

    const refEl =
      getExplicitCurrentSubpage(curBook) ||
      explicitPage ||
      getExplicitCurrentSpread(curBook)[0] ||
      getCurrentSpread(curBook)[0] ||
      getCurrentPage(curBook) ||
      (selectionFocus && curBook.contains(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && curBook.contains(selectedEl) ? selectedEl : null);
    const refPage = resolvePageForEl(refEl);
    const curIdx = refPage ? pages.indexOf(refPage) : 0;
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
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

    const explicitSub = getExplicitCurrentSubpage(curBook);
    if (!explicitSub) {
      if (!extend && isBeforeFirst) {
        if (delta > 0) {
          setBeforeFirst(false);
          setCurrentSubpage(items[0]);
          scrollSubpageContextCentered(items[0]);
          syncSelectionActionsUI();
        }
        return true;
      }
      const scopePages = isSpreadMode()
        ? getCurrentSpread(curBook)
        : [getExplicitCurrentPage(curBook) || getCurrentPage(curBook)].filter(Boolean);
      if (scopePages.length > 0) {
        const scopeItems = scopePages.flatMap((p) =>
          Array.from(p.children).filter(
            (c) => c.tagName === 'IMG' || (c.matches && c.matches(INPUT_SELECTOR))
          )
        );
        if (scopeItems.length > 0) {
          const entryItem = delta < 0 ? scopeItems[0] : scopeItems[scopeItems.length - 1];
          if (extend) {
            setBeforeFirst(false);
            extendSelectionRangeOnChain(items, entryItem, null, entryItem, true);
          }
          setCurrentSubpage(entryItem);
          scrollSubpageContextCentered(entryItem);
          syncSelectionActionsUI();
          return true;
        }
        const boundaryPage = delta > 0 ? scopePages[scopePages.length - 1] : scopePages[0];
        let neighborItem = null;
        if (delta > 0) {
          neighborItem =
            items.find((it) => Boolean(boundaryPage.compareDocumentPosition(it) & Node.DOCUMENT_POSITION_FOLLOWING)) ||
            items[items.length - 1];
        } else {
          for (let i = items.length - 1; i >= 0; i--) {
            if (boundaryPage.compareDocumentPosition(items[i]) & Node.DOCUMENT_POSITION_PRECEDING) {
              neighborItem = items[i];
              break;
            }
          }
          if (!neighborItem && !extend) {
            setBeforeFirst(true);
            scrollSubpageContextCentered(items[0]);
            syncSelectionActionsUI();
            return true;
          }
        }
        if (neighborItem) {
          if (extend) {
            setBeforeFirst(false);
            extendSelectionRangeOnChain(items, neighborItem, null, neighborItem, true);
          }
          setCurrentSubpage(neighborItem);
          scrollSubpageContextCentered(neighborItem);
          syncSelectionActionsUI();
          return true;
        }
      }
      const fallbackItem = delta < 0 ? items[0] : items[items.length - 1];
      if (fallbackItem) {
        if (extend) {
          setBeforeFirst(false);
          extendSelectionRangeOnChain(items, fallbackItem, null, fallbackItem, true);
        }
        setCurrentSubpage(fallbackItem);
        scrollSubpageContextCentered(fallbackItem);
        syncSelectionActionsUI();
        return true;
      }
    }

    if (extend) {
      setBeforeFirst(false);
      const focus =
        explicitSub ||
        (selectionFocus && items.includes(selectionFocus) ? selectionFocus : null) ||
        (selectedEl && items.includes(selectedEl) ? selectedEl : null) ||
        getCurrentSubpage(curBook) ||
        items[0];
      const curIdx = Math.max(0, items.indexOf(focus));
      const nextItem = items[Math.max(0, Math.min(items.length - 1, curIdx + delta))];
      if (nextItem) {
        const hasSubSel = selectedEls.length > 0 && selectedEls.every((el) => items.includes(el));
        const continuingFromFocus = hasSubSel && selectionFocus === focus;
        const anchorEl =
          continuingFromFocus && selectionAnchor && items.includes(selectionAnchor)
            ? selectionAnchor
            : focus;
        const prevFocusEl = continuingFromFocus ? selectionFocus : null;
        extendSelectionRangeOnChain(items, anchorEl, prevFocusEl, nextItem, true);
        setCurrentSubpage(nextItem);
        scrollSubpageContextCentered(nextItem);
        syncSelectionActionsUI();
      }
      return true;
    }

    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        setCurrentSubpage(items[0]);
        scrollSubpageContextCentered(items[0]);
        syncSelectionActionsUI();
      }
      return true;
    }

    const refItem =
      explicitSub ||
      getCurrentSubpage(curBook) ||
      (selectionFocus && items.includes(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && items.includes(selectedEl) ? selectedEl : null);
    const curIdx = refItem ? items.indexOf(refItem) : 0;
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    if (safeIdx === 0 && delta < 0) {
      setBeforeFirst(true);
      scrollSubpageContextCentered(items[0]);
      syncSelectionActionsUI();
      return true;
    }
    const nextItem = items[Math.max(0, Math.min(items.length - 1, safeIdx + delta))];
    if (nextItem) {
      setCurrentSubpage(nextItem);
      scrollSubpageContextCentered(nextItem);
      syncSelectionActionsUI();
    }
    return true;
  }

  function getOverlayGridItems() {
    return getTrayItems();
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

    if (!extend && selectedEls.length > 0 && !selectionLockedForMulti) {
      clearSelectionKeepCursor();
    }

    const focus =
      (overlayCursorEl && items.includes(overlayCursorEl) ? overlayCursorEl : null) ||
      (selectionFocus && items.includes(selectionFocus) ? selectionFocus : null) ||
      (selectedEl && items.includes(selectedEl) ? selectedEl : null);

    if (!focus) {
      const first = delta >= 0 ? items[0] : items[items.length - 1];
      setOverlayCursor(first);
      if (extend) {
        setSelected(first, 'after', null);
        selectionLockedForMulti = true;
      }
      scrollElementCenteredVerticalInstant(first);
      hydrateActiveTray();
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
      const hasSel = selectedEls.length > 0 && selectedEls.every((el) => items.includes(el));
      const continuingFromFocus = hasSel && selectionFocus === focus;
      const anchorEl =
        continuingFromFocus && selectionAnchor && items.includes(selectionAnchor)
          ? selectionAnchor
          : focus;
      const prevFocusEl = continuingFromFocus ? selectionFocus : null;
      extendSelectionRangeOnChain(items, anchorEl, prevFocusEl, nextItem, true);
    }
    setOverlayCursor(nextItem);
    scrollElementCenteredVerticalInstant(nextItem);
    hydrateActiveTray();
    return true;
  }

  function navigateActiveView(axis, delta, extend = false) {
    if (isTextInsertionMode()) return false;
    const trayKey = getActiveTrayKey();
    if (trayKey) {
      return navigateOverlayGrid(axis === 'high' ? 'y' : 'x', delta, extend);
    }
    if (isOverlayOpen()) return false;
    if (
      !extend &&
      selectedEls.length > 0 &&
      (!selectionLockedForMulti || selectedEls.some((el) => classesContainer.contains(el)))
    ) {
      clearSelectionKeepCursor();
    }
    if (isBookMode()) {
      return axis === 'high'
        ? navigateBooksByDelta(delta, extend)
        : navigateGroupSpreadsByDelta(delta, extend);
    }
    if (isSpreadMode()) {
      return axis === 'high'
        ? navigateElementsSpreadsByDelta(delta, extend)
        : navigateElementsPagesByDelta(delta, extend);
    }
    if (isPageMode()) {
      return axis === 'high'
        ? navigateElementsPagesByDelta(delta, extend)
        : navigateSubpagesByDelta(delta, extend);
    }
    return false;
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
    const editableSel = `${CLASS_ITEM_SELECTOR}, .marginclass, .thresholdclass`;
    const active = document.activeElement;
    if (active && active !== document.body && (active.isContentEditable || active.tagName === 'INPUT')) {
      const found = active.closest && active.closest(editableSel);
      if (found && classesContainer.contains(found)) return found;
    }
    if (writableEl && writableEl.matches(editableSel) && classesContainer.contains(writableEl)) {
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

    const mountOffscreenPdfPages = (rawPages) => {
      const chunks = [];
      for (const p of rawPages) {
        const ownerBook = p.closest('.book') || null;
        const last = chunks[chunks.length - 1];
        if (last && last.ownerBook === ownerBook) {
          last.pages.push(p);
        } else {
          chunks.push({ ownerBook, pages: [p] });
        }
      }
      if (chunks.length === 0) return [];
      tempWrapper = document.createElement('div');
      tempWrapper.style.cssText =
        'position:fixed;left:-99999px;top:0;width:800px;--book-col-width:800px;--layout-page-width:400px;visibility:hidden;pointer-events:none;';
      for (const chunk of chunks) {
        const clonedBook = buildFlattenedBookFromPages(chunk.pages, {
          forPublish: false,
          wrapInSignature: true,
        });
        if (clonedBook) tempWrapper.appendChild(clonedBook);
      }
      document.body.appendChild(tempWrapper);
      return Array.from(tempWrapper.querySelectorAll('.page:not(.ghost)'));
    };

    if (isArchiveReaderOpen() && archiveReaderBooks) {
      pages = Array.from(archiveReaderBooks.querySelectorAll('.page:not(.ghost)'));
    } else if (isSharePreview) {
      const curBook = getCurrentBook();
      if (curBook) {
        pages = Array.from(curBook.querySelectorAll('.page:not(.ghost)'));
      }
    } else {
      const target = getShareTarget();
      if (!target) return;

      let targetPages = [];
      if (target.kind === 'selection') {
        targetPages = target.pages || [];
      } else if (target.kind === 'signature' && target.sigEl) {
        targetPages = getRealPages(target.sigEl);
      } else if (target.kind === 'book' && target.bookEl) {
        targetPages = getBookPages(target.bookEl);
      }

      if (targetPages.length === 0) return;

      const curBook = getCurrentBook();
      const allInLiveCurrentBook =
        arePagesInView() &&
        Boolean(curBook) &&
        targetPages.every((p) => curBook.contains(p));

      if (allInLiveCurrentBook) {
        pages = targetPages;
      } else {
        pages = mountOffscreenPdfPages(targetPages);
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
      setButtonIcon(pdfBtn, 'download');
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
      msg.textContent = '';
      booksContainer.replaceChildren(msg);

      try {
        const data = cloud ? await cloud.loadShare(shareParam) : null;
        if (!data || !data.bookHtml) {
          window.location.replace('./');
          return;
        }
        if (data.title) {
          document.title = `${data.title} - altcomics`;
        }
        if (!getSavedColorScheme()) {
          setColorScheme(data.colorScheme || 'light');
        }
        userClassesStyle.textContent = data.classesCss || '';

        const temp = document.createElement('div');
        temp.appendChild(parseHtmlForLiveDom(data.bookHtml));
        const bookEl = temp.querySelector('.book') || temp.firstElementChild;
        if (!bookEl) {
          window.location.replace('./');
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

        const existingSigs = Array.from(bookEl.querySelectorAll(':scope > .signature'));
        if (existingSigs.length > 0) {
          const flatPages = [];
          for (const sigEl of existingSigs) {
            if (sigEl.classList.contains('newsignature') || sigEl.classList.contains('pending-new-sig')) {
              sigEl.remove();
              continue;
            }
            const sigCustomClasses = getCustomClasses(sigEl, SIGNATURE_SYSTEM_CLASSES);
            for (const p of Array.from(sigEl.querySelectorAll(':scope > .page:not(.ghost)'))) {
              applySignatureClassesToPage(p, sigCustomClasses);
              delete p.dataset.signatureStart;
              delete p.dataset.signatureStartSpread;
              delete p.dataset.signatureClass;
              flatPages.push(p);
            }
            sigEl.remove();
          }
          bookEl.append(...flatPages);
        } else {
          const directPages = Array.from(bookEl.querySelectorAll(':scope > .page:not(.ghost)'));
          let activeSigClasses = [];
          for (const p of directPages) {
            if (p.dataset.signatureStart === '1') {
              activeSigClasses = p.dataset.signatureClass
                ? p.dataset.signatureClass
                    .split(/\s+/)
                    .map((c) => c.trim())
                    .filter(Boolean)
                : [];
            }
            if (activeSigClasses.length > 0) {
              applySignatureClassesToPage(p, activeSigClasses);
            }
            delete p.dataset.signatureStart;
            delete p.dataset.signatureStartSpread;
            delete p.dataset.signatureClass;
          }
        }

        migrateLegacyPageNumbers(bookEl);
        syncBookPageLayout(bookEl);
        const existingDescEl = bookEl.querySelector(':scope > .book-description');
        const descText = normalizeBookDescription(
          (existingDescEl ? existingDescEl.textContent : '') || bookEl.dataset.bookDescription || ''
        );
        if (descText) {
          const descNode = existingDescEl || document.createElement('div');
          descNode.className = 'book-description';
          descNode.textContent = descText;
          bookEl.appendChild(descNode);
        } else if (existingDescEl) {
          existingDescEl.remove();
        }
        booksContainer.replaceChildren(bookEl);
        if (window.BookApp && window.BookApp.reader) {
          if (typeof window.BookApp.reader.syncThresholdSvgFilters === 'function') {
            window.BookApp.reader.syncThresholdSvgFilters(userClassesStyle.textContent || '');
          }
          if (typeof window.BookApp.reader.syncReaderPageNumberBounds === 'function') {
            window.BookApp.reader.syncReaderPageNumberBounds(bookEl);
          }
          window.BookApp.reader.applyPublishedImageUrls(bookEl);
          window.BookApp.reader.attachZoomHighResLoader(booksContainer);
        } else {
          bookEl.querySelectorAll('img').forEach((img) => {
            if (img.dataset.r2Url) {
              const isSpread =
                img.classList.contains('spread-left') || img.classList.contains('spread-right');
              img.setAttribute(
                'src',
                storage.getPublishedDisplayUrl(img.dataset.r2Url, { spread: isSpread })
              );
            } else if (img.dataset.extFull || img.dataset.extThumb) {
              img.setAttribute('src', img.dataset.extFull || img.dataset.extThumb);
            }
          });
        }
      } catch (err) {
        console.error('Failed to load shared book:', err);
        msg.textContent = 'Unable to load shared book.';
      }
    })();

    return;
  }

  if (breadcrumbHomeLink) {
    breadcrumbHomeLink.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.stopPropagation();
      closeBookMetaPopover({ commit: true });
      saveLocationMemoryNow();
    });
  }

  if (breadcrumbSectionBtn) {
    breadcrumbSectionBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (breadcrumbSectionBtn.disabled) return;
      if (document.body.classList.contains('system-open')) {
        closeSystemOverlay();
        return;
      }
      if (
        document.body.classList.contains('storage-open') ||
        document.body.classList.contains('trash-open')
      ) {
        closeStorageToSavedView();
        return;
      }
      if (isArchiveReaderOpen()) {
        closeArchiveReader();
        return;
      }
      if (!isArchivesMode() && !isBookMode()) {
        setViewMode('book');
      }
    });
  }

  function getCurrentLocation() {
    if (document.body.classList.contains('storage-open')) return 'storage';
    if (document.body.classList.contains('trash-open')) return 'trash';
    return 'home';
  }

  function switchLocation(targetLoc) {
    const curLoc = getCurrentLocation();
    const inModalOverlay = document.body.classList.contains('system-open');

    if (targetLoc === 'storage' && curLoc === 'storage' && !inModalOverlay) {
      if (document.body.classList.contains('storage-class-filter')) {
        closeStorageClassFilter();
        hydrateActiveTray('storage');
        return;
      }
      closeStorageToSavedView();
      return;
    }

    if (targetLoc === 'trash' && curLoc === 'trash' && !inModalOverlay) {
      switchLocation('storage');
      return;
    }

    if (targetLoc === curLoc && !inModalOverlay) {
      return;
    }

    if ((curLoc === 'storage' || curLoc === 'trash') && !inModalOverlay) {
      saveCurrentStorageViewMemory();
    }
    if (curLoc === 'home' && !inModalOverlay) {
      if (targetLoc === 'storage' || targetLoc === 'trash') {
        captureStorageReturnState();
      }
    }
    if (targetLoc === 'home') {
      storageReturnState = null;
    }

    resetCustomZoom({ preserveScroll: false });

    clearShiftToggle();
    closeTopMenu();
    closeClassesDrawer(targetLoc === 'storage' || targetLoc === 'trash');
    closeStorageClassFilter();
    if (isBookMode()) {
      discardPendingNewBooks({ preserveScroll: true });
      discardPendingNewSignatures();
    }

    const targetTray = targetLoc;
    unloadAllTrays(targetTray);

    document.body.classList.remove(
      'trash-open',
      'storage-open',
      'system-open'
    );
    if (targetLoc === 'storage') {
      document.body.classList.add('storage-open');
    } else if (targetLoc === 'trash') {
      document.body.classList.add('trash-open');
    }

    syncTimedBookShelves({ persist: true });
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);

    if (targetLoc === 'storage' || targetLoc === 'trash') {
      restoreStorageViewMemory();
      hydrateActiveTray(targetTray);
      if (targetLoc === 'storage') {
        const user = cloud ? cloud.getCurrentUser() : null;
        if (user && user.emailVerified && shouldImportR2ForUser(user.uid)) {
          void importR2ImagesIntoStorage({ silent: true });
        }
      }
      syncCurrentViewUrl();
      scheduleSaveLocationMemory();
      return;
    }

    setViewMode(determineInitialViewMode(), {
      skipSaveMemory: curLoc === 'storage' || curLoc === 'trash',
    });
    syncClassSelectionUI();
    scheduleSaveLocationMemory();
  }

  function canPasteAt(position = 'after') {
    if (isArchivesMode() || isArchiveReaderOpen()) return false;
    const inBlockedOverlay =
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('system-open');
    if (inBlockedOverlay) return false;
    const hasInternalClip = Boolean(currentClipboardId && clipboardPool[currentClipboardId]);
    if (!hasInternalClip && !isCoarseOrMobileViewport()) return false;
    return Boolean(resolvePasteAnchor(position)?.anchorEl);
  }

  const COMMANDS = {
    undo: {
      canRun: () => !isArchivesMode() && !isArchiveReaderOpen() && historyIndex > 0,
      run() {
        setWritable(null);
        restoreHistory(historyIndex - 1);
        return true;
      },
    },
    redo: {
      canRun: () => !isArchivesMode() && !isArchiveReaderOpen() && historyIndex < history.length - 1,
      run() {
        setWritable(null);
        restoreHistory(historyIndex + 1);
        return true;
      },
    },
    copy: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen() && getEffectiveActionTargets().targets.length > 0,
      run({ clipboardData = null } = {}) {
        setWritable(null);
        const clip = buildClipboardDataForSelection(false);
        if (!clip) return false;
        const clipId = setClipboard(clip);
        if (clipboardData) lastSystemClipId = clipId;
        if (history[historyIndex]) {
          history[historyIndex].clipboardId = clipId;
          history[historyIndex].pendingCut = null;
        }
        scheduleSaveToDB();
        if (clipboardData && clipId) writeClipToDataTransfer(clipboardData, clipId, clip);
        return true;
      },
    },
    cut: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen() && canDeleteSelectedElement(),
      run({ clipboardData = null } = {}) {
        setWritable(null);
        if (!canDeleteSelectedElement()) return false;
        const effective = getEffectiveActionTargets();
        const cutTargets = effective.targets.filter(
          (el) => el !== storageContainer && !el.classList.contains('newclass') && canDeleteSingleElement(el)
        );
        if (cutTargets.length === 0) return false;
        const clip = buildClipboardDataForSelection(true);
        if (!clip) return false;
        const clipId = setClipboard(clip);
        setPendingCutState(clipId, cutTargets);
        if (clipboardData) lastSystemClipId = clipId;
        if (history[historyIndex]) {
          history[historyIndex].clipboardId = clipId;
          history[historyIndex].pendingCut = capturePendingCutState();
        }
        scheduleSaveToDB();
        if (clipboardData && clipId) writeClipToDataTransfer(clipboardData, clipId, clip);
        return true;
      },
    },
    paste: {
      canRun: ({ position = 'after' } = {}) => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen() && canPasteAt(position),
      run({ position = 'after' } = {}) {
        return pasteFromToolbar(position);
      },
    },
    delete: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen() && canDeleteSelectedElement(),
      run() {
        setWritable(null);
        deleteSelectedElement();
        return true;
      },
    },
    selectToggle: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen() && !isTextInsertionMode(),
      run() {
        return toggleSelectCurrentItem();
      },
    },
    selectAll: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen() && !isTextInsertionMode(),
      run() {
        const ok = selectAllAtFocusLevel();
        if (ok && selectedEls.length > 0) selectionLockedForMulti = true;
        return ok;
      },
    },
    newItem: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen(),
      run({ kind = 'auto', position = 'after' } = {}) {
        if (kind === 'auto') {
          addItemForCurrentMode(position);
          return true;
        }
        if (document.body.classList.contains('storage-open') && kind !== 'spread') {
          const storageImgs = getSelectedStorageImages();
          if (storageImgs.length > 0) addStorageImagesAsNewLevel(storageImgs, position);
          return true;
        }
        if (isOverlayOpen()) return false;
        const forceFirst = isBeforeFirst;
        const effectivePos = forceFirst ? 'before' : position;
        if (kind === 'book') addNewBookInBookMode(effectivePos, forceFirst);
        else if (kind === 'group') addPendingNewSignature(effectivePos, forceFirst);
        else if (kind === 'spread') addPageRelativeToSelectionOrView(effectivePos, 2, forceFirst);
        else if (kind === 'page') addPageRelativeToSelectionOrView(effectivePos, 1, forceFirst);
        return true;
      },
    },
    upload: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen() && canAddImageInCurrentView(),
      run() {
        if (!canAddImageInCurrentView()) return false;
        pendingImageInsert = resolveAddInsertTarget();
        imageFileInput.value = '';
        imageFileInput.click();
        return true;
      },
    },
    cycleView: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen(),
      run() {
        cycleViewMode();
        return true;
      },
    },
    toggleStorage: {
      canRun: () => !isSharePreview && !isArchivesMode() && !isArchiveReaderOpen(),
      run() {
        return toggleStorageView();
      },
    },
    toggleSpread: {
      canRun: () => !isSharePreview && !isOverlayOpen() && !spreadBtn.disabled,
      run() {
        setWritable(null);
        if (selectedEls.some((el) => classesContainer.contains(el))) {
          clearSelectionKeepCursor();
        }
        convertSelectedPagesToSpreads();
        syncSpreadToggleUI();
        syncClassSelectionUI();
        syncSelectionActionsUI();
        return true;
      },
    },
    toggleViewClasses: {
      canRun: () => !isSharePreview && !isOverlayOpen() && !isArchivesMode() && !isArchiveReaderOpen(),
      run() {
        setWritable(null);
        if (selectedEls.some((el) => classesContainer.contains(el))) {
          clearSelectionKeepCursor();
        }
        toggleShowAllClasses();
        clampDropdownAboveBottomDock(classesDrawer, classesBody, false);
        syncSelectionActionsUI();
        return true;
      },
    },
    togglePageNumbers: {
      canRun: () => !isSharePreview && getSelectedPageNumberTargets().length > 0,
      run() {
        const targets = getSelectedPageNumberTargets();
        if (targets.length === 0) {
          syncPageNumbersToggleUI();
          return false;
        }
        const pageNumCls = findOrEnsurePageNumberClass();
        toggleClassOnElements(pageNumCls, targets);
        return true;
      },
    },
    switchLocation: {
      run({ location }) {
        switchLocation(location);
        return true;
      },
    },
  };

  function runCommand(id, ctx = {}) {
    const cmd = COMMANDS[id];
    if (!cmd) return false;
    if (typeof cmd.canRun === 'function' && !cmd.canRun(ctx)) return false;
    return Boolean(cmd.run(ctx));
  }

  bindActionButton(undoBtn, () => runCommand('undo'));
  bindActionButton(redoBtn, () => runCommand('redo'));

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

    if (srcEl.classList.contains('book')) {
      setViewMode('book', { targetBook: srcEl });
      setCurrentBook(srcEl);
      setSelected(srcEl);
      scrollBookCenteredHorizontalInstant(srcEl);
    } else if (srcEl.classList.contains('signature')) {
      setViewMode('book', { targetBook: ownerBook, targetSig: srcEl });
      if (ownerBook) scrollBookCenteredHorizontalInstant(ownerBook);
      setCurrentGroupItem(srcEl);
      setSelected(srcEl);
      scrollElementCenteredVerticalInstant(srcEl);
    } else if (srcEl.classList.contains('page')) {
      if (isUngroupedPage(srcEl)) {
        setViewMode('book', { targetBook: ownerBook, targetPage: srcEl });
        if (ownerBook) scrollBookCenteredHorizontalInstant(ownerBook);
        setCurrentGroupItem(srcEl);
        setSelected(srcEl);
        scrollElementCenteredVerticalInstant(srcEl);
      } else {
        setViewMode('spread', { targetBook: ownerBook, targetPage: srcEl });
        setCurrentPage(srcEl);
        scrollSpreadPagesIntoViewInstant(getSpreadPagesForPage(srcEl));
      }
    } else {
      const ownerPage = srcEl.closest('.page:not(.ghost)');
      setViewMode('spread', { targetBook: ownerBook, targetPage: ownerPage, targetSubpage: srcEl });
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

    const scopeShelf = getStorageScopeShelf();
    const scopedBooks = getBooks().filter((b) => isBookInShelf(b, scopeShelf));
    const matchedSet = new Set();
    const matched = [];
    for (const cls of storageClassFilter.classNames) {
      const targetInfo = getClassTargetInfoForName(cls);
      const maxLevel = targetInfo ? targetInfo.maxLevel : 3;
      const candidates = [];
      if (maxLevel === 0) {
        candidates.push(...scopedBooks);
      } else if (maxLevel === 1) {
        scopedBooks.forEach((b) => {
          b.querySelectorAll('.signature:not(.newsignature):not(.ungrouped)').forEach((s) =>
            candidates.push(s)
          );
        });
      } else if (maxLevel === 2) {
        scopedBooks.forEach((b) => {
          b.querySelectorAll('.page:not(.ghost)').forEach((p) => candidates.push(p));
        });
      } else {
        const wantAll =
          !targetInfo ||
          targetInfo.targets.length === 0 ||
          targetInfo.targets.includes('child');
        const wantImg = wantAll || targetInfo.targets.includes('img');
        const wantP = wantAll || targetInfo.targets.includes('p');
        scopedBooks.forEach((b) => {
          if (wantImg) b.querySelectorAll('.page:not(.ghost) > img').forEach((img) => candidates.push(img));
          if (wantP) b.querySelectorAll(`.page:not(.ghost) > ${INPUT_SELECTOR}`).forEach((p) => candidates.push(p));
        });
      }
      for (const el of candidates) {
        if (el.classList.contains('ghost') || el.classList.contains('newsignature')) continue;
        if (el.tagName === 'IMG' && el.classList.contains('spread-right')) continue;
        if (getEffectiveClassState(el, cls) && !matchedSet.has(el)) {
          matchedSet.add(el);
          matched.push(el);
        }
      }
    }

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
      closeStorageToSavedView();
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
      .map((el) => getUserClassDisplayName(el) || el.dataset.className)
      .join(', ');

    if (!isOverlayOpen()) {
      captureStorageReturnState();
    }
    closeTopMenu();
    closeClassesDrawer(true);
    if (isBookMode()) {
      discardPendingNewBooks({ preserveScroll: true });
      discardPendingNewSignatures();
    }

    storageClassFilter = { classNames, label };
    unloadTrayImages(storageContainer);
    unloadTrayImages(trashContainer);
    document.body.classList.remove('trash-open', 'system-open');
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

  storageClassView.addEventListener('dblclick', (e) => {
    const card = e.target && e.target.closest ? e.target.closest('.class-result-item') : null;
    if (!card || !storageClassView.contains(card)) return;
    e.stopPropagation();
    const srcEl = classResultSourceMap.get(card);
    if (srcEl) jumpToClassResultSource(srcEl);
  });

  const comboFlashTimers = new WeakMap();
  function flashComboButton(el, durationMs = 240) {
    if (!el) return;
    el.classList.add('combo-flash');
    const prevTimer = comboFlashTimers.get(el);
    if (prevTimer) clearTimeout(prevTimer);
    comboFlashTimers.set(
      el,
      setTimeout(() => {
        comboFlashTimers.delete(el);
        el.classList.remove('combo-flash');
      }, durationMs)
    );
  }

  function triggerComboHighlight(btn) {
    flashComboButton(btn);
  }

  function resolveClipboardForPaste(clipId, { forceCopy = false } = {}) {
    if (!clipId) return null;
    const rawClip = clipboardPool[clipId] || null;
    if (!rawClip) return null;
    if (rawClip.isCut && (forceCopy || currentClipboardId !== clipId)) {
      return { ...rawClip, isCut: false };
    }
    return rawClip;
  }

  function pasteFromClipboardId(anchorEl, clipId, opts = {}) {
    const clip = resolveClipboardForPaste(clipId, { forceCopy: Boolean(opts.forceCopy) });
    if (!clip || !anchorEl) return false;
    return Boolean(
      pasteInternalItem(anchorEl, clip, clipId, {
        preserveEmptySelection: Boolean(opts.preserveEmptySelection),
        hasExplicitSelection: opts.hasExplicitSelection,
        position: opts.position,
      })
    );
  }

  async function materializeExternalClipboardImages(extImgs) {
    const fileItems = extImgs.filter((item) => item.type === 'file' && item.file);
    const savedByFile = new Map();
    if (fileItems.length > 0) {
      const readResults = await Promise.allSettled(
        fileItems.map(async (item) => {
          const buffer = await item.file.arrayBuffer();
          if (!buffer || buffer.byteLength === 0) throw new Error('Empty image file');
          const blob = new Blob([buffer], { type: item.file.type || '' });
          try {
            Object.defineProperty(blob, 'name', {
              value: item.file.name || '',
              configurable: true,
            });
          } catch (_) {}
          return { item, blob };
        })
      );
      for (const res of readResults) {
        if (res.status !== 'fulfilled') continue;
        try {
          const saved = await storage.saveBlob(res.value.blob, { deferUpload: true });
          savedByFile.set(res.value.item, saved);
        } catch (err) {
          console.warn('Failed to save pasted image locally:', err);
        }
      }
    }

    const imgNodes = [];
    for (const item of extImgs) {
      if (item.type === 'file') {
        const saved = savedByFile.get(item);
        if (!saved) continue;
        imgNodes.push(
          createImgElement({
            imgId: saved.imgId,
            url: saved.url,
            r2Url: saved.r2Url || null,
            r2Key: saved.r2Key || null,
            filename: saved.filename || (item.file && item.file.name) || '',
          })
        );
      } else {
        imgNodes.push(createImgElement(item));
      }
    }
    return imgNodes;
  }

  let mobilePasteCatcher = null;
  let mobilePasteContext = null;

  function closeMobilePasteCatcher() {
    if (mobilePasteCatcher) {
      try {
        mobilePasteCatcher.remove();
      } catch (_) {}
      mobilePasteCatcher = null;
    }
    mobilePasteContext = null;
  }

  function openMobilePasteCatcher({ x, y, position = 'after', anchorEl = null, hasExplicitSelection = false, forceBefore = false } = {}) {
    closeMobilePasteCatcher();
    const resolved = anchorEl
      ? { anchorEl, hasExplicitSelection, forceBefore }
      : resolvePasteAnchor(position);
    if (!resolved || !resolved.anchorEl) return false;

    mobilePasteContext = {
      position: resolved.forceBefore ? 'before' : position,
      anchorEl: resolved.anchorEl,
      hasExplicitSelection: Boolean(resolved.hasExplicitSelection),
      forceBefore: Boolean(resolved.forceBefore),
    };

    const el = document.createElement('div');
    el.className = 'mobile-paste-catcher';
    el.contentEditable = 'true';
    el.setAttribute('inputmode', 'none');
    el.setAttribute('role', 'textbox');
    el.setAttribute('aria-label', 'Paste from clipboard');
    el.dataset.placeholder = 'tap & paste';
    const vw = window.innerWidth || 375;
    const vh = window.innerHeight || 667;
    const clampedX = Math.max(76, Math.min(vw - 76, typeof x === 'number' ? x : vw / 2));
    const clampedY = Math.max(56, Math.min(vh - 140, typeof y === 'number' ? y : vh - 170));
    el.style.left = `${Math.round(clampedX)}px`;
    el.style.top = `${Math.round(clampedY)}px`;

    el.addEventListener('blur', () => {
      setTimeout(() => {
        if (mobilePasteCatcher === el && document.activeElement !== el) {
          closeMobilePasteCatcher();
        }
      }, 120);
    });
    el.addEventListener('input', () => {
      // Clear any accidental typing if user taps keyboard
      if (el.textContent) el.textContent = '';
    });

    document.body.appendChild(el);
    mobilePasteCatcher = el;
    try {
      el.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch (_) {}
    return true;
  }

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (mobilePasteCatcher && e.target !== mobilePasteCatcher && !mobilePasteCatcher.contains(e.target)) {
        closeMobilePasteCatcher();
      }
    },
    true
  );

  function pasteTextOrImagesIntoAnchor(
    target,
    { extImgs = [], plainText = '', internalClipId = '', position = 'after', hasExplicitSelection = false, forceBefore = false }
  ) {
    if (!target || trashContainer.contains(target)) return false;
    const effectivePosition = forceBefore ? 'before' : position;

    if (internalClipId && clipboardPool[internalClipId]) {
      if (
        pasteFromClipboardId(target, internalClipId, {
          preserveEmptySelection: !hasExplicitSelection,
          hasExplicitSelection,
          position: effectivePosition,
        })
      ) {
        if (forceBefore) setBeforeFirst(false);
        return true;
      }
    }

    if (extImgs && extImgs.length > 0) {
      materializeExternalClipboardImages(extImgs)
        .then((imgNodes) => {
          if (imgNodes.length === 0) return;
          if (
            pasteImagesAsPages(target, imgNodes, {
              position: effectivePosition,
              preserveEmptySelection: !hasExplicitSelection,
              hasExplicitSelection,
            }) &&
            forceBefore
          ) {
            setBeforeFirst(false);
          }
          if (imgNodes.some((n) => n.dataset && n.dataset.imgId && !n.dataset.r2Url)) {
            enqueueBackgroundR2Upload();
          }
        })
        .catch((err) => console.warn('Paste image failed:', err));
      return true;
    }

    const trimmedText = (plainText || '').trim();
    if (!trimmedText) return false;

    const isBooksBox = target === booksContainer;
    const isBookTarget = target.classList && target.classList.contains('book');
    const isSigTarget =
      target.classList &&
      target.classList.contains('signature') &&
      !target.classList.contains('newsignature');
    const isPendingSigTarget = isSigTarget && target.classList.contains('pending-new-sig');
    const isPage =
      target.classList &&
      target.classList.contains('page') &&
      !target.classList.contains('ghost');
    const isImg = target.tagName === 'IMG';
    const isInput = target.matches && target.matches(INPUT_SELECTOR);
    const isStorageTarget = target === storageContainer || storageContainer.contains(target);

    if (isBooksBox && isBookMode()) {
      const page = createPage();
      const input = createInputDiv();
      input.textContent = plainText;
      page.appendChild(input);
      return insertNewBookWithPagesAtPreselected([page], {
        position: effectivePosition,
        preserveEmptySelection: !hasExplicitSelection,
      });
    }

    if (!isStorageTarget && (isBookTarget || isSigTarget || isPage || isImg || isInput)) {
      const usingViewportFallback = !hasExplicitSelection && arePagesInView();
      const viewportFallbackPages = usingViewportFallback ? getCurrentEditableSpreadPagesInView() : [];
      const textTarget =
        usingViewportFallback && viewportFallbackPages.length > 0
          ? viewportFallbackPages[0]
          : target;
      const beforeNode = isPage && !usingViewportFallback ? selectedInsertBefore : null;
      let createdInput = null;
      recordChange(
        () => {
          const input = createInputDiv();
          input.textContent = plainText;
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
      return true;
    }

    return false;
  }

  async function readSystemClipboardPayload() {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      return { ok: false, blocked: true, extImgs: [], plainText: '', internalClipId: '' };
    }
    let htmlText = '';
    let plainText = '';
    let uriList = '';
    let internalClipId = '';
    const files = [];

    if (typeof navigator.clipboard.read === 'function') {
      try {
        const clipItems = await navigator.clipboard.read();
        for (const item of clipItems) {
          const types = Array.from(item.types || []);
          if (types.includes(CLIPBOARD_MIME) && !internalClipId) {
            try {
              const b = await item.getType(CLIPBOARD_MIME);
              internalClipId = (await b.text()).trim();
            } catch (_) {}
          }
          if (types.includes('text/html') && !htmlText) {
            try {
              const b = await item.getType('text/html');
              htmlText = await b.text();
            } catch (_) {}
          }
          if (types.includes('text/uri-list') && !uriList) {
            try {
              const b = await item.getType('text/uri-list');
              uriList = await b.text();
            } catch (_) {}
          }
          if (types.includes('text/plain') && !plainText) {
            try {
              const b = await item.getType('text/plain');
              plainText = await b.text();
            } catch (_) {}
          }
          const imgType = types.find((t) => t.startsWith('image/'));
          if (imgType) {
            try {
              const blob = await item.getType(imgType);
              if (blob && blob.size > 0) {
                const ext = imgType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
                const file =
                  typeof File === 'function'
                    ? new File([blob], `pasted.${ext}`, { type: imgType })
                    : blob;
                files.push(file);
              }
            } catch (_) {}
          }
        }
        const dtLike = {
          getData(mime) {
            if (mime === 'text/html') return htmlText;
            if (mime === 'text/plain') return plainText;
            if (mime === 'text/uri-list') return uriList;
            if (mime === CLIPBOARD_MIME) return internalClipId;
            return '';
          },
          files,
          items: [],
        };
        const extImgs = extractExternalImagesFromClipboard(dtLike);
        return { ok: true, blocked: false, extImgs, plainText, internalClipId };
      } catch (_) {
        // Fall back to readText below
      }
    }

    if (typeof navigator.clipboard.readText === 'function') {
      try {
        plainText = (await navigator.clipboard.readText()) || '';
        const dtLike = {
          getData(mime) {
            if (mime === 'text/plain') return plainText;
            return '';
          },
          files: [],
          items: [],
        };
        const extImgs = extractExternalImagesFromClipboard(dtLike);
        return { ok: true, blocked: false, extImgs, plainText, internalClipId: '' };
      } catch (_) {
        return { ok: false, blocked: true, extImgs: [], plainText: '', internalClipId: '' };
      }
    }

    return { ok: false, blocked: true, extImgs: [], plainText: '', internalClipId: '' };
  }

  function pasteFromToolbar(position) {
    setWritable(null);
    const resolved = resolvePasteAnchor(position);
    if (!resolved || !resolved.anchorEl) return false;
    const effectivePos = resolved.forceBefore ? 'before' : position;
    const clipId = currentClipboardId;
    const hasInternal = Boolean(clipId && clipboardPool[clipId]);
    const preferSystem = !hasInternal || leftPageSinceInternalCopy;

    if (preferSystem && typeof navigator !== 'undefined' && navigator.clipboard) {
      readSystemClipboardPayload().then((payload) => {
        const hasSystemContent = Boolean(
          payload &&
            (payload.internalClipId ||
              (payload.extImgs && payload.extImgs.length > 0) ||
              (payload.plainText && payload.plainText.trim()))
        );
        if (hasSystemContent) {
          pasteTextOrImagesIntoAnchor(resolved.anchorEl, {
            extImgs: payload.extImgs,
            plainText: payload.plainText,
            internalClipId: payload.internalClipId,
            position: effectivePos,
            hasExplicitSelection: resolved.hasExplicitSelection,
            forceBefore: resolved.forceBefore,
          });
          return;
        }
        if (hasInternal && currentClipboardId && clipboardPool[currentClipboardId]) {
          const didPaste = pasteFromClipboardId(resolved.anchorEl, currentClipboardId, {
            preserveEmptySelection: !resolved.hasExplicitSelection,
            hasExplicitSelection: resolved.hasExplicitSelection,
            position: effectivePos,
          });
          if (didPaste && resolved.forceBefore) setBeforeFirst(false);
          return;
        }
        if (payload && payload.blocked && isCoarseOrMobileViewport()) {
          const btnEl = position === 'before' ? pasteBeforeBtn : pasteBtn;
          const rect = btnEl ? btnEl.getBoundingClientRect() : null;
          openMobilePasteCatcher({
            x: rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
            y: rect ? rect.top - 48 : window.innerHeight - 160,
            position: effectivePos,
            anchorEl: resolved.anchorEl,
            hasExplicitSelection: resolved.hasExplicitSelection,
            forceBefore: resolved.forceBefore,
          });
        }
      });
      return true;
    }

    if (!hasInternal) {
      if (isCoarseOrMobileViewport()) {
        const btnEl = position === 'before' ? pasteBeforeBtn : pasteBtn;
        const rect = btnEl ? btnEl.getBoundingClientRect() : null;
        return openMobilePasteCatcher({
          x: rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
          y: rect ? rect.top - 48 : window.innerHeight - 160,
          position: effectivePos,
          anchorEl: resolved.anchorEl,
          hasExplicitSelection: resolved.hasExplicitSelection,
          forceBefore: resolved.forceBefore,
        });
      }
      return false;
    }

    const didPaste = pasteFromClipboardId(resolved.anchorEl, clipId, {
      preserveEmptySelection: !resolved.hasExplicitSelection,
      hasExplicitSelection: resolved.hasExplicitSelection,
      position: effectivePos,
    });
    if (didPaste && resolved.forceBefore) {
      setBeforeFirst(false);
    }
    return didPaste;
  }

  bindActionButton(copyBtn, () => runCommand('copy'), { combo: { ctrl: true } });
  bindActionButton(cutBtn, () => runCommand('cut'), { combo: { ctrl: true } });
  bindActionButton(pasteBtn, () => runCommand('paste', { position: 'after' }), { combo: { ctrl: true } });
  bindActionButton(pasteBeforeBtn, () => runCommand('paste', { position: 'before' }), {
    combo: { ctrl: true, shift: true },
  });


  function finishEditingInput(activeInput) {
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
  }

  function handleEnterKey(mod, shift, fromButton = false) {
    if (isSharePreview) return false;

    if (isTextInsertionMode()) {
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
        if (!fromButton) return false;
        if (activeEl.tagName === 'INPUT' && activeEl.form) {
          if (typeof activeEl.form.requestSubmit === 'function') {
            activeEl.form.requestSubmit();
          } else {
            activeEl.form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
          }
          return true;
        }
        if (activeEl.tagName === 'TEXTAREA') {
          const start = activeEl.selectionStart ?? activeEl.value.length;
          const end = activeEl.selectionEnd ?? start;
          activeEl.value = activeEl.value.slice(0, start) + '\n' + activeEl.value.slice(end);
          activeEl.selectionStart = activeEl.selectionEnd = start + 1;
          activeEl.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
        return false;
      }

      const activeClass = getActiveEditableClass();
      if (activeClass) {
        if (mod) {
          if (finishEditingClass(activeClass, { applyToCurrentIfNoSelection: true, cancel: false })) {
            syncBookButtons();
            scheduleSaveToDB();
          }
          return true;
        }
        if (fromButton) {
          return insertLineBreakAtCaret(activeClass);
        }
        return false;
      }

      const activeInput = getActiveEditableInput();
      if (mod) {
        finishEditingInput(activeInput);
        return true;
      }

      if (!mod && !shift && activeInput && booksContainer.contains(activeInput)) {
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
        return true;
      }

      if (fromButton && !mod && shift && activeInput && booksContainer.contains(activeInput)) {
        return insertLineBreakAtCaret(activeInput);
      }

      return false;
    }

    const target = selectedEl && isManagedElement(selectedEl) ? selectedEl : null;

    if (!mod && !isOverlayOpen()) {
      if (isArchivesMode()) {
        if (isArchiveReaderOpen() || shift) return false;
        const targetBook = getCurrentBook() || getVisibleBooks()[0] || null;
        return targetBook ? openArchiveReader(targetBook) : false;
      }
      if (isBookMode() && !shift) {
        if (getActivePendingNewBook()) {
          commitPendingNewBook({ enterSpread: true });
          return true;
        }
        let targetBook = null;
        let targetSig = null;
        let targetPage = null;
        if (target && booksContainer.contains(target)) {
          if (target.classList.contains('book')) {
            targetBook = target;
          } else if (target.closest('.book')) {
            targetBook = target.closest('.book');
            if (isGroupedSignature(target)) {
              targetSig = target;
              targetPage = getRealPages(target)[0] || null;
            } else if (target.classList.contains('page') && !target.classList.contains('ghost')) {
              targetPage = target;
              targetSig = target.closest('.signature:not(.newsignature)');
            }
          }
        }
        targetBook = targetBook || getCurrentBook();
        if (targetBook && targetBook.classList.contains('pending-new-book')) {
          commitPendingNewBook({ enterSpread: true });
          return true;
        }
        if (targetBook && !targetSig && !targetPage) {
          const curSpread = getExplicitCurrentGroupSpread(targetBook);
          const curExplicitPage = targetBook.querySelector('.page.currentpage:not(.ghost)');
          const sub =
            curExplicitPage ||
            (curSpread.length > 0 ? curSpread[0] : null) ||
            getExplicitBookSubunit(targetBook);
          if (sub) {
            if (sub.classList.contains('signature') && !sub.classList.contains('newsignature')) {
              targetSig = sub;
              targetPage = getRealPages(sub)[0] || null;
            } else if (sub.classList.contains('page') && !sub.classList.contains('ghost')) {
              targetPage = sub;
              targetSig = sub.closest('.signature:not(.newsignature)');
            }
          }
        }
        if (targetBook) {
          let resolvedTargetPage = targetPage;
          if (targetSig && targetSig.classList.contains('pending-new-sig')) {
            const committed = commitPendingNewSignatures(false, 1);
            if (committed) {
              targetSig = committed;
              resolvedTargetPage = getRealPages(committed)[0] || null;
            }
          }
          setViewMode('spread', { targetBook, targetSig, targetPage: resolvedTargetPage });
          return true;
        }
      }

      if (isPageMode()) {
        if (
          !shift &&
          selectedEls.length === 1 &&
          target &&
          (target.matches(INPUT_SELECTOR) || target.matches(CLASS_ITEM_SELECTOR))
        ) {
          setSelected(null);
          setWritable(target, 'end');
          return true;
        }

        if (!shift && !target) {
          const curSub = getExplicitCurrentSubpage();
          if (curSub && curSub.matches && curSub.matches(INPUT_SELECTOR)) {
            setWritable(curSub, 'end');
            return true;
          }
        }
      }

      if (isSpreadMode() && !shift) {
        const curBook = getCurrentBook();
        if (curBook) {
          const selPage =
            target && target.closest ? target.closest('.page:not(.ghost)') : null;
          const curPage = getExplicitCurrentPage(curBook);
          const refPage =
            selPage ||
            curPage ||
            getCurrentSpreadOrPage(curBook) ||
            getBookPages(curBook)[0] ||
            null;
          setViewMode('page', {
            targetBook: curBook,
            targetPage: refPage,
          });
          return true;
        }
      }
    }

    if (
      target &&
      isPageMode() &&
      selectedEls.length === 1 &&
      target.tagName === 'IMG'
    ) {
      const page = target.closest('.page:not(.ghost)');
      const sigEl = page && page.closest('.signature');
      if (page && sigEl) {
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
        return true;
      }
    }

    return false;
  }

  bindActionButton(deleteBtn, () => runCommand('delete'));
  bindActionButton(trashBtn, () => runCommand('switchLocation', { location: 'trash' }));
  bindActionButton(storageBtn, () => runCommand('switchLocation', { location: 'storage' }));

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
    const {
      rawSelected,
      hasExplicitSelection,
      hasNonPageLevel,
      pages,
      selectedImgsByPage,
      allSpread,
    } = getSpreadToggleTargetInfo();
    if (pages.length === 0) return;

    const spreadOwnerBook = pages[0] ? pages[0].closest('.book') : null;
    const wasSpreadCursorContext =
      !hasExplicitSelection &&
      isSpreadMode() &&
      Boolean(spreadOwnerBook) &&
      !getExplicitCurrentPage(spreadOwnerBook) &&
      Boolean(spreadOwnerBook.querySelector('.page.currentspread:not(.ghost)'));

    if (allSpread) {
      const bySig = new Map();
      for (const page of pages) {
        const sigEl = page.closest('.signature');
        if (!sigEl) continue;
        if (!bySig.has(sigEl)) bySig.set(sigEl, []);
        bySig.get(sigEl).push(page);
      }
      if (bySig.size === 0) return;

      let unspreadResultPages = [];
      recordChange(
        () => {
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
                }
                if (idx === 0 && sigEl.classList.contains('start-spread')) {
                  sigEl.classList.remove('start-spread');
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
                }
                if (idx === 1 && sigEl.classList.contains('start-spread')) {
                  sigEl.classList.remove('start-spread');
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

        unspreadResultPages = resultPages;
        if (removedImgs.length > 0) ensureImgsInStorage(removedImgs);
        if (hasExplicitSelection) {
          if (hasNonPageLevel) {
            const liveContainers = rawSelected.filter((el) => booksContainer.contains(el));
            if (liveContainers.length > 0) {
              setSelectedMany(liveContainers);
              if (liveContainers.length > 1) selectionLockedForMulti = true;
            }
          } else {
            const liveResultPages = resultPages.filter((p) => booksContainer.contains(p));
            if (liveResultPages.length > 0) {
              setSelectedMany(liveResultPages);
              if (liveResultPages.length > 1) selectionLockedForMulti = true;
            }
          }
        }
      },
      () => {
        if (!hasExplicitSelection && isSpreadMode()) {
          const anchorPage = unspreadResultPages.find((p) => booksContainer.contains(p));
          if (anchorPage) {
            if (wasSpreadCursorContext) {
              setCurrentPage(null);
              setCurrentSpread(getSpreadPagesForPage(anchorPage), true);
            } else {
              setCurrentSpread([]);
              setCurrentPage(anchorPage);
            }
          }
        }
      });
      return;
    }

    // Otherwise convert non-spread targeted page(s) / image(s) into 2-page CSS-cropped spreads
    const pagesToSpread = pages.filter((p) => !getSpreadImgInPage(p));
    if (pagesToSpread.length === 0) return;

    const pagesBySig = new Map();
    for (const page of pagesToSpread) {
      const sigEl = page.closest('.signature');
      if (!sigEl) continue;
      if (!pagesBySig.has(sigEl)) pagesBySig.set(sigEl, []);
      pagesBySig.get(sigEl).push(page);
    }
    if (pagesBySig.size === 0) return;

    let createdSpreadPagesAll = [];
    recordChange(
      () => {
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
          const isOnRightCol = getPageGridCol(page) === 2;

          if (isOnRightCol && idx === 0) {
            sigEl.classList.add('start-spread');
            realPages.splice(idx + 1, 0, rightPage);
          } else if (isOnRightCol) {
            realPages.splice(idx, 0, createPage());
            realPages.splice(idx + 2, 0, rightPage);
          } else {
            realPages.splice(idx + 1, 0, rightPage);
          }

          const copiedClassesToHoist = [];
          if (targetImg) {
            const inheritedImgClasses = [];
            for (const pill of getUserClassElements()) {
              const cls = pill.dataset.className;
              if (!cls) continue;
              const tInfo = getClassTargetInfoForName(cls);
              if (!tInfo) continue;
              if (tInfo.maxLevel >= 3 && getEffectiveClassState(targetImg, cls)) {
                inheritedImgClasses.push({ cls, tInfo, level: 3 });
              } else if (
                tInfo.maxLevel === 2 &&
                Array.isArray(tInfo.targets) &&
                tInfo.targets.includes('spread') &&
                getEffectiveClassState(page, cls)
              ) {
                inheritedImgClasses.push({ cls, tInfo, level: 2 });
              }
            }
            targetImg.classList.remove('spread-left', 'spread-right');
            targetImg.classList.add('spread-left');
            targetImg.draggable = false;
            page.prepend(targetImg);
            const rightImg = cloneSpreadImageHalf(targetImg, 'spread-right');
            rightPage.prepend(rightImg);
            for (const entry of inheritedImgClasses) {
              if (entry.level === 2) {
                rightPage.classList.add(entry.cls);
              } else {
                rightImg.classList.add(entry.cls);
              }
              copiedClassesToHoist.push(entry);
            }
            storage.hydrateImage(rightImg, false);
          }

          createdSpreadPages.push(page, rightPage);
          layoutPages(sigEl, realPages);
          if (ownerBook) {
            for (const entry of copiedClassesToHoist) {
              hoistClassInBook(ownerBook, entry.cls, entry.tInfo);
            }
            syncBookPageLayout(ownerBook);
          }
          realPages = getRealPages(sigEl);
        }
      }

      createdSpreadPagesAll = createdSpreadPages;
      if (hasExplicitSelection) {
        if (hasNonPageLevel) {
          const liveContainers = rawSelected.filter((el) => booksContainer.contains(el));
          if (liveContainers.length > 0) {
            setSelectedMany(liveContainers);
            if (liveContainers.length > 1) selectionLockedForMulti = true;
          }
        } else if (createdSpreadPages.length > 0) {
          setSelectedMany(createdSpreadPages);
          if (createdSpreadPages.length > 1) selectionLockedForMulti = true;
        }
      }
    },
    () => {
      if (!hasExplicitSelection && isSpreadMode()) {
        const anchorPage = createdSpreadPagesAll.find((p) => booksContainer.contains(p));
        if (anchorPage) {
          if (wasSpreadCursorContext) {
            setCurrentPage(null);
            setCurrentSpread(getSpreadPagesForPage(anchorPage), true);
          } else {
            setCurrentSpread([]);
            setCurrentPage(anchorPage);
          }
        }
      }
    });
  }

  function resolveAddInsertTarget() {
    let insertTarget = null;
    let pos = 'after';
    let beforeNode = null;

    if (
      document.body.classList.contains('storage-open') ||
      document.body.classList.contains('trash-open')
    ) {
      return { insertTarget: storageContainer, pos: 'after', beforeNode: null };
    }

    const ordered = getSelectedElementsInDomOrder().filter((el) => booksContainer.contains(el));

    if (isBookMode()) {
      if (getActivePendingNewBook()) {
        return { insertTarget: booksContainer, pos: 'after', beforeNode: null };
      }
      const selSub = ordered.find(
        (el) =>
          isGroupedSignature(el) ||
          (el.classList.contains('page') && !el.classList.contains('ghost'))
      );
      if (selSub) {
        return { insertTarget: selSub, pos: 'after', beforeNode: null };
      }
      const selBook = ordered.find((el) => el.classList.contains('book'));
      if (selBook) {
        return { insertTarget: selBook, pos: 'after', beforeNode: null };
      }
      const curBook = getCurrentBook();
      if (curBook && isBookModeSubunitContext(curBook)) {
        const sub = getExplicitBookSubunit(curBook) || getCurrentGroupItem(curBook);
        return { insertTarget: sub || curBook, pos: 'after', beforeNode: null };
      }
      return { insertTarget: curBook || null, pos: 'after', beforeNode: null };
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

  let pendingImageInsert = null;

  function canAddImageInCurrentView() {
    return (
      !document.body.classList.contains('system-open') &&
      !isArchivesMode() &&
      !isArchiveReaderOpen()
    );
  }

  imageFileInput.addEventListener('change', async () => {
    const files = Array.from(imageFileInput.files || []).filter((f) => isImageFile(f));
    imageFileInput.value = '';
    const captured = pendingImageInsert;
    pendingImageInsert = null;
    if (files.length === 0 || !canAddImageInCurrentView()) return;

    const uploadedFromTrash = document.body.classList.contains('trash-open');
    let { insertTarget, pos, beforeNode } = captured || resolveAddInsertTarget();
    const validTarget =
      insertTarget &&
      (insertTarget === storageContainer || booksContainer.contains(insertTarget));
    if (!validTarget) {
      ({ insertTarget, pos, beforeNode } = resolveAddInsertTarget());
    }
    if (!insertTarget) return;

    const entries = await saveImageFilesLocallyUpfront(files);
    if (entries.length > 0) {
      const liveTarget =
        insertTarget === storageContainer ||
        insertTarget === booksContainer ||
        booksContainer.contains(insertTarget) ||
        storageContainer.contains(insertTarget)
          ? insertTarget
          : uploadedFromTrash
            ? storageContainer
            : booksContainer;
      const safeBefore =
        beforeNode && liveTarget.contains && liveTarget.contains(beforeNode) ? beforeNode : null;
      insertDroppedEntriesAtTarget(liveTarget, entries, pos, safeBefore);
      if (uploadedFromTrash && liveTarget === storageContainer) {
        switchLocation('storage');
      }
    }
  });

  function setParagraphTextPreservingLines(pEl, rawText) {
    pEl.textContent = '';
    const lines = String(rawText || '').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (idx > 0) pEl.appendChild(document.createElement('br'));
      if (line.length > 0) pEl.appendChild(document.createTextNode(line));
    });
  }

  function probeImageUrl(url, timeoutMs = 4500) {
    const tryLoad = (referrerPolicy) =>
      new Promise((resolve) => {
        const img = new Image();
        let settled = false;
        const done = (ok) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          img.onload = null;
          img.onerror = null;
          resolve(ok);
        };
        const timer = setTimeout(() => done(false), timeoutMs);
        img.onload = () => done(img.naturalWidth > 0 || img.naturalHeight > 0);
        img.onerror = () => done(false);
        if (referrerPolicy) img.referrerPolicy = referrerPolicy;
        img.src = url;
      });
    return tryLoad('no-referrer').then((ok) => (ok ? true : tryLoad('')));
  }

  async function dataUrlToImageFile(dataUrl) {
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      if (!blob || !blob.size) return null;
      const mime = (blob.type || '').split(';')[0].trim().toLowerCase();
      if (!mime.startsWith('image/') || mime === 'image/svg+xml') return null;
      const ext = mime.split('/')[1].replace(/[^a-z0-9]/gi, '') || 'png';
      return new File([blob], `pasted.${ext}`, { type: mime });
    } catch (_) {
      return null;
    }
  }

  async function materializeImageCandidatesForPage(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) return [];
    const imgNodes = [];
    let hasDeferredUploads = false;
    for (const cand of candidates) {
      if (!cand || !cand.url) continue;
      if (cand.kind === 'data') {
        const file = await dataUrlToImageFile(cand.url);
        if (file) {
          const saved = await saveImageFilesLocallyUpfront([file]);
          for (const entry of saved) {
            imgNodes.push(createImgElement(entry));
            if (entry.imgId && !entry.r2Url) hasDeferredUploads = true;
          }
        } else {
          imgNodes.push(createImgElement({ src: cand.url, alt: cand.alt || '', mirrorToR2: false }));
        }
      } else if (cand.extThumb || cand.extFull) {
        imgNodes.push(
          createImgElement({
            extThumb: cand.extThumb,
            extFull: cand.extFull,
            extSource: cand.extSource || 'kevin',
            alt: cand.alt || '',
          })
        );
      } else {
        imgNodes.push(
          createImgElement({
            src: cand.url,
            alt: cand.alt || '',
            mirrorToR2: false,
          })
        );
      }
    }
    return { imgNodes, hasDeferredUploads };
  }

  function insertNodesIntoBlankPage(pageEl, nodes, { selectFirst = false, hasDeferredUploads = false } = {}) {
    if (!pageEl || !booksContainer.contains(pageEl) || !Array.isArray(nodes) || nodes.length === 0) {
      return false;
    }
    recordChange(
      () => {
        removeBlankPageUI(pageEl);
        for (const node of nodes) {
          pageEl.appendChild(node);
        }
      },
      () => {
        if (booksContainer.contains(pageEl)) {
          setCurrentPage(pageEl);
          setCurrentSpread([]);
          if (selectFirst && nodes[0] && pageEl.contains(nodes[0])) {
            setCurrentSubpage(nodes[0]);
            setSelected(null);
          } else {
            setCurrentSubpage(null);
            setSelected(null);
          }
        }
      }
    );
    if (hasDeferredUploads) enqueueBackgroundR2Upload();
    return true;
  }

  async function resolveImageCandidatesWithProbe(rawText) {
    const candidates = extractImageCandidatesFromText(rawText);
    if (candidates.length === 0) return null;
    const toProbe = candidates.filter((c) => c.needsProbe);
    if (toProbe.length > 0) {
      const probeResults = await Promise.all(toProbe.map((c) => probeImageUrl(c.url)));
      if (!probeResults.every(Boolean)) {
        return null;
      }
    }
    return candidates;
  }

  function commitBlankPageParagraph(pageEl, rawText) {
    if (!pageEl || !booksContainer.contains(pageEl) || !isBlankPage(pageEl)) return false;
    const text = String(rawText || '').replace(/\r\n/g, '\n');
    if (!text.trim()) return false;
    const pEl = createInputDiv();
    setParagraphTextPreservingLines(pEl, text);
    return insertNodesIntoBlankPage(pageEl, [pEl], { selectFirst: true });
  }

  async function commitBlankPageTextInput(pageEl, textarea) {
    if (!pageEl || !textarea || textarea.dataset.committing === '1') return false;
    if (!booksContainer.contains(pageEl) || !isBlankPage(pageEl)) return false;
    const rawValue = textarea.value || '';
    if (!rawValue.trim()) return false;
    textarea.dataset.committing = '1';
    textarea.classList.add('loading');
    try {
      const candidates = await resolveImageCandidatesWithProbe(rawValue);
      if (!booksContainer.contains(pageEl) || !isBlankPage(pageEl)) return false;
      if (candidates && candidates.length > 0) {
        const { imgNodes, hasDeferredUploads } = await materializeImageCandidatesForPage(candidates);
        if (imgNodes.length > 0 && booksContainer.contains(pageEl) && isBlankPage(pageEl)) {
          return insertNodesIntoBlankPage(pageEl, imgNodes, {
            selectFirst: false,
            hasDeferredUploads,
          });
        }
      }
      return commitBlankPageParagraph(pageEl, rawValue);
    } finally {
      textarea.classList.remove('loading');
      delete textarea.dataset.committing;
    }
  }

  function resizeBlankPageTextarea(textarea) {
    if (!textarea) return;
    textarea.style.height = 'auto';
    const nextH = Math.min(140, Math.max(24, textarea.scrollHeight));
    textarea.style.height = `${nextH}px`;
  }

  function createBlankPageUI(pageEl) {
    const wrap = document.createElement('div');
    wrap.className = 'blank-page-ui';
    wrap.contentEditable = 'false';

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'blank-page-upload-btn';
    uploadBtn.setAttribute('aria-label', 'Upload image');
    uploadBtn.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg>';

    uploadBtn.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    uploadBtn.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    uploadBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (isSharePreview || !canAddImageInCurrentView() || !booksContainer.contains(pageEl)) return;
      setWritable(null);
      setSelected(null);
      setCurrentPage(pageEl);
      setCurrentSpread([]);
      setCurrentSubpage(null);
      pendingImageInsert = { insertTarget: pageEl, pos: 'after', beforeNode: null };
      imageFileInput.value = '';
      imageFileInput.click();
      syncSelectionActionsUI();
    });

    const textarea = document.createElement('textarea');
    textarea.className = 'blank-page-text-input';
    textarea.rows = 1;
    textarea.placeholder = 'text or image url';
    textarea.spellcheck = true;
    textarea.autocomplete = 'off';
    textarea.setAttribute('aria-label', 'Add text or paste image URL');

    let probeSeq = 0;

    textarea.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    textarea.addEventListener('click', (e) => {
      e.stopPropagation();
    });
    textarea.addEventListener('dblclick', (e) => {
      e.stopPropagation();
    });
    textarea.addEventListener('focus', () => {
      if (booksContainer.contains(pageEl)) {
        setSelected(null);
        setCurrentPage(pageEl);
        setCurrentSpread([]);
        setCurrentSubpage(null);
      }
      resizeBlankPageTextarea(textarea);
    });
    textarea.addEventListener('input', () => {
      probeSeq += 1;
      resizeBlankPageTextarea(textarea);
    });

    textarea.addEventListener('paste', (e) => {
      const dt = e.clipboardData;
      if (!dt) return;
      e.stopPropagation();

      const selStart = textarea.selectionStart ?? 0;
      const selEnd = textarea.selectionEnd ?? 0;
      const replacesAll =
        textarea.value.trim().length === 0 || (selStart === 0 && selEnd === textarea.value.length);

      // 1. Internal clipboard image/text paste
      const internalClipId = dt.getData(CLIPBOARD_MIME);
      if (internalClipId && replacesAll && clipboardPool[internalClipId]) {
        e.preventDefault();
        textarea.blur();
        pasteFromClipboardId(pageEl, internalClipId, {
          preserveEmptySelection: true,
          hasExplicitSelection: true,
          position: 'after',
        });
        return;
      }

      // 2. Direct clipboard image files or external gallery HTML
      const files = Array.from(dt.files || []).filter((f) => isImageFile(f));
      if (files.length === 0 && dt.items) {
        for (const item of Array.from(dt.items)) {
          if (item.kind === 'file') {
            const f = item.getAsFile();
            if (isImageFile(f)) files.push(f);
          }
        }
      }
      if (files.length > 0 && replacesAll) {
        e.preventDefault();
        textarea.dataset.committing = '1';
        textarea.classList.add('loading');
        saveImageFilesLocallyUpfront(files)
          .then((entries) => {
            if (entries.length > 0 && booksContainer.contains(pageEl) && isBlankPage(pageEl)) {
              const imgNodes = entries.map((entry) => createImgElement(entry));
              const hasDeferredUploads = entries.some((entry) => entry.imgId && !entry.r2Url);
              insertNodesIntoBlankPage(pageEl, imgNodes, { hasDeferredUploads });
            }
          })
          .catch((err) => console.warn('Blank page paste file failed:', err))
          .finally(() => {
            textarea.classList.remove('loading');
            delete textarea.dataset.committing;
          });
        return;
      }

      if (!replacesAll) return;

      const galleryEntries = extractExternalGalleryImagesFromDataTransfer(dt);
      if (galleryEntries.length > 0) {
        e.preventDefault();
        const imgNodes = galleryEntries.map((entry) => createImgElement(entry));
        insertNodesIntoBlankPage(pageEl, imgNodes);
        return;
      }

      const plainText = dt.getData('text/plain') || '';
      const uriList = dt.getData('text/uri-list') || '';
      const html = dt.getData('text/html') || '';
      const combinedText = (plainText || uriList).trim();

      // 3. Explicit image URL(s) in plain text / URI list (any format)
      const textCands = extractImageCandidatesFromText(combinedText);
      if (textCands.length > 0) {
        const allExplicit = textCands.every((c) => c.explicitImage);
        if (allExplicit) {
          e.preventDefault();
          textarea.dataset.committing = '1';
          textarea.classList.add('loading');
          materializeImageCandidatesForPage(textCands)
            .then(({ imgNodes, hasDeferredUploads }) => {
              if (imgNodes.length > 0 && booksContainer.contains(pageEl) && isBlankPage(pageEl)) {
                insertNodesIntoBlankPage(pageEl, imgNodes, { hasDeferredUploads });
              }
            })
            .catch((err) => console.warn('Blank page image URL paste failed:', err))
            .finally(() => {
              textarea.classList.remove('loading');
              delete textarea.dataset.committing;
            });
          return;
        }

        // Extensionless URL(s): let text appear in field and probe asynchronously
        const mySeq = ++probeSeq;
        textarea.dataset.probing = '1';
        textarea.classList.add('loading');
        resolveImageCandidatesWithProbe(combinedText)
          .then(async (verified) => {
            if (mySeq !== probeSeq || !booksContainer.contains(pageEl) || !isBlankPage(pageEl)) {
              return;
            }
            if (verified && verified.length > 0 && textarea.value.trim() === combinedText) {
              const { imgNodes, hasDeferredUploads } = await materializeImageCandidatesForPage(verified);
              if (
                mySeq === probeSeq &&
                imgNodes.length > 0 &&
                booksContainer.contains(pageEl) &&
                isBlankPage(pageEl)
              ) {
                insertNodesIntoBlankPage(pageEl, imgNodes, { hasDeferredUploads });
                return;
              }
            }
            if (
              mySeq === probeSeq &&
              document.activeElement !== textarea &&
              textarea.value.trim()
            ) {
              commitBlankPageParagraph(pageEl, textarea.value);
            }
          })
          .finally(() => {
            if (mySeq === probeSeq) {
              delete textarea.dataset.probing;
              textarea.classList.remove('loading');
            }
          });
        return;
      }

      // 4. HTML clipboard containing <img> with no unrelated non-empty text
      if (html && !combinedText) {
        const htmlUrls = extractImageUrlsFromDataTransfer(dt);
        if (htmlUrls.length > 0) {
          e.preventDefault();
          const cands = htmlUrls.flatMap((u) => extractImageCandidatesFromText(u));
          if (cands.length > 0) {
            textarea.dataset.committing = '1';
            textarea.classList.add('loading');
            materializeImageCandidatesForPage(cands)
              .then(({ imgNodes, hasDeferredUploads }) => {
                if (imgNodes.length > 0 && booksContainer.contains(pageEl) && isBlankPage(pageEl)) {
                  insertNodesIntoBlankPage(pageEl, imgNodes, { hasDeferredUploads });
                }
              })
              .finally(() => {
                textarea.classList.remove('loading');
                delete textarea.dataset.committing;
              });
          }
        }
      }
    });

    textarea.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && (!e.shiftKey || e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (textarea.value.trim()) {
          void commitBlankPageTextInput(pageEl, textarea);
        } else {
          textarea.blur();
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (textarea.value.trim()) {
          void commitBlankPageTextInput(pageEl, textarea);
        } else {
          textarea.blur();
        }
      }
    });

    textarea.addEventListener('blur', () => {
      if (textarea.dataset.committing === '1' || textarea.dataset.probing === '1') return;
      if (textarea.value.trim()) {
        void commitBlankPageTextInput(pageEl, textarea);
      }
    });

    wrap.append(uploadBtn, textarea);
    return wrap;
  }

  function syncBlankPageUI() {
    if (
      isSharePreview ||
      isArchivesMode() ||
      isArchiveReaderOpen() ||
      (!isSpreadMode() && !isPageMode())
    ) {
      booksContainer.querySelectorAll('.blank-page-ui').forEach((n) => n.remove());
      return;
    }
    const curBook = getCurrentBook();
    booksContainer.querySelectorAll('.blank-page-ui').forEach((uiEl) => {
      const pageEl = uiEl.parentElement;
      if (
        !pageEl ||
        !curBook ||
        !curBook.contains(pageEl) ||
        !isEditorBook(curBook) ||
        !isBlankPage(pageEl)
      ) {
        uiEl.remove();
      }
    });
    if (!curBook || curBook.classList.contains('pending-new-book') || !isEditorBook(curBook)) return;
    const pages = getBookPages(curBook);
    for (const pageEl of pages) {
      if (!isBlankPage(pageEl)) continue;
      if (!pageEl.querySelector(':scope > .blank-page-ui')) {
        pageEl.appendChild(createBlankPageUI(pageEl));
      }
    }
  }

  function getBlankUploadPageAtPoint() {
    return null;
  }

  bindActionButton(classesBtn, () => runCommand('toggleViewClasses'));
  spreadBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isSharePreview || isOverlayOpen() || spreadBtn.disabled) return;
    runCommand('toggleSpread');
  });
  bindActionButton(pageNumbersBtn, () => runCommand('togglePageNumbers'));

  let lastTouchEventAt = 0;

  function markTouchEvent() {
    lastTouchEventAt = Date.now();
  }

  function isTouchEmulatedMouseEvent(e) {
    if (Date.now() - lastTouchEventAt < 800) return true;
    return Boolean(e && e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents);
  }

  window.addEventListener('touchstart', markTouchEvent, { capture: true, passive: true });
  window.addEventListener('touchend', markTouchEvent, { capture: true, passive: true });
  window.addEventListener('touchcancel', markTouchEvent, { capture: true, passive: true });

  // Mobile touch long-hold + drag selection
  const TOUCH_SELECT_HOLD_MS = 320;
  const TOUCH_SELECT_MOVE_CANCEL_PX = 10;
  const TOUCH_SELECT_EDGE_PX = 56;
  const TOUCH_SELECT_MAX_SCROLL_STEP = 14;
  let touchSelectTimer = null;
  let touchSelectActive = false;
  let touchSelectStartX = 0;
  let touchSelectStartY = 0;
  let touchSelectLastX = 0;
  let touchSelectLastY = 0;
  let touchSelectAnchorHit = null;
  let touchSelectAutoScrollRaf = null;
  let suppressNextTouchClickUntil = 0;

  function isTouchSelectIgnoredTarget(target) {
    if (!target || !(target instanceof Node)) return true;
    if (
      topLeftBar.contains(target) ||
      locationSwitcher.contains(target) ||
      topLevel.contains(target) ||
      toolsContainer.contains(target) ||
      bottomDock.contains(target) ||
      systemContainer.contains(target) ||
      (archiveReaderContainer && archiveReaderContainer.contains(target)) ||
      classesDrawer.contains(target)
    ) {
      return true;
    }
    const el = target instanceof Element ? target : target.parentElement;
    if (!el) return false;
    return Boolean(
      el.closest('.book-meta, .book-meta-popover, .book-date-picker, .blank-page-ui, button, a, input, textarea, select, [contenteditable="true"]')
    );
  }

  function isTouchSelectableElement(el) {
    if (!el || !isManagedElement(el)) return false;
    if (
      el.classList &&
      (el.classList.contains('pending-new-book') ||
        el.classList.contains('pending-new-sig') ||
        el.classList.contains('newsignature'))
    ) {
      return false;
    }
    return true;
  }

  function resolveTouchSelectableHit(clientX, clientY) {
    const hit = resolveViewHitAtPoint(clientX, clientY, {
      hasModifier: false,
      allowCycle: false,
    });
    if (!hit || !hit.primary || !isTouchSelectableElement(hit.primary)) return null;
    const els = (hit.els || [hit.primary]).filter((el) => isTouchSelectableElement(el));
    if (els.length === 0) return null;
    return { level: hit.level, els, primary: hit.primary };
  }

  function findNearestInDomain(domain, clientX, clientY) {
    if (!domain || !Array.isArray(domain.chain) || domain.chain.length === 0) return null;
    const horizontalPrimary = domain.key === 'book';
    let bestEl = null;
    let bestScore = Infinity;
    for (const el of domain.chain) {
      if (!isTouchSelectableElement(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) continue;
      const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
      const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const score = horizontalPrimary
        ? dx * 8 + Math.abs(cx - clientX) + dy * 0.25
        : dy * 8 + Math.abs(cy - clientY) + dx * 0.25;
      if (score < bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }
    return bestEl;
  }

  function expandTouchTargetForDomain(el, anchorHit) {
    if (!el) return [];
    if (
      anchorHit &&
      anchorHit.level === 'outer' &&
      isSpreadMode() &&
      !isOverlayOpen() &&
      el.classList &&
      el.classList.contains('page') &&
      anchorHit.els.some((n) => n.classList && n.classList.contains('page'))
    ) {
      const spreadPages = getSpreadPagesForPage(el).filter((p) => isTouchSelectableElement(p));
      if (spreadPages.length > 0) return spreadPages;
    }
    return [el];
  }

  function updateTouchDragSelection(clientX, clientY) {
    if (!touchSelectActive || !touchSelectAnchorHit) return;
    const anchorEls = touchSelectAnchorHit.els.filter((el) => isTouchSelectableElement(el));
    if (anchorEls.length === 0) return;
    const domain = getSelectionDomain(anchorEls[0]);
    if (!domain || !domain.chain || domain.chain.length === 0) return;

    let targetEls = null;
    const directHit = resolveTouchSelectableHit(clientX, clientY);
    if (directHit) {
      const hitDomain = getSelectionDomain(directHit.primary);
      if (hitDomain && hitDomain.key === domain.key) {
        targetEls =
          touchSelectAnchorHit.level === 'outer' && directHit.els.length > 1
            ? directHit.els
            : expandTouchTargetForDomain(directHit.primary, touchSelectAnchorHit);
      }
    }
    if (!targetEls || targetEls.length === 0) {
      const nearest = findNearestInDomain(domain, clientX, clientY);
      if (nearest) {
        targetEls = expandTouchTargetForDomain(nearest, touchSelectAnchorHit);
      }
    }
    if (!targetEls || targetEls.length === 0) return;

    const aIndices = anchorEls.map((el) => domain.chain.indexOf(el)).filter((i) => i !== -1);
    const tIndices = targetEls.map((el) => domain.chain.indexOf(el)).filter((i) => i !== -1);
    if (aIndices.length === 0 || tIndices.length === 0) return;

    const startIdx = Math.min(...aIndices, ...tIndices);
    const endIdx = Math.max(...aIndices, ...tIndices);
    const rangeSlice = domain.chain.slice(startIdx, endIdx + 1).filter((el) => isTouchSelectableElement(el));
    if (rangeSlice.length === 0) return;

    const focusEl = targetEls[targetEls.length - 1];
    if (!sameElementList(selectedEls, rangeSlice)) {
      applySelectedState(rangeSlice, anchorEls[0], focusEl, 'after', null);
      selectionLockedForMulti = true;
      if (
        isSpreadMode() &&
        !isOverlayOpen() &&
        (targetEls.length > 1 || touchSelectAnchorHit.level === 'outer')
      ) {
        setCurrentPage(null);
        setCurrentSpread(targetEls, true);
        setCurrentSubpage(null);
      }
      syncSelectionActionsUI();
    }
  }

  function stopTouchSelectAutoScroll() {
    if (touchSelectAutoScrollRaf) {
      cancelAnimationFrame(touchSelectAutoScrollRaf);
      touchSelectAutoScrollRaf = null;
    }
  }

  function tickTouchSelectAutoScroll() {
    touchSelectAutoScrollRaf = null;
    if (!touchSelectActive) return;
    let scrolled = false;
    if (!isOverlayOpen() && isBookMode()) {
      const leftDist = touchSelectLastX;
      const rightDist = window.innerWidth - touchSelectLastX;
      let dx = 0;
      if (leftDist < TOUCH_SELECT_EDGE_PX) {
        dx = -Math.ceil(((TOUCH_SELECT_EDGE_PX - leftDist) / TOUCH_SELECT_EDGE_PX) * TOUCH_SELECT_MAX_SCROLL_STEP);
      } else if (rightDist < TOUCH_SELECT_EDGE_PX) {
        dx = Math.ceil(((TOUCH_SELECT_EDGE_PX - rightDist) / TOUCH_SELECT_EDGE_PX) * TOUCH_SELECT_MAX_SCROLL_STEP);
      }
      if (dx !== 0) {
        const prev = booksContainer.scrollLeft;
        booksContainer.scrollLeft += dx;
        scrolled = booksContainer.scrollLeft !== prev;
      }
    } else {
      const topDist = touchSelectLastY;
      const bottomDist = window.innerHeight - touchSelectLastY;
      let dy = 0;
      if (topDist < TOUCH_SELECT_EDGE_PX) {
        dy = -Math.ceil(((TOUCH_SELECT_EDGE_PX - topDist) / TOUCH_SELECT_EDGE_PX) * TOUCH_SELECT_MAX_SCROLL_STEP);
      } else if (bottomDist < TOUCH_SELECT_EDGE_PX) {
        dy = Math.ceil(((TOUCH_SELECT_EDGE_PX - bottomDist) / TOUCH_SELECT_EDGE_PX) * TOUCH_SELECT_MAX_SCROLL_STEP);
      }
      if (dy !== 0) {
        const scrollEl = document.body.classList.contains('storage-open')
          ? storageContainer
          : document.body.classList.contains('trash-open')
            ? trashContainer
            : null;
        if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight + 2) {
          const prev = scrollEl.scrollTop;
          scrollEl.scrollTop += dy;
          scrolled = scrollEl.scrollTop !== prev;
        } else {
          const prev = window.scrollY;
          window.scrollBy(0, dy);
          scrolled = window.scrollY !== prev;
        }
      }
    }
    if (scrolled) {
      updateTouchDragSelection(touchSelectLastX, touchSelectLastY);
    }
    touchSelectAutoScrollRaf = requestAnimationFrame(tickTouchSelectAutoScroll);
  }

  function cancelTouchSelectTimer() {
    if (touchSelectTimer) {
      clearTimeout(touchSelectTimer);
      touchSelectTimer = null;
    }
  }

  function finishTouchSelect({ suppressClick = false } = {}) {
    cancelTouchSelectTimer();
    stopTouchSelectAutoScroll();
    if (touchSelectActive) {
      touchSelectActive = false;
      touchSelectAnchorHit = null;
      if (suppressClick) {
        suppressNextTouchClickUntil = Date.now() + 450;
      }
    }
  }

  document.addEventListener(
    'touchstart',
    (e) => {
      if (isSharePreview || isArchivesMode() || isArchiveReaderOpen() || isTextInsertionMode()) {
        finishTouchSelect();
        return;
      }
      if (!e.touches || e.touches.length !== 1) {
        finishTouchSelect({ suppressClick: touchSelectActive });
        return;
      }
      const touch = e.touches[0];
      if (isTouchSelectIgnoredTarget(touch.target)) {
        cancelTouchSelectTimer();
        return;
      }
      const startX = touch.clientX;
      const startY = touch.clientY;
      const hit = resolveTouchSelectableHit(startX, startY);
      if (!hit) {
        cancelTouchSelectTimer();
        return;
      }
      cancelTouchSelectTimer();
      touchSelectStartX = startX;
      touchSelectStartY = startY;
      touchSelectLastX = startX;
      touchSelectLastY = startY;
      touchSelectTimer = setTimeout(() => {
        touchSelectTimer = null;
        if (isSharePreview || isTextInsertionMode()) return;
        const freshHit = resolveTouchSelectableHit(touchSelectLastX, touchSelectLastY) || hit;
        if (!freshHit || freshHit.els.length === 0) return;
        const initialEls =
          freshHit.els.length > 1
            ? freshHit.els
            : freshHit.level === 'outer'
              ? expandTouchTargetForDomain(freshHit.primary, freshHit)
              : [freshHit.primary];
        if (initialEls.length === 0) return;
        touchSelectActive = true;
        touchSelectAnchorHit = {
          level: freshHit.level,
          els: initialEls.slice(),
          primary: freshHit.primary,
        };
        const nativeSel = window.getSelection && window.getSelection();
        if (nativeSel && typeof nativeSel.removeAllRanges === 'function') {
          nativeSel.removeAllRanges();
        }
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(12);
          } catch (_) {}
        }
        setWritable(null);
        applySelectedState(
          initialEls,
          initialEls[0],
          initialEls[initialEls.length - 1],
          'after',
          null
        );
        selectionLockedForMulti = true;
        if (
          isSpreadMode() &&
          !isOverlayOpen() &&
          (initialEls.length > 1 || freshHit.level === 'outer')
        ) {
          setCurrentPage(null);
          setCurrentSpread(initialEls, true);
          setCurrentSubpage(null);
        }
        syncSelectionActionsUI();
        stopTouchSelectAutoScroll();
        touchSelectAutoScrollRaf = requestAnimationFrame(tickTouchSelectAutoScroll);
      }, TOUCH_SELECT_HOLD_MS);
    },
    { passive: true }
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!touchSelectTimer && !touchSelectActive) return;
      if (!e.touches || e.touches.length !== 1) {
        finishTouchSelect({ suppressClick: touchSelectActive });
        return;
      }
      const touch = e.touches[0];
      touchSelectLastX = touch.clientX;
      touchSelectLastY = touch.clientY;
      if (touchSelectTimer && !touchSelectActive) {
        if (
          Math.hypot(touch.clientX - touchSelectStartX, touch.clientY - touchSelectStartY) >
          TOUCH_SELECT_MOVE_CANCEL_PX
        ) {
          cancelTouchSelectTimer();
        }
        return;
      }
      if (touchSelectActive) {
        e.preventDefault();
        updateTouchDragSelection(touch.clientX, touch.clientY);
      }
    },
    { passive: false }
  );

  document.addEventListener(
    'touchend',
    () => {
      finishTouchSelect({ suppressClick: touchSelectActive });
    },
    { passive: true }
  );

  document.addEventListener(
    'touchcancel',
    () => {
      finishTouchSelect({ suppressClick: touchSelectActive });
    },
    { passive: true }
  );

  document.addEventListener(
    'contextmenu',
    (e) => {
      if (e.ctrlKey || touchSelectActive || Date.now() < suppressNextTouchClickUntil) {
        e.preventDefault();
      }
    },
    true
  );

  // Ensure iOS Safari always bubbles click events from interactive content areas to document
  booksContainer.addEventListener('click', () => {});
  storageContainer.addEventListener('click', () => {});
  trashContainer.addEventListener('click', () => {});

  document.addEventListener('mousedown', (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
    }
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
    if (e.target && e.target.closest && e.target.closest('.book-meta, .book-meta-popover, .book-date-picker, .blank-page-ui')) return;
    if (isArchivesMode() || isArchiveReaderOpen()) return;
    if (isTouchEmulatedMouseEvent(e)) return;
    if (e.button !== 0 || isTextInsertionMode()) return;
    if (!isEffectiveShift(e) && !isEffectiveMod(e) && getBlankUploadPageAtPoint(e.clientX, e.clientY)) {
      return;
    }

    const hit = resolveViewHitAtPoint(e.clientX, e.clientY, {
      hasModifier: false,
      allowCycle: false,
      preferSelected: true,
    });
    if (!hit) return;

    if (isEffectiveShift(e) || isEffectiveMod(e)) {
      e.preventDefault();
      return;
    }

    if (hit.els.length > 1) {
      pendingDragEl = hit.els[0];
      pendingDragEls = hit.els;
      dragHandleEl = e.target instanceof HTMLElement ? e.target : booksContainer;
      dragHandleEl.draggable = true;
      return;
    }

    const el = hit.primary;

    if (el.classList.contains('book') && isBookMode()) {
      pendingDragEl = el;
      dragHandleEl = el;
      el.draggable = true;
      return;
    }

    if (
      isGroupedSignature(el) &&
      !el.classList.contains('pending-new-sig') &&
      isBookMode()
    ) {
      pendingDragEl = el;
      dragHandleEl =
        e.target instanceof Node && el.contains(e.target)
          ? el
          : e.target instanceof HTMLElement
            ? e.target
            : booksContainer;
      dragHandleEl.draggable = true;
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

  const CLASS_LONG_PRESS_MS = 450;
  const CLASS_LONG_PRESS_MOVE_PX = 8;
  let classLongPressTimer = null;
  let classLongPressEl = null;
  let classLongPressPointerId = null;
  let classLongPressStart = { x: 0, y: 0 };
  let suppressNextClassClickEl = null;
  let suppressNextClassClickAt = 0;
  let lastUserClassClick = null;

  function cancelClassLongPress() {
    if (classLongPressTimer) {
      clearTimeout(classLongPressTimer);
      classLongPressTimer = null;
    }
    classLongPressEl = null;
    classLongPressPointerId = null;
  }

  classesContainer.addEventListener('pointerdown', (e) => {
    if (isSharePreview || isOverlayOpen() || e.button > 0) return;
    const classItem =
      e.target && e.target.closest ? e.target.closest('.userclass, .marginclass, .thresholdclass') : null;
    if (!classItem || !classesContainer.contains(classItem) || writableEl === classItem) return;
    cancelClassLongPress();
    classLongPressEl = classItem;
    classLongPressPointerId = e.pointerId;
    classLongPressStart = { x: e.clientX, y: e.clientY };
    classLongPressTimer = setTimeout(() => {
      const targetItem = classLongPressEl;
      cancelClassLongPress();
      if (!targetItem || !classesContainer.contains(targetItem) || isOverlayOpen() || isSharePreview) {
        return;
      }
      suppressNextClassClickEl = targetItem;
      suppressNextClassClickAt = Date.now();
      if (
        !targetItem.classList.contains('marginclass') &&
        !targetItem.classList.contains('thresholdclass') &&
        selectedEls.some((el) => classesContainer.contains(el))
      ) {
        setSelected(null);
      }
      setWritable(targetItem, 'end');
    }, CLASS_LONG_PRESS_MS);
  });

  document.addEventListener('pointermove', (e) => {
    if (!classLongPressTimer || e.pointerId !== classLongPressPointerId) return;
    if (
      Math.hypot(e.clientX - classLongPressStart.x, e.clientY - classLongPressStart.y) >
      CLASS_LONG_PRESS_MOVE_PX
    ) {
      cancelClassLongPress();
    }
  });

  document.addEventListener('pointerup', (e) => {
    if (classLongPressTimer && e.pointerId === classLongPressPointerId) {
      cancelClassLongPress();
    }
  });

  document.addEventListener('pointercancel', (e) => {
    if (classLongPressTimer && e.pointerId === classLongPressPointerId) {
      cancelClassLongPress();
    }
  });

  classesContainer.addEventListener('scroll', cancelClassLongPress, { passive: true });
  classesContainer.addEventListener('contextmenu', (e) => {
    if (
      classLongPressEl ||
      (suppressNextClassClickEl && Date.now() - suppressNextClassClickAt < 1000)
    ) {
      e.preventDefault();
    }
  });

  document.addEventListener('click', (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
    }
    const targetNode = e.target;
    const clickedInput = targetNode && targetNode.closest ? targetNode.closest(INPUT_SELECTOR) : null;
    if (clickedInput && booksContainer.contains(clickedInput) && writableEl === clickedInput) {
      return;
    }

    const clickedClassItem =
      targetNode && targetNode.closest
        ? targetNode.closest(`${CLASS_ITEM_SELECTOR}, .marginclass, .thresholdclass`)
        : null;
    if (!isOverlayOpen() && clickedClassItem && classesContainer.contains(clickedClassItem)) {
      if (
        suppressNextClassClickEl === clickedClassItem &&
        Date.now() - suppressNextClassClickAt < 1000
      ) {
        suppressNextClassClickEl = null;
        return;
      }
      if (writableEl === clickedClassItem) return;

      if (clickedClassItem.classList.contains('marginclass')) {
        const clickedValues = Boolean(
          targetNode && targetNode.closest && targetNode.closest('.margin-class-values')
        );
        if (clickedValues) {
          setWritable(clickedClassItem, 'end');
          return;
        }
        const hadBookSelection =
          selectedEls.some((el) => booksContainer.contains(el)) || getSelectedClassTargets().length > 0;
        setWritable(null);
        const result = toggleMarginOnElements();
        if (result === 'edit') {
          setWritable(clickedClassItem, 'end');
          return;
        }
        if (result === 'toggled' && hadBookSelection) {
          clearShiftToggle();
          clearSelectionKeepCursor();
        }
        syncClassSelectionUI();
        clampDropdownAboveBottomDock(classesDrawer, classesBody, false);
        syncSelectionActionsUI();
        return;
      }

      if (clickedClassItem.classList.contains('thresholdclass')) {
        const clickedValues = Boolean(
          targetNode && targetNode.closest && targetNode.closest('.threshold-class-values')
        );
        if (clickedValues) {
          setWritable(clickedClassItem, 'end');
          return;
        }
        const hadBookSelection =
          selectedEls.some((el) => booksContainer.contains(el)) || getSelectedClassTargets().length > 0;
        setWritable(null);
        const result = toggleThresholdOnElements();
        if (result === 'edit') {
          setWritable(clickedClassItem, 'end');
          return;
        }
        if (result === 'toggled' && hadBookSelection) {
          clearShiftToggle();
          clearSelectionKeepCursor();
        }
        syncClassSelectionUI();
        clampDropdownAboveBottomDock(classesDrawer, classesBody, false);
        syncSelectionActionsUI();
        return;
      }

      if (clickedClassItem.classList.contains('newclass')) {
        if (getSelectedClassTargets().length === 0) {
          setSelected(null);
        }
        setWritable(clickedClassItem, 'end');
        return;
      }

      const hadBookSelection =
        selectedEls.some((el) => booksContainer.contains(el)) || getSelectedClassTargets().length > 0;
      const hasModifier = isEffectiveShift(e) || isEffectiveMod(e);
      if (hasModifier && !hadBookSelection) {
        setWritable(null);
        handleItemClickSelection(clickedClassItem, e);
        return;
      }

      const className = clickedClassItem.dataset.className;
      if (className) {
        if (
          e.detail >= 2 &&
          lastUserClassClick &&
          lastUserClassClick.el === clickedClassItem &&
          Date.now() - lastUserClassClick.time < 600
        ) {
          return;
        }
        setWritable(null);
        const notCls = `not-${className}`;
        const prevClsNodes = Array.from(booksContainer.querySelectorAll(`.${CSS.escape(className)}`));
        const prevNotClsNodes = Array.from(booksContainer.querySelectorAll(`.${CSS.escape(notCls)}`));
        const prevSelected = selectedEls.filter((n) => n && booksContainer.contains(n));
        const prevAnchor =
          selectionAnchor && booksContainer.contains(selectionAnchor) ? selectionAnchor : null;
        const prevFocus =
          selectionFocus && booksContainer.contains(selectionFocus) ? selectionFocus : null;
        const prevHistoryIndex = historyIndex;
        const applied = toggleClassOnElements(className);
        lastUserClassClick = {
          el: clickedClassItem,
          className,
          time: Date.now(),
          toggled: Boolean(applied),
          prevClsNodes,
          prevNotClsNodes,
          prevSelected,
          prevAnchor,
          prevFocus,
          prevHistoryIndex,
        };
        if (applied && hadBookSelection) {
          clearShiftToggle();
          clearSelectionKeepCursor();
        }
        syncClassSelectionUI();
        clampDropdownAboveBottomDock(classesDrawer, classesBody, false);
        syncSelectionActionsUI();
        return;
      }

      setWritable(null);
      handleItemClickSelection(clickedClassItem, e);
      return;
    }

    if (
      targetNode &&
      (topLeftBar.contains(targetNode) ||
        locationSwitcher.contains(targetNode) ||
        topLevel.contains(targetNode) ||
        toolsContainer.contains(targetNode) ||
        classesDrawer.contains(targetNode) ||
        bottomDock.contains(targetNode) ||
        systemContainer.contains(targetNode) ||
        (archiveReaderContainer && archiveReaderContainer.contains(targetNode)) ||
        (targetNode.closest && targetNode.closest('.book-meta, .book-meta-popover, .book-date-picker, .blank-page-ui')))
    ) {
      return;
    }

    if (isArchivesMode() && !isOverlayOpen()) {
      if (isArchiveReaderOpen()) return;
      const directBook = targetNode && targetNode.closest ? targetNode.closest('.book') : null;
      const pointHit = !directBook ? getBookAndItemAtPoint(e.clientX, e.clientY) : null;
      const clickedBook = directBook || (pointHit && pointHit.bookEl) || null;
      if (
        clickedBook &&
        booksContainer.contains(clickedBook) &&
        isBookVisibleInCurrentView(clickedBook)
      ) {
        e.preventDefault();
        openArchiveReader(clickedBook);
      }
      return;
    }

    if (
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement !== writableEl &&
      typeof document.activeElement.blur === 'function'
    ) {
      document.activeElement.blur();
    }

    if (Date.now() < suppressNextTouchClickUntil) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    const hasClickModifier = isEffectiveShift(e) || isEffectiveMod(e);
    const isTouchTap = isTouchEmulatedMouseEvent(e) && !hasClickModifier;
    if (
      !hasClickModifier &&
      !(isTouchTap && selectedEls.length > 0) &&
      e.detail <= 1 &&
      canAddImageInCurrentView()
    ) {
      const blankUploadPage = getBlankUploadPageAtPoint(e.clientX, e.clientY);
      if (blankUploadPage) {
        e.preventDefault();
        e.stopPropagation();
        setWritable(null);
        setSelected(null);
        setCurrentPage(blankUploadPage);
        setCurrentSpread([]);
        setCurrentSubpage(null);
        pendingImageInsert = { insertTarget: blankUploadPage, pos: 'after', beforeNode: null };
        imageFileInput.value = '';
        imageFileInput.click();
        syncSelectionActionsUI();
        return;
      }
    }

    if (isTouchEmulatedMouseEvent(e) && !hasClickModifier) {
      const touchHit = resolveViewHitAtPoint(e.clientX, e.clientY, {
        hasModifier: false,
        allowCycle: false,
        preferSelected: selectedEls.length > 0,
      });

      if (selectedEls.length > 0) {
        if (touchHit) {
          const hitSelected = touchHit.els.filter((el) => selectedEls.includes(el));
          if (hitSelected.length > 0) {
            setWritable(null);
            if (hitSelected.length > 1) {
              toggleSelectElements(hitSelected);
            } else {
              toggleSelectedItem(hitSelected[0]);
            }
            syncSelectionActionsUI();
            return;
          }
        }
        clearShiftToggle();
        setBeforeFirst(false);
        setSelected(null);
        setWritable(null);
        resetToViewLevelPreselect();
        syncSelectionActionsUI();
        return;
      }

      if (!touchHit) {
        clearShiftToggle();
        setBeforeFirst(false);
        if (isBookMode() && getPendingNewBooks().length > 0) {
          discardPendingNewBooks({ preserveScroll: true });
        }
        if (isBookMode() && getPendingNewSignatures().length > 0) {
          discardPendingNewSignatures();
        }
        setSelected(null);
        setWritable(null);
        resetToViewLevelPreselect();
        syncSelectionActionsUI();
        return;
      }

      const touchTarget = touchHit.primary;
      if (touchTarget.classList.contains('book') && isBookMode()) {
        if (touchTarget.classList.contains('pending-new-book')) {
          setWritable(null);
          commitPendingNewBook({ enterSpread: true });
          return;
        }
        if (getPendingNewBooks().length > 0) {
          discardPendingNewBooks({ preserveScroll: true });
        }
        if (getPendingNewSignatures().length > 0) {
          discardPendingNewSignatures();
        }
        setWritable(null);
        setCurrentBook(touchTarget);
        clearBookSubunitPreselect(touchTarget);
        syncSelectionActionsUI();
        return;
      }

      if (touchTarget.matches(INPUT_SELECTOR) && booksContainer.contains(touchTarget)) {
        const targetSig = touchTarget.closest && touchTarget.closest('.signature:not(.newsignature)');
        if (targetSig && booksContainer.contains(targetSig) && targetSig !== getCurrentSignature()) {
          setCurrentSignature(targetSig);
        }
        setCurrentSubpage(touchTarget);
        setWritable(touchTarget, 'end');
        syncSelectionActionsUI();
        return;
      }

      setWritable(null);
      if (
        touchHit.els.length > 1 ||
        (isSpreadMode() && touchHit.level === 'outer' && touchHit.primary && touchHit.primary.classList.contains('page'))
      ) {
        const ownerSig =
          touchHit.els[0].closest && touchHit.els[0].closest('.signature:not(.newsignature)');
        if (ownerSig && booksContainer.contains(ownerSig) && ownerSig !== getCurrentSignature()) {
          setCurrentSignature(ownerSig);
        }
        setCurrentPage(null);
        setCurrentSpread(touchHit.els, true);
        setCurrentSubpage(null);
      } else if (
        isBookMode() &&
        (isGroupedSignature(touchTarget) ||
          (touchTarget.classList.contains('page') &&
            !touchTarget.classList.contains('ghost') &&
            booksContainer.contains(touchTarget)))
      ) {
        if (!touchTarget.classList.contains('pending-new-sig') && getPendingNewSignatures().length > 0) {
          discardPendingNewSignatures();
        }
        const ownerBook = touchTarget.closest('.book');
        if (ownerBook) setCurrentBook(ownerBook);
        setCurrentGroupItem(touchTarget);
      } else if (touchTarget.classList.contains('page') && !touchTarget.classList.contains('ghost')) {
        const targetSig = touchTarget.closest && touchTarget.closest('.signature:not(.newsignature)');
        if (targetSig && booksContainer.contains(targetSig) && targetSig !== getCurrentSignature()) {
          setCurrentSignature(targetSig);
        }
        if (isPageMode() || isSpreadMode()) {
          setCurrentPage(touchTarget);
          setCurrentSpread([]);
          setCurrentSubpage(null);
        }
      } else if (
        storageContainer.contains(touchTarget) ||
        storageClassView.contains(touchTarget) ||
        trashContainer.contains(touchTarget)
      ) {
        setOverlayCursor(touchTarget);
      } else if (touchTarget.tagName === 'IMG' && booksContainer.contains(touchTarget)) {
        setCurrentSubpage(touchTarget);
      }
      syncSelectionActionsUI();
      return;
    }

    const hit = resolveViewHitAtPoint(e.clientX, e.clientY, {
      hasModifier: hasClickModifier,
      allowCycle: true,
    });
    if (!hit) {
      clearShiftToggle();
      setBeforeFirst(false);
      if (isBookMode() && getPendingNewBooks().length > 0) {
        discardPendingNewBooks({ preserveScroll: true });
      }
      if (isBookMode() && getPendingNewSignatures().length > 0) {
        discardPendingNewSignatures();
      }
      setSelected(null);
      setWritable(null);
      let clickedInsideEmptyPage = false;
      if (isSubpageMode()) {
        const curBook = getCurrentBook();
        const emptyHitPage = curBook ? getPageAtPoint(curBook, e.clientX, e.clientY) : null;
        if (emptyHitPage) {
          clickedInsideEmptyPage = true;
          setCurrentSubpage(null);
          if (isPageMode()) {
            setCurrentPage(emptyHitPage);
            setCurrentSpread([]);
          } else {
            setCurrentPage(null);
            setCurrentSpread(getSpreadPagesForPage(emptyHitPage), true);
          }
        } else {
          resetToViewLevelPreselect();
        }
      } else {
        resetToViewLevelPreselect();
      }
      syncSelectionActionsUI();
      return;
    }

    if (
      hit.els.length > 1 ||
      (isSpreadMode() && hit.level === 'outer' && hit.primary && hit.primary.classList.contains('page'))
    ) {
      const hitSpread = hit.els;
      const curBook = getCurrentBook();
      setWritable(null);
      const ownerSig = hitSpread[0].closest && hitSpread[0].closest('.signature:not(.newsignature)');
      if (ownerSig && booksContainer.contains(ownerSig) && ownerSig !== getCurrentSignature()) {
        setCurrentSignature(ownerSig);
      }
      const isShift = isEffectiveShift(e);
      const isMod = isEffectiveMod(e);
      if (isShift && curBook) {
        const allPages = getBookPages(curBook);
        const anchorEl =
          selectionAnchor && isManagedElement(selectionAnchor) ? selectionAnchor : selectedEl;
        const anchorSpread =
          anchorEl && anchorEl.classList.contains('page') && curBook.contains(anchorEl)
            ? getSpreadPagesForPage(anchorEl)
            : [];
        if (anchorSpread.length > 0 && allPages.length > 0) {
          const aFirst = allPages.indexOf(anchorSpread[0]);
          const aLast = allPages.indexOf(anchorSpread[anchorSpread.length - 1]);
          const tFirst = allPages.indexOf(hitSpread[0]);
          const tLast = allPages.indexOf(hitSpread[hitSpread.length - 1]);
          if (aFirst !== -1 && tFirst !== -1) {
            const startIdx = Math.min(aFirst, tFirst);
            const endIdx = Math.max(aLast, tLast);
            const rangeSlice = allPages.slice(startIdx, endIdx + 1);
            let nextEls = rangeSlice;
            if (isMod && selectedEls.length > 0) {
              const rangeSet = new Set(rangeSlice);
              const existingSet = new Set(selectedEls);
              nextEls = allPages.filter((p) => rangeSet.has(p) || existingSet.has(p));
            }
            applySelectedState(nextEls, anchorEl, hitSpread[hitSpread.length - 1], 'after', null);
            selectionLockedForMulti = true;
            setCurrentPage(null);
            setCurrentSpread(hitSpread, true);
            setCurrentSubpage(null);
            syncSelectionActionsUI();
            return;
          }
        }
        setSelectedMany(hitSpread, hitSpread[0], hitSpread[hitSpread.length - 1]);
        selectionLockedForMulti = true;
        setCurrentPage(null);
        setCurrentSpread(hitSpread, true);
        setCurrentSubpage(null);
        syncSelectionActionsUI();
        return;
      }
      if (isMod) {
        toggleSelectElements(hitSpread, () => {
          setCurrentPage(null);
          setCurrentSpread(hitSpread, true);
          setCurrentSubpage(null);
        });
        return;
      }
      selectionLockedForMulti = false;
      setSelectedMany(hitSpread, hitSpread[0], hitSpread[hitSpread.length - 1]);
      setCurrentPage(null);
      setCurrentSpread(hitSpread, true);
      setCurrentSubpage(null);
      syncSelectionActionsUI();
      return;
    }

    const target = hit.primary;

    if (target.classList.contains('book') && isBookMode()) {
      if (target.classList.contains('pending-new-book')) {
        setWritable(null);
        commitPendingNewBook({ enterSpread: true });
        return;
      }
      if (getPendingNewBooks().length > 0) {
        discardPendingNewBooks({ preserveScroll: true });
      }
      if (getPendingNewSignatures().length > 0) {
        discardPendingNewSignatures();
      }
      setWritable(null);
      if (!hasClickModifier) {
        setCurrentBook(target);
        clearBookSubunitPreselect(target);
      }
      handleItemClickSelection(target, e, 'after', null);
      return;
    }

    if (
      isBookMode() &&
      (isGroupedSignature(target) ||
        (target.classList.contains('page') &&
          !target.classList.contains('ghost') &&
          booksContainer.contains(target)))
    ) {
      if (!target.classList.contains('pending-new-sig') && getPendingNewSignatures().length > 0) {
        discardPendingNewSignatures();
      }
      setWritable(null);
      const ownerBook = target.closest('.book');
      if (ownerBook) setCurrentBook(ownerBook);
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
      if (!hasClickModifier && (isPageMode() || isSpreadMode())) {
        setCurrentPage(target);
        setCurrentSpread([]);
        setCurrentSubpage(null);
      }
      handleItemClickSelection(target, e, 'after', getPageInsertionRef(target, e.clientX, e.clientY));
    } else {
      handleItemClickSelection(target, e, getHalfAtPoint(target, e.clientX, e.clientY, false), null);
    }
  });

  classesContainer.addEventListener('dblclick', (e) => {
    if (isSharePreview || isOverlayOpen()) return;
    const classItem =
      e.target && e.target.closest ? e.target.closest('.userclass, .marginclass, .thresholdclass') : null;
    if (!classItem || !classesContainer.contains(classItem) || writableEl === classItem) return;
    e.preventDefault();
    e.stopPropagation();
    const clickSnap =
      lastUserClassClick &&
      lastUserClassClick.el === classItem &&
      Date.now() - lastUserClassClick.time < 600
        ? lastUserClassClick
        : null;
    lastUserClassClick = null;
    if (clickSnap && classItem.classList.contains('userclass')) {
      if (clickSnap.toggled && clickSnap.className) {
        const cls = clickSnap.className;
        const notCls = `not-${cls}`;
        booksContainer
          .querySelectorAll(`.${CSS.escape(cls)}, .${CSS.escape(notCls)}`)
          .forEach((node) => {
            node.classList.remove(cls, notCls);
          });
        for (const node of clickSnap.prevClsNodes) {
          if (node && booksContainer.contains(node)) node.classList.add(cls);
        }
        for (const node of clickSnap.prevNotClsNodes) {
          if (node && booksContainer.contains(node)) node.classList.add(notCls);
        }
        if (
          historyIndex === clickSnap.prevHistoryIndex + 1 &&
          history.length > clickSnap.prevHistoryIndex + 1
        ) {
          history.splice(clickSnap.prevHistoryIndex + 1);
          historyIndex = clickSnap.prevHistoryIndex;
          syncHistoryButtonsUI();
        }
        syncUserClassStyles();
      }
      if (clickSnap.prevSelected && clickSnap.prevSelected.length > 0) {
        setSelectedMany(clickSnap.prevSelected, clickSnap.prevAnchor, clickSnap.prevFocus);
      }
      syncClassSelectionUI();
      syncSelectionActionsUI();
    } else if (
      !classItem.classList.contains('marginclass') &&
      !classItem.classList.contains('thresholdclass') &&
      selectedEls.some((el) => classesContainer.contains(el))
    ) {
      setSelected(null);
    }
    setWritable(classItem, 'end');
  });

  booksContainer.addEventListener('dblclick', (e) => {
    if (e.target && e.target.closest && e.target.closest('.book-meta, .book-meta-popover, .book-date-picker, .blank-page-ui')) return;
    if (isArchivesMode()) {
      const bookEl = e.target && e.target.closest ? e.target.closest('.book') : null;
      if (bookEl && booksContainer.contains(bookEl) && isBookVisibleInCurrentView(bookEl)) {
        e.preventDefault();
        openArchiveReader(bookEl);
      }
      return;
    }
    if (isBookMode()) {
      const hitTarget = getTargetAtPoint(e.clientX, e.clientY, { hasModifier: false, allowCycle: false });
      const bookEl =
        (hitTarget && hitTarget.classList.contains('book') ? hitTarget : null) ||
        (hitTarget && hitTarget.closest && hitTarget.closest('.book')) ||
        (e.target && e.target.closest && e.target.closest('.book'));
      if (bookEl && bookEl.classList.contains('book') && booksContainer.contains(bookEl)) {
        e.preventDefault();
        if (bookEl.classList.contains('pending-new-book')) {
          commitPendingNewBook({ enterSpread: true });
          return;
        }
        const hit = getSignatureAndPageAtPoint(bookEl, e.clientX, e.clientY);
        let targetSig = null;
        let targetPage = null;
        if (
          hitTarget &&
          hitTarget.classList.contains('page') &&
          !hitTarget.classList.contains('ghost') &&
          bookEl.contains(hitTarget)
        ) {
          targetPage = hitTarget;
          targetSig = hitTarget.closest('.signature:not(.newsignature)');
        } else if (hitTarget && isGroupedSignature(hitTarget) && bookEl.contains(hitTarget)) {
          targetSig = hitTarget;
          targetPage =
            hit && hit.pageEl && targetSig.contains(hit.pageEl)
              ? hit.pageEl
              : getRealPages(targetSig)[0] || null;
        } else if (hit && hit.sigEl && bookEl.contains(hit.sigEl)) {
          targetSig = hit.sigEl;
          targetPage = hit.pageEl || getRealPages(targetSig)[0] || null;
        }
        let dblTargetPage = targetPage;
        if (targetSig && targetSig.classList.contains('pending-new-sig')) {
          const committed = commitPendingNewSignatures(false, 1);
          if (committed) {
            targetSig = committed;
            dblTargetPage = getRealPages(committed)[0] || null;
          }
        }
        setViewMode('spread', { targetBook: bookEl, targetSig, targetPage: dblTargetPage });
      }
      return;
    }

    if (isSpreadMode()) {
      const curBook = getCurrentBook();
      const hitPage = curBook ? getPageAtPoint(curBook, e.clientX, e.clientY) : null;
      if (curBook && hitPage) {
        e.preventDefault();
        setViewMode('page', { targetBook: curBook, targetPage: hitPage });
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

  document.addEventListener('focusout', (e) => {
    const target = e.target;
    const classEl =
      target && target.closest ? target.closest(`${CLASS_ITEM_SELECTOR}, .marginclass, .thresholdclass`) : null;
    if (classEl && classesContainer.contains(classEl)) {
      if (e.relatedTarget && classEl.contains(e.relatedTarget)) {
        return;
      }
      const committed = finishEditingClass(classEl, {
        applyToCurrentIfNoSelection: true,
        discardIfInvalid: true,
      });
      if (committed) {
        syncBookButtons();
        scheduleSaveToDB();
      }
      return;
    }
    if (writableEl && target === writableEl) setWritable(null);
    if (!target || !target.matches) return;

    if (target.matches(INPUT_SELECTOR) && booksContainer.contains(target)) {
      if (isContentEmpty(target)) {
        recordChange(() => {
          if (selectedEl === target) setSelected(null);
          target.remove();
        });
      } else if (selectedEl !== target) {
        target.contentEditable = 'false';
        syncBookButtons();
        trackPublishedAndStagedBookEdits();
        scheduleSaveToDB();
      }
    }
  });

  booksContainer.addEventListener('input', (e) => {
    const inputEl = e.target && e.target.closest ? e.target.closest(INPUT_SELECTOR) : null;
    if (inputEl && !checkForImgSrc(inputEl)) {
      syncBookButtons();
      trackPublishedAndStagedBookEdits();
      scheduleSaveToDB();
    }
  });

  classesContainer.addEventListener('input', (e) => {
    const classEl = e.target && e.target.closest ? e.target.closest('.userclass') : null;
    if (classEl) {
      classEl.dataset.cssText = readUserClassEditorCss(classEl);
      syncUserClassStyles();
      syncBookButtons();
      trackPublishedAndStagedBookEdits();
      scheduleSaveToDB();
    }
  });

  document.addEventListener('copy', (e) => {
    if (isTextInsertionMode()) return;
    if (runCommand('copy', { clipboardData: e.clipboardData })) {
      e.preventDefault();
    }
  });

  document.addEventListener('cut', (e) => {
    if (isTextInsertionMode()) return;
    if (runCommand('cut', { clipboardData: e.clipboardData })) {
      e.preventDefault();
    }
  });

  document.addEventListener('paste', (e) => {
    const dt = e.clipboardData;

    if (
      mobilePasteCatcher &&
      (e.target === mobilePasteCatcher ||
        mobilePasteCatcher.contains(e.target) ||
        document.activeElement === mobilePasteCatcher)
    ) {
      e.preventDefault();
      const ctx = mobilePasteContext || resolvePasteAnchor('after');
      closeMobilePasteCatcher();
      if (!ctx || !ctx.anchorEl) return;
      const internalClipId = dt ? dt.getData(CLIPBOARD_MIME) : '';
      const extImgs = extractExternalImagesFromClipboard(dt);
      const plainText = dt ? dt.getData('text/plain') : '';
      const handled = pasteTextOrImagesIntoAnchor(ctx.anchorEl, {
        extImgs,
        plainText,
        internalClipId,
        position: ctx.position || 'after',
        hasExplicitSelection: Boolean(ctx.hasExplicitSelection),
        forceBefore: Boolean(ctx.forceBefore),
      });
      if (!handled && currentClipboardId && clipboardPool[currentClipboardId]) {
        pasteFromClipboardId(ctx.anchorEl, currentClipboardId, {
          preserveEmptySelection: !ctx.hasExplicitSelection,
          hasExplicitSelection: Boolean(ctx.hasExplicitSelection),
          position: ctx.forceBefore ? 'before' : ctx.position || 'after',
        });
      }
      return;
    }

    if (
      document.activeElement &&
      (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')
    ) {
      return;
    }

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
        setWritable(null);
        pasteFromClipboardId(activeInput, internalClipId, {
          preserveEmptySelection: true,
          hasExplicitSelection: true,
          position: 'after',
        });
        return;
      }

      const extImgs = extractExternalImagesFromClipboard(dt);
      if (extImgs.length > 0) {
        e.preventDefault();
        setWritable(null);
        materializeExternalClipboardImages(extImgs)
          .then((imgNodes) => {
            if (imgNodes.length === 0) return;
            pasteImagesAsPages(activeInput, imgNodes, {
              position: 'after',
              preserveEmptySelection: true,
              hasExplicitSelection: true,
            });
            if (imgNodes.some((n) => n.dataset && n.dataset.imgId && !n.dataset.r2Url)) {
              enqueueBackgroundR2Upload();
            }
          })
          .catch((err) => console.warn('Paste image failed:', err));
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
      if (
        pasteFromClipboardId(target, internalClipId, {
          preserveEmptySelection: !hasExplicitSelection,
          hasExplicitSelection,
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
      materializeExternalClipboardImages(extImgs)
        .then((imgNodes) => {
          if (imgNodes.length === 0) return;
          if (
            pasteImagesAsPages(target, imgNodes, {
              position: effectivePosition,
              preserveEmptySelection: !hasExplicitSelection,
              hasExplicitSelection,
            }) &&
            forceBefore
          ) {
            setBeforeFirst(false);
          }
          if (imgNodes.some((n) => n.dataset && n.dataset.imgId && !n.dataset.r2Url)) {
            enqueueBackgroundR2Upload();
          }
        })
        .catch((err) => console.warn('Paste image failed:', err));
      return;
    }

    const plainText = dt ? dt.getData('text/plain') : '';
    if (!plainText && currentClipboardId && clipboardPool[currentClipboardId]) {
      if (
        pasteFromClipboardId(target, currentClipboardId, {
          preserveEmptySelection: !hasExplicitSelection,
          hasExplicitSelection,
          position: effectivePosition,
        })
      ) {
        if (forceBefore) setBeforeFirst(false);
        e.preventDefault();
        return;
      }
    }

    const isBooksBox = target === booksContainer;
    const isPendingBookTarget = target.classList && target.classList.contains('pending-new-book');
    const isBookTarget = target.classList.contains('book') && !isPendingBookTarget;
    const isSigTarget = target.classList.contains('signature') && !target.classList.contains('newsignature');
    const isPendingSigTarget = isSigTarget && target.classList.contains('pending-new-sig');
    const isPage = target.classList.contains('page') && !target.classList.contains('ghost');
    const isImg = target.tagName === 'IMG';
    const isInput = target.matches(INPUT_SELECTOR);
    const isStorageBox = target === storageContainer;
    const isStorageTarget = isStorageBox || storageContainer.contains(target);

    if ((isBooksBox || isPendingBookTarget) && isBookMode() && plainText && plainText.trim()) {
      e.preventDefault();
      const page = createPage();
      const input = createInputDiv();
      input.textContent = plainText;
      page.appendChild(input);
      insertNewBookWithPagesAtPreselected([page], {
        position: effectivePosition,
        preserveEmptySelection: !hasExplicitSelection,
      });
      return;
    }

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
      } else if (pendingDragEls && pendingDragEls.length > 0) {
        draggedEls = getSelectedElementsInDomOrder(pendingDragEls);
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
      setDroppable(target === booksContainer ? null : target);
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
        const rawTargets =
          selectedEls.length > 1 && selectedEls.includes(target)
            ? selectedEls.filter((el) => el && !classesContainer.contains(el))
            : [target];
        if (classNames.length > 0 && rawTargets.length > 0) {
          recordChange(() => {
            for (const cls of classNames) {
              applyClassToElements(cls, rawTargets, { record: false });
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

    const isBgDrop = target === booksContainer;
    const toStorage = target === storageContainer || storageContainer.contains(target);
    const beforeNode =
      !isBgDrop && target.classList.contains('page') && isElementsMode()
        ? getPageInsertionRef(target, x, y)
        : null;
    const pos = isBgDrop
      ? isBeforeFirst
        ? 'before'
        : 'after'
      : target.classList.contains('page') ||
          target.classList.contains('signature') ||
          target.classList.contains('book')
        ? 'after'
        : getHalfAtPoint(target, x, y, toStorage);

    extractDroppedEntries(e.dataTransfer)
      .then((entries) => {
        if (entries.length === 0) return;
        const targetAlive =
          target === booksContainer ||
          target === storageContainer ||
          booksContainer.contains(target) ||
          storageContainer.contains(target);
        const liveTarget = targetAlive ? target : toStorage ? storageContainer : booksContainer;
        const safeBefore =
          beforeNode && liveTarget.contains && liveTarget.contains(beforeNode) ? beforeNode : null;
        insertDroppedEntriesAtTarget(liveTarget, entries, pos, safeBefore);
      })
      .catch((err) => {
        console.warn('Drop import failed:', err);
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
        if (e.key === 'Escape') {
          e.preventDefault();
          if (handleClassEditorEscape(activeClass)) {
            syncBookButtons();
            scheduleSaveToDB();
          } else {
            syncBookButtons();
          }
          return;
        }
        if (e.key === 'Enter' && (!e.shiftKey || mod)) {
          e.preventDefault();
          if (finishEditingClass(activeClass, { applyToCurrentIfNoSelection: true, cancel: false })) {
            syncBookButtons();
            scheduleSaveToDB();
          }
          return;
        }
        return;
      }

      const activeInput = getActiveEditableInput();
      const activeEditable = activeInput || writableEl;

      if (e.key === 'Escape' || (mod && e.key === 'Enter')) {
        e.preventDefault();
        finishEditingInput(activeInput);
        return;
      }

      if (e.key === 'Tab') {
        if (activeEditable && booksContainer.contains(activeEditable)) {
          e.preventDefault();
          moveToAdjacentPageChild(activeEditable, e.shiftKey ? -1 : 1);
        }
        return;
      }

      if (e.key === 'Enter') {
        if (handleEnterKey(mod, e.shiftKey, false)) {
          e.preventDefault();
        }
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

    if (e.key === 'Shift') {
      if (!isSharePreview && !isTextInsertionMode() && !shiftKeyHeld) {
        const activeEl = document.activeElement;
        const inFormField =
          activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
        if (!inFormField) {
          shiftKeyHeld = true;
          beginShiftScrollSession();
          syncModifierButtonsUI();
        }
      }
      return;
    }

    if (e.key === 'Escape') {
      if (locationSwitcher.classList.contains('open')) {
        locationSwitcher.classList.remove('open');
        return;
      }
      if (isArchiveReaderOpen()) {
        e.preventDefault();
        if ((isStageMode() || isLiveMode()) && getVisibleBooks().length <= 1) {
          navigateToIndex();
        } else {
          closeArchiveReader();
        }
        return;
      }
      if (mobilePasteCatcher) {
        e.preventDefault();
        closeMobilePasteCatcher();
        return;
      }
      if (isArchivesMode()) {
        if (document.body.classList.contains('system-open')) {
          e.preventDefault();
          closeSystemOverlay();
          return;
        }
        e.preventDefault();
        navigateToIndex();
        return;
      }
      if (isBookMode() && !isOverlayOpen() && getPendingNewBooks().length > 0) {
        e.preventDefault();
        discardPendingNewBooks({ preserveScroll: true });
        ensureCurrentElement();
        syncSelectionActionsUI();
        return;
      }
      if (isBookMode() && !isOverlayOpen() && getPendingNewSignatures().length > 0) {
        e.preventDefault();
        discardPendingNewSignatures();
        ensureCurrentElement();
        syncSelectionActionsUI();
        return;
      }
      if (isBeforeFirst) {
        setBeforeFirst(false);
        return;
      }
      if (stickyShift) {
        clearShiftToggle();
      }
      if (selectedEls.length > 0) {
        if (document.activeElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
        setWritable(null);
        setSelected(null);
        setOverlayCursor(null);
        resetToViewLevelPreselect();
        syncSelectionActionsUI();
        return;
      }
      if (!isOverlayOpen() && isShowAllClasses()) {
        e.preventDefault();
        closeClassesDrawer(true);
        syncSelectionActionsUI();
        return;
      }
      if (!isOverlayOpen()) {
        if (resetToViewLevelPreselect()) {
          syncSelectionActionsUI();
          return;
        }
      }
      if (isOverlayOpen()) {
        if (
          document.body.classList.contains('storage-open') ||
          document.body.classList.contains('trash-open')
        ) {
          closeStorageToSavedView();
          return;
        }
        setOverlayCursor(null);
        closeStorageClassFilter();
        document.body.classList.remove('trash-open', 'storage-open', 'system-open');
        unloadAllTrays();
        syncViewModeButtons();
        setCurrentSignature();
        return;
      }
      if (isPageMode() && getCustomZoomScale() > 1.005) {
        e.preventDefault();
        resetCustomZoom({ preserveScroll: true });
        return;
      }
      if (!isBookMode()) {
        e.preventDefault();
        stepViewMode(-1);
        return;
      }
      if (writableEl) {
        if (document.activeElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
        setWritable(null);
        return;
      }
      e.preventDefault();
      navigateToIndex();
      return;
    }

    const keyLower = e.key.toLowerCase();

    if (mod && !e.altKey && !e.shiftKey && keyLower === 'a') {
      e.preventDefault();
      runCommand('selectAll');
      return;
    }

    if (mod && keyLower === 'z') {
      e.preventDefault();
      runCommand(e.shiftKey ? 'redo' : 'undo');
      return;
    }

    if (mod && keyLower === 'y') {
      e.preventDefault();
      runCommand('redo');
      return;
    }

    const target = selectedEl && isManagedElement(selectedEl) ? selectedEl : null;

    if (!e.metaKey && !e.altKey) {
      if (!e.shiftKey && keyLower === 's' && !isSharePreview) {
        if (runCommand('selectToggle')) {
          e.preventDefault();
          return;
        }
      }

      const inBookNav = !isOverlayOpen() && isBookMode();
      const isHighKey = inBookNav
        ? keyLower === 'u' ||
          keyLower === 'i' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight'
        : keyLower === 'u' ||
          keyLower === 'i' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown';
      const isLowKey = inBookNav
        ? keyLower === 'j' ||
          keyLower === 'k' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown'
        : keyLower === 'j' ||
          keyLower === 'k' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight';

      if (isHighKey || isLowKey) {
        const delta =
          keyLower === 'u' ||
          keyLower === 'j' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowLeft'
            ? -1
            : 1;
        if (navigateActiveView(isHighKey ? 'high' : 'low', delta, isEffectiveShift(e))) {
          e.preventDefault();
          return;
        }
      }
    }

    if (!mod && !e.altKey) {
      if (!e.shiftKey && keyLower === 'c' && !isSharePreview) {
        if (runCommand('toggleViewClasses')) {
          e.preventDefault();
          return;
        }
      }

      if (!e.shiftKey && keyLower === 'v' && !isSharePreview) {
        e.preventDefault();
        runCommand('toggleStorage');
        return;
      }

      if (!e.shiftKey && keyLower === 'y' && !isSharePreview) {
        if (runCommand('copy')) {
          e.preventDefault();
          return;
        }
      }

      if (!e.shiftKey && keyLower === 'd' && !isSharePreview) {
        if (runCommand('cut')) {
          e.preventDefault();
          return;
        }
      }

      if (keyLower === 'p' && !isSharePreview) {
        if (runCommand('paste', { position: e.shiftKey ? 'before' : 'after' })) {
          e.preventDefault();
          return;
        }
      }

      if (
        keyLower === 'n' &&
        !isSharePreview &&
        (!isOverlayOpen() ||
          (document.body.classList.contains('storage-open') && getSelectedStorageImages().length > 0))
      ) {
        e.preventDefault();
        runCommand('newItem', { kind: 'auto', position: isEffectiveShift(e) ? 'before' : 'after' });
        return;
      }

      if (!isOverlayOpen() && !e.shiftKey && e.key === 'Enter') {
        if (handleEnterKey(false, false, false)) {
          e.preventDefault();
          return;
        }
      }
    }

    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (target || !isOverlayOpen()) {
        e.preventDefault();
        runCommand('delete');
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

    if (e.key === 'Enter') {
      if (handleEnterKey(mod, e.shiftKey, false)) {
        e.preventDefault();
        return;
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'Shift') {
      endShiftScrollKey();
    }
  });

  window.addEventListener('blur', () => {
    endShiftScrollKey();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      endShiftScrollKey();
    }
  });

  window.addEventListener('scroll', scheduleSaveLocationMemory, { passive: true });
  booksContainer.addEventListener('scroll', scheduleSaveLocationMemory, { passive: true });
  window.addEventListener('beforeunload', () => {
    saveLocationMemoryNow();
  });

  window.addEventListener('pagehide', () => {
    saveLocationMemoryNow();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      saveToDB().catch(() => {});
    }
    if (hasPendingCloudSyncTimer()) {
      flushCloudSync();
    }
  });

  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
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
        replaceCurrentSnapshot({ immediateSave: true });
      }
      storage.gcOrphanedImages(document.body, history, clipboardPool, saveToDB);
    } else {
      booksContainer.appendChild(createBook(true));
      ensureAllBooksValid();
      findOrEnsurePageNumberClass();
      ensureThresholdClass();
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

    if (!isSharePreview) {
      const initialView = window.__ALTCOMICS_INITIAL_VIEW__ || 'editor';
      if (initialView === 'live' || initialView === 'stage') {
        if (!applyPendingTargetBook({ viewName: initialView })) {
          if (pendingTargetBookKey) {
            document.body.classList.add(
              'archives-open',
              initialView === 'live' ? 'live-open' : 'stage-open',
              'archive-reader-open'
            );
            syncBookShelfVisibility();
            syncViewModeButtons();
          } else {
            const savedLoc = loadSavedLocationMemory(initialView);
            const matchedSaved =
              savedLoc && savedLoc.bookKey
                ? findBookByTargetKey(savedLoc.bookKey, { shelf: initialView })
                : null;
            const defaultBook = matchedSaved || getDefaultBookForShelf(initialView);
            if (defaultBook) {
              setShelfMode(initialView, { targetBook: defaultBook, skipUrlUpdate: true, keepReaderOpen: true });
              openArchiveReader(defaultBook);
              syncViewUrl(initialView, { targetBook: defaultBook });
              if (
                matchedSaved &&
                savedLoc &&
                savedLoc.archiveReaderOpen &&
                typeof savedLoc.scrollY === 'number' &&
                savedLoc.scrollY > 0
              ) {
                restoreSavedScrollPosition({ scrollY: savedLoc.scrollY });
              }
            } else {
              pendingBootSavedLocation = {
                viewName: initialView,
                saved: { shelfMode: initialView, archiveReaderOpen: true, bookKey: (savedLoc && savedLoc.bookKey) || '' },
                restoreArchiveReader: true,
              };
              setShelfMode(initialView, { skipUrlUpdate: true });
            }
          }
        }
      } else if (initialView === 'archives') {
        if (!applyPendingTargetBook({ viewName: 'archives' })) {
          if (pendingTargetBookKey) {
            // Keep archive-reader-open while waiting for cloud sync to deliver the target book
            document.body.classList.add('archives-open', 'archive-reader-open');
            syncBookShelfVisibility();
            syncViewModeButtons();
          } else {
            const savedLoc = loadSavedLocationMemory('archives');
            if (!savedLoc || !applySavedViewState(savedLoc, { viewName: 'archives' })) {
              if (savedLoc && savedLoc.bookKey) {
                pendingBootSavedLocation = { viewName: 'archives', saved: savedLoc };
              }
              setShelfMode('archives', { skipUrlUpdate: true });
            }
          }
        }
      } else if (initialView === 'system') {
        setViewMode(determineInitialViewMode());
        openSystemOverlay();
      } else if (initialView === 'storage' || initialView === 'trash') {
        setViewMode(determineInitialViewMode(), { skipSaveMemory: true });
        switchLocation(initialView);
        const savedLoc = loadSavedLocationMemory('editor');
        if (savedLoc && savedLoc.location === initialView && typeof savedLoc.scrollY === 'number') {
          restoreSavedScrollPosition({ scrollY: savedLoc.scrollY });
        }
      } else {
        if (!applyPendingTargetBook({ viewName: 'editor' })) {
          if (pendingTargetBookKey) {
            // Wait for cloud sync to deliver target book without snapping back to book mode
            syncViewModeButtons();
          } else {
            const savedLoc =
              !pendingImportShareId && !pendingImportAllSharesMode
                ? loadSavedLocationMemory('editor')
                : null;
            const shelfSaved =
              savedLoc && savedLoc.location !== 'storage' && savedLoc.location !== 'trash'
                ? { ...savedLoc, viewMode: 'book', location: 'home' }
                : null;
            if (!shelfSaved || !applySavedViewState(shelfSaved, { viewName: 'editor' })) {
              if (shelfSaved && shelfSaved.bookKey) {
                pendingBootSavedLocation = { viewName: 'editor', saved: shelfSaved };
              }
              setViewMode(determineInitialViewMode());
            }
          }
        }
      }
      requestAnimationFrame(() => syncZoomLowResMode());
    } else {
      syncViewModeButtons();
      syncZoomLowResMode();
    }
    syncHistoryButtonsUI();
    syncSelectionActionsUI();
    snapshotBookSyncedSignatures();
    syncAllBookMetaUI();

    localBootDone = true;
    if (!pendingBootSavedLocation && !pendingTargetBookKey) {
      scheduleSaveLocationMemory();
    }
    void storage.optimizeStoredImages([booksContainer, storageContainer, trashContainer]);
    const currentUser = cloud ? cloud.getCurrentUser() : null;
    if (currentUser) {
      syncWithCloudOnSignIn(currentUser);
    } else if (!isSharePreview) {
      void syncPublishedBooksFromGitHub();
    }
    schedulePendingShareImportCheck();
  });

  function finishBookWheelSnap() {
    bookWheelReleaseTimer = 0;
    if (!bookWheelGestureActive) {
      booksContainer.classList.remove('wheel-scrolling');
    }
  }

  function snapBookScrollAfterWheel() {
    bookWheelSnapTimer = 0;
    bookWheelGestureActive = false;
    if (!isBookMode() || isOverlayOpen()) {
      cancelBookWheelSnap();
      return;
    }
    const books = getBookModeBooks();
    if (books.length === 0) {
      cancelBookWheelSnap();
      return;
    }
    const containerRect = booksContainer.getBoundingClientRect();
    const centerX = containerRect.left + containerRect.width / 2;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < books.length; i++) {
      const r = books[i].getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) continue;
      const dist = Math.abs((r.left + r.right) / 2 - centerX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    const startIdx = bookWheelStartBook ? books.indexOf(bookWheelStartBook) : -1;
    if (startIdx !== -1 && bestIdx === startIdx && Math.abs(bookWheelDeltaAccum) >= 40) {
      bestIdx = Math.max(
        0,
        Math.min(books.length - 1, startIdx + (bookWheelDeltaAccum > 0 ? 1 : -1))
      );
    }
    const targetBook = books[bestIdx];
    bookWheelStartBook = null;
    bookWheelDeltaAccum = 0;
    if (targetBook) {
      const elRect = targetBook.getBoundingClientRect();
      const targetLeft = Math.max(
        0,
        booksContainer.scrollLeft + (elRect.left + elRect.width / 2) - centerX
      );
      booksContainer.scrollTo({ left: targetLeft, behavior: 'smooth' });
    }
    if (bookWheelReleaseTimer) clearTimeout(bookWheelReleaseTimer);
    bookWheelReleaseTimer = setTimeout(finishBookWheelSnap, 280);
  }

  let edgeOverscrollAccum = 0;
  let edgeOverscrollDir = 0;
  let edgeOverscrollResetTimer = 0;
  let edgeOverscrollCooldownUntil = 0;

  function resetEdgeOverscroll() {
    edgeOverscrollAccum = 0;
    edgeOverscrollDir = 0;
    if (edgeOverscrollResetTimer) {
      clearTimeout(edgeOverscrollResetTimer);
      edgeOverscrollResetTimer = 0;
    }
  }

  function feedEdgeOverscroll(dir, amount, onTrigger) {
    const now = Date.now();
    if (now < edgeOverscrollCooldownUntil || !dir || amount <= 0) return false;
    if (edgeOverscrollDir !== dir) {
      edgeOverscrollDir = dir;
      edgeOverscrollAccum = 0;
    }
    edgeOverscrollAccum += amount;
    if (edgeOverscrollResetTimer) clearTimeout(edgeOverscrollResetTimer);
    edgeOverscrollResetTimer = setTimeout(resetEdgeOverscroll, 220);
    if (edgeOverscrollAccum >= 90) {
      resetEdgeOverscroll();
      edgeOverscrollCooldownUntil = now + 480;
      onTrigger();
      return true;
    }
    return false;
  }

  booksContainer.addEventListener(
    'scrollend',
    () => {
      if (bookWheelReleaseTimer) {
        clearTimeout(bookWheelReleaseTimer);
        finishBookWheelSnap();
      }
    },
    { passive: true }
  );

  window.addEventListener('scroll', scheduleSyncCurrentFromViewport, { passive: true });
  booksContainer.addEventListener('scroll', scheduleSyncCurrentFromViewport, { passive: true });
  booksContainer.addEventListener(
    'wheel',
    (e) => {
      if (!isBookMode() || isOverlayOpen() || e.ctrlKey || e.metaKey) return;
      const metaScrollTarget =
        e.target && e.target.closest ? e.target.closest('.book-meta-description, .book-meta') : null;
      if (metaScrollTarget && metaScrollTarget.scrollHeight > metaScrollTarget.clientHeight) return;
      if (e.shiftKey && !isSharePreview && !isTextInsertionMode()) {
        if (!shiftKeyHeld) {
          shiftKeyHeld = true;
          beginShiftScrollSession();
          syncModifierButtonsUI();
        }
      } else if (!e.shiftKey && shiftKeyHeld) {
        endShiftScrollKey();
      }

      const curBook = getCurrentBook();
      const inSubunitCtx = Boolean(curBook && isBookModeSubunitContext(curBook));

      // Shift+wheel in unified book mode:
      // - In subunit (group/page) context, map browser-swapped deltaX back to vertical window scroll.
      // - At book level, allow Shift+vertical wheel to scroll books horizontally.
      if (e.shiftKey && !isSharePreview && !isTextInsertionMode()) {
        if (inSubunitCtx) {
          if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && e.deltaX !== 0) {
            let dy = e.deltaX;
            if (e.deltaMode === 1) dy *= 40;
            else if (e.deltaMode === 2) dy *= window.innerHeight || 600;
            e.preventDefault();
            window.scrollBy(0, dy);
          }
          return;
        }
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
          let dx = e.deltaY;
          if (e.deltaMode === 1) dx *= 40;
          else if (e.deltaMode === 2) dx *= booksContainer.clientWidth || 400;
          e.preventDefault();
          booksContainer.scrollLeft += dx;
          return;
        }
      }

      // Horizontal wheel scrolls books horizontally; check left/right edge overscroll for pending '+' book.
      if (!isArchivesMode() && !isArchiveReaderOpen() && Math.abs(e.deltaX) > Math.abs(e.deltaY) && e.deltaX !== 0) {
        let dx = e.deltaX;
        if (e.deltaMode === 1) dx *= 40;
        else if (e.deltaMode === 2) dx *= booksContainer.clientWidth || 400;

        const maxScrollLeft = Math.max(0, booksContainer.scrollWidth - booksContainer.clientWidth);
        const atLeft = booksContainer.scrollLeft <= 4;
        const atRight = booksContainer.scrollLeft >= maxScrollLeft - 4;
        const allBooks = getBookModeBooks();
        const hasLeadingPending = Boolean(allBooks[0] && allBooks[0].classList.contains('pending-new-book'));
        const hasTrailingPending = Boolean(
          allBooks.length > 0 && allBooks[allBooks.length - 1].classList.contains('pending-new-book')
        );
        if (!e.shiftKey && atLeft && dx < 0 && !hasLeadingPending) {
          const triggered = feedEdgeOverscroll(-1, -dx, () => {
            cancelBookWheelSnap();
            showPendingNewBookAtStart();
          });
          if (triggered) return;
        } else if (!e.shiftKey && atRight && dx > 0 && !hasTrailingPending) {
          const triggered = feedEdgeOverscroll(1, dx, () => {
            cancelBookWheelSnap();
            showPendingNewBookAtEnd();
          });
          if (triggered) return;
        } else {
          resetEdgeOverscroll();
        }
      }
    },
    { passive: false }
  );

  // Desktop wheel: Shift+scroll selects range across views; vertical edge-overscroll in unified book mode creates pending '+' group
  window.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey || isSharePreview || isTextInsertionMode()) {
        return;
      }

      if (e.shiftKey) {
        const inModalOverlay = document.body.classList.contains('system-open');
        const scrollableUi =
          e.target && e.target.closest
            ? e.target.closest('.book-meta-popover, .book-meta-description, .book-meta, .classes-body')
            : null;
        if (
          !inModalOverlay &&
          !(scrollableUi && scrollableUi.scrollHeight > scrollableUi.clientHeight)
        ) {
          if (!shiftKeyHeld) {
            shiftKeyHeld = true;
            beginShiftScrollSession();
            syncModifierButtonsUI();
          }
          if (!isBookMode()) {
            // Desktop browsers often map Shift + vertical wheel to deltaX; convert back to vertical scroll
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && e.deltaX !== 0) {
              let dy = e.deltaX;
              if (e.deltaMode === 1) dy *= 40;
              else if (e.deltaMode === 2) dy *= window.innerHeight || 600;
              e.preventDefault();
              window.scrollBy(0, dy);
            }
            return;
          }
        }
      } else if (shiftKeyHeld) {
        endShiftScrollKey();
      }

      if (!isBookMode() || isOverlayOpen() || isArchivesMode() || isArchiveReaderOpen()) {
        return;
      }

      if (e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX) || e.deltaY === 0) return;
      const curBook = getCurrentBook();
      if (!curBook || curBook.classList.contains('pending-new-book')) return;
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 40;
      else if (e.deltaMode === 2) delta *= window.innerHeight || 600;
      const docEl = document.documentElement;
      const maxScrollY = Math.max(0, (docEl ? docEl.scrollHeight : 0) - (window.innerHeight || 0));
      const atTop = window.scrollY <= 4;
      const atBottom = window.scrollY >= maxScrollY - 4;
      const realSigs = getRealSignatures(curBook);
      const hasTopPending = Boolean(realSigs[0] && realSigs[0].classList.contains('pending-new-sig'));
      const hasBottomPending = Boolean(
        realSigs.length > 0 && realSigs[realSigs.length - 1].classList.contains('pending-new-sig')
      );
      if (atTop && delta < 0 && !hasTopPending) {
        feedEdgeOverscroll(-1, -delta, () => showPendingNewSignatureAtTop(curBook));
      } else if (atBottom && delta > 0 && !hasBottomPending) {
        feedEdgeOverscroll(1, delta, () => showPendingNewSignatureAtBottom(curBook));
      } else {
        resetEdgeOverscroll();
      }
    },
    { passive: false }
  );

  // Touch edge-pull overscroll in unified Book mode (horizontal -> pending '+' book, vertical -> pending '+' group)
  let touchEdgePull = null;
  window.addEventListener(
    'touchstart',
    (e) => {
      if (
        isSharePreview ||
        isOverlayOpen() ||
        isArchivesMode() ||
        isArchiveReaderOpen() ||
        isTextInsertionMode() ||
        !e.touches ||
        e.touches.length !== 1
      ) {
        touchEdgePull = null;
        return;
      }
      const t = e.touches[0];
      if (
        t.target &&
        ((bottomDock && bottomDock.contains(t.target)) ||
          (topLeftBar && topLeftBar.contains(t.target)) ||
          (toolsContainer && toolsContainer.contains(t.target)))
      ) {
        touchEdgePull = null;
        return;
      }
      if (isBookMode()) {
        const maxScrollLeft = Math.max(0, booksContainer.scrollWidth - booksContainer.clientWidth);
        const docEl = document.documentElement;
        const maxScrollY = Math.max(0, (docEl ? docEl.scrollHeight : 0) - (window.innerHeight || 0));
        touchEdgePull = {
          startX: t.clientX,
          startY: t.clientY,
          atLeft: booksContainer.scrollLeft <= 4,
          atRight: booksContainer.scrollLeft >= maxScrollLeft - 4,
          atTop: window.scrollY <= 4,
          atBottom: window.scrollY >= maxScrollY - 4,
          fired: false,
        };
      } else {
        touchEdgePull = null;
      }
    },
    { passive: true }
  );

  window.addEventListener(
    'touchmove',
    (e) => {
      if (touchSelectActive || !touchEdgePull || touchEdgePull.fired || !e.touches || e.touches.length !== 1) {
        if (touchSelectActive || (e.touches && e.touches.length !== 1)) touchEdgePull = null;
        return;
      }
      if (Date.now() < edgeOverscrollCooldownUntil || !isBookMode()) return;
      const t = e.touches[0];
      const dx = t.clientX - touchEdgePull.startX;
      const dy = t.clientY - touchEdgePull.startY;
      if (Math.abs(dx) > Math.abs(dy) * 1.25) {
        const allBooks = getBookModeBooks();
        const hasLeadingPending = Boolean(allBooks[0] && allBooks[0].classList.contains('pending-new-book'));
        const hasTrailingPending = Boolean(
          allBooks.length > 0 && allBooks[allBooks.length - 1].classList.contains('pending-new-book')
        );
        if (touchEdgePull.atLeft && dx > 56 && !hasLeadingPending) {
          touchEdgePull.fired = true;
          edgeOverscrollCooldownUntil = Date.now() + 480;
          showPendingNewBookAtStart();
        } else if (touchEdgePull.atRight && dx < -56 && !hasTrailingPending) {
          touchEdgePull.fired = true;
          edgeOverscrollCooldownUntil = Date.now() + 480;
          showPendingNewBookAtEnd();
        }
      } else if (Math.abs(dy) > Math.abs(dx) * 1.25) {
        const curBook = getCurrentBook();
        if (!curBook || curBook.classList.contains('pending-new-book')) return;
        const realSigs = getRealSignatures(curBook);
        const hasTopPending = Boolean(realSigs[0] && realSigs[0].classList.contains('pending-new-sig'));
        const hasBottomPending = Boolean(
          realSigs.length > 0 && realSigs[realSigs.length - 1].classList.contains('pending-new-sig')
        );
        if (touchEdgePull.atTop && dy > 56 && !hasTopPending) {
          touchEdgePull.fired = true;
          edgeOverscrollCooldownUntil = Date.now() + 480;
          showPendingNewSignatureAtTop(curBook);
        } else if (touchEdgePull.atBottom && dy < -56 && !hasBottomPending) {
          touchEdgePull.fired = true;
          edgeOverscrollCooldownUntil = Date.now() + 480;
          showPendingNewSignatureAtBottom(curBook);
        }
      }
    },
    { passive: true }
  );

  window.addEventListener(
    'touchend',
    () => {
      touchEdgePull = null;
    },
    { passive: true }
  );
  window.addEventListener(
    'touchcancel',
    () => {
      touchEdgePull = null;
    },
    { passive: true }
  );

  if (!isSharePreview && typeof attachEditorZoom === 'function') {
    customZoomApi = attachEditorZoom({
      ui,
      storage,
      getViewMode: () => viewMode,
      isPageMode,
      isOverlayOpen,
      isArchiveReaderOpen,
      isTextInsertionMode,
      isShiftHeld: () => isShiftScrollActive(),
      stepViewMode,
      switchBookInLayout,
      getViewportZoomScale,
      setBaseDevicePixelRatio,
      setLowResMode,
      syncZoomLowResMode,
      scheduleZoomCheck,
    });
  }

  startCloudSync();
})();
