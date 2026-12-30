(() => {
  function createEditorTrashR2(ctx) {
    const {
      resolveImgR2Key,
      resolveImgExtKey,
      buildImgLookupIndex,
      formatStorageGb,
    } = window.BookApp.editorUtils;

    const {
      ui,
      storage,
      cloud,
      inertDoc,
      isSharePreview,
      getIsOffline,
      getHistory,
      getClipboardPool,
      getSelectedEls,
      getPublishedSnapshotsStore,
      recordChange,
      clearSelectionKeepCursor,
      setSelected,
      setOverlayCursor,
      clearSaveTimer,
      saveToDB,
      flushCloudSync,
      syncSelectionActionsUI,
      createImgElement,
      hydrateVisibleTrayImages,
      replaceCurrentSnapshot,
    } = ctx;

    const {
      booksContainer,
      storageContainer,
      trashContainer,
      emptyTrashBtn,
      r2Stats,
      r2Tooltip,
    } = ui;

    let emptyTrashBusy = false;
    let importR2Busy = false;
    let r2ImportedUid = null;
    let r2ImportGeneration = 0;
    const recentlyDeletedR2Keys = new Set();
    let emptyTrashFeedbackTimer = null;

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

    function renderR2Usage(data) {
      if (!data) {
        setR2TooltipText(
          [
            '-/10 GB',
            '-/1000000 writes',
            '-/10000000 reads',
          ].join('\n')
        );
        return;
      }
      const limitGb = Math.round((data.storageLimitBytes || 10_000_000_000) / 1_000_000_000);
      const writesLimit = data.writesLimit || 1_000_000;
      const readsLimit = data.readsLimit || 10_000_000;

      const summaryLines = [
        `${formatStorageGb(data.storageBytes)}/${limitGb} GB`,
        `${typeof data.writes === 'number' ? data.writes : '-'}/${writesLimit} writes`,
        `${typeof data.reads === 'number' ? data.reads : '-'}/${readsLimit} reads`,
      ];

      setR2TooltipText(summaryLines.join('\n'));
    }

    async function refreshR2Usage() {
      if (isSharePreview || document.hidden) return;
      if (getIsOffline()) {
        setR2TooltipText('offline');
        return;
      }
      lastR2FetchAt = Date.now();
      const data = await storage.getR2Usage();
      if (getIsOffline()) {
        setR2TooltipText('offline');
        return;
      }
      renderR2Usage(data);
    }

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

      const history = getHistory();
      for (const snap of history) {
        if (!snap || typeof snap.trashHTML !== 'string' || !snap.trashHTML) continue;
        const temp = inertDoc.createElement('div');
        temp.innerHTML = snap.trashHTML;
        let changed = false;
        temp.querySelectorAll('img').forEach((el) => {
          const k = resolveImgR2Key(el);
          const u = el.dataset ? el.dataset.r2Url : '';
          const id = el.dataset ? el.dataset.imgId : '';
          const ek = resolveImgExtKey(el);
          if (
            (k && removedKeys.has(k)) ||
            (u && removedUrls.has(u)) ||
            (id && removedIds.has(id)) ||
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
        const collectR2KeysFromHtml = (rawHtml) => {
          if (!rawHtml || typeof rawHtml !== 'string') return;
          try {
            const tempDoc = document.implementation.createHTMLDocument('');
            const wrap = tempDoc.createElement('div');
            wrap.innerHTML = rawHtml;
            wrap.querySelectorAll('img').forEach((img) => {
              const k = resolveImgR2Key(img);
              if (k) activeR2Keys.add(k);
            });
          } catch (_) {}
        };
        booksContainer.querySelectorAll('img').forEach((img) => {
          const k = resolveImgR2Key(img);
          if (k) activeR2Keys.add(k);
        });
        storageContainer.querySelectorAll('img').forEach((img) => {
          const k = resolveImgR2Key(img);
          if (k) activeR2Keys.add(k);
        });
        // Protect images still referenced by live published-book snapshots (for live readers & Discard Changes)
        try {
          const snapshots = getPublishedSnapshotsStore();
          for (const snap of Object.values(snapshots)) {
            if (snap && typeof snap.innerHtml === 'string') {
              collectR2KeysFromHtml(snap.innerHtml);
            }
          }
        } catch (_) {}

        const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
        const currentUid = user && user.emailVerified ? user.uid : '';
        const canReachR2 =
          Boolean(currentUid) &&
          !getIsOffline() &&
          (typeof navigator === 'undefined' || navigator.onLine !== false);

        // Protect images still referenced by active share links and book originals links
        if (canReachR2 && cloud && typeof cloud.listShares === 'function') {
          const inspectedShareIds = new Set();
          try {
            const shares = await cloud.listShares(100);
            for (const share of Array.isArray(shares) ? shares : []) {
              if (share && share.id) inspectedShareIds.add(share.id);
              if (share && typeof share.bookHtml === 'string') {
                collectR2KeysFromHtml(share.bookHtml);
              }
            }
          } catch (err) {
            console.warn('Unable to inspect active shares before R2 trash cleanup:', err);
          }
          if (typeof cloud.loadShare === 'function') {
            const extraShareIds = new Set();
            booksContainer.querySelectorAll('.book[data-book-originals]').forEach((b) => {
              const raw = (b.dataset.bookOriginals || '').trim();
              const m = raw.match(/[?&]share=([a-zA-Z0-9_-]{6,64})/);
              if (m && m[1] && !inspectedShareIds.has(m[1])) {
                extraShareIds.add(m[1]);
              }
            });
            for (const shareId of extraShareIds) {
              try {
                const share = await cloud.loadShare(shareId);
                if (share && typeof share.bookHtml === 'string') {
                  collectR2KeysFromHtml(share.bookHtml);
                }
              } catch (_) {}
            }
          }
        }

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
          const selectedEls = getSelectedEls();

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
          clearSaveTimer();
          await saveToDB().catch(() => {});
          const flushPromise = flushCloudSync();
          if (flushPromise && typeof flushPromise.then === 'function') {
            await flushPromise.catch(() => {});
          }
          void storage.gcOrphanedImages(document.body, getHistory(), getClipboardPool(), saveToDB);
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

    async function importR2ImagesIntoStorage({ silent = true } = {}) {
      if (isSharePreview || importR2Busy || emptyTrashBusy) return 0;
      if (getIsOffline() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0;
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

    emptyTrashBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const trashedImgs = Array.from(trashContainer.querySelectorAll(':scope > img'));
      if (trashedImgs.length === 0) return;
      await permanentlyDeleteTrashedImages(trashedImgs, { updateCursor: false });
    });

    r2Stats.addEventListener('mouseenter', () => {
      if (!r2TooltipText || r2Stats.style.display === 'none') return;
      r2Tooltip.classList.add('visible');
      positionR2Tooltip();
    });

    r2Stats.addEventListener('mouseleave', () => {
      hideR2Tooltip();
    });

    r2Stats.addEventListener('click', (e) => {
      e.stopPropagation();
      refreshR2Usage();
    });

    window.addEventListener('scroll', hideR2Tooltip, { passive: true });
    window.addEventListener('resize', positionR2Tooltip, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && r2PollTimer && Date.now() - lastR2FetchAt >= 60000) {
        refreshR2Usage();
      }
    });

    renderR2Usage(null);

    return {
      isEmptyTrashBusy: () => emptyTrashBusy,
      shouldImportR2ForUser: (uid) => Boolean(uid && r2ImportedUid !== uid),
      resetR2UserState: () => {
        r2ImportedUid = null;
        r2ImportGeneration++;
        recentlyDeletedR2Keys.clear();
      },
      permanentlyDeleteTrashedImages,
      importR2ImagesIntoStorage,
      setR2TooltipText,
      hideR2Tooltip,
      positionR2Tooltip,
      renderR2Usage,
      refreshR2Usage,
      startR2Polling,
      stopR2Polling,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorTrashR2 = createEditorTrashR2;
})();
