(() => {
  function createEditorBackupsShares(ctx) {
    const {
      INPUT_SELECTOR,
      createDivButton,
      stripTransientClasses,
      extractRawR2UrlFromSrc,
      deriveR2KeyFromUrl,
      isContentEmpty,
    } = window.BookApp.editorUtils;

    const {
      ui,
      storage,
      cloud,
      isSharePreview,
      getIsOffline,
      getBookSystemClasses,
      getSignatureSystemClasses,
      isSigMode,
      getSelectedElementsInDomOrder,
      getCurrentBook,
      getCurrentGroupItem,
      getCurrentSignature,
      getRealSignatures,
      getRealPages,
      getVisibleBooks,
      flushBookMetaInputs,
      buildFlattenedBookElement,
      parseYYMMDDWindow,
      getBookTitle,
      getBookStatus,
      isBookInActiveTimedWindow,
      cloneCleanElement,
      getCustomClasses,
      hasLeadingSpread,
      migrateLegacyPageNumbers,
      migrateLegacyInputDivs,
      migrateLegacySpreadImages,
      migrateLegacySpreadsToPages,
      getPublishedClassesCss,
      replaceCurrentSnapshot,
      syncViewModeButtons,
      setCurrentSignature,
      isLocalWorkspaceMeaningful,
      buildCurrentWorkspacePayload,
      setIsApplyingCloudState,
      setColorScheme,
      applySnapshot,
      resetHistoryToCurrent,
      saveToDB,
      clearLocalCloudDirty,
      setSyncedUid,
      flushCloudSync,
      closeTopMenu,
      closeStorageClassFilter,
      discardPendingNewSignatures,
      setWritable,
      setSelected,
      parseHtmlForLiveDom,
      layoutPages,
      recordChange,
      mergeClassesFromCss,
      applyActiveShelfClass,
      createSignature,
      createBook,
      isPristineNewSignature,
      ensureTrailingSignature,
      setViewMode,
      scheduleCloudSync,
    } = ctx;

    const {
      booksContainer,
      colorSchemeMeta,
      shareBtn,
      saveBackupNowBtn,
      closeBackupsBtn,
      backupsBtn,
      backupsList,
      importAllSharesGroupsBtn,
      importAllSharesBooksBtn,
      closeSharesBtn,
      importUrlAsGroupBtn,
      importUrlAsBookBtn,
      sharesUrlForm,
      sharesUrlInput,
      sharesStatus,
      sharesList,
      sharesBtn,
    } = ui;

    let shareBusy = false;
    let backupsBusy = false;
    let sharesBusy = false;
    let loadedSharesCache = [];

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

        setIsApplyingCloudState(true);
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
          resetHistoryToCurrent();
          saveToDB().catch(() => {});
          clearLocalCloudDirty();
        } finally {
          setIsApplyingCloudState(false);
        }

        if (user) setSyncedUid(user.uid);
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

      const bookCustomClasses = getCustomClasses(rawBook, getBookSystemClasses());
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
            setViewMode('book', { targetBook: ownerBook || targetBook, targetSig: importedSigs[0] });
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

    if (!isSharePreview) {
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
            const bookCustom = parentBook ? getCustomClasses(parentBook, getBookSystemClasses()) : [];
            const sigCustom = getCustomClasses(sourceEl, getSignatureSystemClasses());
            const sigStartsAsSpread = hasLeadingSpread(getRealPages(sourceEl));
            bookClone.className = [
              'book',
              'currentbook',
              ...(sigStartsAsSpread ? ['start-spread'] : []),
              ...bookCustom,
              ...sigCustom,
            ].join(' ');
            bookClone
              .querySelectorAll(':scope > .book-meta, :scope > .new, :scope > .url, :scope > .publish, .page.ghost, .blank-page-ui')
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
            classesCss: getPublishedClassesCss(ownerBook || null),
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

      saveBackupNowBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!cloud || backupsBusy || getIsOffline()) return;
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
        closeTopMenu();
        closeStorageClassFilter();
        if (isSigMode()) discardPendingNewSignatures();
        document.body.classList.remove('trash-open', 'storage-open', 'shares-open');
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
        closeTopMenu();
        closeStorageClassFilter();
        if (isSigMode()) discardPendingNewSignatures();
        document.body.classList.remove('trash-open', 'storage-open', 'backups-open');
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
    }

    return {
      isShareBusy: () => shareBusy,
      getShareTarget,
      closeBackupsOverlay,
      renderBackupsList,
      closeSharesOverlay,
      renderSharesList,
      parseShareIdFromInput,
      countPagesInSharedHtml,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorBackupsShares = createEditorBackupsShares;
})();
