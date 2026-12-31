(() => {
  const CLOUD_DIRTY_AT_STORAGE_KEY = 'altcomics-cloud-dirty-at';

  function createEditorCloudSync(ctx) {
    const { INPUT_SELECTOR, CLASS_ITEM_SELECTOR } = window.BookApp.editorUtils;

    const {
      ui,
      storage,
      cloud,
      inertDoc,
      isSharePreview,
      getLocalBootDone,
      isShareBusy,
      setR2TooltipText,
      buildCurrentWorkspacePayload,
      getBooks,
      getSignatures,
      isPristineEmptyPagesContainer,
      syncStorageFromBooks,
      replaceCurrentSnapshot,
      getSavedColorScheme,
      setColorScheme,
      applySnapshot,
      resetHistoryToCurrent,
      saveToDB,
      isOverlayOpen,
      setViewMode,
      determineInitialViewMode,
      shouldImportR2ForUser,
      importR2ImagesIntoStorage,
      syncPublishedBooksFromGitHub,
      syncRemoteBookStatusesFromWorker,
      refreshR2Usage,
      startR2Polling,
      stopR2Polling,
      resetR2UserState,
      syncAllBookMetaUI,
      closeSystemOverlay,
      onCloudWorkspaceApplied,
    } = ctx;

    const {
      booksContainer,
      storageContainer,
      trashContainer,
      classesContainer,
      authBtn,
      shareBtn,
      systemBtn,
    } = ui;

    let cloudSyncTimer = null;
    let isApplyingCloudState = false;
    let syncedUid = null;
    let syncingUid = null;
    let isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    let pendingCloudSync = false;
    let reconnectSyncRunning = false;
    let cloudInitDone = false;
    let cloudInitPending = null;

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
      if (!isShareBusy()) shareBtn.disabled = isOffline;
      if (isOffline && systemBtn.style.display !== 'none') {
        setR2TooltipText('offline');
      }
      return changed;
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
          const rawTitle = books[0].dataset ? (books[0].dataset.bookTitle || '').trim() : '';
          if (rawTitle.length > 0 && rawTitle.toLowerCase() !== 'untitled') return true;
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
        const rawTitle = books[0].dataset ? (books[0].dataset.bookTitle || '').trim() : '';
        if (rawTitle.length > 0 && rawTitle.toLowerCase() !== 'untitled') return true;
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

    async function syncWithCloudOnSignIn(user) {
      if (!cloud || !user || !user.emailVerified || !getLocalBootDone()) return;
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
              resetHistoryToCurrent();
              saveToDB().catch(() => {});
              clearLocalCloudDirty();
            } finally {
              isApplyingCloudState = false;
            }
            if (!isSharePreview && !isOverlayOpen()) {
              if (typeof onCloudWorkspaceApplied === 'function') {
                onCloudWorkspaceApplied();
              } else {
                setViewMode(determineInitialViewMode());
              }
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
        if (shouldImportR2ForUser(user.uid)) {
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

    function initCloud() {
      if (!cloud || cloudInitDone) return Promise.resolve();
      if (cloudInitPending) return cloudInitPending;

      cloudInitPending = cloud
        .init(({ user }) => {
          cloudInitDone = true;
          authBtn.style.display = '';
          authBtn.disabled = false;
          if (user) {
            try {
              localStorage.setItem('altcomics-owner-chrome', '1');
              const ownerName = (user.displayName || user.email || '').trim();
              if (ownerName) localStorage.setItem('altcomics-owner-name', ownerName);
            } catch (_) {}
            authBtn.textContent = 'sign out';
            authBtn.title = 'Sign out';
            shareBtn.style.display = '';
            systemBtn.style.display = '';
            startR2Polling();
            syncAllBookMetaUI();
            syncWithCloudOnSignIn(user);
          } else {
            try {
              localStorage.removeItem('altcomics-owner-chrome');
              localStorage.removeItem('altcomics-owner-name');
            } catch (_) {}
            if (window.__ALTCOMICS_MODE__ === 'edit') {
              window.location.reload();
              return;
            }
            syncedUid = null;
            syncingUid = null;
            resetR2UserState();
            authBtn.textContent = 'sign in';
            authBtn.title = 'Sign in with Google';
            shareBtn.style.display = 'none';
            systemBtn.style.display = 'none';
            closeSystemOverlay();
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

    function start() {
      if (isSharePreview) return;

      authBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!cloud) return;
        authBtn.disabled = true;
        try {
          if (!cloudInitDone) {
            await initCloud();
          }
          if (cloud.getCurrentUser()) {
            try {
              localStorage.removeItem('altcomics-owner-chrome');
              localStorage.removeItem('altcomics-owner-name');
            } catch (_) {}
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

      if (cloud) {
        initCloud();
      } else {
        authBtn.style.display = 'none';
      }
    }

    return {
      getIsOffline: () => isOffline,
      getIsApplyingCloudState: () => isApplyingCloudState,
      setIsApplyingCloudState: (v) => {
        isApplyingCloudState = Boolean(v);
      },
      setSyncedUid: (uid) => {
        syncedUid = uid || null;
      },
      hasPendingCloudSyncTimer: () => Boolean(cloudSyncTimer),
      getLocalCloudDirtyAt,
      markLocalCloudDirty,
      clearLocalCloudDirty,
      setOfflineState,
      isWorkspaceHtmlMeaningful,
      isLocalWorkspaceMeaningful,
      flushCloudSync,
      scheduleCloudSync,
      syncWithCloudOnSignIn,
      handleBackOnline,
      initCloud,
      start,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorCloudSync = createEditorCloudSync;
})();
