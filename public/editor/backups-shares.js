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
      buildFlattenedBookFromPages,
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
      refreshR2Usage,
      getActiveArchiveReaderBook,
      closeArchiveReader,
      exitArchivesMode,
    } = ctx;

    const {
      booksContainer,
      colorSchemeMeta,
      shareBtn,
      systemBtn,
      closeSystemBtn,
      saveBackupNowBtn,
      backupsList,
      sharesUrlForm,
      sharesUrlInput,
      restoreShareUrlBtn,
      sharesStatus,
      sharesList,
      trafficRefreshBtn,
      systemTrafficBody,
      setButtonIcon,
    } = ui;

    let shareBusy = false;
    let backupsBusy = false;
    let sharesBusy = false;
    let trafficBusy = false;
    let loadedSharesCache = [];

    function hasBookExportablePages(bookEl) {
      if (!bookEl || !booksContainer.contains(bookEl)) return false;
      const realSigs = getRealSignatures(bookEl).filter(
        (s) => !s.classList.contains('pending-new-sig')
      );
      if (realSigs.some((s) => getRealPages(s).length > 0)) return true;
      return Boolean(bookEl.querySelector(':scope > .page:not(.ghost)'));
    }

    function collectPagesForExportElements(items) {
      const pages = [];
      const seen = new Set();
      const addPage = (p) => {
        if (
          p &&
          p.classList &&
          p.classList.contains('page') &&
          !p.classList.contains('ghost') &&
          booksContainer.contains(p) &&
          !seen.has(p)
        ) {
          seen.add(p);
          pages.push(p);
        }
      };
      for (const el of items || []) {
        if (!el || !booksContainer.contains(el)) continue;
        if (el.classList.contains('book')) {
          const realSigs = getRealSignatures(el).filter(
            (s) => !s.classList.contains('pending-new-sig')
          );
          if (realSigs.length > 0) {
            for (const sig of realSigs) {
              for (const p of getRealPages(sig)) addPage(p);
            }
          } else {
            el.querySelectorAll(':scope > .page:not(.ghost)').forEach(addPage);
          }
        } else if (
          el.classList.contains('signature') &&
          !el.classList.contains('newsignature') &&
          !el.classList.contains('pending-new-sig')
        ) {
          for (const p of getRealPages(el)) addPage(p);
        } else if (el.classList.contains('page') && !el.classList.contains('ghost')) {
          addPage(el);
        } else if (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR))) {
          const hostPage = el.closest('.page:not(.ghost)');
          if (hostPage) addPage(hostPage);
        }
      }
      return pages;
    }

    function getShareTarget() {
      const readerBook =
        typeof getActiveArchiveReaderBook === 'function' ? getActiveArchiveReaderBook() : null;
      if (readerBook && hasBookExportablePages(readerBook)) {
        return { kind: 'book', bookEl: readerBook };
      }

      const selectedInBooks = getSelectedElementsInDomOrder().filter((el) => {
        if (!el || !booksContainer.contains(el)) return false;
        if (el.classList.contains('book')) return hasBookExportablePages(el);
        if (
          el.classList.contains('signature') &&
          !el.classList.contains('newsignature') &&
          !el.classList.contains('pending-new-sig')
        ) {
          return getRealPages(el).length > 0;
        }
        if (el.classList.contains('page') && !el.classList.contains('ghost')) return true;
        if (
          (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR))) &&
          el.closest('.page:not(.ghost)')
        ) {
          return true;
        }
        return false;
      });

      if (selectedInBooks.length > 0) {
        if (selectedInBooks.length === 1) {
          const only = selectedInBooks[0];
          if (only.classList.contains('book')) {
            return { kind: 'book', bookEl: only };
          }
          if (only.classList.contains('signature')) {
            return { kind: 'signature', sigEl: only };
          }
        }
        const pages = collectPagesForExportElements(selectedInBooks);
        if (pages.length > 0) {
          const ownerBooks = [];
          const seenBooks = new Set();
          for (const p of pages) {
            const b = p.closest('.book');
            if (b && !seenBooks.has(b)) {
              seenBooks.add(b);
              ownerBooks.push(b);
            }
          }
          return { kind: 'selection', pages, items: selectedInBooks, ownerBooks };
        }
      }

      if (isSigMode()) {
        const curBookInLayout = getCurrentBook();
        if (curBookInLayout) {
          const curItem = getCurrentGroupItem(curBookInLayout);
          if (
            curItem &&
            curItem.classList.contains('signature') &&
            !curItem.classList.contains('ungrouped') &&
            !curItem.classList.contains('newsignature') &&
            !curItem.classList.contains('pending-new-sig') &&
            getRealPages(curItem).length > 0
          ) {
            return { kind: 'signature', sigEl: curItem };
          }
          const curSig = getCurrentSignature(curBookInLayout);
          if (
            curSig &&
            !curSig.classList.contains('ungrouped') &&
            !curSig.classList.contains('newsignature') &&
            !curSig.classList.contains('pending-new-sig') &&
            getRealPages(curSig).length > 0
          ) {
            return { kind: 'signature', sigEl: curSig };
          }
        }
      }

      const curBook = getCurrentBook();
      if (curBook && hasBookExportablePages(curBook)) {
        return { kind: 'book', bookEl: curBook };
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

    function closeSystemOverlay() {
      if (!document.body.classList.contains('system-open')) return;
      document.body.classList.remove('system-open');
      syncViewModeButtons();
      setCurrentSignature();
    }

    function openSystemOverlay() {
      closeTopMenu();
      closeStorageClassFilter();
      if (typeof closeArchiveReader === 'function') closeArchiveReader();
      if (isSigMode()) discardPendingNewSignatures();
      document.body.classList.remove('trash-open', 'storage-open');
      document.body.classList.add('system-open');
      syncViewModeButtons();
      setWritable(null);
      setSelected(null);
      refreshR2Usage();
      renderTrafficAnalytics();
      renderSharesList();
      renderBackupsList();
    }

    function formatTrafficDayLabel(dayKey, todayKey) {
      if (dayKey === todayKey) return 'today';
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ''));
      if (!m) return String(dayKey || '');
      try {
        const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        return new Intl.DateTimeFormat(undefined, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        }).format(dt);
      } catch (_) {
        return dayKey;
      }
    }

    function formatTrafficCounts(views, uniques) {
      const vLabel = views === 1 ? '1 view' : `${views} views`;
      const uLabel = uniques === 1 ? '1 visitor' : `${uniques} visitors`;
      return `${vLabel} · ${uLabel}`;
    }

    function renderTrafficCard(containerEl, data) {
      if (!containerEl) return;
      containerEl.replaceChildren();
      if (!data) {
        const msg = document.createElement('div');
        msg.className = 'system-traffic-empty';
        msg.textContent = 'unavailable';
        containerEl.appendChild(msg);
        return;
      }

      const summary = document.createElement('div');
      summary.className = 'system-traffic-summary';
      const rows = [
        ['today', data.today || { views: 0, uniques: 0 }],
        ['7d', data.last7 || { views: 0, uniques: 0 }],
        ['30d', data.last30 || { views: 0, uniques: 0 }],
      ];
      for (const [label, counts] of rows) {
        const rowEl = document.createElement('div');
        rowEl.className = 'system-traffic-row';
        const labelEl = document.createElement('span');
        labelEl.className = 'system-traffic-label';
        labelEl.textContent = label;
        const valEl = document.createElement('span');
        valEl.className = 'system-traffic-value';
        valEl.textContent = formatTrafficCounts(counts.views || 0, counts.uniques || 0);
        rowEl.append(labelEl, valEl);
        summary.appendChild(rowEl);
      }
      containerEl.appendChild(summary);

      const series = Array.isArray(data.recent14) ? data.recent14 : [];
      if (series.length > 0) {
        const maxViews = Math.max(1, ...series.map((d) => Number(d.views || 0)));
        const barsEl = document.createElement('div');
        barsEl.className = 'system-traffic-bars';
        barsEl.setAttribute('role', 'group');
        barsEl.setAttribute('aria-label', 'Index views over the last 14 days');

        const startLabel = formatTrafficDayLabel(series[0].day, data.todayKey);
        const hasAnyViews = (data.last30 && data.last30.views > 0) || series.some((d) => d.views > 0);
        const defaultCaption = hasAnyViews
          ? `${startLabel} – today · owner visits excluded`
          : 'no index visits recorded yet · owner visits excluded';

        const captionEl = document.createElement('div');
        captionEl.className = 'system-traffic-caption';
        captionEl.textContent = defaultCaption;

        let pinnedCol = null;
        let pinnedText = '';

        const setCaption = (text) => {
          captionEl.textContent = text || pinnedText || defaultCaption;
        };

        for (const item of series) {
          const views = Number(item.views || 0);
          const uniques = Number(item.uniques || 0);
          const dayLabel = formatTrafficDayLabel(item.day, data.todayKey);
          const detailText = `${dayLabel}: ${formatTrafficCounts(views, uniques)}`;

          const colBtn = document.createElement('button');
          colBtn.type = 'button';
          colBtn.className = 'system-traffic-bar-col';
          if (views <= 0) colBtn.classList.add('is-zero');
          if (item.day === data.todayKey) colBtn.classList.add('is-today');
          colBtn.title = detailText;
          colBtn.setAttribute('aria-label', detailText);

          const fillEl = document.createElement('span');
          fillEl.className = 'system-traffic-bar-fill';
          fillEl.style.height =
            views <= 0 ? '2px' : `${Math.max(14, Math.round((views / maxViews) * 100))}%`;

          colBtn.appendChild(fillEl);
          colBtn.addEventListener('mouseenter', () => setCaption(detailText));
          colBtn.addEventListener('focus', () => setCaption(detailText));
          colBtn.addEventListener('mouseleave', () => setCaption(''));
          colBtn.addEventListener('blur', () => setCaption(''));
          colBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (pinnedCol === colBtn) {
              pinnedCol.classList.remove('is-active');
              pinnedCol = null;
              pinnedText = '';
              setCaption('');
            } else {
              if (pinnedCol) pinnedCol.classList.remove('is-active');
              pinnedCol = colBtn;
              pinnedCol.classList.add('is-active');
              pinnedText = detailText;
              setCaption(detailText);
            }
          });
          barsEl.appendChild(colBtn);
        }

        containerEl.append(barsEl, captionEl);
      }
    }

    async function renderTrafficAnalytics() {
      if (!systemTrafficBody) return;
      if (getIsOffline()) {
        systemTrafficBody.replaceChildren();
        const msg = document.createElement('div');
        msg.className = 'system-traffic-empty';
        msg.textContent = 'offline';
        systemTrafficBody.appendChild(msg);
        return;
      }
      const user = cloud ? cloud.getCurrentUser() : null;
      if (!cloud || !user || !user.emailVerified || typeof cloud.getIndexTraffic !== 'function') {
        systemTrafficBody.replaceChildren();
        const msg = document.createElement('div');
        msg.className = 'system-traffic-empty';
        msg.textContent = 'sign in to view index traffic.';
        systemTrafficBody.appendChild(msg);
        return;
      }
      if (trafficBusy) return;
      trafficBusy = true;
      if (trafficRefreshBtn) trafficRefreshBtn.disabled = true;
      systemTrafficBody.replaceChildren();
      const loading = document.createElement('div');
      loading.className = 'system-traffic-empty';
      loading.textContent = 'loading...';
      systemTrafficBody.appendChild(loading);

      try {
        const data = await cloud.getIndexTraffic(30);
        renderTrafficCard(systemTrafficBody, data);
      } catch (err) {
        console.error('Failed to load index traffic:', err);
        systemTrafficBody.replaceChildren();
        const msg = document.createElement('div');
        msg.className = 'system-traffic-empty';
        msg.textContent = 'unable to load traffic.';
        systemTrafficBody.appendChild(msg);
      } finally {
        trafficBusy = false;
        if (trafficRefreshBtn) trafficRefreshBtn.disabled = false;
      }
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
        closeSystemOverlay();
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

    function getOriginalsReferencedShareMap() {
      const refMap = new Map();
      if (!booksContainer) return refMap;
      booksContainer.querySelectorAll('.book[data-book-originals]').forEach((bookEl) => {
        const shareId = parseShareIdFromInput(bookEl.dataset.bookOriginals || '');
        if (!shareId) return;
        const label = (getBookTitle(bookEl) || bookEl.dataset.bookName || '').trim();
        if (!refMap.has(shareId)) refMap.set(shareId, []);
        if (label && !refMap.get(shareId).includes(label)) {
          refMap.get(shareId).push(label);
        }
      });
      return refMap;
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
            const firstReal = booksContainer.querySelector(':scope > .book:not(.pending-new-book)');
            for (const { parts } of prepared) {
              const newBook = document.createElement('div');
              newBook.className = ['book', ...parts.bookCustomClasses].join(' ');
              applyActiveShelfClass(newBook);
              for (const sig of parts.signatures) {
                newBook.appendChild(sig);
                importedSigs.push(sig);
              }
              newBook.appendChild(createSignature(true));
              if (firstReal && booksContainer.contains(firstReal)) {
                firstReal.before(newBook);
              } else {
                booksContainer.appendChild(newBook);
              }
              importedBooks.push(newBook);
            }
          } else {
            targetBook = getCurrentBook() || getVisibleBooks()[0] || null;
            if (!targetBook) {
              targetBook = createBook(false);
              applyActiveShelfClass(targetBook);
              const firstReal = booksContainer.querySelector(':scope > .book:not(.pending-new-book)');
              if (firstReal && booksContainer.contains(firstReal)) {
                firstReal.before(targetBook);
              } else {
                booksContainer.appendChild(targetBook);
              }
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
          closeSystemOverlay();
          if (typeof exitArchivesMode === 'function') exitArchivesMode();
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

    async function importShareFromUrlInput(mode = 'book') {
      if (!cloud || sharesBusy) return;
      const shareId = parseShareIdFromInput(sharesUrlInput.value);
      if (!shareId) {
        sharesStatus.textContent = 'enter a valid share link or id.';
        sharesUrlInput.focus();
        return;
      }
      sharesBusy = true;
      restoreShareUrlBtn.disabled = true;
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
          sharesStatus.textContent = 'nothing to restore from that share.';
        }
      } catch (err) {
        console.error('Failed to import share URL:', err);
        sharesStatus.textContent = 'unable to load share link.';
      } finally {
        sharesBusy = false;
        restoreShareUrlBtn.disabled = false;
      }
    }

    async function renderSharesList() {
      if (!cloud) return;
      sharesStatus.textContent = '';
      loadedSharesCache = [];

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
          empty.textContent = 'no saved share links found. paste a share url above to restore one.';
          sharesList.appendChild(empty);
          return;
        }

        const originalsRefMap = getOriginalsReferencedShareMap();

        for (const share of loadedSharesCache) {
          const row = document.createElement('div');
          row.className = 'share-item';

          const linkedBooks = originalsRefMap.get(share.id) || null;
          const isOriginalsProtected = Boolean(linkedBooks);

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
          const originalsTag = isOriginalsProtected
            ? linkedBooks.length > 0
              ? `originals (${linkedBooks.join(', ')})`
              : 'originals'
            : '';
          summaryEl.textContent = [pLabel, ts, share.id.slice(0, 8), originalsTag]
            .filter(Boolean)
            .join(' · ');

          meta.append(titleEl, summaryEl);

          const actions = document.createElement('div');
          actions.className = 'share-actions';

          const restoreBtn = createDivButton('', 'restore');
          restoreBtn.addEventListener('click', (ev) => {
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

          actions.append(restoreBtn, copyLinkBtn);

          if (!isOriginalsProtected) {
            const delBtn = createDivButton('', 'delete');
            delBtn.addEventListener('click', async (ev) => {
              ev.stopPropagation();
              if (sharesBusy || typeof cloud.deleteShare !== 'function') return;
              if (getOriginalsReferencedShareMap().has(share.id)) {
                sharesStatus.textContent = 'linked in originals — unlink it from the book first to delete.';
                return;
              }
              sharesStatus.textContent = '';
              delBtn.disabled = true;
              restoreBtn.disabled = true;
              copyLinkBtn.disabled = true;
              try {
                const ok = await cloud.deleteShare(share.id);
                if (!ok) throw new Error('Delete share failed');
                loadedSharesCache = loadedSharesCache.filter((s) => s.id !== share.id);
                let clearedLocalRef = false;
                booksContainer.querySelectorAll('[data-share-id]').forEach((el) => {
                  if (el.dataset.shareId === share.id) {
                    delete el.dataset.shareId;
                    clearedLocalRef = true;
                  }
                });
                if (clearedLocalRef) {
                  replaceCurrentSnapshot({ immediateSave: true, syncCloud: true });
                }
                row.remove();
                if (loadedSharesCache.length === 0) {
                  const empty = document.createElement('div');
                  empty.className = 'shares-empty';
                  empty.textContent = 'no saved share links found. paste a share url above to restore one.';
                  sharesList.appendChild(empty);
                }
              } catch (err) {
                console.error('Failed to delete share:', err);
                sharesStatus.textContent = 'unable to delete share link.';
                delBtn.disabled = false;
                restoreBtn.disabled = false;
                copyLinkBtn.disabled = false;
              }
            });
            actions.append(delBtn);
          }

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
          let sourceEl = null;
          let bookClone = null;
          if (target.kind === 'book') {
            sourceEl = target.bookEl;
            flushBookMetaInputs(sourceEl);
            await storage.uploadLocalImagesInRoot(sourceEl);
            bookClone = buildFlattenedBookElement(sourceEl, {
              includeSignatureMarkers: false,
              forPublish: true,
              flattenGroups: true,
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
          } else if (target.kind === 'signature') {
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
          } else {
            const ownerBooks = target.ownerBooks || [];
            for (const b of ownerBooks) {
              flushBookMetaInputs(b);
            }
            for (const p of target.pages || []) {
              await storage.uploadLocalImagesInRoot(p);
            }
            bookClone = buildFlattenedBookFromPages(target.pages || [], { forPublish: true });
            if (!bookClone) return;
          }

          let title;
          let classesCssRoot;
          if (target.kind === 'selection') {
            const ownerBooks = target.ownerBooks || [];
            const firstInput = (target.pages || []).reduce(
              (found, p) => found || p.querySelector(INPUT_SELECTOR),
              null
            );
            const rawTitle = firstInput ? (firstInput.textContent || '').trim() : '';
            const ownerTitles = ownerBooks.map((b) => getBookTitle(b)).filter(Boolean);
            title = (
              ownerTitles.length > 1
                ? ownerTitles.join(' + ')
                : ownerTitles[0] || rawTitle || 'Untitled Book'
            ).slice(0, 120);
            classesCssRoot = bookClone;
          } else {
            const ownerBook = sourceEl.classList.contains('book') ? sourceEl : sourceEl.closest('.book');
            const bookTitleText = ownerBook ? getBookTitle(ownerBook) : '';
            const firstInput = sourceEl.querySelector(INPUT_SELECTOR);
            const rawTitle = firstInput ? (firstInput.textContent || '').trim() : '';
            title = (bookTitleText || rawTitle || 'Untitled Book').slice(0, 120);
            classesCssRoot = ownerBook || bookClone;
          }

          const shareId = await cloud.publishShare({
            shareId: sourceEl ? sourceEl.dataset.shareId || null : null,
            title,
            bookHtml: bookClone.outerHTML,
            classesCss: getPublishedClassesCss(classesCssRoot),
            colorScheme: colorSchemeMeta.content,
          });

          if (sourceEl) {
            sourceEl.dataset.shareId = shareId;
            replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
          }

          const shareUrl = `${window.location.origin}${window.location.pathname}?share=${shareId}`;
          shareBtn.title = shareUrl;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(shareUrl);
            }
          } catch (_) {}

          const getShareLabel = (t) =>
            t && t.kind === 'selection' ? 'Share selection' : 'Share';

          setButtonIcon(shareBtn, 'check');
          shareBtn.setAttribute('aria-label', 'Share link copied');
          setTimeout(() => {
            if (shareBusy) return;
            const label = getShareLabel(getShareTarget());
            setButtonIcon(shareBtn, 'share');
            shareBtn.setAttribute('aria-label', label);
            shareBtn.title = label;
          }, 1800);
        } catch (err) {
          console.error('Share failed:', err);
          const nextTarget = getShareTarget();
          const label = nextTarget && nextTarget.kind === 'selection' ? 'Share selection' : 'Share';
          setButtonIcon(shareBtn, 'share');
          shareBtn.setAttribute('aria-label', label);
          shareBtn.title = label;
        } finally {
          shareBtn.disabled = false;
          shareBusy = false;
        }
      });

      if (trafficRefreshBtn) {
        trafficRefreshBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          renderTrafficAnalytics();
        });
      }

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

      closeSystemBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeSystemOverlay();
      });

      restoreShareUrlBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        importShareFromUrlInput('book');
      });

      sharesUrlForm.addEventListener('submit', (e) => {
        e.preventDefault();
        importShareFromUrlInput('book');
      });

      systemBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (document.body.classList.contains('system-open')) {
          closeTopMenu();
          closeSystemOverlay();
        } else {
          openSystemOverlay();
        }
      });
    }

    return {
      isShareBusy: () => shareBusy,
      getShareTarget,
      openSystemOverlay,
      closeSystemOverlay,
      renderBackupsList,
      renderSharesList,
      importShares,
      parseShareIdFromInput,
      countPagesInSharedHtml,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorBackupsShares = createEditorBackupsShares;
})();
