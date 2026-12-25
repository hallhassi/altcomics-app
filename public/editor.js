(() => {
  const {
    EditorStorage,
    exportPagesToPdf,
    cloud,
    editorUtils,
    createEditorUI,
    createEditorMedia,
    createEditorClasses,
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

  const storage = new EditorStorage();
  const ui = createEditorUI(isSharePreview, isDevHost);
  const {
    colorSchemeMeta,
    userClassesStyle,
    topLevel,
    menuToggleBtn,
    topLevelButtons,
    pdfBtn,
    darkModeBtn,
    shareBtn,
    publishBtn,
    publishForm,
    publishSlugInput,
    publishSubmitBtn,
    publishTimedBtn,
    publishPrivateBtn,
    authBtn,
    undoBtn,
    redoBtn,
    pasteBeforeBtn,
    pasteBtn,
    selectionActions,
    ctrlBtn,
    shiftBtn,
    selectAllBtn,
    cutBtn,
    copyBtn,
    deleteBtn,
    groupBtn,
    ungroupBtn,
    seeAllClassBtn,
    classToggleBtn,
    bottomDock,
    bottomClassToggleRow,
    bottomDeleteRow,
    bottomNewRow,
    bottomActionRow,
    bottomModRow,
    menuWrap,
    locationSwitcher,
    locationCol,
    storageBtn,
    kevinBtn,
    trashBtn,
    backupsBtn,
    sharesBtn,
    newDrawer,
    newToggle,
    newBody,
    newBookBtn,
    newGroupBtn,
    newSpreadBtn,
    newPageBtn,
    newUploadBtn,
    mobileUploadBtn,
    imageFileInput,
    classesBtn,
    spreadBtn,
    pageNumbersBtn,
    classesContainer,
    classesDrawer,
    classesBody,
    r2Stats,
    r2Tooltip,
    topLeftBar,
    topLeftRow,
    toolsContainer,
    booksContainer,
    storageContainer,
    storageClassView,
    trashContainer,
    emptyTrashBtn,
    backupsContainer,
    saveBackupNowBtn,
    closeBackupsBtn,
    backupsList,
    sharesContainer,
    importAllSharesGroupsBtn,
    importAllSharesBooksBtn,
    closeSharesBtn,
    sharesUrlForm,
    sharesUrlInput,
    importUrlAsGroupBtn,
    importUrlAsBookBtn,
    sharesStatus,
    sharesList,
  } = ui;

  let emptyTrashBusy = false;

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
  let selectionLockedForMulti = false;
  let shiftScrollBaseSelection = [];
  let shiftScrollAnchorEl = null;
  let hasScrolledSinceSelection = false;
  let storageClassFilter = null;
  const classResultSourceMap = new WeakMap();

  function syncModifierButtonsUI() {
    shiftBtn.setAttribute('aria-pressed', stickyShift ? 'true' : 'false');
    ctrlBtn.setAttribute('aria-pressed', stickyCtrl ? 'true' : 'false');
    document.body.classList.toggle('shift-held', stickyShift);
  }

  function clearShiftToggle() {
    if (!stickyShift && shiftScrollBaseSelection.length === 0 && !shiftScrollAnchorEl) return;
    stickyShift = false;
    shiftScrollBaseSelection = [];
    shiftScrollAnchorEl = null;
    syncModifierButtonsUI();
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
  let pendingDragEls = null;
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

  function getSpreadZoomScale() {
    return customZoomApi && typeof customZoomApi.getSpreadZoomScale === 'function'
      ? customZoomApi.getSpreadZoomScale()
      : 1;
  }

  function resetSpreadZoom() {
    return Boolean(
      customZoomApi && typeof customZoomApi.resetSpreadZoom === 'function'
        ? customZoomApi.resetSpreadZoom()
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
    ALL_CLASSES_MODE,
    SPREAD_CLASS_MODE,
    NEW_CLASS_MODE,
    getUserClassElements,
    getClassPillByName,
    isClassMode,
    getActiveClassName,
    getActiveClassEl,
    setActiveClassMode,
    exitClassMode,
    cycleClassMode,
    resetToggleCycle,
    generateUserClassName,
    ensureNewClass,
    readUserClassEditorCss,
    getUserClassFullCss,
    expandUserClassEl,
    collapseUserClassEl,
    getClassTargetInfoForName,
    getEffectiveClassState,
    getVisibleUserClassElements,
    syncClassGroupsUI,
    syncUserClassUnusedState,
    syncClassMatchHighlights,
    syncUserClassStyles,
    resolveClassTarget,
    getPairedSpreadImg,
    expandClassTargets,
    getSelectedClassTargets,
    canToggleActiveClass,
    toggleActiveClassOnElements,
    syncClassSelectionUI,
    removeUserClassEverywhere,
    ensureClassPillExists,
    finishEditingClass,
    findOrEnsurePageNumberClass,
    migrateLegacyClassesAndPageNumbers,
  } = createEditorClasses({
    ui,
    getSelectedEls: () => selectedEls,
    getWritableEl: () => writableEl,
    isOverlayOpen: () => isOverlayOpen(),
    isBookMode: () => isBookMode(),
    isGroupMode: () => isGroupMode(),
    isSpreadMode: () => isSpreadMode(),
    isPageMode: () => isPageMode(),
    isElementsMode: () => isElementsMode(),
    getVisibleBooks: () => getVisibleBooks(),
    getAllBooks: () => getBooks(),
    getCurrentBook: () => getCurrentBook(),
    getGroupViewItems: (b) => getGroupViewItems(b),
    isUngroupedPage: (el) => isUngroupedPage(el),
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
        const sub = getExplicitBookSubunit(curBook);
        return sub ? [sub] : [curBook];
      }

      if (isGroupMode()) {
        const explicitPage = curBook.querySelector(
          '.signature:not(.newsignature) > .page.currentpage:not(.ghost)'
        );
        if (explicitPage) return [explicitPage];
        const curSpread = Array.from(
          curBook.querySelectorAll('.signature:not(.newsignature) > .page.currentspread:not(.ghost)')
        );
        if (curSpread.length > 0) return curSpread;
        const curItem = getCurrentGroupItem(curBook);
        return curItem ? [curItem] : [curBook];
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
    setSelected: (...args) => setSelected(...args),
    setWritable: (...args) => setWritable(...args),
    recordChange: (...args) => recordChange(...args),
    onClassModeChange: () => {
      clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
      syncSelectionActionsUI();
      syncBottomDockHeight();
    },
    canToggleSpread: () => !isSharePreview && !spreadBtn.disabled,
    toggleSpread: () => {
      setWritable(null);
      convertSelectedPagesToSpreads();
      syncSpreadToggleUI();
    },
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
    clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
  }

  function syncBottomDockHeight() {
    if (typeof getStableViewportHeight === 'function') {
      getStableViewportHeight();
    }
    if (isSharePreview || !isMobileDockLayout()) {
      document.documentElement.style.setProperty('--bottom-dock-height', '0px');
      if (typeof syncBookViewInnerWidth === 'function') {
        syncBookViewInnerWidth();
      }
      if (typeof syncLayoutViewWidth === 'function') {
        syncLayoutViewWidth();
      }
      if (typeof syncOuterPaddingVars === 'function') {
        syncOuterPaddingVars();
      }
      return 0;
    }
    const h = bottomDock.offsetHeight || 0;
    document.documentElement.style.setProperty('--bottom-dock-height', `${h}px`);
    if (typeof syncBookViewInnerWidth === 'function') {
      syncBookViewInnerWidth();
    }
    if (typeof syncLayoutViewWidth === 'function') {
      syncLayoutViewWidth();
    }
    if (typeof syncOuterPaddingVars === 'function') {
      syncOuterPaddingVars();
    }
    return h;
  }

  function clampDropdownAboveBottomDock(anchorEl, bodyEl, alignLeft = false) {
    if (!anchorEl || !bodyEl) return;
    const dockHeight = syncBottomDockHeight();
    const anchorRect = anchorEl.getBoundingClientRect();
    if (bodyEl === newBody && bottomNewRow.contains(newDrawer)) {
      const availH = Math.max(110, Math.floor(anchorRect.top - 12));
      const availW = Math.max(140, Math.floor(anchorRect.right - 8));
      bodyEl.style.maxHeight = `${availH}px`;
      bodyEl.style.maxWidth = `${availW}px`;
      return;
    }
    const fullWidthDockHeight =
      (bottomActionRow.offsetHeight || 0) + (bottomModRow.offsetHeight || 0);
    const effectiveDock = alignLeft ? fullWidthDockHeight : dockHeight;
    const bottomLimit = Math.max(0, window.innerHeight - effectiveDock);
    const available = Math.max(110, Math.floor(bottomLimit - anchorRect.bottom - 8));
    bodyEl.style.maxHeight = `${available}px`;
    if (alignLeft) {
      const availW = Math.max(120, Math.floor(window.innerWidth - anchorRect.left - 8));
      bodyEl.style.maxWidth = `${availW}px`;
    }
    if (bodyEl === classesBody) {
      const classesBtnH = classesBtn ? classesBtn.offsetHeight || 30 : 0;
      const spreadBtnH =
        !spreadBtn || spreadBtn.classList.contains('class-out-of-scope')
          ? 0
          : spreadBtn.offsetHeight || 30;
      const headerBtnsH = classesBtnH + spreadBtnH;
      classesContainer.style.maxHeight = `${Math.max(80, available - headerBtnsH - 4)}px`;
    }
  }

  function syncNewDrawerOptions() {
    if (isSharePreview) return;
    const isStorage = document.body.classList.contains('storage-open');
    const isTrash = document.body.classList.contains('trash-open');
    const isBackups = document.body.classList.contains('backups-open');
    const isShares = document.body.classList.contains('shares-open');
    const inMainBooks = !isStorage && !isTrash && !isBackups && !isShares;
    const hasStorageImgs = isStorage && getSelectedStorageImages().length > 0;

    const showBook = (inMainBooks || hasStorageImgs) && viewMode === 'book';
    const showGroup = (inMainBooks || hasStorageImgs) && viewMode === 'layout';
    const showSpread = inMainBooks && (viewMode === 'layout' || viewMode === 'spread' || viewMode === 'page');
    const showPage =
      (inMainBooks && (viewMode === 'layout' || viewMode === 'spread' || viewMode === 'page')) ||
      (hasStorageImgs && (viewMode === 'spread' || viewMode === 'page'));

    newBookBtn.hidden = !showBook;
    newGroupBtn.hidden = !showGroup;
    newSpreadBtn.hidden = !showSpread;
    newPageBtn.hidden = !showPage;
    newUploadBtn.hidden = false;
    const uploadAllowed = !isBackups && !isShares;
    newUploadBtn.classList.toggle('disabled', !uploadAllowed);
    newUploadBtn.setAttribute('aria-disabled', uploadAllowed ? 'false' : 'true');
    if (mobileUploadBtn) {
      mobileUploadBtn.disabled = !uploadAllowed;
      mobileUploadBtn.classList.toggle('disabled', !uploadAllowed);
      mobileUploadBtn.setAttribute('aria-disabled', uploadAllowed ? 'false' : 'true');
    }
  }

  function openTopMenu() {
    if (isSharePreview) return;
    closeNewDrawer();
    closeClassesDrawer();
    if (!shareBusy) {
      const shareTarget = getShareTarget();
      shareBtn.textContent = shareTarget && shareTarget.kind === 'signature' ? 'share group' : 'share';
    }
    topLevel.classList.add('menu-open');
    menuToggleBtn.setAttribute('aria-expanded', 'true');
    clampDropdownAboveBottomDock(menuToggleBtn, topLevelButtons, false);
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

  function openNewDrawer(shouldFocus = true) {
    if (isSharePreview) return;
    closeClassesDrawer();
    closeTopMenu();
    locationSwitcher.classList.remove('open');
    syncNewDrawerOptions();
    newDrawer.classList.add('open');
    newToggle.setAttribute('aria-expanded', 'true');
    clampDropdownAboveBottomDock(newToggle, newBody, true);
    if (shouldFocus) newDrawer.focus({ preventScroll: true });
  }

  function closeNewDrawer() {
    if (!newDrawer.classList.contains('open')) return;
    const active = document.activeElement;
    if (active && newDrawer.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    newDrawer.classList.remove('open');
    newToggle.setAttribute('aria-expanded', 'false');
  }

  let lastClassKeyWasNav = false;

  function closeClassesDrawer(forceExitClassMode = false) {
    if (!forceExitClassMode) return;
    lastClassKeyWasNav = false;
    if (stickyShift) {
      clearShiftToggle();
    }
    if (selectedEls.length > 0) {
      clearSelectionKeepCursor();
    }
    if (isClassMode()) {
      exitClassMode();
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
    topLevel.addEventListener('mouseenter', (e) => {
      if (!canDesktopHoverExpand() || isTouchEmulatedMouseEvent(e)) return;
      if (!topLevel.classList.contains('menu-open')) {
        drawerHoverOpenedAt.set(topLevel, Date.now());
      }
      openTopMenu();
    });
    topLevel.addEventListener('mouseleave', () => {
      if (!canDesktopHoverExpand()) return;
      if (publishForm.classList.contains('open')) return;
      closeTopMenu();
    });

    newDrawer.addEventListener('mouseenter', (e) => {
      if (!canDesktopHoverExpand() || isTouchEmulatedMouseEvent(e)) return;
      if (!newDrawer.classList.contains('open')) {
        drawerHoverOpenedAt.set(newDrawer, Date.now());
      }
      openNewDrawer(false);
    });
    newDrawer.addEventListener('mouseleave', () => {
      if (!canDesktopHoverExpand()) return;
      closeNewDrawer();
    });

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
      if (topLevel.classList.contains('menu-open')) {
        clampDropdownAboveBottomDock(menuToggleBtn, topLevelButtons, false);
      }
      if (newDrawer.classList.contains('open')) {
        clampDropdownAboveBottomDock(newToggle, newBody, true);
      }
      clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
    });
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

  function canSelectItemsInCurrentView() {
    if (isSharePreview) return false;
    if (
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open')
    ) {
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
    if (isGroupMode()) {
      return getGroupViewItems(curBook).some((el) => !el.classList.contains('pending-new-sig'));
    }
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
      isClassMode() ||
      (hasSel &&
        selectedEls.every(
          (el) => el.classList.contains('userclass') && classesContainer.contains(el) && el.dataset.className
        ));
    document.body.classList.toggle('has-class-selection', hasClassSel);
    document.body.classList.toggle('has-groupable-selection', canGroupSelection());
    document.body.classList.toggle('has-ungroupable-selection', canUngroupSelection());
    if (!hasSel && !isTextInsertionMode()) {
      if (stickyShift || stickyCtrl) {
        stickyShift = false;
        stickyCtrl = false;
        syncModifierButtonsUI();
      }
    }
    const inBlockedPasteOverlay =
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open');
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
    classToggleBtn.disabled = !isEditingClass && (!isClassMode() || !canToggleActiveClass());
    const canMod = canSelectItemsInCurrentView() || isTextInsertionMode();
    ctrlBtn.disabled = !canMod;
    shiftBtn.disabled = !canMod;
    selectAllBtn.disabled = !canSelectItemsInCurrentView() || isTextInsertionMode();
    emptyTrashBtn.disabled = emptyTrashBusy || trashContainer.querySelector(':scope > img') === null;
    syncSpreadToggleUI();
    syncNewDrawerOptions();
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
    }, 2500);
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
    leftPageSinceInternalCopy = false;
    syncSelectionActionsUI();
    return id;
  }

  function consumeCutClipboard(clipId, clip) {
    if (!clip || !clip.isCut) return;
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
      (el) =>
        (el.tagName === 'IMG' || el.classList.contains('storage-group')) &&
        !el.classList.contains('storage-shelf-hidden')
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
    if (!booksContainer) return;
    const vpH = getStableViewportHeight();
    const dockH =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bottom-dock-height')) || 0;
    // Book container: 80px wide, height = 100svh - dockH - 72px (36px top + 36px bottom space)
    // Outer padding ring lives outside the book box (no internal padding/border baked into dimensions).
    const bookInnerH = Math.max(80, vpH - dockH - 186);
    const bookInnerW = 80;
    const sigBorderPadX = 6; // 2px padding * 2 + 1px border * 2
    const sigBorderPadY = 6; // 2px padding * 2 + 1px border * 2
    const sigGap = 3;
    const rowGap = 1;

    const computeSigWidth = (books) => {
      let minWidth = bookInnerW;
      for (const b of books) {
        const rows = Math.max(1, Number(b.dataset.bookRows || 1));
        const sigs = Math.max(1, Number(b.dataset.bookSigs || 1));
        const overhead =
          sigs * sigBorderPadY +
          Math.max(0, sigs - 1) * sigGap +
          Math.max(0, rows - sigs) * rowGap;
        const availForPages = bookInnerH - overhead;
        if (availForPages <= 0) {
          minWidth = Math.min(minWidth, sigBorderPadX + 2);
          continue;
        }
        const maxRowH = availForPages / rows;
        // Two 8.5:11 pages side by side => width = rowH * 17 / 11
        const maxSigW = maxRowH * (17 / 11) + sigBorderPadX;
        if (maxSigW < minWidth) minWidth = maxSigW;
      }
      return Math.max(sigBorderPadX + 2, Math.min(bookInnerW, Math.floor(minWidth * 10) / 10));
    };

    const unifiedWidth = `${computeSigWidth(getBooks())}px`;
    booksContainer.style.setProperty('--book-sig-width-draft', unifiedWidth);
    booksContainer.style.setProperty('--book-sig-width-published', unifiedWidth);
    booksContainer.style.setProperty('--book-sig-width-private', unifiedWidth);
  }

  function syncLayoutViewWidth() {
    if (!booksContainer) return;
    const vpH = getStableViewportHeight();
    const dockH =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bottom-dock-height')) || 0;
    // Groups are fixed 80px wide with outer padding ring outside the box.
    // Scale page width uniformly inside the 80px container so tallest group <= viewport height minus outer vertical ring.
    const maxGroupH = Math.max(120, vpH - dockH - 48);
    const maxPageW = 40; // 2 pages * 40px = 80px
    const padBorderY = 0;

    for (const b of getBooks()) {
      const rows = Math.max(1, Number(b.dataset.layoutMaxGroupRows || 1));
      const rowGap = rows * 2 + padBorderY > maxGroupH * 0.4 ? 1 : 2;
      const overheadY = padBorderY + Math.max(0, rows - 1) * rowGap;
      const availPagesH = Math.max(12, maxGroupH - overheadY);
      const maxRowH = availPagesH / rows;
      // Single page aspect ratio 8.5 / 11 => width = rowH * 8.5 / 11
      const targetPageW = maxRowH * (8.5 / 11);
      const finalPageW = Math.max(4, Math.min(maxPageW, Math.floor(targetPageW * 10) / 10));
      b.style.setProperty('--layout-page-width', `${finalPageW}px`);
      b.style.setProperty('--layout-row-gap', `${rowGap}px`);
    }
    syncOuterPaddingVars();
  }

  function getOuterPadForRect(rect) {
    const h = rect && rect.height > 0 ? rect.height : 0;
    const scale = isPageMode() ? getCustomZoomScale() : 1;
    return { x: Math.round(h * 0.1), y: Math.round(OUTER_PAD_Y * scale) };
  }

  function isPointInExpandedRect(x, y, rect, pad) {
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const px = pad ? pad.x : 0;
    const py = pad ? pad.y : 0;
    return x >= rect.left - px && x <= rect.right + px && y >= rect.top - py && y <= rect.bottom + py;
  }

  function syncOuterPaddingVars() {
    if (!document.documentElement) return;
    const vpW = (document.documentElement && document.documentElement.clientWidth) || window.innerWidth || 800;
    const vpH = getStableViewportHeight();
    const dockH =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bottom-dock-height')) || 0;
    const curBook = getCurrentBook();

    document.documentElement.style.setProperty('--outer-pad-y', `${OUTER_PAD_Y}px`);

    let padX = OUTER_PAD_Y;
    if (isBookMode()) {
      const bookH = Math.max(80, vpH - dockH - 72);
      padX = Math.round(bookH * 0.1);
    } else if (isGroupMode()) {
      if (curBook) {
        let maxSigH = 0;
        for (const sig of getRealSignatures(curBook)) {
          if (sig.classList.contains('ungrouped') || sig.classList.contains('pending-new-sig')) continue;
          const r = sig.getBoundingClientRect();
          const h = r && r.height > 0 ? r.height : 0;
          if (h > 0) {
            sig.style.setProperty('--sig-outer-pad-x', `${Math.round(h * 0.1)}px`);
            if (h > maxSigH) maxSigH = h;
          }
        }
        padX = maxSigH > 0 ? Math.round(maxSigH * 0.1) : OUTER_PAD_Y;
      }
    } else if (isSpreadMode()) {
      const maxSpreadW = Math.min(
        Math.max(80, (vpW - 40) / (1 + 2.2 / 17)),
        800,
        vpH * 0.84 * (17 / 11)
      );
      const spreadH = Math.max(40, maxSpreadW * (11 / 17));
      padX = Math.round(spreadH * 0.1);
    } else if (isPageMode()) {
      const availH = Math.max(120, vpH - dockH - 72);
      const maxPageW = Math.min(
        Math.max(80, (vpW - 40) / (1 + 2.2 / 8.5)),
        availH * (8.5 / 11)
      );
      const pageH = Math.min(availH, maxPageW * (11 / 8.5));
      padX = Math.round(pageH * 0.1);
    }
    document.documentElement.style.setProperty('--outer-pad-x', `${padX}px`);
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

    syncBookViewInnerWidth();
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

  function getTodayYYMMDD() {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago',
        year: '2-digit',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date());
      const yy = parts.find((p) => p.type === 'year')?.value || '26';
      const mm = parts.find((p) => p.type === 'month')?.value || '01';
      const dd = parts.find((p) => p.type === 'day')?.value || '01';
      return `${yy}${mm}${dd}`;
    } catch (_) {
      const d = new Date();
      const yy = String(d.getFullYear()).slice(-2);
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yy}${mm}${dd}`;
    }
  }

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

  function getBookStatus(bookEl) {
    if (!bookEl) return 'unpublished';
    if (bookEl.classList.contains('private') || bookEl.dataset.bookStatus === 'private') return 'private';
    if (bookEl.classList.contains('published') || bookEl.dataset.bookStatus === 'published') return 'published';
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
    if (normalized === 'unpublished') delete bookEl.dataset.bookStatus;
    else bookEl.dataset.bookStatus = normalized;
  }

  function isBookContentEmpty(bookEl) {
    if (!bookEl) return true;
    const pages = getBookPages(bookEl);
    if (pages.length === 0) return true;
    return pages.every((p) => {
      if (p.querySelector('img')) return false;
      const text = (p.textContent || '').trim();
      return text.length === 0;
    });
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
    const resolvedTitle = title !== undefined ? String(title).trim() : '~990000';
    if (resolvedTitle) {
      bookEl.dataset.bookTitle = resolvedTitle;
    }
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
          changed = true;
        }
      } else if (slug === '261225') {
        if (title !== '261225') {
          b.dataset.bookTitle = '261225';
          changed = true;
        }
      } else if (slug && !title) {
        b.dataset.bookTitle = slug;
        changed = true;
      }
    }

    const has261225 = books.some((b) => getBookTitle(b) === '261225' || b.dataset.publishSlug === '261225');
    if (!has261225) {
      const candidate = books.find(
        (b) =>
          !getBookTitle(b) &&
          b.dataset.publishSlug !== '260918' &&
          getBookStatus(b) !== 'published'
      );
      if (candidate) {
        candidate.dataset.bookTitle = '261225';
        candidate.dataset.publishSlug = '261225';
        changed = true;
      }
    }

    const xmasBook = getBooks().find((b) => getBookTitle(b) === '261225');
    if (xmasBook && xmasBook.dataset.explicitUnpublished !== '1') {
      const win = parseYYMMDDWindow('261225');
      if (win && !xmasBook.dataset.timedRelease && getBookStatus(xmasBook) === 'unpublished') {
        xmasBook.dataset.timedRelease = win.releaseIso;
        xmasBook.dataset.timedExpires = win.expiresIso;
        xmasBook.dataset.bookCountdown = '1';
        setBookStatus(xmasBook, Date.now() >= win.releaseMs && Date.now() < win.expiresMs ? 'published' : 'staged');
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
      if (!ta) return 1;
      if (!tb) return -1;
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

  function ensureAllBooksValid() {
    let books = getBooks();
    if (books.length === 0) {
      booksContainer.appendChild(createBook(true));
      books = getBooks();
    }

    // Automatically remove empty books that have no title (keep at least 1 book)
    for (const b of books.slice()) {
      if (getBooks().length <= 1) break;
      if (!getBookTitle(b) && isBookContentEmpty(b)) {
        b.remove();
      }
    }

    getBooks().forEach((b) => ensureTrailingSignature(b));
    ensureInitialBookTitlesAndSchedule();
    ensureBookDocIds();
    sortBooksByTitleDesc();
    syncBookPageLayout();
  }

  function removeBookIfEmpty(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return false;
    const hasTitle = getBookTitle(bookEl).length > 0;
    const noRealSigs = getRealSignatures(bookEl).length === 0;
    const contentEmpty = noRealSigs || isBookContentEmpty(bookEl);

    if (noRealSigs || (!hasTitle && contentEmpty)) {
      if (getBooks().length > 1) {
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

  const BOOK_SHELVES = {
    home: { bodyClass: null, className: null },
  };

  function isPublishedView() {
    return false;
  }

  function isPrivateView() {
    return false;
  }

  let lastBookShelf = 'home';
  let storageReturnState = null;

  function isBookShelfLocation(loc) {
    return loc === 'home';
  }

  function getBookShelfKey() {
    return 'home';
  }

  function getActiveBookShelf() {
    return 'home';
  }

  function getStorageScopeShelf() {
    return 'home';
  }

  function applyShelfBodyClasses() {
    document.body.classList.remove('published-open', 'private-open');
  }

  let storageKevinActive = false;
  const storageViewMemory = {
    default: { scrollY: 0, cursorEl: null },
    kevin: { scrollY: 0, cursorEl: null },
  };

  function getStorageShelfMemoryKey() {
    return storageKevinActive ? 'kevin' : 'default';
  }

  function saveCurrentStorageViewMemory() {
    if (
      !document.body.classList.contains('storage-open') ||
      document.body.classList.contains('storage-class-filter')
    ) {
      return;
    }
    const key = getStorageShelfMemoryKey();
    const curCursor =
      overlayCursorEl &&
      storageContainer.contains(overlayCursorEl) &&
      !overlayCursorEl.classList.contains('storage-shelf-hidden')
        ? overlayCursorEl
        : null;
    storageViewMemory[key] = {
      scrollY: window.scrollY,
      cursorEl: curCursor,
    };
  }

  function restoreStorageViewMemory() {
    if (
      !document.body.classList.contains('storage-open') ||
      document.body.classList.contains('storage-class-filter')
    ) {
      return;
    }
    const key = getStorageShelfMemoryKey();
    const mem = storageViewMemory[key];
    const targetScrollY = mem && typeof mem.scrollY === 'number' ? Math.max(0, mem.scrollY) : 0;
    const savedCursor =
      mem &&
      mem.cursorEl &&
      storageContainer.contains(mem.cursorEl) &&
      !mem.cursorEl.classList.contains('storage-shelf-hidden')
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
      if (
        document.body.classList.contains('storage-open') &&
        !document.body.classList.contains('storage-class-filter') &&
        getStorageShelfMemoryKey() === key
      ) {
        if (Math.abs(window.scrollY - targetScrollY) > 2) {
          markProgrammaticScroll(160);
          window.scrollTo({ top: targetScrollY, behavior: 'instant' });
        }
        hydrateVisibleTrayImages(storageContainer);
      }
    });
  }

  function syncStorageShelfFilter() {
    for (const child of Array.from(storageContainer.children)) {
      if (!child.classList) continue;
      const isKevinItem = isExternalGalleryStorageItem(child);
      const shouldHide = storageKevinActive ? !isKevinItem : isKevinItem;
      child.classList.toggle('storage-shelf-hidden', shouldHide);
    }
  }

  function setStorageKevinActive(active, { hydrate = true } = {}) {
    const next = Boolean(active);
    const changed = storageKevinActive !== next;
    if (changed && document.body.classList.contains('storage-open')) {
      saveCurrentStorageViewMemory();
    }
    storageKevinActive = next;
    document.body.classList.toggle('storage-kevin-open', storageKevinActive);
    syncViewModeButtons();
    if (changed) {
      if (document.body.classList.contains('storage-open')) {
        setSelected(null);
        setOverlayCursor(null);
      }
      unloadTrayImages(storageContainer);
    }
    syncStorageShelfFilter();
    if (
      hydrate &&
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter')
    ) {
      restoreStorageViewMemory();
    }
  }

  function captureStorageReturnState() {
    if (isOverlayOpen()) return;
    saveCurrentModeMemory();
    lastBookShelf = 'home';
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
    lastBookShelf = 'home';
    setOverlayCursor(null);
    closeStorageClassFilter();
    document.body.classList.remove('storage-open', 'trash-open', 'backups-open', 'shares-open');
    applyShelfBodyClasses();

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
      if (targetMode === 'book' && typeof savedReturn.scrollLeft === 'number') {
        markProgrammaticScroll(240);
        booksContainer.scrollTo({ left: savedReturn.scrollLeft, behavior: 'instant' });
      } else if (
        (targetMode === 'layout' || targetMode === 'spread' || targetMode === 'page') &&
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

  function applyActiveShelfClass(bookEl) {
    if (!bookEl) return;
    bookEl.classList.remove('published', 'private');
    delete bookEl.dataset.bookStatus;
  }

  function isBookInShelf(bookEl) {
    return Boolean(bookEl && booksContainer.contains(bookEl));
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
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open')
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
    return viewMode === 'layout';
  }

  function isGroupMode() {
    return viewMode === 'layout';
  }

  function isSigMode() {
    return viewMode === 'layout';
  }

  function isBookMode() {
    return viewMode === 'book';
  }

  function getViewModeDisplayName(mode = viewMode) {
    if (mode === 'book') return 'book';
    if (mode === 'layout' || mode === 'group') return 'layout';
    if (mode === 'spread' || mode === 'elements') return 'spread';
    if (mode === 'page') return 'page';
    return 'book';
  }

  function getAvailableViewModes() {
    return ['book', 'layout', 'spread', 'page'];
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

  function syncViewModeButtons() {
    const isTrash = document.body.classList.contains('trash-open');
    const isStorage = document.body.classList.contains('storage-open');
    const isClassFilter = document.body.classList.contains('storage-class-filter');
    const isBackups = document.body.classList.contains('backups-open');
    const isShares = document.body.classList.contains('shares-open');
    storageBtn.setAttribute('aria-pressed', isStorage ? 'true' : 'false');
    kevinBtn.setAttribute('aria-pressed', isStorage && !isClassFilter && storageKevinActive ? 'true' : 'false');
    trashBtn.setAttribute('aria-pressed', isTrash ? 'true' : 'false');
    backupsBtn.setAttribute('aria-pressed', isBackups ? 'true' : 'false');
    sharesBtn.setAttribute('aria-pressed', isShares ? 'true' : 'false');
    syncNewDrawerOptions();
    syncBottomDockHeight();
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
      if (isGroupMode()) {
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
    const addCount = Math.max(1, count | 0);
    const curBook = getCurrentBook();
    let anchorPage = null;
    let anchorGroupSig = null;

    if (forceFirst) {
      if (isGroupMode()) {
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
      } else if (isGroupMode() && isGroupedSignature(refEl)) {
        anchorGroupSig = refEl;
      } else if (refEl.closest) {
        anchorPage = refEl.closest('.page:not(.ghost)');
      }
    }

    if (!anchorPage && !anchorGroupSig && isGroupMode()) {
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
    if (!anchorPage && !anchorGroupSig && !isGroupMode()) {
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
      } else if (isGroupMode() && anchorPage) {
        const ownerSig = anchorPage.closest('.signature');
        const spreadPages = getSpreadPagesForPage(anchorPage).filter(
          (p) => p.closest('.signature') === ownerSig
        );
        if (spreadPages.length > 0) {
          anchorPage = position === 'before' ? spreadPages[0] : spreadPages[spreadPages.length - 1];
        }
      }
    }

    if (isGroupMode() && !anchorPage) {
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
          if (isGroupMode()) {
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
    if (!isBookMode() || isOverlayOpen() || isClassMode()) return null;
    setBeforeFirst(false);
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
    syncSelectionActionsUI();
    return pendingBook;
  }

  function showPendingNewBookAtEnd() {
    if (!isBookMode() || isOverlayOpen() || isClassMode()) return null;
    setBeforeFirst(false);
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
    syncSelectionActionsUI();
    return pendingBook;
  }

  function commitPendingNewBook({ enterLayout = false, selectCommitted = false } = {}) {
    const pending = getPendingNewBooks();
    if (pending.length === 0) return null;
    let createdBook = null;
    recordChange(
      () => {
        discardPendingNewBooks();
        createdBook = createBook(true);
        applyActiveShelfClass(createdBook);
        booksContainer.appendChild(createdBook);
      },
      () => {
        if (createdBook && booksContainer.contains(createdBook)) {
          if (enterLayout) {
            setViewMode('layout', { targetBook: createdBook });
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
    if (!isLayoutMode() || isOverlayOpen() || !delta) return false;
    const books = getVisibleBooks();
    if (books.length <= 1) return false;
    const curBook = getCurrentBook();
    const curIdx = curBook ? books.indexOf(curBook) : 0;
    const safeIdx = curIdx >= 0 ? curIdx : 0;
    const nextIdx = Math.max(0, Math.min(books.length - 1, safeIdx + (delta > 0 ? 1 : -1)));
    if (nextIdx === safeIdx) return false;
    const nextBook = books[nextIdx];
    if (!nextBook) return false;
    discardPendingNewSignatures();
    setViewMode('layout', { targetBook: nextBook });
    return true;
  }

  function addPendingNewSignature(position = 'after', forceFirst = false) {
    const bookEl = getCurrentBook();
    if (!bookEl) return;
    if (getPendingNewSignatures(bookEl).length > 0) {
      const committed = commitPendingNewSignatures(false, 1);
      if (committed && isLayoutMode()) {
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
      if (!isLayoutMode()) {
        setViewMode('layout', { targetBook: bookEl, targetSig: pendingSig });
      } else {
        setCurrentSignature(pendingSig);
        setSelected(null);
        scrollElementCenteredVerticalInstant(pendingSig);
        syncSelectionActionsUI();
      }
    }
  }

  function addNewBookInBookMode(position = 'after', forceFirst = false) {
    discardPendingNewSignatures();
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
        applyActiveShelfClass(createdBook);
        if (refBook && booksContainer.contains(refBook)) {
          if (position === 'before') refBook.before(createdBook);
          else refBook.after(createdBook);
        } else {
          booksContainer.appendChild(createdBook);
        }
      },
      () => {
        if (createdBook && booksContainer.contains(createdBook)) {
          if (!isBookMode() && getVisibleBooks().length > 1) {
            setViewMode('book', { targetBook: createdBook });
          } else {
            setCurrentBook(createdBook);
            clearBookSubunitPreselect(createdBook);
            setSelected(null);
            scrollBookCenteredHorizontalInstant(createdBook);
          }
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
    applyShelfBodyClasses(lastBookShelf);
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
      discardPendingNewSignatures();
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
          applyActiveShelfClass(createdBook);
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
      if (curBook && getPendingNewSignatures(curBook).length > 0) {
        const committed = commitPendingNewSignatures(false, 1);
        if (committed) {
          scrollElementCenteredVerticalInstant(committed);
        }
        return;
      }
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
    } else if (viewMode === 'layout') {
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
      if (curBook && curItem && curBook.contains(curItem)) {
        curBook._lastLayoutItem = curItem;
      }
      modeMemory.layout = {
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
    if (mode === 'group') return 'layout';
    if (mode === 'elements') return 'spread';
    return mode;
  }

  function setViewMode(rawNextMode, opts = {}) {
    const targetBookForCheck =
      opts.targetBook && booksContainer.contains(opts.targetBook) ? opts.targetBook : null;
    const nextMode = resolveAvailableViewMode(rawNextMode, targetBookForCheck);
    if (!VIEW_MODES.includes(nextMode)) return;
    markProgrammaticScroll(240);
    locationSwitcher.classList.remove('open');
    closeTopMenu();
    closePublishPrompt();
    closeNewDrawer();
    closeClassesDrawer();
    closeStorageClassFilter();
    unloadTrayImages(storageContainer);
    unloadTrayImages(trashContainer);
    setBeforeFirst(false);
    setWritable(null);
    if (
      document.activeElement &&
      document.activeElement !== document.body &&
      typeof document.activeElement.blur === 'function'
    ) {
      document.activeElement.blur();
    }
    clearPreselected();
    const preservedClassSelection =
      selectedEls.length > 0 &&
      selectedEls.every(
        (el) => el.classList.contains('userclass') && classesContainer.contains(el) && el.dataset.className
      )
        ? [...selectedEls]
        : [];
    if (viewMode === 'layout' && nextMode !== 'layout') {
      discardPendingNewSignatures();
    }
    if (viewMode === 'book' && nextMode !== 'book') {
      discardPendingNewBooks();
    }
    if (nextMode !== 'spread') {
      resetSpreadZoom();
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
      'backups-open',
      'shares-open',
      'mode-book',
      'mode-layout',
      'mode-spread',
      'mode-page',
      'mode-group',
      'mode-elements',
      'native-zoomed'
    );
    clearShiftToggle();
    viewMode = nextMode;
    document.body.classList.add(`mode-${viewMode}`);
    document.body.classList.toggle('native-zoomed', false);
    syncViewModeButtons();
    syncOuterPaddingVars();
    syncZoomLowResMode();
    requestAnimationFrame(() => {
      syncOuterPaddingVars();
      syncZoomLowResMode();
    });

    const applyPostModeSelection = () => {
      if (preservedClassSelection.length > 0) {
        setSelectedMany(preservedClassSelection);
      } else {
        setSelected(null);
      }
      syncClassSelectionUI();
      clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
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
      syncSelectionActionsUI();

      const scrollToPageGroup = (pageEl) => {
        if (!pageEl || !curBook || !curBook.contains(pageEl)) return false;
        const groups = getViewportVisualGroups(curBook);
        const match = groups.find((g) => g.includes(pageEl));
        scrollSpreadGroupToViewportY(match || [pageEl], opts.anchorViewportY);
        if (nextMode === 'page') recordPageModeScrollAnchor(pageEl);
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
          if (nextMode === 'page') recordPageModeScrollAnchor(mem.pageEl);
          return;
        }
      }
      if (resolvedPage) scrollToPageGroup(resolvedPage);
      else {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      return;
    }

    if (nextMode === 'layout') {
      syncLayoutViewWidth();
      let targetBook =
        opts.targetBook && booksContainer.contains(opts.targetBook) && isBookVisibleInCurrentView(opts.targetBook)
          ? opts.targetBook
          : null;
      if (
        !targetBook &&
        opts.useMemory &&
        modeMemory.layout.bookEl &&
        isBookVisibleInCurrentView(modeMemory.layout.bookEl)
      ) {
        targetBook = modeMemory.layout.bookEl;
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
        modeMemory.layout.bookEl === targetBook &&
        modeMemory.layout.itemEl &&
        targetBook &&
        targetBook.contains(modeMemory.layout.itemEl)
      ) {
        targetItem = modeMemory.layout.itemEl;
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
          if (targetItem.classList.contains('page') && isUngroupedPage(targetItem)) {
            setCurrentPage(null);
            setCurrentSpread(getSpreadPagesForPage(targetItem), true);
          } else {
            setCurrentGroupItem(targetItem);
          }
        } else {
          setCurrentPage(null);
        }
        applyPostModeSelection();
        if (opts.useMemory && modeMemory.layout.bookEl === targetBook && !opts.targetSig && !opts.targetPage) {
          window.scrollTo({ top: modeMemory.layout.scrollY || 0, behavior: 'instant' });
        } else if (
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
      } else {
        setCurrentPage(null);
        applyPostModeSelection();
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      ensureCurrentElement();
      return;
    }

    if (nextMode === 'book') {
      syncBookViewInnerWidth();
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
        clearBookSubunitPreselect(targetBook);
        applyPostModeSelection();
        if (opts.useMemory && modeMemory.book.bookEl === targetBook) {
          markProgrammaticScroll();
          booksContainer.scrollTo({ left: modeMemory.book.scrollLeft || 0, behavior: 'instant' });
          window.scrollTo({ top: 0, behavior: 'instant' });
        } else {
          scrollBookCenteredHorizontalInstant(targetBook);
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      } else {
        applyPostModeSelection();
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      if (typeof syncAllBookMetaUI === 'function') {
        syncAllBookMetaUI();
        requestAnimationFrame(() => syncAllBookMetaUI());
      }
      ensureCurrentElement();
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
    for (const bookEl of getVisibleBooks()) {
      const br = bookEl.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0 || !isPointInRect(x, y, br)) continue;
      let hitItem = null;
      const items = getGroupViewItems(bookEl);
      for (const item of items) {
        const ir = item.classList.contains('signature')
          ? getSignatureRect(item)
          : item.getBoundingClientRect();
        if (ir && ir.width > 0 && ir.height > 0 && isPointInRect(x, y, ir)) {
          hitItem = item;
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
          commitPendingNewBook({ enterLayout: true });
          return true;
        }
        const resolvedBook = targetBook || curBook;
        if (resolvedBook && !targetSig && !targetPage) {
          const explicitSub = getExplicitBookSubunit(resolvedBook);
          const rememberedItem =
            modeMemory.layout.bookEl === resolvedBook &&
            modeMemory.layout.itemEl &&
            resolvedBook.contains(modeMemory.layout.itemEl)
              ? modeMemory.layout.itemEl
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

      if (viewMode === 'layout') {
        const available = getAvailableViewModes(curBook);
        const nextMode = available.find((m) => VIEW_MODES.indexOf(m) > VIEW_MODES.indexOf('layout'));
        if (!nextMode) return false;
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
          const committed = commitPendingNewSignatures(false, 1);
          if (committed) {
            targetPage = getRealPages(committed)[0] || null;
          }
        }
        setViewMode(nextMode, { targetBook: curBook, targetSig, targetPage });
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
      setViewMode('book', { targetBook: curBook });
      return true;
    }

    if (prevMode === 'layout') {
      const hitPage = hasPoint && curBook ? getPageAtPoint(curBook, clientX, clientY) : null;
      const selPage =
        selectedEl && selectedEl.closest ? selectedEl.closest('.page:not(.ghost)') : null;
      const refPage = hitPage || selPage || getCurrentSpreadOrPage(curBook);
      const targetSig =
        (refPage && refPage.closest('.signature:not(.newsignature)')) ||
        getCurrentSignature(curBook);
      setViewMode('layout', {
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

  function buildFlattenedBookElement(
    bookEl,
    { includeSignatureMarkers = false, forPublish = false } = {}
  ) {
    if (!bookEl) return null;

    syncBookPageLayout(bookEl);
    const realSigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));
    const builtSigs = [];

    realSigs.forEach((sigEl) => {
      const sigCustomClasses = getCustomClasses(sigEl, SIGNATURE_SYSTEM_CLASSES);
      const sigPages = getRealPages(sigEl);
      if (sigPages.length === 0) return;
      const startsAsSpread = hasLeadingSpread(sigPages);
      const sigClone = document.createElement('div');
      sigClone.className = [
        'signature',
        ...(startsAsSpread ? ['start-spread'] : []),
        ...sigCustomClasses,
      ].join(' ');

      for (const p of sigPages) {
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
        delete clone.dataset.bookCol;
        delete clone.dataset.bookForceCol;
        delete clone.dataset.bookSide;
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
        sigClone.appendChild(clone);
      }

      builtSigs.push(sigClone);
    });

    if (builtSigs.length === 0) return null;

    const bookCustomClasses = getCustomClasses(bookEl, BOOK_SYSTEM_CLASSES);
    const flatBook = document.createElement('div');
    flatBook.className = ['book', 'currentbook', ...bookCustomClasses].join(' ');
    flatBook.append(...builtSigs);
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
      const bookDesc = getBookDescription(bookEl);
      if (bookDesc) {
        flatBook.dataset.bookDescription = bookDesc;
        const descEl = document.createElement('div');
        descEl.className = 'book-description';
        descEl.textContent = bookDesc;
        flatBook.appendChild(descEl);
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
    if (
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open')
    ) {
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
        const sub = getExplicitBookSubunit(curBook);
        if (sub) return sub;
      }
      return curBook;
    }
    const curBook = getCurrentBook();
    if (!curBook) return null;
    if (isGroupMode()) {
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
      return getCurrentGroupItem(curBook);
    }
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
    if (
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open')
    ) {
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
        const sub = getExplicitBookSubunit(curBook);
        if (sub) return [sub];
      }
      return [curBook];
    }
    const curBook = getCurrentBook();
    if (!curBook) return [];
    if (isGroupMode()) {
      if (isGroupModePageContext(curBook)) {
        const explicitPage = getExplicitCurrentPage(curBook);
        if (explicitPage) return [explicitPage];
      }
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      if (curSpread.length > 0) return curSpread;
      const curItem = getCurrentGroupItem(curBook);
      return curItem ? [curItem] : [];
    }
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
        stickyShift &&
        (document.body.classList.contains('storage-open') ||
          document.body.classList.contains('trash-open')) &&
        !document.body.classList.contains('backups-open') &&
        !document.body.classList.contains('shares-open')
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

    const clearStaleClassModeSelection = () => {
      if (
        !stickyShift &&
        !selectionLockedForMulti &&
        isClassMode() &&
        selectedEls.length > 0 &&
        selectedEls.every((el) => booksContainer.contains(el))
      ) {
        setSelected(null);
      }
    };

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
      if (bestBook) {
        if (bestBook.classList.contains('pending-new-book')) {
          getBooks().forEach((b) => b.classList.remove('currentbook'));
          bestBook.classList.add('currentbook');
          syncSelectionActionsUI();
          return;
        }
        if (getPendingNewBooks().length > 0) {
          discardPendingNewBooks({ preserveScroll: true });
        }
        if (bestBook !== getCurrentBook()) {
          clearStaleClassModeSelection();
          setCurrentBook(bestBook);
          clearBookSubunitPreselect(bestBook);
          syncSelectionActionsUI();
        }
        if (stickyShift) {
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
      }
      return;
    }

    const curBook = getCurrentBook();
    if (!curBook) return;

    if (isGroupMode()) {
      if (isGroupModePageContext(curBook)) {
        const pages = getBookPages(curBook);
        const bestPage = findClosestItemToViewportCenter(pages, centerY);
        if (bestPage) {
          if (bestPage !== getExplicitCurrentPage(curBook)) {
            clearStaleClassModeSelection();
            setCurrentGroupItem(bestPage);
            syncSelectionActionsUI();
          }
          if (stickyShift) {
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
      const units = getGroupViewSpreadUnits(curBook);
      if (units.length === 0) return;
      let bestUnit = null;
      let bestUnitIdx = -1;
      let bestDist = Infinity;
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
        if (dist < bestDist - 4) {
          bestDist = dist;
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
          const curSpread = getExplicitCurrentGroupSpread(curBook);
          const sameSpread =
            curSpread.length === bestUnit.pages.length &&
            bestUnit.pages.every((p, i) => curSpread[i] === p);
          if (!sameSpread || getExplicitCurrentPage(curBook)) {
            clearStaleClassModeSelection();
            restoreUnitCursor();
            syncSelectionActionsUI();
          }
        } else if (
          bestUnit.el !== getCurrentGroupItem(curBook) ||
          getExplicitCurrentGroupSpread(curBook).length > 0
        ) {
          clearStaleClassModeSelection();
          restoreUnitCursor();
          syncSelectionActionsUI();
        }
        if (stickyShift && bestUnitIdx !== -1) {
          applyShiftScrollUnits(
            units.map((u) => u.items),
            bestUnitIdx,
            restoreUnitCursor
          );
        }
        const pendingSigs = getPendingNewSignatures(curBook);
        if (
          pendingSigs.length > 0 &&
          !(bestUnit.kind === 'group' && bestUnit.el && bestUnit.el.classList.contains('pending-new-sig'))
        ) {
          const pendingRect = pendingSigs[0].getBoundingClientRect();
          const pendingCenter = pendingRect.top + pendingRect.height / 2;
          if (Math.abs(pendingCenter - centerY) > (window.innerHeight || 600) * 0.45) {
            discardPendingNewSignatures(curBook);
            syncSelectionActionsUI();
          }
        }
      }
      return;
    }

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
          if (stickyShift) {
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
      if (stickyShift && bestGroupIdx !== -1) {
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
            if (stickyShift) {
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
        if (stickyShift) {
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


  function syncBookButtons() {
    syncBookPageLayout();
    if (typeof syncAllBookMetaUI === 'function') {
      syncAllBookMetaUI();
    }
  }

  // Snapshots & Undo/Redo
  function getCleanBooksHTML() {
    const clone = inertDoc.importNode(booksContainer, true);
    stripTransientClasses(clone);
    migrateLegacyInputDivs(clone);
    migrateLegacyPageNumbers(clone);
    storage.dehydrateImages(clone);
    clone
      .querySelectorAll('.book.pending-new-book, .book > .book-meta, .book > .url, .book > .publish, .signature > .url, .signature > .publish, .new, .signature.pending-new-sig')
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
    clone.querySelectorAll('.class-group-header').forEach((h) => h.remove());
    stripTransientClasses(clone);
    clone.querySelectorAll('.selected, .writeable').forEach((el) => {
      el.classList.remove('selected', 'writeable');
    });
    clone.querySelectorAll('.userclass').forEach((el) => {
      if (typeof el.dataset.cssText === 'string') {
        el.textContent = el.dataset.cssText;
        delete el.dataset.cssText;
        delete el.dataset.editSelector;
      }
    });
    clone.querySelectorAll(CLASS_ITEM_SELECTOR).forEach((el) => {
      el.contentEditable = 'false';
    });
    return clone.innerHTML;
  }

  function sanitizeTrayImgClone(clone) {
    clone.classList.remove('selected', 'preselected', 'droppable', 'moving', 'storage-shelf-hidden');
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
      clearBookSubunitPreselect(targetBook);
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
    syncStorageShelfFilter();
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
    syncStorageShelfFilter();
    if (
      document.body.classList.contains('storage-open') &&
      !document.body.classList.contains('storage-class-filter')
    ) {
      requestAnimationFrame(() => hydrateVisibleTrayImages(storageContainer));
    }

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
      resetToggleCycle();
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
      } else if (
        isGroupMode() &&
        (isGroupedSignature(selectedEl) ||
          (selectedEl.classList.contains('page') && !selectedEl.classList.contains('ghost')))
      ) {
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

  function clearSelectionKeepCursor({ preserveToggleCycle = false } = {}) {
    if (selectedEls.length === 0) {
      selectionLockedForMulti = false;
      return;
    }
    resetClassClickCycle();
    if (!preserveToggleCycle) {
      resetToggleCycle();
    }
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
      isGroupMode() &&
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
    const curSig = curBook.querySelector('.signature.currentsignature:not(.newsignature):not(.ungrouped)');
    if (curSig) return curSig;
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
    if (!isGroupMode()) return false;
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
    if (curBook.querySelector('.signature:not(.newsignature) > .page.currentpage:not(.ghost)')) {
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
      const hadSub = isBookModeSubunitContext(curBook);
      clearBookSubunitPreselect(curBook);
      ensureCurrentElement();
      return hadSub;
    }
    if (isGroupMode()) {
      const curLayoutPage = curBook.querySelector(
        '.signature:not(.newsignature) > .page.currentpage:not(.ghost)'
      );
      const curGroupedSpread = curBook.querySelector(
        '.signature:not(.newsignature):not(.ungrouped) > .page.currentspread:not(.ghost)'
      );
      const refPage = curLayoutPage || curGroupedSpread;
      if (refPage) {
        const ownerSig = refPage.closest('.signature:not(.newsignature)');
        setCurrentPage(null);
        if (ownerSig && isUngroupedSignature(ownerSig)) {
          const sp = getSpreadPagesForPage(refPage);
          setCurrentSpread(sp, true);
          ensureCurrentElement();
          if (sp.length <= 1) return false;
          return true;
        } else {
          setCurrentSpread([]);
          if (ownerSig) setCurrentSignature(ownerSig);
        }
        ensureCurrentElement();
        return true;
      }
      ensureCurrentElement();
      return false;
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
      if (
        document.body.classList.contains('backups-open') ||
        document.body.classList.contains('shares-open')
      ) {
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
      const sub = getExplicitBookSubunit(curBook);
      if (sub) {
        return toggleSelectElements([sub], () => setCurrentGroupItem(sub));
      }
      return toggleSelectElements([curBook], () => {
        setCurrentBook(curBook);
        clearBookSubunitPreselect(curBook);
      });
    }

    if (isGroupMode()) {
      const curBook = getCurrentBook();
      if (!curBook) return false;
      const explicitPage = curBook.querySelector(
        '.signature:not(.newsignature) > .page.currentpage:not(.ghost)'
      );
      if (explicitPage) {
        return toggleSelectElements([explicitPage], () =>
          setCurrentGroupItem(explicitPage)
        );
      }
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      if (curSpread.length > 0) {
        return toggleSelectElements(curSpread, () => {
          setCurrentPage(null);
          setCurrentSpread(curSpread, true);
        });
      }
      const curItem = getCurrentGroupItem(curBook);
      if (curItem) {
        return toggleSelectElements([curItem], () => setCurrentGroupItem(curItem));
      }
      return false;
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
      existingValid.every((el) => el.classList.contains('userclass') && classesContainer.contains(el)) &&
      (!isClassMode() || existingValid.length > 1)
    ) {
      const classes = getVisibleUserClassElements();
      if (classes.length === 0) return false;
      setSelectedMany(classes, classes[0], classes[classes.length - 1]);
      selectionLockedForMulti = true;
      return true;
    }

    if (isOverlayOpen()) {
      if (
        document.body.classList.contains('backups-open') ||
        document.body.classList.contains('shares-open')
      ) {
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
      if (focusBook && (selSub || isBookModeSubunitContext(focusBook))) {
        const subunits = getGroupViewItems(focusBook).filter(
          (el) => !el.classList.contains('pending-new-sig')
        );
        if (subunits.length > 0) {
          setCurrentBook(focusBook);
          setSelectedMany(subunits, subunits[0], subunits[subunits.length - 1]);
          return true;
        }
      }
      const books = getVisibleBooks();
      if (books.length === 0) return false;
      setSelectedMany(books, books[0], books[books.length - 1]);
      return true;
    }

    const curBook = getCurrentBook();
    if (!curBook) return false;

    if (isGroupMode()) {
      const selGroupedPage = existingValid.find(
        (el) =>
          curBook.contains(el) &&
          el.classList.contains('page') &&
          !el.classList.contains('ghost') &&
          !isUngroupedPage(el)
      );
      const curGroupedPage = curBook.querySelector(
        '.signature:not(.newsignature):not(.ungrouped) > .page:is(.currentpage, .currentspread):not(.ghost)'
      );
      const innerPage = selGroupedPage || (existingValid.length === 0 ? curGroupedPage : null);
      if (innerPage) {
        const ownerSig = innerPage.closest('.signature:not(.newsignature):not(.ungrouped)');
        if (ownerSig) {
          const sigPages = getRealPages(ownerSig);
          if (sigPages.length > 0) {
            setSelectedMany(sigPages, sigPages[0], sigPages[sigPages.length - 1]);
            return true;
          }
        }
      }
      const items = getGroupViewItems(curBook).filter((el) => !el.classList.contains('pending-new-sig'));
      if (items.length === 0) return false;
      setSelectedMany(items, items[0], items[items.length - 1]);
      return true;
    }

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
      if (prevWritable.classList.contains('userclass')) {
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
    if (prevWritable && prevWritable !== el && prevWritable.classList.contains('userclass')) {
      collapseUserClassEl(prevWritable);
    }

    if (writableEl) {
      const isExistingUserClass = writableEl.classList.contains('userclass');
      if (isExistingUserClass) {
        expandUserClassEl(writableEl);
      }
      writableEl.classList.add('writeable');
      if (writableEl.matches(INPUT_SELECTOR) || writableEl.classList.contains('newclass')) {
        writableEl.contentEditable = 'true';
      } else if (isExistingUserClass) {
        writableEl.contentEditable = 'false';
      }
      const ownerSig = resolveOwnerSignature(writableEl);
      if (ownerSig && !ownerSig.classList.contains('newsignature')) {
        setCurrentSignature(ownerSig);
      }
      if (isExistingUserClass) {
        const firstInput =
          writableEl.querySelector('.class-kv-key') || writableEl.querySelector('.class-kv-val');
        if (firstInput) {
          firstInput.focus();
          const len = firstInput.value.length;
          try {
            firstInput.setSelectionRange(len, len);
          } catch (_) {}
        }
      } else if (caretMode === 'end' || caretMode === 'start') {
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

  function getActiveViewHitUnits() {
    if (isBookMode()) {
      return getBookModeBooks().map((bookEl) => ({
        outerEls: [bookEl],
        outerRect: bookEl.getBoundingClientRect(),
        innerItems: bookEl.classList.contains('pending-new-book') ? [] : getGroupViewItems(bookEl),
        hasOuterPad: !bookEl.classList.contains('pending-new-book'),
        allowInnerEmptyAsOuter: true,
      }));
    }

    const curBook = getCurrentBook();
    if (!curBook) return [];

    if (isGroupMode()) {
      return getGroupViewItems(curBook).map((item) => {
        const isGroup = item.classList.contains('signature') && !item.classList.contains('pending-new-sig');
        return {
          outerEls: [item],
          outerRect: item.classList.contains('signature') ? getSignatureRect(item) : item.getBoundingClientRect(),
          innerItems: isGroup ? getRealPages(item) : [],
          hasOuterPad: isGroup,
          allowInnerEmptyAsOuter: true,
        };
      });
    }

    if (isSpreadMode() || isPageMode()) {
      return getViewportVisualGroups(curBook).map((pages) => ({
        outerEls: pages,
        outerRect: getVisualSpreadRect(pages),
        innerItems: isSpreadMode() ? pages : null,
        hasOuterPad: true,
        allowInnerEmptyAsOuter: false,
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

    // Unified hit loop across Book, Layout, Spread, and Page views (outer padding ring is non-interactive)
    for (const unit of getActiveViewHitUnits()) {
      const r = unit.outerRect;
      if (!r || r.width <= 0 || r.height <= 0) continue;
      if (!isPointInRect(x, y, r)) continue;

      if (unit.innerItems) {
        for (const inner of unit.innerItems) {
          const ir = inner.classList.contains('signature')
            ? getSignatureRect(inner)
            : inner.getBoundingClientRect();
          if (ir && ir.width > 0 && ir.height > 0 && isPointInRect(x, y, ir)) {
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
      } else if (isPageMode() && unit.outerEls[0]) {
        const candidates = getBookChildCandidatesAtPoint(unit.outerEls[0], x, y);
        if (candidates.length > 0) {
          const picked = pickChildCandidate(candidates, opts);
          if (picked) return { level: 'inner', els: [picked], primary: picked };
        }
      }

      if (unit.allowInnerEmptyAsOuter || opts.allowPageFallback) {
        return { level: 'outer', els: unit.outerEls, primary: unit.outerEls[0] };
      }
      return null;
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
      if (!isSigMode()) return null;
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
            bottomDock.contains(topEl) ||
            publishForm.contains(topEl))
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

    if (isBookMode()) {
      if (isExternalDrop) {
        if (el) {
          if (el.classList.contains('book')) return el;
          const ownerBook = el.closest && el.closest('.book');
          if (ownerBook && booksContainer.contains(ownerBook)) {
            if (isBookModeSubunitContext(ownerBook)) {
              if (isGroupedSignature(el)) return el;
              if (el.classList.contains('page') && !el.classList.contains('ghost')) {
                const parentSig = el.closest('.signature:not(.newsignature)');
                return isGroupedSignature(parentSig) ? parentSig : el;
              }
            }
            return ownerBook;
          }
        }
        return canDropOnBackground() ? booksContainer : null;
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

    if (isGroupMode()) {
      if (isExternalDrop) {
        if (el) {
          if (el.classList.contains('signature') && !el.classList.contains('newsignature')) {
            return el;
          }
          if (el.classList.contains('page') && !el.classList.contains('ghost')) {
            const parentSig = el.closest('.signature:not(.newsignature)');
            return isGroupedSignature(parentSig) ? parentSig : el;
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
    const effectivePos = forceFirst ? 'before' : position === 'before' ? 'before' : 'after';
    const refBook = activePending ? null : forceFirst ? getVisibleBooks()[0] || null : getCurrentBook();
    let createdBook = null;
    recordChange(
      () => {
        createdBook = createBook(false);
        applyActiveShelfClass(createdBook);
        createSignatureInBookWithPages(createdBook, pages);
        if (activePending && booksContainer.contains(activePending)) {
          activePending.replaceWith(createdBook);
          discardPendingNewBooks();
        } else {
          discardPendingNewBooks();
          if (refBook && booksContainer.contains(refBook)) {
            if (effectivePos === 'before') refBook.before(createdBook);
            else refBook.after(createdBook);
          } else {
            booksContainer.appendChild(createdBook);
          }
        }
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
        if (!forceFirst && curItem && curItem.classList && curItem.classList.contains('pending-new-sig')) {
          createdSig = curItem;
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
          refPage =
            effectivePos === 'before'
              ? explicitSpread[0]
              : explicitSpread[explicitSpread.length - 1];
        }
      }
      if (!refPage) {
        if (isSpreadMode()) {
          const sp = getCurrentSpread(curBook);
          if (sp.length > 0) {
            refPage = effectivePos === 'before' ? sp[0] : sp[sp.length - 1];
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
        if (isPristineNewSignature(sigEl) || sigEl.classList.contains('pending-new-sig')) {
          appendPagesToSignature(sigEl, pages);
        } else {
          const realPages = getRealPages(sigEl);
          const idx = refPage ? realPages.indexOf(refPage) : -1;
          const insertAt =
            idx === -1
              ? effectivePos === 'before'
                ? 0
                : realPages.length
              : effectivePos === 'before'
                ? idx
                : idx + 1;
          realPages.splice(insertAt, 0, ...pages);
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
        insertNewBookWithPagesAtPreselected(createdPages, {
          position: bgPos,
          preserveEmptySelection: true,
        });
      } else if (isGroupMode()) {
        insertNewGroupWithPagesAtPreselected(getCurrentBook(), createdPages, {
          position: bgPos,
          preserveEmptySelection: true,
        });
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
            if (isGroupMode()) setCurrentGroupItem(target);
            else setCurrentSignature(target);
          }
        }
      );
      kickDeferredUploads();
      return;
    }

    if (target.classList.contains('page') && (isGroupMode() || isBookMode())) {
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
            if (isGroupMode()) {
              setCurrentGroupItem(newPages[0]);
              scrollElementCenteredVerticalInstant(newPages[0]);
            } else {
              setCurrentPage(newPages[0]);
            }
          }
        }
      );
      kickDeferredUploads();
      return;
    }

    if (isStorageTarget) {
      const allExtGallery = filteredEntries.every((e) => Boolean(e.extFull || e.extThumb || e.extSource));
      const noneExtGallery = filteredEntries.every((e) => !e.extFull && !e.extThumb && !e.extSource);
      if (allExtGallery && !storageKevinActive) {
        setStorageKevinActive(true, { hydrate: false });
      } else if (noneExtGallery && storageKevinActive) {
        setStorageKevinActive(false, { hydrate: false });
      }
    }

    recordChange(() => {
      if (target === storageContainer) {
        for (const entry of filteredEntries) {
          placeContentAtTarget(storageContainer, createElementFromEntry(entry), 'after');
        }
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
      mirrorToR2: true,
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
    if (
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open')
    ) {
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
      }
      if (!curBook) return;

      if (isBookMode()) {
        return;
      }

      if (isGroupMode()) {
        const hasPage = Boolean(
          curBook.querySelector('.signature:not(.newsignature) > .page.currentpage:not(.ghost)')
        );
        const hasSpread = getExplicitCurrentGroupSpread(curBook).length > 0;
        const hasSig = Boolean(
          curBook.querySelector('.signature.currentsignature:not(.newsignature):not(.ungrouped)')
        );
        if (!hasPage && !hasSpread && !hasSig) {
          const units = getGroupViewSpreadUnits(curBook);
          const firstUnit = units[0] || null;
          if (firstUnit) {
            if (firstUnit.kind === 'spread') {
              setCurrentPage(null);
              setCurrentSpread(firstUnit.pages, true);
            } else {
              setCurrentGroupItem(firstUnit.el);
            }
          }
        }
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
      const sub = getExplicitBookSubunit(curBook);
      if (sub) return [sub];
      return [curBook];
    }

    const curBook = getCurrentBook();
    if (!curBook) return [];

    if (isGroupMode()) {
      const explicitPage = curBook.querySelector(
        '.signature:not(.newsignature) > .page.currentpage:not(.ghost)'
      );
      if (explicitPage) return [explicitPage];
      const curSpread = getExplicitCurrentGroupSpread(curBook);
      if (curSpread.length > 0) return curSpread;
      const curItem = getCurrentGroupItem(curBook);
      if (curItem) return [curItem];
      return [curBook];
    }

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
      for (const t of targets) {
        removeUserClassEverywhere(t.dataset.className);
        t.remove();
      }
      syncUserClassStyles();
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
          if (otherSigs.length > 0 || ((isGroupMode() || isBookMode()) && getBooks().length > 1)) {
            sigEl.remove();
          } else {
            sigEl.classList.remove('start-spread');
            layoutPages(sigEl, [createPage()]);
          }
        }
      }
      normalizeAdjacentUngroupedSignatures(parentBook);
      ensureImgsInStorage(removedImgs);
      if (isGroupMode() || isBookMode()) {
        removeBookIfEmpty(parentBook);
        if (!booksContainer.contains(parentBook)) {
          return { removed: true, deletedBookIdx: firstBookIdx >= 0 ? firstBookIdx : 0, fromViewport };
        }
      }
      if (isGroupMode()) {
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
          if (isGroupMode()) {
            scrollElementCenteredVerticalInstant(nextPage);
          }
          return;
        }
      }
      const remItems = getGroupViewItems(result.deletedGroupBook);
      if (remItems.length > 0) {
        const nextItem = remItems[Math.min(result.deletedGroupIdx || 0, remItems.length - 1)];
        setCurrentGroupItem(nextItem);
        if (isGroupMode()) {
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
        if (isGroupMode()) {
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
      scrollBookCenteredHorizontalInstant(nextBook);
    } else if (isSigMode() && firstSig) {
      scrollElementCenteredVerticalInstant(firstSig);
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
    if (isBookMode() && getActivePendingNewBook()) {
      return { anchorEl: booksContainer, hasExplicitSelection: false, forceBefore: false };
    }
    const currentTargets = getCurrentActionElements();
    if (currentTargets.length > 0) {
      const anchorEl =
        position === 'before' ? currentTargets[0] : currentTargets[currentTargets.length - 1];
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

  function insertSignatureBlocksIntoBook(
    refBook,
    blocks,
    { anchorEl, anchorIsBook, anchorIsSig, anchorIsPendingSig, explicitPosition }
  ) {
    if (!refBook || !Array.isArray(blocks) || blocks.length === 0) return [];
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
          const pendingBook = anchorEl.classList.contains('pending-new-book')
            ? anchorEl
            : getActivePendingNewBook();
          createdBook = createBook(false);
          applyActiveShelfClass(createdBook);
          createSignatureInBookWithPages(createdBook, pages);
          if (pendingBook && booksContainer.contains(pendingBook)) {
            pendingBook.replaceWith(createdBook);
          } else {
            booksContainer.appendChild(createdBook);
          }
          discardPendingNewBooks();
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
        isPristineNewSignature(anchorEl) || anchorEl.classList.contains('pending-new-sig');
      if (isFresh) {
        recordChange(
          () => {
            appendPagesToSignature(anchorEl, pages);
            if (onBeforeCommit) onBeforeCommit();
          },
          () => {
            if (booksContainer.contains(anchorEl)) {
              if (isGroupMode()) setCurrentGroupItem(anchorEl);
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

      if (splitGroupedSigInLayout && isGroupMode() && !anchorEl.classList.contains('ungrouped')) {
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
            if (isGroupMode() || isBookMode()) {
              if (preserveEmptySelection) {
                setSelected(null);
                if (isGroupMode()) setCurrentGroupItem(anchorEl);
                else setCurrentSignature(anchorEl);
              } else {
                selectionLockedForMulti = false;
                setSelectedMany(pages);
                if (isGroupMode()) setCurrentGroupItem(pages[0]);
                else {
                  setCurrentSpread([]);
                  setCurrentPage(pages[0]);
                }
                if (isGroupMode()) scrollElementCenteredVerticalInstant(pages[0]);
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
        if (isPristineNewSignature(sigEl) || sigEl.classList.contains('pending-new-sig')) {
          appendPagesToSignature(sigEl, pages);
        } else {
          const realPages = getRealPages(sigEl);
          const idx = realPages.indexOf(refPage);
          const insertBefore =
            explicitPosition === 'before' ||
            (!explicitPosition && preferBeforeOnCut && !preserveEmptySelection);
          const insertAt =
            idx === -1 ? (insertBefore ? 0 : realPages.length) : insertBefore ? idx : idx + 1;
          realPages.splice(insertAt, 0, ...pages);
          layoutPages(sigEl, realPages);
        }
        if (onBeforeCommit) onBeforeCommit();
      },
      () => {
        const livePages = pages.filter((p) => booksContainer.contains(p));
        if (livePages.length === 0) return;
        if (isGroupMode() || isBookMode()) {
          if (preserveEmptySelection) {
            setSelected(null);
            if (isGroupMode()) setCurrentGroupItem(isUngroupedSignature(sigEl) ? livePages[0] : sigEl);
            else {
              setCurrentSpread([]);
              setCurrentPage(livePages[0]);
            }
          } else {
            selectionLockedForMulti = false;
            setSelectedMany(livePages);
            if (isGroupMode() && sigEl.classList.contains('ungrouped')) {
              setCurrentGroupItem(livePages[0]);
            } else if (isGroupMode()) {
              setCurrentGroupItem(livePages[0]);
            } else {
              setCurrentSpread([]);
              setCurrentPage(livePages[0]);
            }
          }
          if (isGroupMode()) scrollElementCenteredVerticalInstant(livePages[0]);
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
      let targetAnchor = anchorEl;
      const allExtGallery = imgNodes.every((img) => isExternalGalleryImg(img));
      const noneExtGallery = imgNodes.every((img) => !isExternalGalleryImg(img));
      if (allExtGallery && !storageKevinActive) {
        setStorageKevinActive(true, { hydrate: false });
        targetAnchor = storageContainer;
      } else if (noneExtGallery && storageKevinActive) {
        setStorageKevinActive(false, { hydrate: false });
        targetAnchor = storageContainer;
      }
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
        if (onBeforeCommit) onBeforeCommit();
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

    if (!hasExplicitSelection) {
      if (isBookMode()) {
        return insertNewBookWithPagesAtPreselected(createdPages, {
          position,
          preserveEmptySelection: true,
          onBeforeCommit,
        });
      }
      if (isGroupMode()) {
        return insertNewGroupWithPagesAtPreselected(getCurrentBook(), createdPages, {
          position,
          preserveEmptySelection: true,
          onBeforeCommit,
        });
      }
      if (isElementsMode()) {
        return insertPagesIntoCurrentLevelAtPreselected(getCurrentBook(), createdPages, {
          position,
          preserveEmptySelection: true,
          onBeforeCommit,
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
      onBeforeCommit,
    });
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

      const createdBooks = [];
      recordChange(
        () => {
          const pendingBook = anchorIsPendingBook
            ? anchorEl
            : anchorEl === booksContainer
              ? getActivePendingNewBook()
              : null;
          const insertBefore = explicitPosition === 'before';
          let cursorBook = refBook;
          for (const it of items) {
            const newBook = parseHydratedElement(it.html);
            if (!newBook) continue;
            newBook.classList.remove('newbook', 'currentbook', 'published', 'private');
            applyActiveShelfClass(newBook);
            delete newBook.dataset.publishSlug;
            delete newBook.dataset.timedRelease;
            delete newBook.dataset.timedExpires;
            delete newBook.dataset.shareId;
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
            if (!refBook) {
              if (pendingBook && booksContainer.contains(pendingBook)) {
                pendingBook.before(bookToInsert);
              } else {
                booksContainer.appendChild(bookToInsert);
              }
            } else if (insertBefore) {
              refBook.before(bookToInsert);
            } else {
              cursorBook.after(bookToInsert);
              cursorBook = bookToInsert;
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
          consumeCutClipboard(clipId, clip);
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
            const pendingBook = anchorIsPendingBook ? anchorEl : getActivePendingNewBook();
            const blocks = items.map((it) => materializeSignatureElement(it.html)).filter(Boolean);
            if (blocks.length === 0) return;
            createdBook = createBook(false);
            applyActiveShelfClass(createdBook);
            const trailing = createdBook.querySelector(':scope > .signature.newsignature');
            for (const block of blocks) {
              if (trailing) trailing.before(block);
              else createdBook.appendChild(block);
            }
            if (pendingBook && booksContainer.contains(pendingBook)) {
              pendingBook.replaceWith(createdBook);
            } else {
              booksContainer.appendChild(createdBook);
            }
            discardPendingNewBooks();
            consumeCutClipboard(clipId, clip);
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
          consumeCutClipboard(clipId, clip);
        },
        () => {
          if (createdSigs.length > 0) {
            if (isSigMode()) {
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
        onBeforeCommit: () => consumeCutClipboard(clipId, clip),
      });
    }

    if (items.every((it) => it.type === 'page')) {
      if (!items.some((it) => it.html)) return false;
      const newPages = items.map((it) => parseHydratedElement(it.html)).filter(Boolean);
      return insertPagesAtAnchor(anchorEl, newPages, {
        position: explicitPosition,
        preserveEmptySelection,
        preferBeforeOnCut: Boolean(clip.isCut),
        onBeforeCommit: () => consumeCutClipboard(clipId, clip),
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
            const pendingBook = anchorIsPendingBook ? anchorEl : getActivePendingNewBook();
            const blocks = buildMixedBlocks();
            if (blocks.length === 0) return;
            createdBook = createBook(false);
            applyActiveShelfClass(createdBook);
            const trailing = createdBook.querySelector(':scope > .signature.newsignature');
            for (const block of blocks) {
              if (trailing) trailing.before(block);
              else createdBook.appendChild(block);
            }
            if (pendingBook && booksContainer.contains(pendingBook)) {
              pendingBook.replaceWith(createdBook);
            } else {
              booksContainer.appendChild(createdBook);
            }
            discardPendingNewBooks();
            consumeCutClipboard(clipId, clip);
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
          consumeCutClipboard(clipId, clip);
        },
        () => {
          if (booksContainer.contains(refBook)) {
            if (anchorIsBook) setCurrentBook(refBook);
            else if (createdBlocks.length > 0 && isGroupMode()) {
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
        onBeforeCommit: () => consumeCutClipboard(clipId, clip),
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
          onBeforeCommit: () => consumeCutClipboard(clipId, clip),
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
          consumeCutClipboard(clipId, clip);
        },
        anchorIsPendingSig
          ? () => {
              if (isGroupMode()) setCurrentGroupItem(anchorEl);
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
        scrollBookCenteredHorizontalInstant(books[0]);
        syncSelectionActionsUI();
        return true;
      }
      if (!isLeading && delta < 0) {
        discardPendingNewBooks();
        const lastBook = books[books.length - 1];
        setCurrentBook(lastBook);
        clearBookSubunitPreselect(lastBook);
        scrollBookCenteredHorizontalInstant(lastBook);
        syncSelectionActionsUI();
        return true;
      }
      scrollBookCenteredHorizontalInstant(activePending);
      return true;
    }
    if (isBeforeFirst) {
      if (delta > 0) {
        setBeforeFirst(false);
        setCurrentBook(books[0]);
        clearBookSubunitPreselect(books[0]);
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
      if (!isClassMode()) {
        showPendingNewBookAtStart();
        return true;
      }
      scrollBookCenteredHorizontalInstant(books[0]);
      return true;
    }
    if (safeIdx === books.length - 1 && delta > 0) {
      if (!isClassMode()) {
        showPendingNewBookAtEnd();
        return true;
      }
      scrollBookCenteredHorizontalInstant(books[books.length - 1]);
      return true;
    }
    const nextBook = books[Math.max(0, Math.min(books.length - 1, safeIdx + delta))];
    if (nextBook) {
      setCurrentBook(nextBook);
      clearBookSubunitPreselect(nextBook);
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
      if (!isClassMode()) showPendingNewSignatureAtTop(curBook);
      return true;
    }
    if (curIdx === pages.length - 1 && delta > 0) {
      if (!isClassMode()) showPendingNewSignatureAtBottom(curBook);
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
    if (!curBook) return false;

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
      if (!isClassMode()) showPendingNewSignatureAtTop(curBook);
      return true;
    }
    if (safeIdx === units.length - 1 && delta > 0) {
      if (!isClassMode()) showPendingNewSignatureAtBottom(curBook);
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
      if (!isClassMode()) setBeforeFirst(true);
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
      if (!isClassMode()) setBeforeFirst(true);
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
        : navigateBookSubunitsByDelta(delta, extend);
    }
    if (isLayoutMode()) {
      return axis === 'high'
        ? navigateGroupSpreadsByDelta(delta, extend)
        : navigateGroupItemsByDelta(delta, extend);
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

  function stepNavigate(delta, extend = false) {
    navigateActiveView('high', delta, extend);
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
    if (active && active !== document.body && (active.isContentEditable || active.tagName === 'INPUT')) {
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
      msg.textContent = '';
      booksContainer.replaceChildren(msg);

      try {
        const data = cloud ? await cloud.loadShare(shareParam) : null;
        if (!data || !data.bookHtml) {
          msg.textContent = 'Shared book not found.';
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

        if (!bookEl.querySelector(':scope > .signature')) {
          const directPages = Array.from(bookEl.querySelectorAll(':scope > .page:not(.ghost)'));
          if (directPages.some((p) => p.dataset.signatureStart === '1')) {
            const rebuiltSigs = [];
            let curSig = null;
            for (const p of directPages) {
              const startsSig = p.dataset.signatureStart === '1';
              if (!curSig || startsSig) {
                curSig = document.createElement('div');
                const extra = [];
                if (startsSig && p.dataset.signatureStartSpread === '1') {
                  extra.push('start-spread');
                } else if (!startsSig && rebuiltSigs.length === 0 && bookEl.classList.contains('start-spread')) {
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
                curSig.className = ['signature', ...extra].join(' ');
                rebuiltSigs.push(curSig);
              }
              delete p.dataset.signatureStart;
              delete p.dataset.signatureStartSpread;
              delete p.dataset.signatureClass;
              curSig.appendChild(p);
            }
            bookEl.classList.remove('start-spread');
            bookEl.append(...rebuiltSigs);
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
      const curBookInLayout = getCurrentBook();
      if (curBookInLayout) {
        const curItem = getCurrentGroupItem(curBookInLayout);
        if (
          curItem &&
          curItem.classList.contains('signature') &&
          !curItem.classList.contains('ungrouped') &&
          !curItem.classList.contains('newsignature') &&
          !curItem.classList.contains('pending-new-sig')
        ) {
          return { kind: 'signature', sigEl: curItem };
        }
        const curSig = getCurrentSignature(curBookInLayout);
        if (
          curSig &&
          !curSig.classList.contains('ungrouped') &&
          !curSig.classList.contains('newsignature') &&
          !curSig.classList.contains('pending-new-sig')
        ) {
          return { kind: 'signature', sigEl: curSig };
        }
      }
    }

    for (const el of getSelectedElementsInDomOrder()) {
      if (
        el.classList.contains('signature') &&
        !el.classList.contains('newsignature') &&
        !el.classList.contains('pending-new-sig') &&
        booksContainer.contains(el)
      ) {
        return { kind: 'signature', sigEl: el };
      }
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
        flushBookMetaInputs(sourceEl);
        await storage.uploadLocalImagesInRoot(sourceEl);
        bookClone = buildFlattenedBookElement(sourceEl, {
          includeSignatureMarkers: true,
          forPublish: true,
        });
        if (!bookClone) return;
        const win = parseYYMMDDWindow(getBookTitle(sourceEl));
        const releaseAt = sourceEl.dataset.timedRelease || (win ? win.releaseIso : '');
        const expiresAt = sourceEl.dataset.timedExpires || (win ? win.expiresIso : '');
        if (releaseAt && expiresAt) {
          bookClone.dataset.timedRelease = releaseAt;
          bookClone.dataset.timedExpires = expiresAt;
        }
        const st = getBookStatus(sourceEl);
        const isPerm =
          sourceEl.dataset.bookPermanent === '1' ||
          (st === 'published' && !isBookInActiveTimedWindow(sourceEl));
        if (isPerm) {
          bookClone.dataset.bookPermanent = '1';
        }
      } else {
        sourceEl = target.sigEl;
        await storage.uploadLocalImagesInRoot(sourceEl);
        bookClone = cloneCleanElement(sourceEl);
        const parentBook = sourceEl.closest('.book');
        const bookCustom = parentBook ? getCustomClasses(parentBook, BOOK_SYSTEM_CLASSES) : [];
        const sigCustom = getCustomClasses(sourceEl, SIGNATURE_SYSTEM_CLASSES);
        const sigStartsAsSpread = hasLeadingSpread(getRealPages(sourceEl));
        bookClone.className = [
          'book',
          'currentbook',
          ...(sigStartsAsSpread ? ['start-spread'] : []),
          ...bookCustom,
          ...sigCustom,
        ].join(' ');
        bookClone
          .querySelectorAll(':scope > .book-meta, :scope > .new, :scope > .url, :scope > .publish, .page.ghost')
          .forEach((n) => n.remove());
        migrateLegacyPageNumbers(bookClone);
        bookClone.querySelectorAll('img').forEach((img) => {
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
        bookClone.querySelectorAll(`${INPUT_SELECTOR}[data-filename-label]`).forEach((el) => {
          delete el.dataset.filenameLabel;
        });
      }

      const ownerBook = sourceEl.classList.contains('book') ? sourceEl : sourceEl.closest('.book');
      const bookTitleText = ownerBook ? getBookTitle(ownerBook) : '';
      const firstInput = sourceEl.querySelector(INPUT_SELECTOR);
      const rawTitle = firstInput ? (firstInput.textContent || '').trim() : '';
      const title = (
        target.kind === 'signature'
          ? rawTitle || (bookTitleText ? `${bookTitleText} group` : 'Shared Group')
          : bookTitleText || rawTitle || 'Untitled Book'
      ).slice(0, 120);

      const shareId = await cloud.publishShare({
        shareId: sourceEl.dataset.shareId || null,
        title,
        bookHtml: bookClone.outerHTML,
        classesCss: userClassesStyle.textContent || '',
        colorScheme: colorSchemeMeta.content,
      });

      sourceEl.dataset.shareId = shareId;
      replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });

      const shareUrl = `${window.location.origin}${window.location.pathname}?share=${shareId}`;
      shareBtn.title = shareUrl;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(shareUrl);
        }
      } catch (_) {}

      shareBtn.textContent = 'copied';
      setTimeout(() => {
        const nextTarget = getShareTarget();
        shareBtn.textContent = nextTarget && nextTarget.kind === 'signature' ? 'share group' : 'share';
      }, 1800);
    } catch (err) {
      console.error('Share failed:', err);
      const nextTarget = getShareTarget();
      shareBtn.textContent = nextTarget && nextTarget.kind === 'signature' ? 'share group' : 'share';
    } finally {
      shareBtn.disabled = false;
      shareBusy = false;
    }
  });


  const CHRISTMAS_RELEASE_ISO = '2026-12-25T00:00:01-06:00';
  const CHRISTMAS_EXPIRE_ISO = '2026-12-26T00:00:01-06:00';
  const CHRISTMAS_DEFAULT_SLUG = '261225';
  let timedBookShelfTimer = null;

  function syncTimedBookShelves({ persist = true } = {}) {
    if (timedBookShelfTimer !== null) {
      clearTimeout(timedBookShelfTimer);
      timedBookShelfTimer = null;
    }
    if (isSharePreview) return false;

    const now = Date.now();
    let changed = false;
    let nextTransitionMs = Infinity;

    for (const b of getBooks()) {
      const status = getBookStatus(b);
      if (status === 'unpublished' || status === 'private') continue;
      const releaseStr = b.dataset.timedRelease;
      const expireStr = b.dataset.timedExpires;
      if (!releaseStr || !expireStr) continue;
      const releaseMs = Date.parse(releaseStr);
      const expireMs = Date.parse(expireStr);
      if (!Number.isFinite(releaseMs) || !Number.isFinite(expireMs) || expireMs <= releaseMs) {
        continue;
      }

      const isPermanent = b.dataset.bookPermanent === '1';
      if (now >= expireMs) {
        if (isPermanent) {
          if (status !== 'published' || b.dataset.bookCountdown === '1') {
            setBookStatus(b, 'published');
            delete b.dataset.bookCountdown;
            changed = true;
          }
        } else {
          if (status !== 'private' || b.dataset.bookCountdown === '1') {
            setBookStatus(b, 'private');
            delete b.dataset.bookCountdown;
            changed = true;
          }
        }
      } else if (now >= releaseMs) {
        if (status !== 'published') {
          setBookStatus(b, 'published');
          changed = true;
        }
        nextTransitionMs = Math.min(nextTransitionMs, expireMs);
      } else {
        if (status !== 'staged') {
          setBookStatus(b, 'staged');
          changed = true;
        }
        nextTransitionMs = Math.min(nextTransitionMs, releaseMs);
      }
    }

    if (Number.isFinite(nextTransitionMs) && nextTransitionMs > now) {
      const delay = Math.min(Math.max(1000, nextTransitionMs - now + 250), 2147483647);
      timedBookShelfTimer = setTimeout(() => {
        timedBookShelfTimer = null;
        syncTimedBookShelves({ persist: true });
      }, delay);
    }

    if (changed) {
      syncBookButtons();
      syncViewModeButtons();
      if (persist && localBootDone) {
        replaceCurrentSnapshot({ immediateSave: true, syncCloud: true });
      }
    }
    return changed;
  }

  const openBookMetaPanels = new WeakSet();
  const bookBusySet = new WeakSet();
  const bookLastSyncedSig = new WeakMap();
  const stagedAutoSyncTimers = new WeakMap();

  function getBookContentSignature(bookEl) {
    if (!bookEl) return '';
    const clone = inertDoc.importNode(bookEl, true);
    clone.querySelectorAll(':scope > .book-meta, :scope > .signature.newsignature, :scope > .signature.pending-new-sig').forEach((n) => n.remove());
    stripTransientClasses(clone);
    storage.dehydrateImages(clone);
    return `${getBookTitle(bookEl)}||${getBookDescription(bookEl)}||${clone.innerHTML}||${userClassesStyle.textContent || ''}`;
  }

  function snapshotBookSyncedSignatures() {
    for (const b of getBooks()) {
      const st = getBookStatus(b);
      if (st === 'staged' || st === 'published') {
        if (!bookLastSyncedSig.has(b)) {
          bookLastSyncedSig.set(b, getBookContentSignature(b));
        }
      }
    }
  }

  function getSlugForBook(bookEl) {
    const raw = (getBookTitle(bookEl) || bookEl.dataset.publishSlug || '')
      .replace(/[\r\n]+/g, '')
      .trim()
      .replace(/^\/+/, '')
      .replace(/\.html?$/i, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
    if (!raw || !PUBLISH_SLUG_RE.test(raw) || RESERVED_PUBLISH_SLUGS.has(raw.toLowerCase())) {
      return null;
    }
    return raw;
  }

  function flushBookMetaInputs(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return false;
    const metaEl = bookEl.querySelector(':scope > .book-meta');
    if (!metaEl) return false;
    let changed = false;

    const titleInput = metaEl.querySelector(':scope > .book-meta-title');
    if (titleInput) {
      const prevTitle = getBookTitle(bookEl);
      const nextTitle = titleInput.value.replace(/[\r\n]+/g, '').trim().slice(0, 64);
      if (nextTitle !== prevTitle) {
        if (nextTitle) bookEl.dataset.bookTitle = nextTitle;
        else delete bookEl.dataset.bookTitle;
        changed = true;
      }
    }

    const descInput = metaEl.querySelector(':scope > .book-meta-description');
    if (descInput) {
      const prevDesc = getBookDescription(bookEl);
      const nextDesc = normalizeBookDescription(descInput.value);
      if (nextDesc !== prevDesc) {
        if (nextDesc) bookEl.dataset.bookDescription = nextDesc;
        else delete bookEl.dataset.bookDescription;
        changed = true;
      }
      descInput._initialDesc = nextDesc;
    }

    return changed;
  }

  async function pushBookStateToWorker(
    bookEl,
    { status, countdown, permanent, releaseAt = null, expiresAt = null, previousSlug = null, silent = false } = {}
  ) {
    if (!bookEl || !booksContainer.contains(bookEl)) return null;
    flushBookMetaInputs(bookEl);
    if (isOffline) {
      if (!silent) syncAllBookMetaUI();
      return null;
    }
    const user = cloud ? cloud.getCurrentUser() : null;
    if (!user || !user.emailVerified) {
      if (!silent) syncAllBookMetaUI();
      return null;
    }

    const slug = getSlugForBook(bookEl);
    if (!slug) return null;
    const title = getBookTitle(bookEl) || slug;

    bookBusySet.add(bookEl);
    if (!silent) syncAllBookMetaUI();

    try {
      await storage.uploadLocalImagesInRoot(bookEl);
      syncStorageFromBooks();
      const flatBook = buildFlattenedBookElement(bookEl, {
        includeSignatureMarkers: true,
        forPublish: true,
      });
      if (!flatBook) return null;

      const prevSlug =
        previousSlug ||
        (bookEl.dataset.publishSlug && bookEl.dataset.publishSlug !== slug
          ? bookEl.dataset.publishSlug
          : null);

      const res = await storage.publishTimedBook({
        slug,
        title,
        bookHtml: flatBook.outerHTML,
        classesCss: userClassesStyle.textContent || '',
        colorScheme: colorSchemeMeta.content,
        status,
        countdown: Boolean(countdown),
        permanent: Boolean(permanent),
        privateOnly: status === 'private',
        releaseAt,
        expiresAt,
        previousSlug: prevSlug,
      });

      bookEl.dataset.publishSlug = slug;
      delete bookEl.dataset.explicitUnpublished;
      delete bookEl.dataset.publishedDirty;
      if (releaseAt && expiresAt) {
        bookEl.dataset.timedRelease = releaseAt;
        bookEl.dataset.timedExpires = expiresAt;
      } else {
        delete bookEl.dataset.timedRelease;
        delete bookEl.dataset.timedExpires;
      }
      if (countdown) bookEl.dataset.bookCountdown = '1';
      else delete bookEl.dataset.bookCountdown;
      if (permanent) bookEl.dataset.bookPermanent = '1';
      else delete bookEl.dataset.bookPermanent;
      setBookStatus(bookEl, status);

      bookLastSyncedSig.set(bookEl, getBookContentSignature(bookEl));
      syncTimedBookShelves({ persist: false });
      replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
      return res;
    } catch (err) {
      console.error('Book state sync failed:', err);
      return null;
    } finally {
      bookBusySet.delete(bookEl);
      syncAllBookMetaUI();
    }
  }

  async function unpublishBookFromWorker(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl)) return;
    const slug = (bookEl.dataset.publishSlug || getSlugForBook(bookEl) || '').trim();
    bookBusySet.add(bookEl);
    syncAllBookMetaUI();

    try {
      const user = cloud ? cloud.getCurrentUser() : null;
      if (!isOffline && user && user.emailVerified && slug) {
        await storage.unpublishBook(slug);
      }
      setBookStatus(bookEl, 'unpublished');
      delete bookEl.dataset.timedRelease;
      delete bookEl.dataset.timedExpires;
      delete bookEl.dataset.bookCountdown;
      delete bookEl.dataset.publishedDirty;
      bookEl.dataset.explicitUnpublished = '1';
      openBookMetaPanels.delete(bookEl);
      bookLastSyncedSig.delete(bookEl);
      replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
    } catch (err) {
      console.error('Unpublish failed:', err);
    } finally {
      bookBusySet.delete(bookEl);
      syncAllBookMetaUI();
    }
  }

  function scheduleStagedAutoSync(bookEl, previousSlug = null) {
    if (!bookEl || !booksContainer.contains(bookEl)) return;
    if (getBookStatus(bookEl) !== 'staged') return;
    const prevTimer = stagedAutoSyncTimers.get(bookEl);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      stagedAutoSyncTimers.delete(bookEl);
      if (!booksContainer.contains(bookEl) || getBookStatus(bookEl) !== 'staged') return;
      const win = parseYYMMDDWindow(getBookTitle(bookEl));
      const releaseAt = win ? win.releaseIso : bookEl.dataset.timedRelease || null;
      const expiresAt = win ? win.expiresIso : bookEl.dataset.timedExpires || null;
      if (!releaseAt || !expiresAt) return;
      void pushBookStateToWorker(bookEl, {
        status: 'staged',
        countdown: bookEl.dataset.bookCountdown === '1',
        permanent: bookEl.dataset.bookPermanent === '1',
        releaseAt,
        expiresAt,
        previousSlug,
        silent: true,
      });
    }, 1500);
    stagedAutoSyncTimers.set(bookEl, timer);
  }

  function trackPublishedAndStagedBookEdits() {
    if (isSharePreview || isApplyingCloudState) return;
    let metaDirty = false;
    for (const b of getBooks()) {
      const st = getBookStatus(b);
      if (st !== 'staged' && st !== 'published') continue;
      const sig = getBookContentSignature(b);
      const prev = bookLastSyncedSig.get(b);
      if (prev === undefined) {
        bookLastSyncedSig.set(b, sig);
        continue;
      }
      if (sig === prev) continue;
      if (st === 'staged') {
        bookLastSyncedSig.set(b, sig);
        scheduleStagedAutoSync(b);
      } else if (st === 'published') {
        if (b.dataset.publishedDirty !== '1') {
          b.dataset.publishedDirty = '1';
          metaDirty = true;
        }
      }
    }
    if (metaDirty) syncAllBookMetaUI();
  }

  function isBookInActiveTimedWindow(bookEl) {
    const rel = Date.parse(bookEl.dataset.timedRelease || '');
    const exp = Date.parse(bookEl.dataset.timedExpires || '');
    const now = Date.now();
    return Number.isFinite(rel) && Number.isFinite(exp) && now >= rel && now < exp;
  }

  function syncBookMetaUI(bookEl) {
    if (!bookEl || !booksContainer.contains(bookEl) || isSharePreview) return;
    let metaEl = bookEl.querySelector(':scope > .book-meta');
    if (!metaEl) {
      metaEl = document.createElement('div');
      metaEl.className = 'book-meta';
      const stopMeta = (e) => e.stopPropagation();
      metaEl.addEventListener('mousedown', stopMeta);
      metaEl.addEventListener('pointerdown', stopMeta);
      metaEl.addEventListener('click', stopMeta);
      metaEl.addEventListener('dblclick', stopMeta);
      bookEl.appendChild(metaEl);
    } else if (bookEl.lastElementChild !== metaEl) {
      bookEl.appendChild(metaEl);
    }

    const title = getBookTitle(bookEl);
    const status = getBookStatus(bookEl);
    const win = parseYYMMDDWindow(title);
    const now = Date.now();
    const isFuture = Boolean(win && win.releaseMs > now);
    const inActive24h = isBookInActiveTimedWindow(bookEl);
    const isCountingDown =
      bookEl.dataset.bookCountdown === '1' && (status === 'staged' || (status === 'published' && inActive24h));
    const isPermanent = bookEl.dataset.bookPermanent === '1';
    const isDirtyLive = status === 'published' && bookEl.dataset.publishedDirty === '1';
    const isBusy = bookBusySet.has(bookEl);
    const user = cloud ? cloud.getCurrentUser() : null;
    const canRemote = Boolean(!isOffline && user && user.emailVerified);

    let titleInput = metaEl.querySelector(':scope > .book-meta-title');
    const titleFocused = Boolean(titleInput && document.activeElement === titleInput);
    if (!titleInput) {
      titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'book-meta-title';
      titleInput.placeholder = 'YYMMDD';
      titleInput.spellcheck = false;
      titleInput.autocomplete = 'off';
      titleInput.setAttribute('aria-label', 'Book title');
      titleInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          titleInput.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          titleInput.value = getBookTitle(bookEl);
          titleInput.blur();
        }
      });
      titleInput.addEventListener('keyup', (e) => e.stopPropagation());
      titleInput.addEventListener('blur', () => {
        const prevTitle = getBookTitle(bookEl);
        const nextTitle = titleInput.value.replace(/[\r\n]+/g, '').trim().slice(0, 64);
        if (nextTitle === prevTitle) return;
        const prevSlug = bookEl.dataset.publishSlug || prevTitle || null;
        recordChange(
          () => {
            if (nextTitle) bookEl.dataset.bookTitle = nextTitle;
            else delete bookEl.dataset.bookTitle;
            const st = getBookStatus(bookEl);
            if (st === 'staged') {
              const nextWin = parseYYMMDDWindow(nextTitle);
              if (nextWin && nextWin.releaseMs > Date.now()) {
                bookEl.dataset.timedRelease = nextWin.releaseIso;
                bookEl.dataset.timedExpires = nextWin.expiresIso;
              }
            }
          },
          () => {
            if (booksContainer.contains(bookEl)) {
              if (getBookStatus(bookEl) === 'staged') {
                scheduleStagedAutoSync(bookEl, prevSlug);
              }
              if (isBookMode()) {
                setCurrentBook(bookEl);
                scrollBookCenteredHorizontalInstant(bookEl);
              }
            }
          }
        );
      });
      metaEl.appendChild(titleInput);
    }
    if (!titleFocused && titleInput.value !== title) {
      titleInput.value = title;
    }

    const description = getBookDescription(bookEl);
    let descInput = metaEl.querySelector(':scope > .book-meta-description');
    const descFocused = Boolean(descInput && document.activeElement === descInput);
    const syncDescHeight = (el) => {
      if (!el) return;
      el.style.height = 'auto';
      if (el.scrollHeight > 0) {
        el.style.height = `${Math.min(el.scrollHeight, 62)}px`;
      }
    };
    if (!descInput) {
      descInput = document.createElement('textarea');
      descInput.className = 'book-meta-description';
      descInput.rows = 1;
      descInput.placeholder = 'description';
      descInput.autocomplete = 'off';
      descInput.setAttribute('aria-label', 'Book description');
      descInput.addEventListener('focus', () => {
        descInput._initialDesc = getBookDescription(bookEl);
        syncDescHeight(descInput);
      });
      descInput.addEventListener('input', () => {
        syncDescHeight(descInput);
        const liveDesc = normalizeBookDescription(descInput.value);
        if (liveDesc) bookEl.dataset.bookDescription = liveDesc;
        else delete bookEl.dataset.bookDescription;
        trackPublishedAndStagedBookEdits();
        scheduleSaveToDB();
      });
      descInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          const revertDesc =
            typeof descInput._initialDesc === 'string' ? descInput._initialDesc : getBookDescription(bookEl);
          descInput.value = revertDesc;
          if (revertDesc) bookEl.dataset.bookDescription = revertDesc;
          else delete bookEl.dataset.bookDescription;
          syncDescHeight(descInput);
          descInput.blur();
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          descInput.blur();
        }
      });
      descInput.addEventListener('keyup', (e) => e.stopPropagation());
      descInput.addEventListener('blur', () => {
        const prevDesc =
          typeof descInput._initialDesc === 'string' ? descInput._initialDesc : getBookDescription(bookEl);
        delete descInput._initialDesc;
        const nextDesc = normalizeBookDescription(descInput.value);
        descInput.value = nextDesc;
        syncDescHeight(descInput);
        if (nextDesc === prevDesc) return;
        if (prevDesc) bookEl.dataset.bookDescription = prevDesc;
        else delete bookEl.dataset.bookDescription;
        recordChange(
          () => {
            if (nextDesc) bookEl.dataset.bookDescription = nextDesc;
            else delete bookEl.dataset.bookDescription;
          },
          () => {
            if (booksContainer.contains(bookEl)) {
              if (getBookStatus(bookEl) === 'staged') {
                scheduleStagedAutoSync(bookEl);
              }
            }
          }
        );
      });
      titleInput.insertAdjacentElement('afterend', descInput);
    } else if (titleInput.nextElementSibling !== descInput) {
      titleInput.insertAdjacentElement('afterend', descInput);
    }
    if (!descFocused && descInput.value !== description) {
      descInput.value = description;
    }
    syncDescHeight(descInput);

    // Remove everything after descInput and rebuild lightweight status/actions
    while (descInput.nextSibling) {
      descInput.nextSibling.remove();
    }

    if (status !== 'unpublished') {
      const statusEl = document.createElement('div');
      statusEl.className = 'book-meta-status';
      statusEl.textContent = isBusy ? '...' : status;
      metaEl.appendChild(statusEl);
    } else if (isBusy) {
      const statusEl = document.createElement('div');
      statusEl.className = 'book-meta-status';
      statusEl.textContent = '...';
      metaEl.appendChild(statusEl);
    }

    if (isCountingDown) {
      const cdEl = document.createElement('div');
      cdEl.className = 'book-meta-countdown';
      cdEl.textContent = 'counting down';
      metaEl.appendChild(cdEl);
    }

    const makeBtn = (label, onClick, { pressed = null, disabled = false, titleText = '' } = {}) => {
      const btn = document.createElement('div');
      btn.className = 'book-meta-btn';
      btn.setAttribute('role', 'button');
      btn.tabIndex = 0;
      btn.textContent = label;
      if (titleText) btn.title = titleText;
      if (pressed !== null) btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      if (disabled || isBusy) {
        btn.classList.add('disabled');
        btn.setAttribute('aria-disabled', 'true');
      }
      // Prevent mousedown from blurring title/description inputs and tearing down buttons before click fires
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      const activate = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled || isBusy) return;
        flushBookMetaInputs(bookEl);
        const activeEl = document.activeElement;
        if (activeEl && metaEl.contains(activeEl) && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
          activeEl.blur();
        }
        onClick();
      };
      btn.addEventListener('click', activate);
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') activate(e);
      });
      return btn;
    };

    const actionsEl = document.createElement('div');
    actionsEl.className = 'book-meta-actions';

    if (status === 'unpublished') {
      const panelOpen = openBookMetaPanels.has(bookEl);
      if (bookEl.dataset.draftCountdown === undefined && isFuture) {
        bookEl.dataset.draftCountdown = '1';
      }
      const draftCountdown = bookEl.dataset.draftCountdown === '1';

      actionsEl.appendChild(
        makeBtn(
          isFuture ? 'stage' : 'publish',
          () => {
            if (panelOpen) openBookMetaPanels.delete(bookEl);
            else openBookMetaPanels.add(bookEl);
            syncBookMetaUI(bookEl);
          },
          { pressed: panelOpen }
        )
      );
      metaEl.appendChild(actionsEl);

      const panelEl = document.createElement('div');
      panelEl.className = 'book-meta-panel';
      panelEl.hidden = !panelOpen;

      const optionsRow = document.createElement('div');
      optionsRow.className = 'book-meta-options';
      if (isFuture || (win && win.expiresMs > now)) {
        optionsRow.appendChild(
          makeBtn(
            draftCountdown ? 'stop countdown' : 'start countdown',
            () => {
              bookEl.dataset.draftCountdown = draftCountdown ? '0' : '1';
              syncBookMetaUI(bookEl);
            },
            { pressed: draftCountdown }
          )
        );
      }
      optionsRow.appendChild(
        makeBtn(
          'permanent',
          () => {
            if (isPermanent) delete bookEl.dataset.bookPermanent;
            else bookEl.dataset.bookPermanent = '1';
            syncBookMetaUI(bookEl);
          },
          {
            pressed: isPermanent,
            titleText: 'Keep linked on index after 24hrs instead of making private',
          }
        )
      );
      panelEl.appendChild(optionsRow);

      const confirmRow = document.createElement('div');
      confirmRow.className = 'book-meta-options';
      if (isFuture && win) {
        confirmRow.appendChild(
          makeBtn(
            'stage',
            () => {
              openBookMetaPanels.delete(bookEl);
              void pushBookStateToWorker(bookEl, {
                status: 'staged',
                countdown: draftCountdown,
                permanent: bookEl.dataset.bookPermanent === '1',
                releaseAt: win.releaseIso,
                expiresAt: win.expiresIso,
              });
            },
            { disabled: !canRemote, titleText: canRemote ? `Stage for ${title}` : 'Sign in to stage' }
          )
        );
      }
      confirmRow.appendChild(
        makeBtn(
          'publish now',
          () => {
            openBookMetaPanels.delete(bookEl);
            const use24h = Boolean(win && now >= win.releaseMs && now < win.expiresMs);
            void pushBookStateToWorker(bookEl, {
              status: 'published',
              countdown: use24h ? draftCountdown : false,
              permanent: use24h ? bookEl.dataset.bookPermanent === '1' : true,
              releaseAt: use24h ? win.releaseIso : null,
              expiresAt: use24h ? win.expiresIso : null,
            });
          },
          { disabled: !canRemote, titleText: canRemote ? 'Publish immediately' : 'Sign in to publish' }
        )
      );
      panelEl.appendChild(confirmRow);
      metaEl.appendChild(panelEl);
    } else if (status === 'staged') {
      actionsEl.appendChild(
        makeBtn(
          isCountingDown ? 'stop countdown' : 'start countdown',
          () => {
            const nextCd = !isCountingDown;
            const releaseAt = (win && win.releaseIso) || bookEl.dataset.timedRelease || null;
            const expiresAt = (win && win.expiresIso) || bookEl.dataset.timedExpires || null;
            void pushBookStateToWorker(bookEl, {
              status: 'staged',
              countdown: nextCd,
              permanent: isPermanent,
              releaseAt,
              expiresAt,
            });
          },
          { pressed: isCountingDown, disabled: !canRemote }
        )
      );
      actionsEl.appendChild(
        makeBtn(
          'permanent',
          () => {
            const nextPerm = !isPermanent;
            const releaseAt = (win && win.releaseIso) || bookEl.dataset.timedRelease || null;
            const expiresAt = (win && win.expiresIso) || bookEl.dataset.timedExpires || null;
            void pushBookStateToWorker(bookEl, {
              status: 'staged',
              countdown: isCountingDown,
              permanent: nextPerm,
              releaseAt,
              expiresAt,
            });
          },
          { pressed: isPermanent, disabled: !canRemote }
        )
      );
      actionsEl.appendChild(
        makeBtn(
          'publish now',
          () => {
            void pushBookStateToWorker(bookEl, {
              status: 'published',
              countdown: false,
              permanent: true,
              releaseAt: null,
              expiresAt: null,
            });
          },
          { disabled: !canRemote }
        )
      );
      actionsEl.appendChild(
        makeBtn(
          'unpublish',
          () => {
            void unpublishBookFromWorker(bookEl);
          },
          { disabled: !canRemote }
        )
      );
      metaEl.appendChild(actionsEl);
    } else if (status === 'published') {
      actionsEl.appendChild(
        makeBtn(
          'republish',
          () => {
            const keepWindow = inActive24h;
            void pushBookStateToWorker(bookEl, {
              status: 'published',
              countdown: keepWindow && isCountingDown,
              permanent: keepWindow ? isPermanent : true,
              releaseAt: keepWindow ? bookEl.dataset.timedRelease : null,
              expiresAt: keepWindow ? bookEl.dataset.timedExpires : null,
            });
          },
          { pressed: isDirtyLive, disabled: !canRemote, titleText: 'Push edits to live published book' }
        )
      );
      if (isCountingDown) {
        actionsEl.appendChild(
          makeBtn(
            'stop countdown',
            () => {
              void pushBookStateToWorker(bookEl, {
                status: 'published',
                countdown: false,
                permanent: isPermanent,
                releaseAt: inActive24h ? bookEl.dataset.timedRelease : null,
                expiresAt: inActive24h ? bookEl.dataset.timedExpires : null,
              });
            },
            { disabled: !canRemote }
          )
        );
      }
      if (inActive24h) {
        actionsEl.appendChild(
          makeBtn(
            'permanent',
            () => {
              void pushBookStateToWorker(bookEl, {
                status: 'published',
                countdown: isCountingDown,
                permanent: !isPermanent,
                releaseAt: bookEl.dataset.timedRelease || null,
                expiresAt: bookEl.dataset.timedExpires || null,
              });
            },
            { pressed: isPermanent, disabled: !canRemote }
          )
        );
      }
      actionsEl.appendChild(
        makeBtn(
          'make private',
          () => {
            void pushBookStateToWorker(bookEl, {
              status: 'private',
              countdown: false,
              permanent: false,
              releaseAt: null,
              expiresAt: null,
            });
          },
          { disabled: !canRemote }
        )
      );
      actionsEl.appendChild(
        makeBtn(
          'unpublish',
          () => {
            void unpublishBookFromWorker(bookEl);
          },
          { disabled: !canRemote }
        )
      );
      metaEl.appendChild(actionsEl);
    } else if (status === 'private') {
      actionsEl.appendChild(
        makeBtn(
          'publish now',
          () => {
            void pushBookStateToWorker(bookEl, {
              status: 'published',
              countdown: false,
              permanent: true,
              releaseAt: null,
              expiresAt: null,
            });
          },
          { disabled: !canRemote }
        )
      );
      actionsEl.appendChild(
        makeBtn(
          'unpublish',
          () => {
            void unpublishBookFromWorker(bookEl);
          },
          { disabled: !canRemote }
        )
      );
      metaEl.appendChild(actionsEl);
    }
  }

  function syncAllBookMetaUI() {
    if (isSharePreview) return;
    getBooks().forEach((b) => syncBookMetaUI(b));
  }

  let remoteStatusSyncDone = false;

  async function syncRemoteBookStatusesFromWorker() {
    if (isSharePreview || isOffline) return;
    const user = cloud ? cloud.getCurrentUser() : null;
    if (!user || !user.emailVerified) return;

    try {
      const data = await storage.fetchBookStatuses();
      const remoteBooks = (data && data.books) || {};
      const hiddenStatic = new Set(Array.isArray(data && data.hiddenStaticSlugs) ? data.hiddenStaticSlugs : []);
      let changed = false;

      for (const b of getBooks()) {
        const slug = (b.dataset.publishSlug || getBookTitle(b) || '').trim();
        if (!slug) continue;
        const info = remoteBooks[slug];
        if (info) {
          if (info.status) {
            if (getBookStatus(b) !== info.status) {
              setBookStatus(b, info.status);
              changed = true;
            }
          }
          if (info.countdown) {
            if (b.dataset.bookCountdown !== '1') {
              b.dataset.bookCountdown = '1';
              changed = true;
            }
          } else if (b.dataset.bookCountdown) {
            delete b.dataset.bookCountdown;
            changed = true;
          }
          if (info.permanent) {
            if (b.dataset.bookPermanent !== '1') {
              b.dataset.bookPermanent = '1';
              changed = true;
            }
          } else if (b.dataset.bookPermanent) {
            delete b.dataset.bookPermanent;
            changed = true;
          }
          if (info.releaseAt && info.expiresAt) {
            b.dataset.timedRelease = info.releaseAt;
            b.dataset.timedExpires = info.expiresAt;
          } else {
            delete b.dataset.timedRelease;
            delete b.dataset.timedExpires;
          }
          b.dataset.publishSlug = slug;
          if (b.dataset.publishedDirty !== '1') {
            bookLastSyncedSig.set(b, getBookContentSignature(b));
          }
        } else if (hiddenStatic.has(slug) && getBookStatus(b) === 'published') {
          setBookStatus(b, 'unpublished');
          b.dataset.explicitUnpublished = '1';
          changed = true;
        }
      }

      // Ensure 261225 is staged on the Worker if it exists locally and hasn't been explicitly unpublished
      const xmasBook = getBooks().find((b) => getBookTitle(b) === '261225');
      if (
        xmasBook &&
        !remoteBooks['261225'] &&
        xmasBook.dataset.explicitUnpublished !== '1' &&
        !isBookContentEmpty(xmasBook)
      ) {
        const win = parseYYMMDDWindow('261225');
        if (win && Date.now() < win.expiresMs) {
          const st = Date.now() >= win.releaseMs ? 'published' : 'staged';
          void pushBookStateToWorker(xmasBook, {
            status: st,
            countdown: xmasBook.dataset.bookCountdown !== '0',
            permanent: xmasBook.dataset.bookPermanent === '1',
            releaseAt: win.releaseIso,
            expiresAt: win.expiresIso,
            silent: true,
          });
        }
      }

      remoteStatusSyncDone = true;
      syncTimedBookShelves({ persist: false });
      snapshotBookSyncedSignatures();
      syncAllBookMetaUI();
      if (changed) {
        replaceCurrentSnapshot({ immediateSave: true, syncCloud: true });
      }
    } catch (err) {
      console.warn('Unable to sync remote book statuses:', err);
    }
  }

  let publishBusy = false;
  let publishTargetBook = null;

  function setPublishButtonsDisabled(disabled) {
    publishBtn.disabled = disabled;
    publishSubmitBtn.disabled = disabled;
    publishTimedBtn.disabled = disabled;
    publishPrivateBtn.disabled = disabled;
  }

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
    setPublishButtonsDisabled(true);
    publishBtn.textContent = '...';

    try {
      bookEl.dataset.publishSlug = rawSlug;
      await storage.uploadLocalImagesInRoot(bookEl);
      syncStorageFromBooks();
      replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });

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

      delete bookEl.dataset.timedRelease;
      delete bookEl.dataset.timedExpires;
      bookEl.classList.remove('private');
      bookEl.classList.add('published');
      syncBookButtons();
      replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });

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
      setPublishButtonsDisabled(false);
      publishBusy = false;
    }
  }

  async function handleTimedPublishBook(bookEl, inputSlug, { privateOnly = false } = {}) {
    if (
      publishBusy ||
      !bookEl ||
      !bookEl.isConnected ||
      !bookEl.classList.contains('book') ||
      getRealSignatures(bookEl).length === 0
    ) {
      return;
    }

    const fallbackSlug = privateOnly ? '' : CHRISTMAS_DEFAULT_SLUG;
    const rawSlug = ((inputSlug || '').trim() || fallbackSlug)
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
    setPublishButtonsDisabled(true);
    publishBtn.textContent = '...';

    try {
      flushBookMetaInputs(bookEl);
      bookEl.dataset.publishSlug = rawSlug;
      await storage.uploadLocalImagesInRoot(bookEl);
      syncStorageFromBooks();
      replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });

      const flatBook = buildFlattenedBookElement(bookEl, {
        includeSignatureMarkers: true,
        forPublish: true,
      });
      if (!flatBook) return;

      const result = await storage.publishTimedBook({
        slug: rawSlug,
        title: rawSlug,
        bookHtml: flatBook.outerHTML,
        classesCss: userClassesStyle.textContent || '',
        colorScheme: colorSchemeMeta.content,
        privateOnly,
        releaseAt: privateOnly ? null : CHRISTMAS_RELEASE_ISO,
        expiresAt: privateOnly ? null : CHRISTMAS_EXPIRE_ISO,
      });

      let flashText = 'private';
      if (privateOnly) {
        delete bookEl.dataset.timedRelease;
        delete bookEl.dataset.timedExpires;
        bookEl.classList.remove('published');
        bookEl.classList.add('private');
        flashText = 'private';
      } else {
        bookEl.dataset.timedRelease = CHRISTMAS_RELEASE_ISO;
        bookEl.dataset.timedExpires = CHRISTMAS_EXPIRE_ISO;
        const now = Date.now();
        const releaseMs = Date.parse(CHRISTMAS_RELEASE_ISO);
        const expireMs = Date.parse(CHRISTMAS_EXPIRE_ISO);
        if (now >= expireMs) {
          bookEl.classList.remove('published');
          bookEl.classList.add('private');
          flashText = 'private';
        } else if (now >= releaseMs) {
          bookEl.classList.remove('private');
          bookEl.classList.add('published');
          flashText = 'published';
        } else {
          bookEl.classList.remove('published', 'private');
          flashText = 'scheduled';
        }
      }

      syncTimedBookShelves({ persist: false });
      syncBookButtons();
      syncViewModeButtons();
      replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });

      const isIndexTimed = !privateOnly && rawSlug.toLowerCase() === CHRISTMAS_DEFAULT_SLUG;
      const publishedUrl = isIndexTimed
        ? 'https://altcomics.org/'
        : (result && result.url) || `https://altcomics.org/${rawSlug}.html`;
      publishBtn.title = publishedUrl;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(publishedUrl);
        }
      } catch (_) {}

      flashPublishLabel(flashText, 2500);
    } catch (err) {
      console.error('Timed/private publish failed:', err);
      publishBtn.title = err instanceof Error ? err.message : 'Publish failed';
      flashPublishLabel('error', 2500);
    } finally {
      setPublishButtonsDisabled(false);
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

  publishTimedBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (publishTimedBtn.disabled) return;
    const targetBook =
      publishTargetBook && publishTargetBook.isConnected
        ? publishTargetBook
        : getSelectedBookForPublish();
    handleTimedPublishBook(targetBook, publishSlugInput.value, { privateOnly: false });
  });

  publishPrivateBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (publishPrivateBtn.disabled) return;
    const targetBook =
      publishTargetBook && publishTargetBook.isConnected
        ? publishTargetBook
        : getSelectedBookForPublish();
    handleTimedPublishBook(targetBook, publishSlugInput.value, { privateOnly: true });
  });

  publishSlugInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePublishPrompt();
    }
  });

  menuToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (topLevel.classList.contains('menu-open')) {
      if (wasJustHoverOpened(topLevel)) return;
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
    const byClass = new Map();
    const ruleRe = /([^{}]+)\{([^}]*)\}/g;
    let match;
    while ((match = ruleRe.exec(classesCss))) {
      const selRaw = (match[1] || '').trim();
      const body = (match[2] || '').trim();
      if (!selRaw || !body) continue;
      const clsMatch = selRaw.match(/\.(ucls_[a-zA-Z0-9_-]+|page-number)\b/);
      if (!clsMatch) continue;
      const cls = clsMatch[1];
      const clsToken = '.' + cls;
      const notToken = ':not(.' + getNotClassName(cls) + ')';
      const selectors = splitCssSelectors(selRaw);
      const isPlainClass = selectors.length === 1 && selectors[0] === clsToken;
      if (!byClass.has(cls)) byClass.set(cls, []);
      if (selectors.every((s) => /:nth-child\(/i.test(s))) {
        continue;
      }
      if (isPlainClass) {
        byClass.get(cls).push(body);
      } else {
        const subSels = [];
        const seen = new Set();
        const clsRe = new RegExp(`\\.${cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
        const unwrapSelectorSeg = (seg) => {
          let s = String(seg || '').trim();
          let prev = '';
          while (s !== prev) {
            prev = s;
            s = s.replace(/:where\(([^()]*)\)/g, '$1').trim();
          }
          return s
            .replace(notToken, '')
            .replace(clsRe, '')
            .replace(/\.page:not\(\.ghost\)/g, 'page')
            .replace(/\.signature:not\(\.newsignature\):not\(\.ungrouped\)/g, 'group')
            .replace(/\.book/g, 'book')
            .trim();
        };
        for (const s of selectors) {
          let sub = '';
          if (s.includes('>')) {
            const lastSeg = s.split('>').pop().trim();
            sub = unwrapSelectorSeg(lastSeg);
          } else if (s.startsWith(clsToken + ' ')) {
            sub = s.slice(clsToken.length + 1).trim();
          } else if (s.includes(clsToken)) {
            sub = unwrapSelectorSeg(s);
          }
          if (sub && !seen.has(sub)) {
            seen.add(sub);
            subSels.push(sub);
          }
        }
        const isLevel3Only =
          subSels.length > 0 &&
          subSels.every((s) => /^(?::is\(img,\s*p\)|img|p|child|\*)$/i.test(s));
        if (subSels.length > 0 && !isLevel3Only) {
          byClass.get(cls).push(`${subSels.join(', ')} {\n${body}\n}`);
        } else {
          byClass.get(cls).push(body);
        }
      }
    }
    for (const [cls, chunks] of byClass.entries()) {
      const mergedBody = chunks.join('\n').trim();
      if (cls && mergedBody) ensureClassPillExists(cls, mergedBody);
    }
  }

  function buildPublishedBookElementFromHtml(slug, bookHtml) {
    if (!slug || typeof bookHtml !== 'string' || !bookHtml.trim()) return null;
    const wrapper = document.createElement('div');
    wrapper.appendChild(parseHtmlForLiveDom(bookHtml));
    const rawBook = wrapper.querySelector('.book');
    if (!rawBook) return null;

    stripTransientClasses(rawBook);
    migrateLegacyInputDivs(rawBook);
    migrateLegacySpreadImages(rawBook);
    migrateLegacySpreadsToPages(rawBook);
    migrateLegacyPageNumbers(rawBook);

    const bookCustomClasses = getCustomClasses(rawBook, BOOK_SYSTEM_CLASSES);
    const pubBook = document.createElement('div');
    pubBook.className = ['book', 'published', ...bookCustomClasses].join(' ');
    pubBook.dataset.publishSlug = slug;
    pubBook.dataset.bookTitle = slug;
    const rawDescNode = rawBook.querySelector(':scope > .book-description');
    const rawDesc = normalizeBookDescription(
      rawBook.dataset.bookDescription || (rawDescNode ? rawDescNode.textContent : '') || ''
    );
    if (rawDesc) {
      pubBook.dataset.bookDescription = rawDesc;
    }
    pubBook.dataset.bookPermanent = '1';
    setBookStatus(pubBook, 'published');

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
      const existingSlugs = new Set();
      for (const b of getBooks()) {
        const s = (b.dataset.publishSlug || '').trim();
        const t = (b.dataset.bookTitle || '').trim();
        if (s) existingSlugs.add(s);
        if (t) existingSlugs.add(t);
      }

      const newlyImportedBooks = [];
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
        newlyImportedBooks.push(pubBook);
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
        migrateLegacyClassesAndPageNumbers(newlyImportedBooks);
        syncUserClassStyles();
        syncStorageFromBooks();
        syncBookButtons();
        setCurrentSignature();
        snapshotBookSyncedSignatures();
        syncAllBookMetaUI();
        replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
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
    if (document.body.classList.contains('private-open')) return 'private';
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
      if (curPage) {
        scrollSpreadPagesIntoViewInstant(isPageMode() ? [curPage] : getSpreadPagesForPage(curPage));
      } else {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  function switchLocation(targetLoc) {
    const curLoc = getCurrentLocation();
    const inModalOverlay =
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open');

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

    if (curLoc === 'storage' && !inModalOverlay) {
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
    closePublishPrompt();
    closeTopMenu();
    closeNewDrawer();
    closeClassesDrawer(targetLoc === 'storage' || targetLoc === 'trash');
    closeStorageClassFilter();
    if (isSigMode()) discardPendingNewSignatures();

    unloadAllTrays(targetLoc);

    document.body.classList.remove(
      'published-open',
      'private-open',
      'trash-open',
      'storage-open',
      'backups-open',
      'shares-open'
    );
    if (targetLoc === 'storage') document.body.classList.add('storage-open');
    else if (targetLoc === 'trash') document.body.classList.add('trash-open');

    syncTimedBookShelves({ persist: true });
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);

    if (targetLoc === 'storage' || targetLoc === 'trash') {
      if (targetLoc === 'storage') {
        syncStorageShelfFilter();
        restoreStorageViewMemory();
      }
      hydrateActiveTray(targetLoc);
      if (targetLoc === 'storage') {
        const user = cloud ? cloud.getCurrentUser() : null;
        if (user && user.emailVerified && r2ImportedUid !== user.uid) {
          void importR2ImagesIntoStorage({ silent: true });
        }
      }
      return;
    }

    setViewMode(determineInitialViewMode(), { skipSaveMemory: curLoc === 'storage' || curLoc === 'trash' });
    syncClassSelectionUI();
  }

  function canPasteAt(position = 'after') {
    const inBlockedOverlay =
      document.body.classList.contains('trash-open') ||
      document.body.classList.contains('backups-open') ||
      document.body.classList.contains('shares-open');
    if (inBlockedOverlay) return false;
    const hasInternalClip = Boolean(currentClipboardId && clipboardPool[currentClipboardId]);
    if (!hasInternalClip && !isCoarseOrMobileViewport()) return false;
    return Boolean(resolvePasteAnchor(position)?.anchorEl);
  }

  const COMMANDS = {
    undo: {
      canRun: () => historyIndex > 0,
      run() {
        setWritable(null);
        restoreHistory(historyIndex - 1);
        return true;
      },
    },
    redo: {
      canRun: () => historyIndex < history.length - 1,
      run() {
        setWritable(null);
        restoreHistory(historyIndex + 1);
        return true;
      },
    },
    copy: {
      canRun: () => !isSharePreview && getEffectiveActionTargets().targets.length > 0,
      run({ clipboardData = null } = {}) {
        setWritable(null);
        const clip = buildClipboardDataForSelection(false);
        if (!clip) return false;
        const clipId = setClipboard(clip);
        if (clipboardData) lastSystemClipId = clipId;
        if (history[historyIndex]) history[historyIndex].clipboardId = clipId;
        scheduleSaveToDB();
        if (clipboardData && clipId) writeClipToDataTransfer(clipboardData, clipId, clip);
        return true;
      },
    },
    cut: {
      canRun: () => !isSharePreview && canDeleteSelectedElement(),
      run({ clipboardData = null, markCut = true } = {}) {
        setWritable(null);
        if (!canDeleteSelectedElement()) return false;
        const clip = buildClipboardDataForSelection(markCut);
        if (clipboardData && !clip) return false;
        let clipId = null;
        let result = null;
        recordChange(
          () => {
            if (clip) {
              clipId = setClipboard(clip);
              if (clipboardData) lastSystemClipId = clipId;
            }
            result = removeSelectedElementInPlace();
          },
          () => applyPostDeleteBookSelection(result)
        );
        if (clipboardData && clipId && clip) writeClipToDataTransfer(clipboardData, clipId, clip);
        return true;
      },
    },
    paste: {
      canRun: ({ position = 'after' } = {}) => !isSharePreview && canPasteAt(position),
      run({ position = 'after' } = {}) {
        return pasteFromToolbar(position);
      },
    },
    delete: {
      canRun: () => !isSharePreview && canDeleteSelectedElement(),
      run() {
        setWritable(null);
        deleteSelectedElement();
        return true;
      },
    },
    selectToggle: {
      canRun: () => !isSharePreview && !isTextInsertionMode(),
      run() {
        return toggleSelectCurrentItem();
      },
    },
    selectAll: {
      canRun: () => !isSharePreview && !isTextInsertionMode(),
      run() {
        const ok = selectAllAtFocusLevel();
        if (ok && selectedEls.length > 0) selectionLockedForMulti = true;
        return ok;
      },
    },
    group: {
      canRun: () => canGroupSelection(),
      run() {
        groupSelection();
        return true;
      },
    },
    ungroup: {
      canRun: () => canUngroupSelection(),
      run() {
        ungroupSelection();
        return true;
      },
    },
    newItem: {
      canRun: () => !isSharePreview,
      run({ kind = 'auto', position = 'after' } = {}) {
        closeNewDrawer();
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
      canRun: () => !isSharePreview && canAddImageInCurrentView(),
      run() {
        closeNewDrawer();
        if (!canAddImageInCurrentView()) return false;
        pendingImageInsert = resolveAddInsertTarget();
        imageFileInput.value = '';
        imageFileInput.click();
        return true;
      },
    },
    cycleView: {
      canRun: () => !isSharePreview,
      run() {
        cycleViewMode();
        return true;
      },
    },
    toggleStorage: {
      canRun: () => !isSharePreview && !isClassMode(),
      run() {
        return toggleStorageView();
      },
    },
    toggleSpread: {
      canRun: () => !isSharePreview && !isOverlayOpen() && !spreadBtn.disabled,
      run({ activateClassMode = isClassMode() } = {}) {
        setWritable(null);
        if (selectedEls.some((el) => classesContainer.contains(el))) {
          clearSelectionKeepCursor();
        }
        if (activateClassMode) {
          setActiveClassMode(SPREAD_CLASS_MODE);
        }
        convertSelectedPagesToSpreads();
        syncSpreadToggleUI();
        syncClassSelectionUI();
        syncSelectionActionsUI();
        return true;
      },
    },
    toggleClassMode: {
      canRun: () => !isSharePreview && !isOverlayOpen(),
      run({ fromButton = false } = {}) {
        setWritable(null);
        if (selectedEls.some((el) => classesContainer.contains(el))) {
          clearSelectionKeepCursor();
        }
        if (isClassMode()) {
          if (
            fromButton &&
            !isCoarseOrMobileViewport() &&
            getActiveClassName() !== ALL_CLASSES_MODE
          ) {
            setActiveClassMode(ALL_CLASSES_MODE);
            clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
            syncSelectionActionsUI();
            return true;
          }
          closeClassesDrawer(true);
          syncSelectionActionsUI();
          return true;
        }
        setActiveClassMode(ALL_CLASSES_MODE);
        clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
        syncSelectionActionsUI();
        return true;
      },
    },
    cycleClassMode: {
      canRun: () => !isSharePreview && !isOverlayOpen() && isClassMode(),
      run({ delta = 1 } = {}) {
        setWritable(null);
        if (selectedEls.some((el) => classesContainer.contains(el))) {
          clearSelectionKeepCursor();
        }
        const active = cycleClassMode(delta);
        if (active) {
          clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
          syncSelectionActionsUI();
          return true;
        }
        return false;
      },
    },
    toggleActiveClass: {
      canRun: () => !isSharePreview && !isOverlayOpen() && isClassMode() && canToggleActiveClass(),
      run() {
        const wasNewMode = getActiveClassName() === NEW_CLASS_MODE;
        const applied = toggleActiveClassOnElements();
        if (applied && !wasNewMode && selectedEls.some((el) => booksContainer.contains(el))) {
          clearSelectionKeepCursor({ preserveToggleCycle: true });
        }
        syncSelectionActionsUI();
        return applied;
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
        const prevActive = getActiveClassName();
        setActiveClassMode(pageNumCls);
        toggleActiveClassOnElements(targets);
        setActiveClassMode(prevActive);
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
  bindActionButton(newBookBtn, (e) =>
    runCommand('newItem', { kind: 'book', position: isEffectiveShift(e) ? 'before' : 'after' })
  );
  bindActionButton(newGroupBtn, (e) =>
    runCommand('newItem', { kind: 'group', position: isEffectiveShift(e) ? 'before' : 'after' })
  );
  bindActionButton(newSpreadBtn, (e) =>
    runCommand('newItem', { kind: 'spread', position: isEffectiveShift(e) ? 'before' : 'after' })
  );
  bindActionButton(newPageBtn, (e) =>
    runCommand('newItem', { kind: 'page', position: isEffectiveShift(e) ? 'before' : 'after' })
  );
  bindActionButton(newUploadBtn, () => runCommand('upload'));
  if (mobileUploadBtn) {
    bindActionButton(mobileUploadBtn, () => runCommand('upload'));
  }

  function preventModifierBlur(e) {
    e.preventDefault();
    e.stopPropagation();
  }
  ctrlBtn.addEventListener('mousedown', preventModifierBlur);
  ctrlBtn.addEventListener('pointerdown', preventModifierBlur);
  shiftBtn.addEventListener('mousedown', preventModifierBlur);
  shiftBtn.addEventListener('pointerdown', preventModifierBlur);
  selectAllBtn.addEventListener('mousedown', preventModifierBlur);
  selectAllBtn.addEventListener('pointerdown', preventModifierBlur);

  selectAllBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (selectAllBtn.disabled) return;
    if (runCommand('selectAll')) {
      flashComboButton(selectAllBtn);
    }
  });

  shiftBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (shiftBtn.disabled) return;
    if (stickyShift) {
      clearShiftToggle();
      return;
    }
    stickyShift = true;
    if (!isTextInsertionMode()) {
      const anchorEls = getCurrentShiftAnchorElements();
      const anchorSet = new Set(anchorEls);
      shiftScrollBaseSelection = getSelectedElementsInDomOrder().filter((el) => !anchorSet.has(el));
      shiftScrollAnchorEl = anchorEls[0] || null;
      if (anchorEls.length > 0) {
        const domain = getSelectionDomain(anchorEls[0]);
        const compatBase =
          domain && domain.chain.length > 0
            ? shiftScrollBaseSelection.filter((el) => domain.chain.includes(el))
            : [];
        const merged =
          domain && domain.chain.length > 0
            ? domain.chain.filter((el) => anchorSet.has(el) || compatBase.includes(el))
            : anchorEls;
        applySelectedState(merged, anchorEls[0], anchorEls[anchorEls.length - 1], 'after', null);
      }
    }
    syncModifierButtonsUI();
  });

  ctrlBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (ctrlBtn.disabled) return;
    if (isTextInsertionMode()) {
      stickyCtrl = !stickyCtrl;
      syncModifierButtonsUI();
      return;
    }
    stickyCtrl = false;
    toggleSelectCurrentItem();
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
      lastBookShelf = getBookShelfKey(ownerBook);
      applyShelfBodyClasses(lastBookShelf);
    }

    if (srcEl.classList.contains('book')) {
      setViewMode('book', { targetBook: srcEl });
      setCurrentBook(srcEl);
      setSelected(srcEl);
      scrollBookCenteredHorizontalInstant(srcEl);
    } else if (srcEl.classList.contains('signature')) {
      setViewMode('layout', { targetBook: ownerBook, targetSig: srcEl });
      setCurrentGroupItem(srcEl);
      setSelected(srcEl);
      scrollElementCenteredVerticalInstant(srcEl);
    } else if (srcEl.classList.contains('page')) {
      if (isUngroupedPage(srcEl)) {
        setViewMode('layout', { targetBook: ownerBook, targetPage: srcEl });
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
      syncStorageShelfFilter(lastBookShelf);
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
      .map((el) => shortenClassCss(getUserClassFullCss(el)) || el.dataset.className)
      .join(', ');

    if (!isOverlayOpen()) {
      captureStorageReturnState();
    }
    closePublishPrompt();
    closeTopMenu();
    closeNewDrawer();
    closeClassesDrawer(true);
    if (isGroupMode()) discardPendingNewSignatures();

    storageClassFilter = { classNames, label };
    unloadTrayImages(storageContainer);
    unloadTrayImages(trashContainer);
    document.body.classList.remove('published-open', 'private-open', 'trash-open', 'backups-open', 'shares-open');
    document.body.classList.add('storage-open', 'storage-class-filter');
    syncViewModeButtons();
    setWritable(null);
    setSelected(null);
    renderStorageClassView();
    requestAnimationFrame(() => hydrateVisibleTrayImages(storageClassView));
  }

  seeAllClassBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    let classEls = selectedEls.filter(
      (el) => el.classList.contains('userclass') && classesContainer.contains(el) && el.dataset.className
    );
    if (classEls.length === 0 && isClassMode()) {
      const activeEl = getActiveClassEl();
      if (activeEl) classEls = [activeEl];
    }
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
          createdGroup.dataset.shelf = getStorageScopeShelf();
          if (storageKevinActive || ordered.some((el) => isExternalGalleryStorageItem(el))) {
            createdGroup.dataset.extSource = 'kevin';
          }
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
              const groupShelf = (el.dataset && el.dataset.shelf) || getStorageScopeShelf();
              const imgs = Array.from(el.querySelectorAll('img'));
              for (const img of imgs) {
                if (!img.dataset.shelf) img.dataset.shelf = groupShelf;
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

  bindActionButton(groupBtn, () => runCommand('group'));
  bindActionButton(ungroupBtn, () => runCommand('ungroup'));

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

  function triggerComboHighlight(btn, { ctrl = false, shift = false } = {}) {
    flashComboButton(btn);
    if (ctrl) flashComboButton(ctrlBtn);
    if (shift) flashComboButton(shiftBtn);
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
  let suppressNextPasteBtnClickUntil = 0;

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
    if (Date.now() < suppressNextPasteBtnClickUntil) return false;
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
            forceCopy: true,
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
      forceCopy: true,
      preserveEmptySelection: !resolved.hasExplicitSelection,
      hasExplicitSelection: resolved.hasExplicitSelection,
      position: effectivePos,
    });
    if (didPaste && resolved.forceBefore) {
      setBeforeFirst(false);
    }
    return didPaste;
  }

  function attachLongHoldMobilePaste(el, getOpts) {
    if (!el) return;
    let holdTimer = 0;
    let startX = 0;
    let startY = 0;
    let triggered = false;

    const cancel = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = 0;
      }
    };

    el.addEventListener(
      'touchstart',
      (e) => {
        if (!isCoarseOrMobileViewport() || isSharePreview) return;
        if (!e.touches || e.touches.length !== 1) {
          cancel();
          return;
        }
        const t = e.touches[0];
        if (
          t.target &&
          t.target.closest &&
          t.target.closest('input, textarea, [contenteditable="true"], .userclass, .book-meta, .mobile-paste-catcher')
        ) {
          return;
        }
        startX = t.clientX;
        startY = t.clientY;
        triggered = false;
        cancel();
        holdTimer = setTimeout(() => {
          holdTimer = 0;
          if (isTextInsertionMode()) return;
          const opts = typeof getOpts === 'function' ? getOpts(startX, startY) : { position: 'after' };
          if (!opts) return;
          triggered = openMobilePasteCatcher({ x: startX, y: startY - 44, ...opts });
          if (triggered && (el === pasteBtn || el === pasteBeforeBtn)) {
            suppressNextPasteBtnClickUntil = Date.now() + 650;
          }
        }, 420);
      },
      { passive: true }
    );

    el.addEventListener(
      'touchmove',
      (e) => {
        if (!holdTimer) return;
        if (!e.touches || e.touches.length !== 1) {
          cancel();
          return;
        }
        const t = e.touches[0];
        if (Math.hypot(t.clientX - startX, t.clientY - startY) > 10) {
          cancel();
        }
      },
      { passive: true }
    );

    el.addEventListener('touchend', cancel, { passive: true });
    el.addEventListener('touchcancel', cancel, { passive: true });
  }

  attachLongHoldMobilePaste(pasteBtn, () => ({ position: 'after' }));
  attachLongHoldMobilePaste(pasteBeforeBtn, () => ({ position: 'before' }));
  attachLongHoldMobilePaste(booksContainer, () =>
    !isOverlayOpen() ? { position: 'after' } : null
  );
  attachLongHoldMobilePaste(storageContainer, () =>
    document.body.classList.contains('storage-open') ? { position: 'after' } : null
  );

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
          if (finishEditingClass(activeClass)) {
            syncBookButtons();
            scheduleSaveToDB();
          }
          if (fromButton && stickyCtrl) {
            stickyCtrl = false;
            syncModifierButtonsUI();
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
        if (fromButton && stickyCtrl) {
          stickyCtrl = false;
          syncModifierButtonsUI();
        }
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
      if (isBookMode() && !shift) {
        if (getActivePendingNewBook()) {
          commitPendingNewBook({ enterLayout: true });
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
            if (isGroupedSignature(target)) targetSig = target;
            else if (target.classList.contains('page') && !target.classList.contains('ghost')) {
              targetPage = target;
              targetSig = target.closest('.signature:not(.newsignature)');
            }
          }
        }
        targetBook = targetBook || getCurrentBook();
        if (targetBook && targetBook.classList.contains('pending-new-book')) {
          commitPendingNewBook({ enterLayout: true });
          return true;
        }
        if (targetBook && !targetSig && !targetPage) {
          const sub =
            getExplicitBookSubunit(targetBook) ||
            (modeMemory.layout.bookEl === targetBook &&
            modeMemory.layout.itemEl &&
            targetBook.contains(modeMemory.layout.itemEl)
              ? modeMemory.layout.itemEl
              : targetBook._lastLayoutItem && targetBook.contains(targetBook._lastLayoutItem)
                ? targetBook._lastLayoutItem
                : null);
          if (sub) {
            if (isGroupedSignature(sub)) targetSig = sub;
            else if (sub.classList.contains('page')) {
              targetPage = sub;
              targetSig = sub.closest('.signature:not(.newsignature)');
            }
          }
        }
        if (targetBook) {
          setViewMode('layout', { targetBook, targetSig, targetPage });
          return true;
        }
      }

      if (isGroupMode() && !shift) {
        const curBook = getCurrentBook();
        if (curBook) {
          const selectedGroupItem =
            target &&
            (isGroupedSignature(target) ||
              (target.classList.contains('page') && !target.classList.contains('ghost'))) &&
            curBook.contains(target)
              ? target
              : null;
          const curSpread = getExplicitCurrentGroupSpread(curBook);
          const curExplicitPage = curBook.querySelector('.page.currentpage:not(.ghost)');
          const focusItem =
            selectedGroupItem ||
            (curSpread.length > 0 ? curSpread[0] : null) ||
            curExplicitPage ||
            getCurrentGroupItem(curBook);
          const targetPage =
            focusItem &&
            focusItem.classList.contains('page') &&
            !focusItem.classList.contains('ghost')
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
          let resolvedTargetPage = targetPage;
          if (targetSig && targetSig.classList.contains('pending-new-sig')) {
            const committed = commitPendingNewSignatures(false, 1);
            if (committed) {
              resolvedTargetPage = getRealPages(committed)[0] || null;
            }
          }
          setViewMode('spread', { targetBook: curBook, targetSig, targetPage: resolvedTargetPage });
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
  bindActionButton(kevinBtn, () => {
    if (!document.body.classList.contains('storage-open')) return;
    setStorageKevinActive(!storageKevinActive);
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
    if (isSigMode()) discardPendingNewSignatures();
    document.body.classList.remove('published-open', 'private-open', 'trash-open', 'storage-open', 'shares-open');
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
    migrateLegacyInputDivs(rawBook);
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
          const cached = storage.getCachedR2UrlForTier(normalizedR2, storage.imageTier);
          if (cached) {
            img.dataset.imgTier = storage.imageTier;
            img.setAttribute('src', cached);
          } else {
            img.removeAttribute('src');
          }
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
            applyActiveShelfClass(newBook);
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
            applyActiveShelfClass(targetBook);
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
          setViewMode('layout', { targetBook: ownerBook || targetBook, targetSig: importedSigs[0] });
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
    if (isSigMode()) discardPendingNewSignatures();
    document.body.classList.remove('published-open', 'private-open', 'trash-open', 'storage-open', 'backups-open');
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

  newToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    if (newDrawer.classList.contains('open')) {
      if (wasJustHoverOpened(newDrawer)) return;
      closeNewDrawer();
    } else {
      openNewDrawer(true);
    }
  });

  newDrawer.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !newDrawer.contains(e.relatedTarget)) {
      closeNewDrawer();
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
      const selBook = ordered.find((el) => el.classList.contains('book')) || getCurrentBook();
      return { insertTarget: selBook || null, pos: 'after', beforeNode: null };
    }

    if (isGroupMode()) {
      const selItem =
        ordered.find(
          (el) =>
            isGroupedSignature(el) ||
            (el.classList.contains('page') && !el.classList.contains('ghost'))
        ) || getCurrentGroupItem();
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

  let pendingImageInsert = null;

  function canAddImageInCurrentView() {
    return (
      !document.body.classList.contains('backups-open') &&
      !document.body.classList.contains('shares-open')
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

  bindActionButton(classesBtn, () => runCommand('toggleClassMode', { fromButton: true }));
  spreadBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isSharePreview || isOverlayOpen()) return;
    const wasInClassMode = isClassMode();
    if (spreadBtn.disabled) {
      if (wasInClassMode) {
        setWritable(null);
        setActiveClassMode(SPREAD_CLASS_MODE);
        clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
        syncSelectionActionsUI();
      }
      return;
    }
    runCommand('toggleSpread', { activateClassMode: wasInClassMode });
  });
  bindActionButton(pageNumbersBtn, () => runCommand('togglePageNumbers'));
  let classEditCommittedAt = 0;

  const preventClassToggleBlur = (e) => {
    if (getActiveEditableClass()) {
      e.preventDefault();
    }
  };
  classToggleBtn.addEventListener('pointerdown', preventClassToggleBlur);
  classToggleBtn.addEventListener('mousedown', preventClassToggleBlur);
  bindActionButton(classToggleBtn, () => {
    const activeClass = getActiveEditableClass();
    if (activeClass) {
      finishEditingClass(activeClass, { applyToCurrentIfNoSelection: true });
      classEditCommittedAt = Date.now();
      clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
      syncBookButtons();
      scheduleSaveToDB();
      syncSelectionActionsUI();
      syncBottomDockHeight();
      return;
    }
    if (Date.now() - classEditCommittedAt < 350) return;
    if (isClassMode()) {
      runCommand('toggleActiveClass');
    }
  });

  let importR2Busy = false;
  let r2ImportedUid = null;
  let r2ImportGeneration = 0;
  const recentlyDeletedR2Keys = new Set();
  let emptyTrashFeedbackTimer = null;

  function scrubDeletedImagesFromTrashHistory(removedImgs) {
    if (!Array.isArray(removedImgs) || removedImgs.length === 0) return;
    const removedKeys = new Set();
    const removedUrls = new Set();
    const removedIds = new Set();
    const removedExtKeys = new Set();
    for (const img of removedImgs) {
      const key = resolveImgR2Key(img);
      if (key) removedKeys.add(key);
      if (img.dataset && img.dataset.r2Url) removedUrls.add(img.dataset.r2Url);
      if (img.dataset && img.dataset.imgId) removedIds.add(img.dataset.imgId);
      const extKey = resolveImgExtKey(img);
      if (extKey) removedExtKeys.add(extKey);
    }
    if (
      removedKeys.size === 0 &&
      removedUrls.size === 0 &&
      removedIds.size === 0 &&
      removedExtKeys.size === 0
    ) {
      return;
    }

    for (const snap of history) {
      if (!snap || typeof snap.trashHTML !== 'string' || !snap.trashHTML) continue;
      const temp = inertDoc.createElement('div');
      temp.innerHTML = snap.trashHTML;
      let changed = false;
      temp.querySelectorAll('img').forEach((el) => {
        const k = resolveImgR2Key(el);
        const ek = resolveImgExtKey(el);
        if (
          (k && removedKeys.has(k)) ||
          (el.dataset.r2Url && removedUrls.has(el.dataset.r2Url)) ||
          (el.dataset.imgId && removedIds.has(el.dataset.imgId)) ||
          (ek && removedExtKeys.has(ek))
        ) {
          el.remove();
          changed = true;
        }
      });
      if (changed) {
        snap.trashHTML = temp.innerHTML;
      }
    }
  }

  async function permanentlyDeleteTrashedImages(rawTargetImgs, { updateCursor = false } = {}) {
    if (emptyTrashBusy) return false;
    const targetImgs = (Array.isArray(rawTargetImgs) ? rawTargetImgs : []).filter(
      (img) => img && img.tagName === 'IMG' && trashContainer.contains(img)
    );
    if (targetImgs.length === 0) return false;

    if (emptyTrashFeedbackTimer) {
      clearTimeout(emptyTrashFeedbackTimer);
      emptyTrashFeedbackTimer = null;
    }

    emptyTrashBusy = true;
    emptyTrashBtn.disabled = true;
    emptyTrashBtn.textContent = '...';
    r2ImportGeneration++;

    let failedCount = 0;

    try {
      const activeR2Keys = new Set();
      booksContainer.querySelectorAll('img').forEach((img) => {
        const k = resolveImgR2Key(img);
        if (k) activeR2Keys.add(k);
      });
      storageContainer.querySelectorAll('img').forEach((img) => {
        const k = resolveImgR2Key(img);
        if (k) activeR2Keys.add(k);
      });

      const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
      const currentUid = user && user.emailVerified ? user.uid : '';
      const canReachR2 = Boolean(currentUid) && !isOffline && (typeof navigator === 'undefined' || navigator.onLine !== false);

      const keysToDelete = [];
      const keysToDeleteSet = new Set();
      const failedKeys = new Set();

      for (const img of targetImgs) {
        const key = resolveImgR2Key(img);
        if (!key || activeR2Keys.has(key)) continue;
        if (!canReachR2) {
          failedKeys.add(key);
          continue;
        }
        // Only delete objects owned by the signed-in user; shared images from another uid cannot be deleted from their bucket prefix
        if (!key.startsWith(`${currentUid}/`)) continue;
        if (!keysToDeleteSet.has(key)) {
          keysToDeleteSet.add(key);
          keysToDelete.push(key);
        }
      }

      const deletedKeys = new Set();
      if (keysToDelete.length > 0) {
        let nextIdx = 0;
        const concurrency = Math.min(6, keysToDelete.length);
        const worker = async () => {
          while (nextIdx < keysToDelete.length) {
            const key = keysToDelete[nextIdx++];
            const ok = await storage.deleteFromR2(key);
            if (ok) {
              deletedKeys.add(key);
              recentlyDeletedR2Keys.add(key);
            } else {
              failedKeys.add(key);
            }
          }
        };
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
      }

      r2ImportGeneration++;
      failedCount = failedKeys.size;

      const removableImgs = targetImgs.filter((img) => {
        const key = resolveImgR2Key(img);
        if (!key || activeR2Keys.has(key)) return true;
        if (failedKeys.has(key)) return false;
        if (currentUid && !key.startsWith(`${currentUid}/`)) return true;
        return deletedKeys.has(key);
      });

      if (removableImgs.length > 0) {
        const removableSet = new Set(removableImgs);
        const allBefore = Array.from(trashContainer.querySelectorAll(':scope > img'));
        const firstIdx = Math.min(
          ...removableImgs.map((t) => allBefore.indexOf(t)).filter((i) => i >= 0)
        );
        const remaining = allBefore.filter((img) => !removableSet.has(img));

        recordChange(() => {
          if (updateCursor) {
            clearSelectionKeepCursor();
          } else if (selectedEls.some((el) => removableSet.has(el) || trashContainer.contains(el))) {
            setSelected(null);
          }
          removableImgs.forEach((img) => img.remove());
          if (updateCursor) {
            const nextImg = remaining[Math.min(firstIdx, remaining.length - 1)] || null;
            if (nextImg && trashContainer.contains(nextImg)) {
              setOverlayCursor(nextImg);
            }
          }
        });

        scrubDeletedImagesFromTrashHistory(removableImgs);
        if (saveTimer) {
          clearTimeout(saveTimer);
          saveTimer = null;
        }
        await saveToDB().catch(() => {});
        const flushPromise = flushCloudSync();
        if (flushPromise && typeof flushPromise.then === 'function') {
          await flushPromise.catch(() => {});
        }
        void storage.gcOrphanedImages(document.body, history, clipboardPool, saveToDB);
        refreshR2Usage();
      }

      if (failedCount > 0) {
        console.warn(
          `Empty trash kept ${failedCount} image(s) in trash because R2 deletion did not complete.`
        );
      }

      return removableImgs.length > 0;
    } finally {
      emptyTrashBusy = false;
      if (failedCount > 0) {
        emptyTrashBtn.textContent = `retry (${failedCount})`;
        emptyTrashFeedbackTimer = setTimeout(() => {
          emptyTrashFeedbackTimer = null;
          if (!emptyTrashBusy) emptyTrashBtn.textContent = 'empty trash';
        }, 2500);
      } else {
        emptyTrashBtn.textContent = 'empty trash';
      }
      syncSelectionActionsUI();
    }
  }

  emptyTrashBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const trashedImgs = Array.from(trashContainer.querySelectorAll(':scope > img'));
    if (trashedImgs.length === 0) return;
    await permanentlyDeleteTrashedImages(trashedImgs, { updateCursor: false });
  });

  async function importR2ImagesIntoStorage({ silent = true } = {}) {
    if (isSharePreview || importR2Busy || emptyTrashBusy) return 0;
    if (isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0;
    const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
    if (!user || !user.emailVerified) return 0;

    importR2Busy = true;
    const startGen = r2ImportGeneration;

    try {
      const result = await storage.listR2Images();
      if (emptyTrashBusy || r2ImportGeneration !== startGen) {
        return 0;
      }
      const r2Images = result && Array.isArray(result.images) ? result.images : [];
      r2ImportedUid = user.uid;

      const storageIdx = buildImgLookupIndex(storageContainer);
      const trashIdx = buildImgLookupIndex(trashContainer);

      const toAdd = [];
      for (const item of r2Images) {
        if (item.key && recentlyDeletedR2Keys.has(item.key)) {
          continue;
        }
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
        syncStorageShelfFilter();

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
          replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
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

  // Ensure iOS Safari always bubbles click events from interactive content areas to document
  booksContainer.addEventListener('click', () => {});
  storageContainer.addEventListener('click', () => {});
  trashContainer.addEventListener('click', () => {});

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
      newDrawer.classList.contains('open') &&
      e.target &&
      !newDrawer.contains(e.target)
    ) {
      closeNewDrawer();
    }
    if (e.target && e.target.closest && e.target.closest('.book-meta')) return;
    if (isTouchEmulatedMouseEvent(e)) return;
    if (e.button !== 0 || isTextInsertionMode()) return;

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

  const CLASS_LONG_PRESS_MS = 450;
  const CLASS_LONG_PRESS_MOVE_PX = 8;
  let classLongPressTimer = null;
  let classLongPressEl = null;
  let classLongPressPointerId = null;
  let classLongPressStart = { x: 0, y: 0 };
  let suppressNextClassClickEl = null;
  let suppressNextClassClickAt = 0;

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
    const classItem = e.target && e.target.closest ? e.target.closest('.userclass') : null;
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
      const className = targetItem.dataset.className;
      if (className) {
        setActiveClassMode(className);
      }
      setSelected(null);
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

  document.addEventListener('pointerdown', () => {
    lastClassKeyWasNav = false;
  }, true);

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
      if (
        suppressNextClassClickEl === clickedClassItem &&
        Date.now() - suppressNextClassClickAt < 1000
      ) {
        suppressNextClassClickEl = null;
        return;
      }
      if (writableEl === clickedClassItem) return;

      if (clickedClassItem.classList.contains('newclass')) {
        setActiveClassMode(NEW_CLASS_MODE);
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
        setWritable(null);
        const wasInClassMode = isClassMode();
        if (wasInClassMode) {
          setActiveClassMode(className);
        }
        const applied = toggleActiveClassOnElements(null, className);
        if (applied && hadBookSelection) {
          clearShiftToggle();
          if (stickyCtrl) {
            stickyCtrl = false;
            syncModifierButtonsUI();
          }
          clearSelectionKeepCursor({ preserveToggleCycle: true });
        }
        if (!wasInClassMode) {
          syncClassSelectionUI();
        }
        clampDropdownAboveBottomDock(topLeftRow, classesBody, true);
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
        bottomDock.contains(targetNode) ||
        backupsContainer.contains(targetNode) ||
        sharesContainer.contains(targetNode) ||
        (targetNode.closest && targetNode.closest('.book-meta')))
    ) {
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

    const hasClickModifier = isEffectiveShift(e) || isEffectiveMod(e);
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
      if (isSigMode() && getPendingNewSignatures().length > 0) {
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
      if (!clickedInsideEmptyPage && isClassMode()) {
        closeClassesDrawer(true);
      }
      syncSelectionActionsUI();
      return;
    }

    if (hit.els.length > 1) {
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
        commitPendingNewBook({ enterLayout: false, selectCommitted: false });
        return;
      }
      if (getPendingNewBooks().length > 0) {
        discardPendingNewBooks({ preserveScroll: true });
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
      setWritable(null);
      const ownerBook = target.closest('.book');
      if (ownerBook) setCurrentBook(ownerBook);
      if (!hasClickModifier) {
        setCurrentGroupItem(target);
      }
      handleItemClickSelection(target, e, 'after', null);
      return;
    }

    if (
      isGroupMode() &&
      (isGroupedSignature(target) ||
        (target.classList.contains('page') &&
          !target.classList.contains('ghost') &&
          booksContainer.contains(target)))
    ) {
      if (!target.classList.contains('pending-new-sig') && getPendingNewSignatures().length > 0) {
        discardPendingNewSignatures();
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
    const classItem = e.target && e.target.closest ? e.target.closest('.userclass') : null;
    if (!classItem || !classesContainer.contains(classItem)) return;
    e.preventDefault();
    e.stopPropagation();
    const className = classItem.dataset.className;
    if (className) {
      setActiveClassMode(className);
    }
    setSelected(null);
    setWritable(classItem, 'end');
  });

  booksContainer.addEventListener('dblclick', (e) => {
    if (e.target && e.target.closest && e.target.closest('.book-meta')) return;
    if (isBookMode()) {
      const hitTarget = getTargetAtPoint(e.clientX, e.clientY, { hasModifier: false, allowCycle: false });
      const bookEl =
        (hitTarget && hitTarget.classList.contains('book') ? hitTarget : null) ||
        (hitTarget && hitTarget.closest && hitTarget.closest('.book')) ||
        (e.target && e.target.closest && e.target.closest('.book'));
      if (bookEl && bookEl.classList.contains('book') && booksContainer.contains(bookEl)) {
        e.preventDefault();
        if (bookEl.classList.contains('pending-new-book')) {
          commitPendingNewBook({ enterLayout: true });
          return;
        }
        const targetSig =
          hitTarget && isGroupedSignature(hitTarget)
            ? hitTarget
            : hitTarget && hitTarget.classList.contains('page')
              ? hitTarget.closest('.signature:not(.newsignature)')
              : null;
        const targetPage =
          hitTarget && hitTarget.classList.contains('page') && !hitTarget.classList.contains('ghost')
            ? hitTarget
            : null;
        setViewMode('layout', { targetBook: bookEl, targetSig, targetPage });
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

      if (
        hitTarget &&
        hitTarget.classList.contains('page') &&
        !hitTarget.classList.contains('ghost') &&
        curBook.contains(hitTarget)
      ) {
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
        let dblTargetPage = targetPage;
        if (targetSig.classList.contains('pending-new-sig')) {
          const committed = commitPendingNewSignatures(false, 1);
          if (committed) {
            dblTargetPage = getRealPages(committed)[0] || null;
          }
        }
        setViewMode('spread', { targetBook: curBook, targetSig, targetPage: dblTargetPage });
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
    const classEl = target && target.closest ? target.closest(CLASS_ITEM_SELECTOR) : null;
    if (classEl && classesContainer.contains(classEl)) {
      if (e.relatedTarget && classEl.contains(e.relatedTarget)) {
        return;
      }
      const committed = finishEditingClass(classEl, {
        applyToCurrentIfNoSelection: e.relatedTarget === classToggleBtn,
      });
      if (committed) {
        classEditCommittedAt = Date.now();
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
    if (runCommand('cut', { clipboardData: e.clipboardData, markCut: true })) {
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
          forceCopy: true,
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
          forceCopy: true,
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
          forceCopy: true,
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
  let ctrlTapCandidate = false;
  const cancelCtrlTap = () => {
    ctrlTapCandidate = false;
  };
  document.addEventListener('pointerdown', cancelCtrlTap, true);
  document.addEventListener('mousedown', cancelCtrlTap, true);
  window.addEventListener('wheel', cancelCtrlTap, { passive: true });
  window.addEventListener('blur', cancelCtrlTap);

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Control' && ctrlTapCandidate) {
      ctrlTapCandidate = false;
      if (!isTextInsertionMode() && !isSharePreview) {
        if (toggleSelectCurrentItem()) {
          e.preventDefault();
        }
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Control') {
      if (!e.repeat && !e.shiftKey && !e.altKey && !e.metaKey && !isTextInsertionMode()) {
        ctrlTapCandidate = true;
      } else if (e.shiftKey || e.altKey || e.metaKey) {
        ctrlTapCandidate = false;
      }
      return;
    }
    ctrlTapCandidate = false;

    const isPureModifierKey =
      e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta';
    const prevClassKeyWasNav = lastClassKeyWasNav;
    if (!isPureModifierKey) {
      lastClassKeyWasNav = false;
    }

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
          finishEditingClass(activeClass, { cancel: true });
          syncBookButtons();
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
      if (newDrawer.classList.contains('open')) {
        closeNewDrawer();
        return;
      }
      if (mobilePasteCatcher) {
        e.preventDefault();
        closeMobilePasteCatcher();
        return;
      }
      if (isBookMode() && !isOverlayOpen() && getPendingNewBooks().length > 0) {
        e.preventDefault();
        discardPendingNewBooks({ preserveScroll: true });
        ensureCurrentElement();
        syncSelectionActionsUI();
        return;
      }
      if (isSigMode() && !isOverlayOpen() && getPendingNewSignatures().length > 0) {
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
      if (!isOverlayOpen()) {
        if (resetToViewLevelPreselect()) {
          syncSelectionActionsUI();
          return;
        }
      }
      if (isOverlayOpen()) {
        if (document.body.classList.contains('storage-open')) {
          closeStorageToSavedView();
          return;
        }
        setOverlayCursor(null);
        closeStorageClassFilter();
        document.body.classList.remove('trash-open', 'storage-open', 'backups-open', 'shares-open');
        applyShelfBodyClasses(lastBookShelf);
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
      if (isClassMode()) {
        e.preventDefault();
        closeClassesDrawer(true);
        syncSelectionActionsUI();
        return;
      }
      if (document.activeElement && document.activeElement !== document.body) {
        document.activeElement.blur();
      }
      setWritable(null);
      return;
    }

    const keyLower = e.key.toLowerCase();

    if (mod && !e.altKey && !e.shiftKey && keyLower === 'a') {
      e.preventDefault();
      if (runCommand('selectAll')) {
        flashComboButton(selectAllBtn);
      }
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

      const isHighKey =
        keyLower === 'u' ||
        keyLower === 'i' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown';
      const isLowKey =
        keyLower === 'j' ||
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
      if (!e.shiftKey && keyLower === 'c' && !isSharePreview && !isOverlayOpen()) {
        if (runCommand('toggleClassMode')) {
          e.preventDefault();
          return;
        }
      }

      if (!e.shiftKey && (keyLower === 'e' || keyLower === 'r') && !isSharePreview && !isOverlayOpen() && isClassMode()) {
        if (runCommand('cycleClassMode', { delta: keyLower === 'e' ? -1 : 1 })) {
          lastClassKeyWasNav = true;
          e.preventDefault();
          return;
        }
      }

      if (!e.shiftKey && keyLower === 'a' && !isSharePreview && !isOverlayOpen() && isClassMode()) {
        e.preventDefault();
        runCommand('toggleActiveClass');
        return;
      }

      if (!e.shiftKey && keyLower === 'v' && !isSharePreview && !isClassMode()) {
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
        if (runCommand('cut', { markCut: false })) {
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
        if (prevClassKeyWasNav && isClassMode()) {
          const activeClassEl = getActiveClassEl();
          if (
            activeClassEl &&
            classesContainer.contains(activeClassEl) &&
            (activeClassEl.classList.contains('userclass') ||
              activeClassEl.classList.contains('newclass'))
          ) {
            e.preventDefault();
            if (activeClassEl.classList.contains('userclass')) {
              setSelected(null);
            } else if (getSelectedClassTargets().length === 0) {
              setSelected(null);
            }
            setWritable(activeClassEl, 'end');
            return;
          }
        }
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
            replaceCurrentSnapshot({ immediateSave: true });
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
          if (!isSharePreview && !isOverlayOpen()) {
            setViewMode(determineInitialViewMode());
          }
          syncedUid = user.uid;
          const migrated =
            (await storage.uploadLocalImagesInRoot(booksContainer)) +
            (await storage.uploadLocalImagesInRoot(storageContainer)) +
            (await storage.uploadLocalImagesInRoot(trashContainer));
          if (migrated > 0 || didMigrate) {
            syncStorageFromBooks();
            replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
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
            replaceCurrentSnapshot({ immediateSave: true });
          }
          scheduleCloudSync(true);
        }
      }
      void storage.optimizeStoredImages([booksContainer, storageContainer, trashContainer]);
      if (r2ImportedUid !== user.uid) {
        void importR2ImagesIntoStorage({ silent: true });
      }
      void syncPublishedBooksFromGitHub().then(() => syncRemoteBookStatusesFromWorker());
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
        replaceCurrentSnapshot({ immediateSave: true });
      }
      storage.gcOrphanedImages(document.body, history, clipboardPool, saveToDB);
    } else {
      booksContainer.appendChild(createBook(true));
      ensureAllBooksValid();
      findOrEnsurePageNumberClass();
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
      setViewMode(determineInitialViewMode());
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
    void storage.optimizeStoredImages([booksContainer, storageContainer, trashContainer]);
    const currentUser = cloud ? cloud.getCurrentUser() : null;
    if (currentUser) {
      syncWithCloudOnSignIn(currentUser);
    } else if (!isSharePreview) {
      void syncPublishedBooksFromGitHub();
    }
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

  window.addEventListener('scroll', hideR2Tooltip, { passive: true });
  window.addEventListener('scroll', scheduleSyncCurrentFromViewport, { passive: true });
  booksContainer.addEventListener('scroll', scheduleSyncCurrentFromViewport, { passive: true });
  booksContainer.addEventListener(
    'wheel',
    (e) => {
      if (!isBookMode() || isOverlayOpen() || e.ctrlKey || e.metaKey) return;
      const descTarget = e.target && e.target.closest ? e.target.closest('.book-meta-description') : null;
      if (descTarget && descTarget.scrollHeight > descTarget.clientHeight) return;
      const useVertical = Math.abs(e.deltaY) >= Math.abs(e.deltaX);
      let delta = useVertical ? e.deltaY : e.deltaX;
      if (delta === 0) return;
      if (e.deltaMode === 1) delta *= 40;
      else if (e.deltaMode === 2) delta *= booksContainer.clientWidth || 400;

      const maxScrollLeft = Math.max(0, booksContainer.scrollWidth - booksContainer.clientWidth);
      const atLeft = booksContainer.scrollLeft <= 4;
      const atRight = booksContainer.scrollLeft >= maxScrollLeft - 4;
      if (!isClassMode()) {
        const allBooks = getBookModeBooks();
        const hasLeadingPending = Boolean(allBooks[0] && allBooks[0].classList.contains('pending-new-book'));
        const hasTrailingPending = Boolean(
          allBooks.length > 0 && allBooks[allBooks.length - 1].classList.contains('pending-new-book')
        );
        if (atLeft && delta < 0 && !hasLeadingPending) {
          if (useVertical) e.preventDefault();
          const triggered = feedEdgeOverscroll(-1, -delta, () => {
            cancelBookWheelSnap();
            showPendingNewBookAtStart();
          });
          if (triggered) return;
        } else if (atRight && delta > 0 && !hasTrailingPending) {
          if (useVertical) e.preventDefault();
          const triggered = feedEdgeOverscroll(1, delta, () => {
            cancelBookWheelSnap();
            showPendingNewBookAtEnd();
          });
          if (triggered) return;
        } else {
          resetEdgeOverscroll();
        }
      }

      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        if (!bookWheelGestureActive) {
          bookWheelGestureActive = true;
          bookWheelStartBook = getActivePendingNewBook() || getCurrentBook();
          bookWheelDeltaAccum = 0;
          booksContainer.classList.add('wheel-scrolling');
        }
        if (bookWheelReleaseTimer) {
          clearTimeout(bookWheelReleaseTimer);
          bookWheelReleaseTimer = 0;
        }
        bookWheelDeltaAccum += delta;
        booksContainer.scrollLeft += delta;
        if (bookWheelSnapTimer) clearTimeout(bookWheelSnapTimer);
        bookWheelSnapTimer = setTimeout(snapBookScrollAfterWheel, 110);
      }
    },
    { passive: false }
  );

  // Desktop wheel in Layout mode: horizontal scroll switches prev/next book; vertical edge-overscroll creates pending '+' group
  let layoutHorizAccum = 0;
  let layoutHorizDir = 0;
  let layoutHorizLocked = false;
  let layoutHorizLastAt = 0;
  let layoutHorizCooldownUntil = 0;
  let layoutHorizLastAbs = 0;
  window.addEventListener(
    'wheel',
    (e) => {
      if (
        !isGroupMode() ||
        isOverlayOpen() ||
        isTextInsertionMode() ||
        e.ctrlKey ||
        e.metaKey
      ) {
        return;
      }

      const horizIntent =
        (Math.abs(e.deltaX) > Math.abs(e.deltaY) && e.deltaX !== 0) ||
        (e.shiftKey && e.deltaY !== 0 && Math.abs(e.deltaY) >= Math.abs(e.deltaX));
      if (horizIntent) {
        e.preventDefault();
        let dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (e.deltaMode === 1) dx *= 40;
        else if (e.deltaMode === 2) dx *= window.innerWidth || 400;
        const now = Date.now();
        const dir = dx > 0 ? 1 : -1;
        const absDx = Math.abs(dx);
        if (now - layoutHorizLastAt > 180) {
          layoutHorizAccum = 0;
          layoutHorizDir = 0;
          layoutHorizLocked = false;
          layoutHorizLastAbs = 0;
        } else if (layoutHorizDir && dir !== layoutHorizDir && absDx >= 4) {
          layoutHorizAccum = 0;
          layoutHorizDir = dir;
          layoutHorizLocked = false;
          layoutHorizLastAbs = 0;
        }
        layoutHorizLastAt = now;
        if (layoutHorizLocked) {
          if (now >= layoutHorizCooldownUntil && absDx > 16 && absDx > layoutHorizLastAbs * 2.2) {
            layoutHorizLocked = false;
            layoutHorizAccum = dx;
          }
          layoutHorizLastAbs = absDx;
          return;
        }
        layoutHorizLastAbs = absDx;
        layoutHorizDir = dir;
        layoutHorizAccum += dx;
        if (Math.abs(layoutHorizAccum) >= 45) {
          const step = layoutHorizAccum > 0 ? 1 : -1;
          layoutHorizAccum = 0;
          layoutHorizLocked = true;
          layoutHorizCooldownUntil = now + 320;
          switchBookInLayout(step);
        }
        return;
      }

      if (isClassMode()) return;
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX) || e.deltaY === 0) return;
      const curBook = getCurrentBook();
      if (!curBook) return;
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

  // Touch edge-pull overscroll in Book mode & Layout mode to create pending '+'
  let touchEdgePull = null;
  window.addEventListener(
    'touchstart',
    (e) => {
      if (
        isSharePreview ||
        isOverlayOpen() ||
        isClassMode() ||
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
        touchEdgePull = {
          mode: 'book',
          startX: t.clientX,
          startY: t.clientY,
          atStart: booksContainer.scrollLeft <= 4,
          atEnd: booksContainer.scrollLeft >= maxScrollLeft - 4,
          fired: false,
        };
      } else if (isGroupMode()) {
        const docEl = document.documentElement;
        const maxScrollY = Math.max(0, (docEl ? docEl.scrollHeight : 0) - (window.innerHeight || 0));
        touchEdgePull = {
          mode: 'layout',
          startX: t.clientX,
          startY: t.clientY,
          atStart: window.scrollY <= 4,
          atEnd: window.scrollY >= maxScrollY - 4,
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
      if (!touchEdgePull || touchEdgePull.fired || !e.touches || e.touches.length !== 1) {
        if (e.touches && e.touches.length !== 1) touchEdgePull = null;
        return;
      }
      if (Date.now() < edgeOverscrollCooldownUntil) return;
      const t = e.touches[0];
      const dx = t.clientX - touchEdgePull.startX;
      const dy = t.clientY - touchEdgePull.startY;
      if (touchEdgePull.mode === 'book' && isBookMode()) {
        if (Math.abs(dx) <= Math.abs(dy) * 1.25) return;
        const allBooks = getBookModeBooks();
        const hasLeadingPending = Boolean(allBooks[0] && allBooks[0].classList.contains('pending-new-book'));
        const hasTrailingPending = Boolean(
          allBooks.length > 0 && allBooks[allBooks.length - 1].classList.contains('pending-new-book')
        );
        if (touchEdgePull.atStart && dx > 56 && !hasLeadingPending) {
          touchEdgePull.fired = true;
          edgeOverscrollCooldownUntil = Date.now() + 480;
          showPendingNewBookAtStart();
        } else if (touchEdgePull.atEnd && dx < -56 && !hasTrailingPending) {
          touchEdgePull.fired = true;
          edgeOverscrollCooldownUntil = Date.now() + 480;
          showPendingNewBookAtEnd();
        }
      } else if (touchEdgePull.mode === 'layout' && isGroupMode()) {
        if (Math.abs(dy) <= Math.abs(dx) * 1.25) return;
        const curBook = getCurrentBook();
        if (!curBook) return;
        const realSigs = getRealSignatures(curBook);
        const hasTopPending = Boolean(realSigs[0] && realSigs[0].classList.contains('pending-new-sig'));
        const hasBottomPending = Boolean(
          realSigs.length > 0 && realSigs[realSigs.length - 1].classList.contains('pending-new-sig')
        );
        if (touchEdgePull.atStart && dy > 56 && !hasTopPending) {
          touchEdgePull.fired = true;
          edgeOverscrollCooldownUntil = Date.now() + 480;
          showPendingNewSignatureAtTop(curBook);
        } else if (touchEdgePull.atEnd && dy < -56 && !hasBottomPending) {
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

  window.addEventListener('resize', positionR2Tooltip, { passive: true });

  if (!isSharePreview && typeof attachEditorZoom === 'function') {
    customZoomApi = attachEditorZoom({
      ui,
      storage,
      getViewMode: () => viewMode,
      isPageMode,
      isOverlayOpen,
      isTextInsertionMode,
      isShiftHeld: () => stickyShift,
      stepViewMode,
      switchBookInLayout,
      getViewportZoomScale,
      setBaseDevicePixelRatio,
      setLowResMode,
      syncZoomLowResMode,
      scheduleZoomCheck,
    });
  }

  function renderR2Usage(data) {
    if (!data) {
      setR2TooltipText(
        [
          '-/10 GB',
          '-/1000000 writes',
          '-/10000000 reads',
          '-/5000 unique transforms',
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
      `${typeof data.transformations === 'number' ? data.transformations : '-'}/${transformsLimit} unique transforms`,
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
          replaceCurrentSnapshot({ immediateSave: true });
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
          syncAllBookMetaUI();
          syncWithCloudOnSignIn(user);
        } else {
          if (window.__ALTCOMICS_MODE__ === 'edit') {
            window.location.reload();
            return;
          }
          syncedUid = null;
          syncingUid = null;
          r2ImportedUid = null;
          r2ImportGeneration++;
          recentlyDeletedR2Keys.clear();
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
          syncAllBookMetaUI();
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
