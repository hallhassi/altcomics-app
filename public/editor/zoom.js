(() => {
  function attachEditorZoom({
    ui,
    storage,
    getViewMode,
    isPageMode,
    isOverlayOpen,
    isTextInsertionMode,
    stepViewMode,
    getViewportZoomScale,
    setBaseDevicePixelRatio,
    setLowResMode,
    syncZoomLowResMode,
    scheduleZoomCheck,
  }) {
    const { ZOOM_HIGH_RES_THRESHOLD } = window.BookApp.editorUtils;
    const { booksContainer } = ui;

    let pinchActive = false;
    let pinchStartDist = 0;
    let pinchStartMidX = 0;
    let pinchStartMidY = 0;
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
          const canStepOut = getViewMode() !== 'book';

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
          resetLiveZoomTransform(false);
          setZoomOriginFromViewport(midX, midY);
          return;
        }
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
        const canStepOut = getViewMode() !== 'book';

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
            setBaseDevicePixelRatio(window.devicePixelRatio);
          }
          updateNativeZoomTracking();
          syncZoomLowResMode();
        }, 150);
      } else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
        scheduleZoomCheck(120);
      }
    });
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.attachEditorZoom = attachEditorZoom;
})();
