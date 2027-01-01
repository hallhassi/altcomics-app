(() => {
  function createEditorMedia({
    storage,
    ui,
    isSharePreview,
    getViewMode,
    getCustomZoomScale = () => 1,
    getStorageTopLevelItems,
    getStorageScopeShelf = () => 'home',
    onAfterExternalMirror,
  }) {
    const {
      ZOOM_HIGH_RES_THRESHOLD,
      deriveR2KeyFromUrl,
      extractRawR2UrlFromSrc,
      buildImgLookupIndex,
    } = window.BookApp.editorUtils;
    const { booksContainer, storageContainer, storageClassView, trashContainer } = ui;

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
                  if (
                    img.dataset.r2Url ||
                    img.dataset.imgId ||
                    img.dataset.extThumb ||
                    img.dataset.extFull
                  ) {
                    storage.hydrateImage(img, true);
                  } else if (img.dataset.lazySrc && img.getAttribute('src') !== img.dataset.lazySrc) {
                    img.src = img.dataset.lazySrc;
                  }
                } else if (
                  !pendingUnload &&
                  (img.dataset.r2Url ||
                    img.dataset.imgId ||
                    img.dataset.extThumb ||
                    img.dataset.extFull ||
                    img.dataset.lazySrc)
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
          if (
            img.dataset.r2Url ||
            img.dataset.imgId ||
            img.dataset.extThumb ||
            img.dataset.extFull
          ) {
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
        if (
          img.dataset.r2Url ||
          img.dataset.imgId ||
          img.dataset.extThumb ||
          img.dataset.extFull ||
          img.dataset.lazySrc
        ) {
          if (img.hasAttribute('src')) img.removeAttribute('src');
        }
      });
    }

    function getActiveTrayKey() {
      if (document.body.classList.contains('system-open')) {
        return null;
      }
      if (document.body.classList.contains('storage-open')) return 'storage';
      if (document.body.classList.contains('trash-open')) return 'trash';
      return null;
    }

    function getTrayContainer(trayKey) {
      if (trayKey === 'storage') return storageContainer;
      if (trayKey === 'trash') return trashContainer;
      return null;
    }

    function getTrayItems(trayKey = getActiveTrayKey()) {
      if (trayKey === 'storage') {
        if (document.body.classList.contains('storage-class-filter')) {
          return Array.from(storageClassView.querySelectorAll('.class-result-item'));
        }
        return getStorageTopLevelItems();
      }
      if (trayKey === 'trash') {
        return Array.from(trashContainer.querySelectorAll(':scope > img'));
      }
      return [];
    }

    function hydrateActiveTray(trayKey = getActiveTrayKey()) {
      if (trayKey === 'storage' && document.body.classList.contains('storage-class-filter')) {
        return;
      }
      const container = getTrayContainer(trayKey);
      if (container) {
        requestAnimationFrame(() => hydrateVisibleTrayImages(container));
      }
    }

    function unloadAllTrays(exceptKey = null) {
      if (exceptKey !== 'storage') unloadTrayImages(storageContainer);
      if (exceptKey !== 'trash') unloadTrayImages(trashContainer);
    }

    function parseHtmlForLiveDom(html, useThumb = false) {
      const targetTier = useThumb ? 'thumb' : storage.imageTier;
      const inertDiv = inertDoc.createElement('div');
      inertDiv.innerHTML = html || '';
      inertDiv.querySelectorAll('img[data-r2-url]').forEach((img) => {
        const normalized = extractRawR2UrlFromSrc(img.dataset.r2Url);
        if (normalized && normalized !== img.dataset.r2Url) {
          img.dataset.r2Url = normalized;
        }
      });
      inertDiv
        .querySelectorAll('img:not([data-r2-url]):not([data-ext-full]):not([data-ext-thumb]):not([data-ext-source])')
        .forEach((img) => {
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
          if (
            img.dataset.r2Url ||
            img.dataset.imgId ||
            img.dataset.extThumb ||
            img.dataset.extFull
          ) {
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
          const cached = storage.getCachedUrlForTier(img.dataset.imgId, targetTier);
          if (cached) {
            img.dataset.imgTier = targetTier;
            img.setAttribute('src', cached);
          } else if (img.dataset.r2Url) {
            const r2Cached = storage.getCachedR2UrlForTier(img.dataset.r2Url, targetTier);
            if (r2Cached) {
              img.dataset.imgTier = targetTier;
              img.setAttribute('src', r2Cached);
            } else {
              img.removeAttribute('src');
            }
          } else {
            const rawSrc = img.getAttribute('src') || '';
            if (!rawSrc || rawSrc.startsWith('blob:')) img.removeAttribute('src');
          }
        });
        inertDiv.querySelectorAll('img[data-r2-url]:not([data-img-id])').forEach((img) => {
          const r2Cached = storage.getCachedR2UrlForTier(img.dataset.r2Url, targetTier);
          if (r2Cached) {
            img.dataset.imgTier = targetTier;
            img.setAttribute('src', r2Cached);
          } else {
            img.removeAttribute('src');
          }
        });
        const inCloseUp =
          typeof document !== 'undefined' &&
          document.body &&
          (document.body.classList.contains('mode-spread') ||
            document.body.classList.contains('mode-page') ||
            document.body.classList.contains('custom-zoomed') ||
            document.body.classList.contains('share-preview'));
        inertDiv.querySelectorAll('img[data-ext-full], img[data-ext-thumb]').forEach((img) => {
          if (img.dataset.imgId || img.dataset.r2Url) return;
          const useFull = targetTier === 'full' || inCloseUp;
          const extUrl = useFull
            ? img.dataset.extFull || img.dataset.extThumb
            : img.dataset.extThumb || img.dataset.extFull;
          if (extUrl) {
            img.dataset.imgTier = useFull ? 'full' : targetTier;
            img.setAttribute('src', extUrl);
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
        if (img.dataset.extFull || img.dataset.extThumb) {
          if (img.dataset.extFallbackTried === '1') return;
          const altUrl =
            currentSrc === img.dataset.extThumb ? img.dataset.extFull : img.dataset.extThumb;
          if (altUrl && altUrl !== currentSrc) {
            img.dataset.extFallbackTried = '1';
            img.src = altUrl;
          }
          return;
        }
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

    let baseDevicePixelRatio =
      typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    let zoomCheckTimer = null;

    function setBaseDevicePixelRatio(val) {
      if (typeof val === 'number' && val > 0) baseDevicePixelRatio = val;
    }

    function getViewportZoomScale() {
      const vvScale =
        window.visualViewport && typeof window.visualViewport.scale === 'number'
          ? window.visualViewport.scale
          : 1;
      const dprRatio =
        baseDevicePixelRatio > 0 && typeof window.devicePixelRatio === 'number'
          ? window.devicePixelRatio / baseDevicePixelRatio
          : 1;
      const customScale =
        typeof getCustomZoomScale === 'function' ? Number(getCustomZoomScale()) || 1 : 1;
      return Math.max(vvScale, dprRatio, customScale);
    }

    function measureVisibleImageDemand() {
      const dpr = Math.min(
        typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0
          ? window.devicePixelRatio
          : 1,
        3
      );
      const vw =
        (window.visualViewport && typeof window.visualViewport.width === 'number' && window.visualViewport.width) ||
        window.innerWidth ||
        1024;
      const vh =
        (window.visualViewport && typeof window.visualViewport.height === 'number' && window.visualViewport.height) ||
        window.innerHeight ||
        768;
      const marginX = vw * 0.35;
      const marginY = vh * 0.35;
      const viewMode = getViewMode();

      let scopes = [];
      if (viewMode === 'book') {
        scopes = Array.from(
          booksContainer.querySelectorAll(':scope > .book:not(.shelf-hidden):not(.pending-new-book)')
        );
      } else {
        const curBook =
          booksContainer.querySelector(':scope > .book.currentbook') ||
          booksContainer.querySelector(':scope > .book');
        if (curBook) scopes = [curBook];
      }

      let visibleCount = 0;
      let maxCssWidth = 0;
      let renderedCssArea = 0;
      for (const scope of scopes) {
        const imgs = scope.querySelectorAll('img');
        for (let i = 0; i < imgs.length; i++) {
          const r = imgs[i].getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          if (r.right < -marginX || r.left > vw + marginX || r.bottom < -marginY || r.top > vh + marginY) {
            continue;
          }
          visibleCount++;
          if (r.width > maxCssWidth) maxCssWidth = r.width;
          renderedCssArea += r.width * r.height;
        }
      }

      const viewportDeviceArea = Math.max(1, vw * vh * dpr * dpr);
      const estimatedThumbDecodePx = visibleCount * 350000;
      const decodePressureRatio = estimatedThumbDecodePx / viewportDeviceArea;

      return {
        dpr,
        vw,
        vh,
        visibleCount,
        maxCssWidth,
        renderedCssArea,
        viewportDeviceArea,
        decodePressureRatio,
      };
    }

    function computeDesiredImageTier() {
      if (isSharePreview) return 'full';
      const viewMode = getViewMode();
      const customScale =
        typeof getCustomZoomScale === 'function' ? Number(getCustomZoomScale()) || 1 : 1;
      if (customScale > 1.005) {
        return 'full';
      }
      // Book mode caps page widths at 40px (<= tinyWidthThreshold 56px), so it always
      // resolves to 'micro' without forcing layout reads across every book in the workspace.
      if (viewMode === 'book') {
        return 'micro';
      }
      const zoomScale = getViewportZoomScale();
      if ((viewMode === 'page' || viewMode === 'spread') && zoomScale > ZOOM_HIGH_RES_THRESHOLD) {
        return 'full';
      }

      const demand = measureVisibleImageDemand();
      if (demand.visibleCount === 0) {
        return 'thumb';
      }

      if (
        viewMode === 'page' &&
        demand.visibleCount <= 2 &&
        demand.maxCssWidth * demand.dpr * zoomScale >= 950
      ) {
        return 'full';
      }

      const wasMicro = storage.imageTier === 'micro';
      const tinyWidthThreshold = wasMicro ? 68 : 56;
      const denseCountThreshold = wasMicro ? 18 : 24;
      const denseWidthCap = wasMicro ? 125 : 115;
      const pressureThreshold = wasMicro ? 5.0 : 6.5;
      const pressureWidthCap = wasMicro ? 150 : 140;

      if (
        demand.maxCssWidth <= tinyWidthThreshold ||
        (viewMode !== 'page' &&
          viewMode !== 'spread' &&
          ((demand.visibleCount >= denseCountThreshold && demand.maxCssWidth <= denseWidthCap) ||
            (demand.decodePressureRatio >= pressureThreshold && demand.maxCssWidth <= pressureWidthCap)))
      ) {
        return 'micro';
      }

      return 'thumb';
    }

    function getActiveImageScopes() {
      if (getViewMode() === 'book') {
        return Array.from(
          booksContainer.querySelectorAll(':scope > .book:not(.shelf-hidden):not(.pending-new-book)')
        );
      }
      const curBook = booksContainer.querySelector(':scope > .book.currentbook');
      return curBook ? [curBook] : [];
    }

    function hydrateMissingFullResVisibleImages() {
      const scopes = getActiveImageScopes();
      if (scopes.length === 0) return;
      const vw = window.innerWidth || 1024;
      const vh = window.innerHeight || 768;
      const marginX = vw * 0.6;
      const marginY = vh * 0.8;
      for (const scope of scopes) {
        scope.querySelectorAll('img').forEach((img) => {
          if (img.dataset.imgTier === 'full' && img.getAttribute('src')) return;
          const r = img.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return;
          if (r.right < -marginX || r.left > vw + marginX || r.bottom < -marginY || r.top > vh + marginY) {
            return;
          }
          storage.hydrateImage(img, 'full');
        });
      }
    }

    function syncExternalGalleryImagesInView() {
      const scopes = getActiveImageScopes();
      for (const scope of scopes) {
        scope.querySelectorAll('img[data-ext-full], img[data-ext-thumb]').forEach((img) => {
          if (img.dataset.imgId || img.dataset.r2Url) return;
          storage.hydrateImage(img, false);
        });
      }
    }

    function hasUnhydratedImagesInActiveScope(expectedTier) {
      const scopes = getActiveImageScopes();
      for (let s = 0; s < scopes.length; s++) {
        const imgs = scopes[s].querySelectorAll('img');
        for (let i = 0; i < imgs.length; i++) {
          const img = imgs[i];
          if (!img.dataset.imgId && !img.dataset.r2Url) continue;
          if (!img.getAttribute('src') || img.dataset.imgTier !== expectedTier) {
            return true;
          }
        }
      }
      return false;
    }

    function setImageQualityTier(tier) {
      const next = isSharePreview ? 'full' : tier;
      if (storage.imageTier === next) {
        if (next === 'full') {
          hydrateMissingFullResVisibleImages();
        } else if (hasUnhydratedImagesInActiveScope(next)) {
          storage.hydrateImages(booksContainer);
        }
        syncExternalGalleryImagesInView();
        return;
      }
      storage.setImageTier(next);
      storage.hydrateImages(booksContainer);
    }

    function setLowResMode(enabled) {
      setImageQualityTier(enabled ? 'thumb' : 'full');
    }

    function syncZoomLowResMode() {
      if (isSharePreview) return;
      setImageQualityTier(computeDesiredImageTier());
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
      storage.setImageTier('thumb');
      syncZoomLowResMode();
    }

    function mirrorExternalImgToR2(img, src) {
      storage.uploadUrlToR2(src).then((remote) => {
        if (!remote || !img.isConnected || img.dataset.r2Url) return;
        img.dataset.r2Url = remote.r2Url;
        img.dataset.r2Key = remote.r2Key;
        img.src = storage.getDisplayUrl(remote.r2Url);
        syncStorageFromBooks();
        if (onAfterExternalMirror) onAfterExternalMirror();
      });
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
      if (entry.extThumb) img.dataset.extThumb = entry.extThumb;
      if (entry.extFull) img.dataset.extFull = entry.extFull;
      if (entry.extSource) {
        img.dataset.extSource = entry.extSource;
      } else if (entry.extThumb || entry.extFull) {
        img.dataset.extSource = 'kevin';
      }

      const isExtGallery = Boolean(entry.extThumb || entry.extFull);

      if (useThumb) {
        if (
          !entry.r2Url &&
          !entry.imgId &&
          !isExtGallery &&
          entry.src &&
          !String(entry.src).startsWith('blob:')
        ) {
          img.dataset.lazySrc = entry.src;
        }
        observeTrayImage(img);
        return img;
      }

      const targetTier = storage.imageTier;
      if (entry.imgId) {
        const cached =
          targetTier === 'full'
            ? entry.url || storage.getCachedBlobUrl(entry.imgId)
            : storage.getCachedUrlForTier(entry.imgId, targetTier);
        if (cached) {
          img.dataset.imgTier = targetTier;
          img.src = cached;
        } else {
          storage.hydrateImage(img, false);
        }
      } else if (entry.r2Url || isExtGallery) {
        storage.hydrateImage(img, false);
      } else if (entry.src) {
        img.src = entry.src;
      }
      return img;
    }

    function cloneImgForTray(img, useThumb = false) {
      return createImgElement(
        {
          imgId: img.dataset.imgId || null,
          r2Url: img.dataset.r2Url || null,
          r2Key: img.dataset.r2Key || null,
          extThumb: img.dataset.extThumb || null,
          extFull: img.dataset.extFull || null,
          extSource: img.dataset.extSource || null,
          src: img.dataset.imgId
            ? null
            : img.dataset.extFull ||
              img.dataset.r2Url ||
              img.dataset.lazySrc ||
              img.getAttribute('src') ||
              img.src ||
              '',
          alt: img.alt || '',
          filename: img.dataset.filename || '',
        },
        useThumb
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
        const imgBook = img.closest && img.closest('.book');
        const imgShelf = imgBook
          ? imgBook.classList.contains('published')
            ? 'published'
            : imgBook.classList.contains('private')
              ? 'private'
              : 'home'
          : typeof getStorageScopeShelf === 'function'
            ? getStorageScopeShelf()
            : 'home';
        const removedFromBooks = !booksContainer.contains(img);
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
          if (img.dataset.extFull && !existing.dataset.extFull) {
            existing.dataset.extFull = img.dataset.extFull;
            storageIdx.add(existing);
          }
          if (img.dataset.extThumb && !existing.dataset.extThumb) {
            existing.dataset.extThumb = img.dataset.extThumb;
            storageIdx.add(existing);
          }
          if (img.dataset.extSource && !existing.dataset.extSource) {
            existing.dataset.extSource = img.dataset.extSource;
          }
          if (!existing.dataset.shelf || removedFromBooks) {
            existing.dataset.shelf = imgShelf;
          }
        } else {
          const cloned = cloneImgForTray(img, true);
          cloned.dataset.shelf = imgShelf;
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

    return {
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
      measureVisibleImageDemand,
      computeDesiredImageTier,
      setImageQualityTier,
      setLowResMode,
      syncZoomLowResMode,
      scheduleZoomCheck,
      createImgElement,
      mirrorExternalImgToR2,
      cloneImgForTray,
      ensureImgsInStorage,
      syncStorageFromBooks,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorMedia = createEditorMedia;
})();
