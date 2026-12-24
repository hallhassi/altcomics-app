(() => {
  function attachEditorZoom({
    ui,
    storage,
    getViewMode,
    isPageMode,
    isOverlayOpen,
    isTextInsertionMode,
    isShiftHeld = () => false,
    stepViewMode,
    switchBookInLayout = null,
    getViewportZoomScale,
    setBaseDevicePixelRatio,
    setLowResMode,
    syncZoomLowResMode,
    scheduleZoomCheck,
  }) {
    const { ZOOM_HIGH_RES_THRESHOLD } = window.BookApp.editorUtils;
    const { booksContainer, bottomDock, topLeftBar, toolsContainer } = ui;

    let pinchActive = false;
    let dockTouchActive = false;
    let pinchStartDist = 0;
    let pinchStartMidX = 0;
    let pinchStartMidY = 0;
    let prevPinchDist = 0;
    let prevPinchMidX = 0;
    let prevPinchMidY = 0;
    let pinchEnteredElements = false;
    let singlePanActive = false;
    let singlePanLastX = 0;
    let singlePanLastY = 0;
    let layoutSwipe = null;
    let lastModeZoomStepAt = 0;
    let pageZoomInPauseUntil = 0;
    let pageZoomOutPauseUntil = 0;
    let spreadZoomOutPauseUntil = 0;
    let spreadZoomInPauseUntil = 0;
    let wheelZoomAccum = 0;
    let wheelZoomResetTimer = null;
    let wheelGestureActive = false;
    let liveZoomActive = false;
    let zoomOriginX = 0;
    let zoomOriginY = 0;
    let zoomSettleTimer = null;

    let customZoomScale = 1;
    let customZoomPanX = 0;
    let customZoomPanY = 0;
    let spreadZoomScale = 1;

    const MODE_ZOOM_COOLDOWN_MS = 220;
    const PAGE_ZOOM_PAUSE_MS = 380;
    const SPREAD_ZOOM_PAUSE_MS = 280;
    const SPREAD_ZOOM_MIN = 0.35;
    const SPREAD_ZOOM_EPSILON = 0.992;
    const CUSTOM_ZOOM_EPSILON = 1.005;
    const CUSTOM_ZOOM_MAX = 4;
    const PINCH_IN_THRESHOLD = 1.24;
    const PINCH_OUT_THRESHOLD = 0.78;
    const WHEEL_IN_THRESHOLD = 1.22;
    const WHEEL_OUT_THRESHOLD = 0.8;

    function isSpreadMode() {
      return getViewMode() === 'spread';
    }

    function isSpreadZoomed() {
      return spreadZoomScale < SPREAD_ZOOM_EPSILON;
    }

    function findSpreadAnchorPage(anchorViewportY) {
      const targetY =
        typeof anchorViewportY === 'number' && Number.isFinite(anchorViewportY)
          ? anchorViewportY
          : (window.innerHeight || 600) / 2;
      const curBook =
        booksContainer.querySelector('.book.currentbook') ||
        booksContainer.querySelector('.book:not(.pending-new-book)');
      if (!curBook) return null;
      const pages = Array.from(curBook.querySelectorAll('.signature:not(.pending-new-sig) .page'));
      if (!pages.length) return null;
      let best = null;
      let bestDist = Infinity;
      for (const page of pages) {
        const rect = page.getBoundingClientRect();
        if (rect.height <= 0) continue;
        const centerY = rect.top + rect.height / 2;
        const dist = Math.abs(centerY - targetY);
        if (dist < bestDist) {
          bestDist = dist;
          best = { page, rect };
        }
      }
      if (!best) return null;
      const relY = (targetY - best.rect.top) / Math.max(1, best.rect.height);
      return { page: best.page, relY, targetY };
    }

    function applySpreadZoomScale(nextScale, anchorViewportY) {
      if (!isSpreadMode()) {
        resetSpreadZoom();
        return false;
      }
      const clamped = Math.max(SPREAD_ZOOM_MIN, Math.min(1, nextScale));
      const finalScale = clamped >= SPREAD_ZOOM_EPSILON ? 1 : clamped;
      if (Math.abs(finalScale - spreadZoomScale) < 0.0005) return isSpreadZoomed();

      const anchor = findSpreadAnchorPage(anchorViewportY);
      spreadZoomScale = finalScale;
      if (spreadZoomScale < SPREAD_ZOOM_EPSILON) {
        document.documentElement.style.setProperty('--spread-zoom', spreadZoomScale.toFixed(4));
        document.body.classList.add('spread-zoomed');
      } else {
        document.documentElement.style.removeProperty('--spread-zoom');
        document.body.classList.remove('spread-zoomed');
      }

      if (anchor && anchor.page && anchor.page.isConnected) {
        const nextRect = anchor.page.getBoundingClientRect();
        if (nextRect.height > 0) {
          const desiredY = nextRect.top + anchor.relY * nextRect.height;
          const deltaY = desiredY - anchor.targetY;
          if (Math.abs(deltaY) > 0.5) {
            window.scrollBy(0, deltaY);
          }
        }
      }
      scheduleZoomCheck(80);
      return isSpreadZoomed();
    }

    function resetSpreadZoom() {
      const had = spreadZoomScale < SPREAD_ZOOM_EPSILON;
      spreadZoomScale = 1;
      spreadZoomOutPauseUntil = 0;
      spreadZoomInPauseUntil = 0;
      document.documentElement.style.removeProperty('--spread-zoom');
      document.body.classList.remove('spread-zoomed');
      return had;
    }

    function cancelLayoutSwipe(animateReset = false) {
      if (!layoutSwipe) return;
      const wasHorizontal = layoutSwipe.locked === 'h';
      layoutSwipe = null;
      if (!wasHorizontal || isCustomZoomed() || liveZoomActive) return;
      if (animateReset) {
        booksContainer.classList.add('zoom-settling');
        booksContainer.style.transform = 'translate3d(0px, 0px, 0)';
        if (zoomSettleTimer) clearTimeout(zoomSettleTimer);
        zoomSettleTimer = setTimeout(() => {
          zoomSettleTimer = null;
          booksContainer.classList.remove('zoom-settling');
          if (!isCustomZoomed() && !liveZoomActive) {
            booksContainer.style.transform = '';
          }
        }, 160);
      } else {
        booksContainer.classList.remove('zoom-settling');
        booksContainer.style.transform = '';
      }
    }

    function isCustomZoomed() {
      return customZoomScale > CUSTOM_ZOOM_EPSILON;
    }

    function isTargetInUiChrome(target) {
      if (!target || !(target instanceof Node)) return false;
      return Boolean(
        (bottomDock && bottomDock.contains(target)) ||
          (topLeftBar && topLeftBar.contains(target)) ||
          (toolsContainer && toolsContainer.contains(target))
      );
    }

    function isEditableTarget(target) {
      if (!target || !(target instanceof Element)) return false;
      return Boolean(
        target.closest('input, textarea, select, [contenteditable="true"], .mobile-paste-catcher')
      );
    }

    function clampCustomZoomPan(scale, panX, panY) {
      const curRect = booksContainer.getBoundingClientRect();
      const baseLeft = curRect.left - customZoomPanX;
      const baseTop = curRect.top - customZoomPanY;
      const vw =
        (document.documentElement && document.documentElement.clientWidth) ||
        window.innerWidth ||
        800;
      const vh = window.innerHeight || 600;
      const w = booksContainer.offsetWidth || vw;
      const h = booksContainer.offsetHeight || vh;

      const minPanX = Math.min(0, vw - w * scale) - baseLeft;
      const maxPanX = Math.max(0, vw - w * scale) - baseLeft;
      const minPanY = Math.min(0, vh - h * scale) - baseTop;
      const maxPanY = Math.max(0, vh - h * scale) - baseTop;

      return {
        panX: Math.max(minPanX, Math.min(maxPanX, panX)),
        panY: Math.max(minPanY, Math.min(maxPanY, panY)),
      };
    }

    function applyCustomZoomState(scale, panX, panY, { preserveScroll = true } = {}) {
      if (zoomSettleTimer) {
        clearTimeout(zoomSettleTimer);
        zoomSettleTimer = null;
      }
      liveZoomActive = false;

      if (!isPageMode() || scale <= CUSTOM_ZOOM_EPSILON) {
        const hadCustom = isCustomZoomed();
        const prevPanY = customZoomPanY;
        customZoomScale = 1;
        customZoomPanX = 0;
        customZoomPanY = 0;
        document.body.classList.remove('custom-zoomed', 'native-zoomed');
        booksContainer.classList.remove('zoom-settling', 'zooming');
        booksContainer.style.transform = '';
        booksContainer.style.transformOrigin = '';
        if (hadCustom && preserveScroll && Math.abs(prevPanY) > 0.5) {
          window.scrollTo({ top: Math.max(0, window.scrollY - prevPanY), behavior: 'instant' });
        }
        scheduleZoomCheck(80);
        return false;
      }

      const clampedScale = Math.max(1, Math.min(CUSTOM_ZOOM_MAX, scale));
      const clampedPan = clampCustomZoomPan(clampedScale, panX, panY);
      customZoomScale = clampedScale;
      customZoomPanX = clampedPan.panX;
      customZoomPanY = clampedPan.panY;

      document.body.classList.add('custom-zoomed');
      document.body.classList.remove('native-zoomed');
      booksContainer.classList.remove('zoom-settling', 'zooming');
      booksContainer.style.transformOrigin = '0 0';
      booksContainer.style.transform = `translate(${customZoomPanX.toFixed(2)}px, ${customZoomPanY.toFixed(2)}px) scale(${customZoomScale.toFixed(4)})`;
      if (storage.imageTier !== 'full') {
        syncZoomLowResMode();
      } else {
        scheduleZoomCheck(80);
      }
      return true;
    }

    function zoomCustomAtPoint(nextScale, clientX, clientY, extraDx = 0, extraDy = 0) {
      const curRect = booksContainer.getBoundingClientRect();
      const baseLeft = curRect.left - customZoomPanX;
      const baseTop = curRect.top - customZoomPanY;
      const localX = (clientX - curRect.left) / customZoomScale;
      const localY = (clientY - curRect.top) / customZoomScale;
      const clampedScale = Math.max(1, Math.min(CUSTOM_ZOOM_MAX, nextScale));
      const nextPanX = clientX + extraDx - localX * clampedScale - baseLeft;
      const nextPanY = clientY + extraDy - localY * clampedScale - baseTop;
      return applyCustomZoomState(clampedScale, nextPanX, nextPanY, { preserveScroll: true });
    }

    function resetCustomZoom(opts = {}) {
      if (!isCustomZoomed()) return false;
      applyCustomZoomState(1, customZoomPanX, customZoomPanY, opts);
      return true;
    }

    function setZoomOriginFromViewport(clientX, clientY) {
      const rect = booksContainer.getBoundingClientRect();
      zoomOriginX = Math.max(0, clientX - rect.left);
      zoomOriginY = Math.max(0, clientY - rect.top);
    }

    function applyLiveZoomTransform(scale, tx = 0, ty = 0) {
      if (isCustomZoomed()) return;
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
      if (isCustomZoomed()) return;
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

    function hasDockTouch(touches) {
      if (!touches || !bottomDock) return false;
      for (let i = 0; i < touches.length; i += 1) {
        const t = touches[i];
        if (t && t.target && bottomDock.contains(t.target)) return true;
      }
      return false;
    }

    window.addEventListener(
      'wheel',
      (e) => {
        const now = Date.now();

        // Pan 2D across zoomed canvas with regular scroll/trackpad while custom-zoomed
        if (
          !e.ctrlKey &&
          !e.metaKey &&
          isCustomZoomed() &&
          !isOverlayOpen() &&
          !isTextInsertionMode() &&
          !isTargetInUiChrome(e.target)
        ) {
          e.preventDefault();
          applyCustomZoomState(
            customZoomScale,
            customZoomPanX - e.deltaX,
            customZoomPanY - e.deltaY
          );
          return;
        }

        if ((e.ctrlKey || e.metaKey) && !isOverlayOpen() && !isTextInsertionMode()) {
          e.preventDefault();
          const zoomingIn = e.deltaY < 0;

          if (isPageMode()) {
            if (e.deltaY === 0) return;

            if (isCustomZoomed()) {
              wheelZoomAccum = 0;
              wheelGestureActive = false;
              const zoomDivisor = e.deltaMode === 0 && Math.abs(e.deltaY) < 40 ? 90 : 200;
              const factor = Math.exp(-e.deltaY / zoomDivisor);
              const nextScale = customZoomScale * factor;
              if (nextScale <= CUSTOM_ZOOM_EPSILON) {
                zoomCustomAtPoint(1, e.clientX, e.clientY);
                pageZoomOutPauseUntil = Math.max(pageZoomOutPauseUntil, now + PAGE_ZOOM_PAUSE_MS);
              } else {
                zoomCustomAtPoint(nextScale, e.clientX, e.clientY);
              }
              return;
            }

            if (zoomingIn) {
              if (now < pageZoomInPauseUntil) {
                wheelZoomAccum = 0;
                return;
              }
              wheelZoomAccum = 0;
              wheelGestureActive = false;
              resetLiveZoomTransform(false);
              const zoomDivisor = e.deltaMode === 0 && Math.abs(e.deltaY) < 40 ? 90 : 200;
              const factor = Math.exp(-e.deltaY / zoomDivisor);
              zoomCustomAtPoint(Math.max(1.01, factor), e.clientX, e.clientY);
              return;
            }

            if (now < pageZoomOutPauseUntil) {
              wheelZoomAccum = 0;
              return;
            }
          }

          if (isSpreadMode()) {
            if (e.deltaY === 0) return;
            const zoomDivisor = e.deltaMode === 0 && Math.abs(e.deltaY) < 40 ? 110 : 220;
            const factor = Math.exp(-e.deltaY / zoomDivisor);

            if (!zoomingIn) {
              if (spreadZoomScale > SPREAD_ZOOM_MIN + 0.005) {
                wheelZoomAccum = 0;
                wheelGestureActive = false;
                resetLiveZoomTransform(false);
                const nextScale = spreadZoomScale * factor;
                if (nextScale <= SPREAD_ZOOM_MIN + 0.005) {
                  applySpreadZoomScale(SPREAD_ZOOM_MIN, e.clientY);
                  spreadZoomOutPauseUntil = Math.max(
                    spreadZoomOutPauseUntil,
                    now + SPREAD_ZOOM_PAUSE_MS
                  );
                } else {
                  applySpreadZoomScale(nextScale, e.clientY);
                }
                return;
              }
              if (now < spreadZoomOutPauseUntil) {
                wheelZoomAccum = 0;
                return;
              }
            } else {
              if (isSpreadZoomed()) {
                wheelZoomAccum = 0;
                wheelGestureActive = false;
                resetLiveZoomTransform(false);
                const nextScale = spreadZoomScale * factor;
                if (nextScale >= SPREAD_ZOOM_EPSILON) {
                  applySpreadZoomScale(1, e.clientY);
                  spreadZoomInPauseUntil = Math.max(
                    spreadZoomInPauseUntil,
                    now + SPREAD_ZOOM_PAUSE_MS
                  );
                } else {
                  applySpreadZoomScale(nextScale, e.clientY);
                }
                return;
              }
              if (now < spreadZoomInPauseUntil) {
                wheelZoomAccum = 0;
                return;
              }
            }
          }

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
          const canStepOut = getViewMode() !== 'book';

          if (
            now - lastModeZoomStepAt >= MODE_ZOOM_COOLDOWN_MS &&
            ((rawScale >= WHEEL_IN_THRESHOLD && canStepIn) ||
              (rawScale <= WHEEL_OUT_THRESHOLD && canStepOut))
          ) {
            const dir = rawScale >= WHEEL_IN_THRESHOLD ? 1 : -1;
            const wasPage = isPageMode();
            const wasSpread = isSpreadMode();
            resetLiveZoomTransform(false);
            if (wasSpread) resetSpreadZoom();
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
          isCustomZoomed() ||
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
        if (hasDockTouch(e.touches)) {
          dockTouchActive = true;
          pinchActive = false;
          singlePanActive = false;
          cancelLayoutSwipe(false);
          pinchStartDist = 0;
          pinchEnteredElements = false;
          resetLiveZoomTransform(false);
          return;
        }
        if (e.touches && e.touches.length === 2) {
          singlePanActive = false;
          cancelLayoutSwipe(false);
          pinchActive = true;
          pinchEnteredElements = false;
          const { dist, midX, midY } = getTouchDistanceAndMid(e.touches);
          pinchStartDist = dist;
          pinchStartMidX = midX;
          pinchStartMidY = midY;
          prevPinchDist = dist;
          prevPinchMidX = midX;
          prevPinchMidY = midY;
          resetLiveZoomTransform(false);
          setZoomOriginFromViewport(midX, midY);
          scheduleZoomCheck(80);
        } else if (
          e.touches &&
          e.touches.length === 1 &&
          isCustomZoomed() &&
          !isOverlayOpen() &&
          !isTextInsertionMode() &&
          !isTargetInUiChrome(e.touches[0].target)
        ) {
          cancelLayoutSwipe(false);
          singlePanActive = true;
          singlePanLastX = e.touches[0].clientX;
          singlePanLastY = e.touches[0].clientY;
        } else if (
          e.touches &&
          e.touches.length === 1 &&
          getViewMode() === 'layout' &&
          typeof switchBookInLayout === 'function' &&
          !isOverlayOpen() &&
          !isTextInsertionMode() &&
          !isTargetInUiChrome(e.touches[0].target) &&
          !isEditableTarget(e.touches[0].target)
        ) {
          singlePanActive = false;
          layoutSwipe = {
            startX: e.touches[0].clientX,
            startY: e.touches[0].clientY,
            lastX: e.touches[0].clientX,
            startTime: Date.now(),
            locked: null,
            dx: 0,
          };
        } else {
          singlePanActive = false;
          cancelLayoutSwipe(false);
        }
      },
      { passive: true }
    );

    window.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches && e.touches.length === 1 && singlePanActive && isCustomZoomed()) {
          if (isOverlayOpen() || isTextInsertionMode()) {
            singlePanActive = false;
            return;
          }
          const t = e.touches[0];
          const dx = t.clientX - singlePanLastX;
          const dy = t.clientY - singlePanLastY;
          singlePanLastX = t.clientX;
          singlePanLastY = t.clientY;
          e.preventDefault();
          applyCustomZoomState(customZoomScale, customZoomPanX + dx, customZoomPanY + dy);
          return;
        }

        if (e.touches && e.touches.length === 1 && layoutSwipe) {
          if (getViewMode() !== 'layout' || isOverlayOpen() || isTextInsertionMode()) {
            cancelLayoutSwipe(false);
            return;
          }
          const t = e.touches[0];
          const dx = t.clientX - layoutSwipe.startX;
          const dy = t.clientY - layoutSwipe.startY;
          if (layoutSwipe.locked === null) {
            if (Math.hypot(dx, dy) >= 12) {
              layoutSwipe.locked = Math.abs(dx) > Math.abs(dy) * 1.35 ? 'h' : 'v';
            }
          }
          if (layoutSwipe.locked === 'h') {
            e.preventDefault();
            layoutSwipe.dx = dx;
            layoutSwipe.lastX = t.clientX;
            const damped = Math.max(-72, Math.min(72, dx * 0.32));
            booksContainer.classList.remove('zoom-settling');
            booksContainer.style.transform = `translate3d(${damped.toFixed(1)}px, 0, 0)`;
          }
          return;
        }

        if (!e.touches || e.touches.length !== 2) return;
        singlePanActive = false;
        cancelLayoutSwipe(false);
        if (hasDockTouch(e.touches)) {
          dockTouchActive = true;
          e.preventDefault();
          if (pinchActive || liveZoomActive) {
            pinchActive = false;
            pinchStartDist = 0;
            pinchEnteredElements = false;
            resetLiveZoomTransform(false);
          }
          return;
        }
        const now = Date.now();
        const { dist, midX, midY } = getTouchDistanceAndMid(e.touches);
        if (!pinchActive || pinchStartDist <= 0 || prevPinchDist <= 0) {
          pinchActive = true;
          pinchEnteredElements = false;
          pinchStartDist = dist;
          pinchStartMidX = midX;
          pinchStartMidY = midY;
          prevPinchDist = dist;
          prevPinchMidX = midX;
          prevPinchMidY = midY;
          resetLiveZoomTransform(false);
          setZoomOriginFromViewport(midX, midY);
          return;
        }

        const stepFactor = dist / prevPinchDist;
        const stepDx = midX - prevPinchMidX;
        const stepDy = midY - prevPinchMidY;
        prevPinchDist = dist;
        prevPinchMidX = midX;
        prevPinchMidY = midY;

        const ratio = dist / pinchStartDist;
        const panX = (midX - pinchStartMidX) * 0.55;
        const panY = (midY - pinchStartMidY) * 0.55;

        if (isOverlayOpen() || isTextInsertionMode()) {
          resetLiveZoomTransform(false);
          scheduleZoomCheck(80);
          return;
        }

        e.preventDefault();

        if (isPageMode()) {
          if (isCustomZoomed()) {
            const nextScale = customZoomScale * stepFactor;
            if (nextScale <= CUSTOM_ZOOM_EPSILON) {
              zoomCustomAtPoint(1, midX, midY, stepDx, stepDy);
              pageZoomOutPauseUntil = Math.max(pageZoomOutPauseUntil, now + PAGE_ZOOM_PAUSE_MS);
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
            } else {
              zoomCustomAtPoint(nextScale, midX, midY, stepDx, stepDy);
            }
            return;
          }
          if (ratio > 1) {
            if (pinchEnteredElements || now < pageZoomInPauseUntil) {
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              return;
            }
            resetLiveZoomTransform(false);
            zoomCustomAtPoint(Math.max(1.01, stepFactor), midX, midY, stepDx, stepDy);
            return;
          }
          if (now < pageZoomOutPauseUntil) {
            pinchStartDist = dist;
            pinchStartMidX = midX;
            pinchStartMidY = midY;
            return;
          }
        }

        if (isSpreadMode()) {
          if (isSpreadZoomed()) {
            const nextScale = spreadZoomScale * stepFactor;
            if (stepFactor < 1 && spreadZoomScale <= SPREAD_ZOOM_MIN + 0.005) {
              if (now < spreadZoomOutPauseUntil) {
                pinchStartDist = dist;
                pinchStartMidX = midX;
                pinchStartMidY = midY;
                return;
              }
              // Fall through to standard stepViewMode(-1) below
            } else if (nextScale <= SPREAD_ZOOM_MIN + 0.005) {
              applySpreadZoomScale(SPREAD_ZOOM_MIN, midY);
              spreadZoomOutPauseUntil = Math.max(
                spreadZoomOutPauseUntil,
                now + SPREAD_ZOOM_PAUSE_MS
              );
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              return;
            } else if (nextScale >= SPREAD_ZOOM_EPSILON) {
              applySpreadZoomScale(1, midY);
              spreadZoomInPauseUntil = Math.max(
                spreadZoomInPauseUntil,
                now + SPREAD_ZOOM_PAUSE_MS
              );
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              return;
            } else {
              applySpreadZoomScale(nextScale, midY);
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              return;
            }
          } else if (ratio < 1) {
            resetLiveZoomTransform(false);
            applySpreadZoomScale(Math.max(SPREAD_ZOOM_MIN, stepFactor), midY);
            pinchStartDist = dist;
            pinchStartMidX = midX;
            pinchStartMidY = midY;
            return;
          } else if (ratio > 1 && now < spreadZoomInPauseUntil) {
            pinchStartDist = dist;
            pinchStartMidX = midX;
            pinchStartMidY = midY;
            return;
          }
        }

        const canStepIn = !isPageMode();
        const canStepOut = getViewMode() !== 'book';

        if (now - lastModeZoomStepAt >= MODE_ZOOM_COOLDOWN_MS) {
          if (ratio >= PINCH_IN_THRESHOLD && canStepIn) {
            const wasPage = isPageMode();
            const wasSpread = isSpreadMode();
            const hitX = midX - panX;
            const hitY = midY - panY;
            resetLiveZoomTransform(false);
            if (wasSpread) resetSpreadZoom();
            if (stepViewMode(1, hitX, hitY, { anchorViewportY: midY })) {
              lastModeZoomStepAt = now;
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              prevPinchDist = dist;
              prevPinchMidX = midX;
              prevPinchMidY = midY;
              setZoomOriginFromViewport(midX, midY);
              if (!wasPage && isPageMode()) {
                pageZoomInPauseUntil = now + PAGE_ZOOM_PAUSE_MS;
                pageZoomOutPauseUntil = 0;
                pinchEnteredElements = true;
              }
              return;
            }
          } else if (ratio <= PINCH_OUT_THRESHOLD && canStepOut) {
            const wasSpread = isSpreadMode();
            const hitX = midX - panX;
            const hitY = midY - panY;
            resetLiveZoomTransform(false);
            if (wasSpread) resetSpreadZoom();
            if (stepViewMode(-1, hitX, hitY, { anchorViewportY: midY })) {
              lastModeZoomStepAt = now;
              pinchStartDist = dist;
              pinchStartMidX = midX;
              pinchStartMidY = midY;
              prevPinchDist = dist;
              prevPinchMidX = midX;
              prevPinchMidY = midY;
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
      if (dockTouchActive) {
        e.preventDefault();
        return;
      }
      if (isOverlayOpen() || isTextInsertionMode()) return;
      e.preventDefault();
    };
    window.addEventListener('gesturestart', handleSafariGesture, { passive: false });
    window.addEventListener('gesturechange', handleSafariGesture, { passive: false });

    const handleTouchEnd = (e) => {
      dockTouchActive = hasDockTouch(e.touches);
      if (layoutSwipe && (!e.touches || e.touches.length === 0)) {
        const swipe = layoutSwipe;
        const wasHorizontal = swipe.locked === 'h';
        const dt = Math.max(1, Date.now() - swipe.startTime);
        const velocity = Math.abs(swipe.dx) / dt;
        const shouldSwitch =
          wasHorizontal &&
          getViewMode() === 'layout' &&
          typeof switchBookInLayout === 'function' &&
          (Math.abs(swipe.dx) >= 56 || (Math.abs(swipe.dx) >= 28 && velocity >= 0.35));
        if (shouldSwitch) {
          cancelLayoutSwipe(false);
          switchBookInLayout(swipe.dx < 0 ? 1 : -1);
        } else {
          cancelLayoutSwipe(wasHorizontal);
        }
      }
      if (!e.touches || e.touches.length === 0) {
        singlePanActive = false;
      }
      if (pinchActive || liveZoomActive || !storage.preferThumbnails) {
        if (!e.touches || e.touches.length < 2) {
          pinchActive = false;
          pinchStartDist = 0;
          prevPinchDist = 0;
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
          syncZoomLowResMode();
        },
        { passive: true }
      );
    }
    window.addEventListener(
      'resize',
      () => {
        if (isCustomZoomed()) {
          applyCustomZoomState(customZoomScale, customZoomPanX, customZoomPanY);
        }
        scheduleZoomCheck(80);
      },
      { passive: true }
    );

    window.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || isOverlayOpen() || isTextInsertionMode()) return;
      const vw =
        (document.documentElement && document.documentElement.clientWidth) ||
        window.innerWidth ||
        800;
      const vh = window.innerHeight || 600;
      if (e.key === '0' || e.code === 'Digit0') {
        if (isCustomZoomed()) {
          e.preventDefault();
          resetCustomZoom({ preserveScroll: true });
          return;
        }
        if (isSpreadZoomed()) {
          e.preventDefault();
          resetSpreadZoom();
          return;
        }
        if (!isPageMode()) setLowResMode(true);
        setTimeout(() => {
          if (typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0) {
            setBaseDevicePixelRatio(window.devicePixelRatio);
          }
          syncZoomLowResMode();
        }, 150);
      } else if (e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        if (isPageMode()) {
          zoomCustomAtPoint(customZoomScale * 1.25, vw / 2, vh / 2);
        } else if (isSpreadMode() && isSpreadZoomed()) {
          const next = spreadZoomScale * 1.25;
          applySpreadZoomScale(next >= 0.95 ? 1 : next, vh / 2);
        } else {
          stepViewMode(1, vw / 2, vh / 2, { anchorViewportY: vh / 2 });
        }
      } else if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        if (isPageMode() && isCustomZoomed()) {
          const next = customZoomScale / 1.25;
          zoomCustomAtPoint(next <= 1.05 ? 1 : next, vw / 2, vh / 2);
        } else if (isSpreadMode() && spreadZoomScale > SPREAD_ZOOM_MIN + 0.01) {
          const next = spreadZoomScale / 1.25;
          applySpreadZoomScale(next <= SPREAD_ZOOM_MIN + 0.02 ? SPREAD_ZOOM_MIN : next, vh / 2);
        } else {
          if (isSpreadMode()) resetSpreadZoom();
          stepViewMode(-1, vw / 2, vh / 2, { anchorViewportY: vh / 2 });
        }
      }
    });

    return {
      getCustomZoomScale: () => customZoomScale,
      isCustomZoomed,
      resetCustomZoom,
      getSpreadZoomScale: () => spreadZoomScale,
      isSpreadZoomed,
      resetSpreadZoom,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.attachEditorZoom = attachEditorZoom;
})();
