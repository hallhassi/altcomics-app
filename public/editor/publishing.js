(() => {
  function createEditorPublishing(ctx) {
    const {
      INPUT_SELECTOR,
      PUBLISH_SLUG_RE,
      RESERVED_PUBLISH_SLUGS,
      getNotClassName,
      splitCssSelectors,
      stripTransientClasses,
      normalizeBookOriginals,
      resolveOriginalsHref,
    } = window.BookApp.editorUtils;

    const {
      ui,
      storage,
      cloud,
      inertDoc,
      isSharePreview,
      getBookSystemClasses,
      getIsOffline,
      getIsApplyingCloudState,
      getLocalBootDone,
      getBooks,
      getBookStatus,
      setBookStatus,
      getBookTitle,
      getBookName,
      getBookAuthors,
      getBookDescription,
      getBookOriginals,
      normalizeBookMetaLine,
      normalizeBookDescription,
      parseYYMMDDWindow,
      getCopiedBookFromPaste,
      consumeCutBookForOriginalsPaste,
      getCustomClasses,
      getPublishedClassesCss,
      parseHtmlForLiveDom,
      migrateLegacyInputDivs,
      migrateLegacySpreadImages,
      migrateLegacySpreadsToPages,
      migrateLegacyPageNumbers,
      migrateLegacyClassesAndPageNumbers,
      buildFlattenedBookElement,
      createSignature,
      ensureAllBooksValid,
      ensureNewClass,
      ensureClassPillExists,
      syncBookPageLayout,
      syncStorageFromBooks,
      syncUserClassStyles,
      syncBookButtons,
      syncViewModeButtons,
      setCurrentSignature,
      isBookMode,
      setCurrentBook,
      scrollBookCenteredHorizontalInstant,
      sortBooksByTitleDesc,
      recordChange,
      replaceCurrentSnapshot,
      scheduleSaveToDB,
      isArchivedBook,
      isStagedBook,
      isLiveBook,
      openBookInShelf,
      reimportArchivedBookToEditor,
      ensureUniqueBookName,
      onBookMetaChanged,
    } = ctx;

    const { booksContainer, colorSchemeMeta } = ui;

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

      const allBooks = getBooks();
      const timedSlugOwner = new Map();
      for (const b of allBooks) {
        const win = parseYYMMDDWindow(getBookTitle(b));
        if (!win) continue;
        const slugKey = getSlugForBook(b);
        if (!slugKey) continue;
        const normKey = slugKey.toLowerCase();
        const existing = timedSlugOwner.get(normKey);
        if (!existing) {
          timedSlugOwner.set(normKey, b);
        } else {
          const existingOwns =
            (existing.dataset.publishSlug || '').toLowerCase() === normKey ||
            getBookStatus(existing) !== 'unpublished';
          const curOwns =
            (b.dataset.publishSlug || '').toLowerCase() === normKey ||
            getBookStatus(b) !== 'unpublished';
          if (curOwns && !existingOwns) {
            timedSlugOwner.set(normKey, b);
          }
        }
      }

      for (const b of allBooks) {
        if (b.dataset.explicitPrivate === '1') {
          if (getBookStatus(b) !== 'private') {
            setBookStatus(b, 'private');
            changed = true;
          }
          continue;
        }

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

        const status = getBookStatus(b);
        if (status === 'unpublished') {
          continue;
        }
        const isPermanent = b.dataset.bookPermanent === '1';
        const win = parseYYMMDDWindow(getBookTitle(b));
        if (win) {
          const slugKey = getSlugForBook(b);
          const normKey = slugKey ? slugKey.toLowerCase() : '';
          if (normKey && timedSlugOwner.get(normKey) && timedSlugOwner.get(normKey) !== b) {
            continue;
          }
        }
        const releaseMs = win ? win.releaseMs : Date.parse(b.dataset.timedRelease || '');
        const expireMs = win ? win.expiresMs : Date.parse(b.dataset.timedExpires || '');

        if (win) {
          if (b.dataset.timedRelease !== win.releaseIso) {
            b.dataset.timedRelease = win.releaseIso;
            changed = true;
          }
          if (b.dataset.timedExpires !== win.expiresIso) {
            b.dataset.timedExpires = win.expiresIso;
            changed = true;
          }
        } else if (status === 'unpublished' || status === 'private') {
          continue;
        }

        if (!Number.isFinite(releaseMs) || !Number.isFinite(expireMs) || expireMs <= releaseMs) {
          continue;
        }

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
          const justPublished = status !== 'published';
          if (justPublished || b.dataset.bookCountdown !== '1') {
            setBookStatus(b, 'published');
            b.dataset.bookCountdown = '1';
            b.dataset.bookEverLive = '1';
            if (justPublished && b.dataset.publishedDirty !== '1') {
              recordPublishedBookSnapshot(b);
            }
            changed = true;
          }
          nextTransitionMs = Math.min(nextTransitionMs, expireMs);
        } else {
          if (status !== 'staged' || b.dataset.bookCountdown !== '1') {
            setBookStatus(b, 'staged');
            b.dataset.bookCountdown = '1';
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
        if (persist && getLocalBootDone()) {
          replaceCurrentSnapshot({ immediateSave: true, syncCloud: true });
        }
      }
      return changed;
    }

    const bookBusySet = new WeakSet();
    const bookLastSyncedSig = new WeakMap();
    const stagedAutoSyncTimers = new WeakMap();
    const metaAutoSyncTimers = new WeakMap();
    let upcomingDraftsSyncTimer = null;
    let lastSyncedUpcomingDraftsSig = '';
    let upcomingDraftsBootSynced = false;
    const PUBLISHED_SNAPSHOTS_KEY = 'altcomics:published-snapshots:v1';
    let publishedSnapshotsCache = null;

    function normalizeUpcomingDraftsList(list) {
      if (!Array.isArray(list)) return [];
      const bySlug = new Map();
      const nowMs = Date.now();
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const slug = String(item.slug || '').trim();
        const releaseMs = Date.parse(item.releaseAt || '');
        const expiresMs = Date.parse(item.expiresAt || '');
        if (!slug || !Number.isFinite(releaseMs) || !Number.isFinite(expiresMs) || expiresMs <= releaseMs) {
          continue;
        }
        if (releaseMs <= nowMs) continue;
        const key = slug.toLowerCase();
        if (!bySlug.has(key)) {
          bySlug.set(key, {
            slug,
            releaseAt: new Date(releaseMs).toISOString(),
            expiresAt: new Date(expiresMs).toISOString(),
          });
        }
      }
      return Array.from(bySlug.values()).sort(
        (a, b) => Date.parse(a.releaseAt) - Date.parse(b.releaseAt)
      );
    }

    function collectUpcomingDraftDates() {
      const nowMs = Date.now();
      const drafts = [];
      for (const b of getBooks()) {
        if (!b || b.classList.contains('pending-new-book')) continue;
        if (b.dataset.explicitPrivate === '1' || b.dataset.bookEverLive === '1' || b.dataset.bookPermanent === '1') {
          continue;
        }
        if (getBookStatus(b) !== 'unpublished') continue;
        const win = parseYYMMDDWindow(getBookTitle(b));
        if (!win || win.releaseMs <= nowMs) continue;
        drafts.push({
          slug: win.slug,
          releaseAt: win.releaseIso,
          expiresAt: win.expiresIso,
        });
      }
      return normalizeUpcomingDraftsList(drafts);
    }

    function scheduleUpcomingDraftDatesSync({ immediate = false } = {}) {
      if (isSharePreview || getIsOffline()) return;
      const u = cloud ? cloud.getCurrentUser() : null;
      if (!u || !u.emailVerified) return;
      if (!storage || typeof storage.syncUpcomingDrafts !== 'function') return;

      const drafts = collectUpcomingDraftDates();
      const sig = JSON.stringify(drafts);
      if (upcomingDraftsBootSynced && sig === lastSyncedUpcomingDraftsSig) return;

      const run = () => {
        upcomingDraftsSyncTimer = null;
        if (isSharePreview || getIsOffline()) return;
        const curUser = cloud ? cloud.getCurrentUser() : null;
        if (!curUser || !curUser.emailVerified) return;
        const latestDrafts = collectUpcomingDraftDates();
        const latestSig = JSON.stringify(latestDrafts);
        if (upcomingDraftsBootSynced && latestSig === lastSyncedUpcomingDraftsSig) return;
        void storage
          .syncUpcomingDrafts(latestDrafts)
          .then(() => {
            lastSyncedUpcomingDraftsSig = latestSig;
            upcomingDraftsBootSynced = true;
          })
          .catch(() => {});
      };

      if (upcomingDraftsSyncTimer !== null) {
        clearTimeout(upcomingDraftsSyncTimer);
        upcomingDraftsSyncTimer = null;
      }
      if (immediate) {
        run();
      } else {
        upcomingDraftsSyncTimer = setTimeout(run, 500);
      }
    }

    function getPublishedSnapshotsStore() {
      if (publishedSnapshotsCache) return publishedSnapshotsCache;
      publishedSnapshotsCache = {};
      try {
        const raw = localStorage.getItem(PUBLISHED_SNAPSHOTS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            publishedSnapshotsCache = parsed;
          }
        }
      } catch (_) {}
      return publishedSnapshotsCache;
    }

    function persistPublishedSnapshotsStore() {
      try {
        const store = getPublishedSnapshotsStore();
        localStorage.setItem(PUBLISHED_SNAPSHOTS_KEY, JSON.stringify(store));
      } catch (_) {}
    }

    function getPublishedSnapshotKeys(bookEl) {
      if (!bookEl || !bookEl.dataset) return [];
      const keys = [];
      const bookId = (bookEl.dataset.bookId || '').trim();
      if (bookId) keys.push(`id:${bookId}`);
      const slug = (bookEl.dataset.publishSlug || getBookTitle(bookEl) || '').trim();
      if (slug && !isSlugOwnedByAnotherBook(slug, bookEl)) {
        keys.push(`slug:${slug}`);
      }
      return keys;
    }

    const PUBLISHED_SNAPSHOT_SIG_VERSION = 7;

    function getBookContentSignature(bookEl) {
      if (!bookEl) return '';
      const clone = inertDoc.importNode(bookEl, true);
      clone
        .querySelectorAll(':scope > .book-meta, :scope > .signature.newsignature, :scope > .signature.pending-new-sig, .blank-page-ui')
        .forEach((n) => n.remove());
      stripTransientClasses(clone);
      storage.dehydrateImages(clone);
      clone.classList.remove('currentbook', 'selected', 'writeable');
      clone.querySelectorAll('.currentsignature, .selected, .writeable').forEach((el) => {
        el.classList.remove('currentsignature', 'selected', 'writeable');
      });
      clone.querySelectorAll('[contenteditable]').forEach((el) => {
        el.removeAttribute('contenteditable');
      });
      clone.querySelectorAll('.page').forEach((p) => {
        delete p.dataset.bookFirst;
        delete p.dataset.bookCol;
        delete p.dataset.bookForceCol;
        delete p.dataset.bookSide;
        delete p.dataset.bookEdge;
        delete p.dataset.bookCover;
        delete p.dataset.spreadPos;
        delete p.dataset.classSpreadJoin;
      });
      clone.querySelectorAll('img').forEach((img) => {
        img.removeAttribute('draggable');
        img.removeAttribute('loading');
        img.removeAttribute('decoding');
        delete img.dataset.imgId;
        delete img.dataset.r2Key;
        delete img.dataset.r2RawFallback;
        delete img.dataset.extThumb;
        delete img.dataset.extFull;
        delete img.dataset.extSource;
        delete img.dataset.extFallbackTried;
        delete img.dataset.filename;
        delete img.dataset.lazySrc;
      });
      clone.querySelectorAll(`${INPUT_SELECTOR}[data-filename-label]`).forEach((el) => {
        delete el.dataset.filenameLabel;
      });
      const bookCustomClasses = getCustomClasses(clone, getBookSystemClasses()).sort().join(' ');
      return `${getBookTitle(bookEl)}||${bookCustomClasses}||${clone.innerHTML}||${getPublishedClassesCss(bookEl)}`;
    }

    function computeNormalizedSnapshotSignature(snap) {
      if (!snap || typeof snap.innerHtml !== 'string') return '';
      const tempBook = document.createElement('div');
      const customClasses = Array.isArray(snap.bookCustomClasses)
        ? snap.bookCustomClasses.filter(Boolean)
        : [];
      tempBook.className = ['book', ...customClasses].join(' ');
      if (snap.title) tempBook.dataset.bookTitle = snap.title;
      const cleanName = normalizeBookMetaLine(snap.name || '');
      if (cleanName) tempBook.dataset.bookName = cleanName;
      const cleanAuthors = normalizeBookMetaLine(snap.authors || '');
      if (cleanAuthors) tempBook.dataset.bookAuthors = cleanAuthors;
      const cleanDesc = normalizeBookDescription(snap.description || '');
      if (cleanDesc) tempBook.dataset.bookDescription = cleanDesc;
      tempBook.appendChild(parseHtmlForLiveDom(snap.innerHtml));
      return getBookContentSignature(tempBook);
    }

    function capturePublishedBookSnapshot(bookEl) {
      if (!bookEl) return null;
      const clone = inertDoc.importNode(bookEl, true);
      clone
        .querySelectorAll(':scope > .book-meta, :scope > .signature.newsignature, :scope > .signature.pending-new-sig, .blank-page-ui')
        .forEach((n) => n.remove());
      stripTransientClasses(clone);
      migrateLegacyInputDivs(clone);
      migrateLegacyPageNumbers(clone);
      storage.dehydrateImages(clone);
      clone.querySelectorAll('.currentsignature, .selected, .writeable').forEach((el) => {
        el.classList.remove('currentsignature', 'selected', 'writeable');
      });
      clone.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
        el.contentEditable = 'false';
      });
      clone.querySelectorAll('img').forEach((img) => {
        img.draggable = false;
      });
      return {
        slug: (bookEl.dataset.publishSlug || getBookTitle(bookEl) || '').trim(),
        title: getBookTitle(bookEl),
        name: getBookName(bookEl),
        authors: getBookAuthors(bookEl),
        description: getBookDescription(bookEl),
        originals: getBookOriginals(bookEl),
        bookCustomClasses: getCustomClasses(bookEl, getBookSystemClasses()),
        innerHtml: clone.innerHTML,
        classesCss: getPublishedClassesCss(bookEl),
        signature: getBookContentSignature(bookEl),
        sigVersion: PUBLISHED_SNAPSHOT_SIG_VERSION,
        publishedAt: Date.now(),
      };
    }

    function recordPublishedBookSnapshot(bookEl) {
      if (!bookEl || !booksContainer.contains(bookEl)) return null;
      bookEl.dataset.bookEverLive = '1';
      const snap = capturePublishedBookSnapshot(bookEl);
      if (!snap) return null;
      const store = getPublishedSnapshotsStore();
      for (const key of getPublishedSnapshotKeys(bookEl)) {
        store[key] = snap;
      }
      persistPublishedSnapshotsStore();
      bookLastSyncedSig.set(bookEl, snap.signature);
      delete bookEl.dataset.publishedDirty;
      return snap;
    }

    function getPublishedBookSnapshot(bookEl) {
      if (!bookEl) return null;
      const store = getPublishedSnapshotsStore();
      for (const key of getPublishedSnapshotKeys(bookEl)) {
        const snap = store[key];
        if (snap && typeof snap.innerHtml === 'string') {
          if (snap.sigVersion !== PUBLISHED_SNAPSHOT_SIG_VERSION) {
            const upgradedSig = computeNormalizedSnapshotSignature(snap);
            if (upgradedSig) {
              snap.signature = upgradedSig;
              snap.sigVersion = PUBLISHED_SNAPSHOT_SIG_VERSION;
              persistPublishedSnapshotsStore();
            }
          }
          return snap;
        }
      }
      return null;
    }

    function applyPublishedSnapshotToBook(bookEl, snap, { persistSnapshot = false } = {}) {
      if (!bookEl || !booksContainer.contains(bookEl) || !snap || typeof snap.innerHtml !== 'string') {
        return false;
      }
      recordChange(
        () => {
          if (snap.title) bookEl.dataset.bookTitle = snap.title;
          else delete bookEl.dataset.bookTitle;

          const cleanName = normalizeBookMetaLine(snap.name || '');
          if (cleanName) bookEl.dataset.bookName = cleanName;
          else delete bookEl.dataset.bookName;

          const cleanAuthors = normalizeBookMetaLine(snap.authors || '');
          if (cleanAuthors) bookEl.dataset.bookAuthors = cleanAuthors;
          else delete bookEl.dataset.bookAuthors;

          const cleanDesc = normalizeBookDescription(snap.description || '');
          if (cleanDesc) bookEl.dataset.bookDescription = cleanDesc;
          else delete bookEl.dataset.bookDescription;

          const bookSystemClasses = getBookSystemClasses();
          const preservedSystemClasses = Array.from(bookEl.classList).filter((c) =>
            bookSystemClasses.has(c)
          );
          const restoredCustomClasses = Array.isArray(snap.bookCustomClasses)
            ? snap.bookCustomClasses.filter(Boolean)
            : [];
          bookEl.className = Array.from(
            new Set([...preservedSystemClasses, ...restoredCustomClasses])
          ).join(' ');

          bookEl
            .querySelectorAll(':scope > .signature:not(.newsignature), :scope > .page')
            .forEach((n) => n.remove());

          const anchor =
            bookEl.querySelector(':scope > .signature.newsignature') ||
            bookEl.querySelector(':scope > .book-meta') ||
            null;
          const frag = parseHtmlForLiveDom(snap.innerHtml);
          if (anchor) {
            bookEl.insertBefore(frag, anchor);
          } else {
            bookEl.appendChild(frag);
          }

          if (!bookEl.querySelector(':scope > .signature.newsignature')) {
            const metaNode = bookEl.querySelector(':scope > .book-meta');
            if (metaNode) bookEl.insertBefore(createSignature(true), metaNode);
            else bookEl.appendChild(createSignature(true));
          }

          bookEl.querySelectorAll(INPUT_SELECTOR).forEach((el) => {
            el.contentEditable = 'false';
          });
          bookEl.querySelectorAll('img').forEach((img) => {
            img.draggable = false;
          });

          if (snap.classesCss) {
            mergeClassesFromCss(snap.classesCss);
          }
          storage.hydrateImages(bookEl);
          ensureAllBooksValid();
          syncBookPageLayout(bookEl);
          syncStorageFromBooks();
          syncUserClassStyles();
          delete bookEl.dataset.publishedDirty;
        },
        () => {
          if (booksContainer.contains(bookEl)) {
            if (isBookMode()) {
              setCurrentBook(bookEl);
              scrollBookCenteredHorizontalInstant(bookEl);
            }
          }
        }
      );

      if (booksContainer.contains(bookEl)) {
        delete bookEl.dataset.publishedDirty;
        if (persistSnapshot) {
          recordPublishedBookSnapshot(bookEl);
        } else {
          const cleanSig = getBookContentSignature(bookEl);
          bookLastSyncedSig.set(bookEl, cleanSig);
          if (snap.signature !== cleanSig || snap.sigVersion !== PUBLISHED_SNAPSHOT_SIG_VERSION) {
            const store = getPublishedSnapshotsStore();
            const updatedSnap = {
              ...snap,
              signature: cleanSig,
              sigVersion: PUBLISHED_SNAPSHOT_SIG_VERSION,
            };
            for (const key of getPublishedSnapshotKeys(bookEl)) {
              store[key] = updatedSnap;
            }
            persistPublishedSnapshotsStore();
          }
        }
        syncAllBookMetaUI();
        replaceCurrentSnapshot({ immediateSave: true, syncCloud: true });
      }
      return true;
    }

    async function fetchLivePublishedBookData(slug) {
      if (!slug) return null;
      try {
        const publicData = await storage.fetchPublicBook(slug);
        if (publicData && publicData.bookHtml) return publicData;
      } catch (_) {}
      try {
        const staticData = await storage.fetchPublishedBook(slug);
        if (staticData && staticData.bookHtml) return staticData;
      } catch (_) {}
      return null;
    }

    async function buildRemoteSnapshotForBook(bookEl, slug) {
      const bookData = await fetchLivePublishedBookData(slug);
      if (!bookData || !bookData.bookHtml) return null;
      if (bookData.classesCss) mergeClassesFromCss(bookData.classesCss);
      const rebuilt = buildPublishedBookElementFromHtml(slug, bookData.bookHtml);
      if (!rebuilt) return null;
      if (typeof bookData.title === 'string' && bookData.title.trim()) {
        rebuilt.dataset.bookTitle = bookData.title.trim();
      }
      const remoteSnap = capturePublishedBookSnapshot(rebuilt);
      if (!remoteSnap) return null;
      if (bookData.classesCss && !remoteSnap.classesCss) {
        remoteSnap.classesCss = bookData.classesCss;
      }
      return remoteSnap;
    }

    async function discardPublishedBookChanges(bookEl) {
      if (!bookEl || !booksContainer.contains(bookEl)) return false;
      const localSnap = getPublishedBookSnapshot(bookEl);
      if (localSnap) {
        return applyPublishedSnapshotToBook(bookEl, localSnap);
      }

      const slug = (bookEl.dataset.publishSlug || getBookTitle(bookEl) || '').trim();
      const user = cloud ? cloud.getCurrentUser() : null;
      if (!slug || getIsOffline() || !user || !user.emailVerified) return false;

      bookBusySet.add(bookEl);
      syncAllBookMetaUI();
      try {
        const remoteSnap = await buildRemoteSnapshotForBook(bookEl, slug);
        if (!remoteSnap) return false;
        return applyPublishedSnapshotToBook(bookEl, remoteSnap, { persistSnapshot: true });
      } catch (err) {
        console.error('Discard changes failed:', err);
        return false;
      } finally {
        bookBusySet.delete(bookEl);
        syncAllBookMetaUI();
      }
    }

    function snapshotBookSyncedSignatures() {
      let metaDirty = false;
      for (const b of getBooks()) {
        const st = getBookStatus(b);
        const archived = typeof isArchivedBook === 'function' && isArchivedBook(b);
        if (archived) {
          if (b.dataset.publishedDirty === '1') {
            delete b.dataset.publishedDirty;
            metaDirty = true;
          }
          bookLastSyncedSig.set(b, getBookContentSignature(b));
          continue;
        }
        if (st === 'published') {
          const savedSnap = getPublishedBookSnapshot(b);
          const curSig = getBookContentSignature(b);
          if (savedSnap && savedSnap.signature) {
            bookLastSyncedSig.set(b, savedSnap.signature);
            const isDirtyNow = curSig !== savedSnap.signature;
            if (isDirtyNow && b.dataset.publishedDirty !== '1') {
              b.dataset.publishedDirty = '1';
              metaDirty = true;
            } else if (!isDirtyNow && b.dataset.publishedDirty === '1') {
              delete b.dataset.publishedDirty;
              metaDirty = true;
            }
          } else if (b.dataset.publishedDirty !== '1') {
            recordPublishedBookSnapshot(b);
          }
        } else if (st === 'staged') {
          if (!bookLastSyncedSig.has(b)) {
            bookLastSyncedSig.set(b, getBookContentSignature(b));
          }
        }
      }
      if (metaDirty) syncAllBookMetaUI();
    }

    function isDefaultOrEmptyBookTitle(title) {
      const normalized = String(title || '').trim().toLowerCase();
      return !normalized || normalized === 'untitled';
    }

    function slugifyBookTitle(rawValue) {
      const raw = String(rawValue || '')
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

    function getSlugForBook(bookEl) {
      return slugifyBookTitle(getBookTitle(bookEl) || (bookEl && bookEl.dataset && bookEl.dataset.publishSlug) || '');
    }

    const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const WEEKDAY_LABELS = ['s', 'm', 't', 'w', 't', 'f', 's'];

    function formatYYMMDD(year, month, day) {
      if (!Number.isInteger(year) || year < 2000 || year > 2099) return '';
      if (!Number.isInteger(month) || month < 1 || month > 12) return '';
      if (!Number.isInteger(day) || day < 1 || day > 31) return '';
      const check = new Date(Date.UTC(year, month - 1, day));
      if (
        check.getUTCFullYear() !== year ||
        check.getUTCMonth() !== month - 1 ||
        check.getUTCDate() !== day
      ) {
        return '';
      }
      return (
        String(year % 100).padStart(2, '0') +
        String(month).padStart(2, '0') +
        String(day).padStart(2, '0')
      );
    }

    function formatReadableDateFromYYMMDD(yymmdd) {
      const win = parseYYMMDDWindow(yymmdd);
      if (!win) return '';
      return `${win.year}-${String(win.month).padStart(2, '0')}-${String(win.day).padStart(2, '0')}`;
    }

    function getChicagoYMDFromDate(date) {
      if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
      try {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Chicago',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(date);
        const year = Number(parts.find((p) => p.type === 'year')?.value);
        const month = Number(parts.find((p) => p.type === 'month')?.value);
        const day = Number(parts.find((p) => p.type === 'day')?.value);
        if (Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day)) {
          return { year, month, day };
        }
      } catch {}
      return {
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
      };
    }

    function getChicagoTodayYMD() {
      return (
        getChicagoYMDFromDate(new Date()) || {
          year: new Date().getFullYear(),
          month: new Date().getMonth() + 1,
          day: new Date().getDate(),
        }
      );
    }

    function getBookDateYYMMDD(bookEl) {
      if (!bookEl || !bookEl.dataset) return '';
      const fromTitle = parseYYMMDDWindow(getBookTitle(bookEl));
      if (fromTitle) return fromTitle.slug;
      const fromSlug = parseYYMMDDWindow(bookEl.dataset.publishSlug || '');
      if (fromSlug) return fromSlug.slug;
      if (bookEl.dataset.timedRelease) {
        const ms = Date.parse(bookEl.dataset.timedRelease);
        if (Number.isFinite(ms)) {
          const ymd = getChicagoYMDFromDate(new Date(ms));
          if (ymd) return formatYYMMDD(ymd.year, ymd.month, ymd.day);
        }
      }
      return '';
    }

    function getTakenBookDates(excludeBookEl = null) {
      const taken = new Set();
      for (const other of getBooks()) {
        if (!other || other === excludeBookEl) continue;
        if (getBookStatus(other) === 'unpublished') continue;
        const otherDate = getBookDateYYMMDD(other);
        if (otherDate) taken.add(otherDate);
        const otherSlugWin = parseYYMMDDWindow((other.dataset && other.dataset.publishSlug) || '');
        if (otherSlugWin) taken.add(otherSlugWin.slug);
      }
      return taken;
    }

    function findConflictingBookForDate(bookEl, rawDate) {
      const win = parseYYMMDDWindow(rawDate);
      if (!win) return null;
      const target = win.slug;
      for (const other of getBooks()) {
        if (!other || other === bookEl) continue;
        if (getBookStatus(other) === 'unpublished') continue;
        const otherDate = getBookDateYYMMDD(other);
        if (otherDate && otherDate === target) return other;
        const otherSlug = ((other.dataset && other.dataset.publishSlug) || '').trim();
        if (otherSlug && otherSlug === target) return other;
      }
      return null;
    }

    function findConflictingBookForTitle(bookEl, rawTitle) {
      const cleanTitle = String(rawTitle || '').replace(/[\r\n]+/g, '').trim();
      if (isDefaultOrEmptyBookTitle(cleanTitle)) return null;
      const dateConflict = findConflictingBookForDate(bookEl, cleanTitle);
      if (dateConflict) return dateConflict;
      const lowerTitle = cleanTitle.toLowerCase();
      const targetSlug = slugifyBookTitle(cleanTitle);
      const lowerSlug = targetSlug ? targetSlug.toLowerCase() : '';

      for (const other of getBooks()) {
        if (!other || other === bookEl) continue;
        if (getBookStatus(other) === 'unpublished') continue;
        const otherTitle = getBookTitle(other);
        if (!isDefaultOrEmptyBookTitle(otherTitle) && otherTitle.toLowerCase() === lowerTitle) {
          return other;
        }
        if (lowerSlug) {
          const otherPublishSlug = ((other.dataset && other.dataset.publishSlug) || '').trim().toLowerCase();
          if (otherPublishSlug && otherPublishSlug === lowerSlug) {
            return other;
          }
          const otherDerivedSlug = getSlugForBook(other);
          if (
            !isDefaultOrEmptyBookTitle(otherTitle) &&
            otherDerivedSlug &&
            otherDerivedSlug.toLowerCase() === lowerSlug
          ) {
            return other;
          }
        }
      }
      return null;
    }

    function isSlugOwnedByAnotherBook(slug, bookEl) {
      if (!slug) return false;
      const lowerSlug = String(slug).trim().toLowerCase();
      if (!lowerSlug) return false;
      const bookAlreadyOwns =
        Boolean(bookEl && bookEl.dataset && (bookEl.dataset.publishSlug || '').trim().toLowerCase() === lowerSlug);
      const books = getBooks();
      const bookIdx = bookEl ? books.indexOf(bookEl) : -1;

      for (let i = 0; i < books.length; i++) {
        const other = books[i];
        if (!other || other === bookEl) continue;
        if (getBookStatus(other) === 'unpublished') continue;
        const otherPublishSlug = ((other.dataset && other.dataset.publishSlug) || '').trim().toLowerCase();
        if (otherPublishSlug === lowerSlug) {
          if (!bookAlreadyOwns || i < bookIdx) return true;
        }
        const otherDate = getBookDateYYMMDD(other).toLowerCase();
        if (otherDate && otherDate === lowerSlug) {
          if (!bookAlreadyOwns || i < bookIdx) return true;
        }
        const otherSlug = getSlugForBook(other);
        if (otherSlug && otherSlug.toLowerCase() === lowerSlug) {
          const otherActive = getBookStatus(other) !== 'unpublished';
          if (otherActive && !bookAlreadyOwns) return true;
          if (!bookAlreadyOwns && bookIdx >= 0 && i < bookIdx) return true;
        }
      }
      return false;
    }

    function showDuplicateDateFeedback(targetEl) {
      if (!targetEl) return;
      targetEl.classList.add('book-meta-date-conflict');
      const prevTitle = targetEl.getAttribute('title');
      targetEl.title = 'Another book already has this date';
      if (targetEl._conflictTimer) clearTimeout(targetEl._conflictTimer);
      targetEl._conflictTimer = setTimeout(() => {
        targetEl._conflictTimer = null;
        targetEl.classList.remove('book-meta-date-conflict');
        if (targetEl.title === 'Another book already has this date') {
          if (prevTitle) targetEl.setAttribute('title', prevTitle);
          else targetEl.removeAttribute('title');
        }
      }, 1800);
    }

    function hasBookBeenLive(bookEl) {
      if (!bookEl) return false;
      const status = getBookStatus(bookEl);
      if (status === 'published' || status === 'private') return true;
      if (
        bookEl.dataset &&
        (bookEl.dataset.bookEverLive === '1' || bookEl.dataset.bookPermanent === '1')
      ) {
        return true;
      }
      if (getPublishedBookSnapshot(bookEl)) return true;
      return false;
    }

    function flushBookMetaInputs(bookEl) {
      if (!bookEl || !booksContainer.contains(bookEl)) return false;
      if (metaPopoverEl && metaPopoverEl.parentElement && metaPopoverBookEl === bookEl) {
        return flushMetaPopoverInputs({ recordUndo: false });
      }
      return false;
    }

    async function pushBookStateToWorker(
      bookEl,
      {
        status,
        countdown,
        permanent,
        releaseAt = null,
        expiresAt = null,
        previousSlug = null,
        silent = false,
        skipFlushMeta = false,
      } = {}
    ) {
      if (!bookEl || !booksContainer.contains(bookEl)) return null;
      if (!skipFlushMeta) {
        flushBookMetaInputs(bookEl);
      }
      if (getIsOffline()) {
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
      if (isSlugOwnedByAnotherBook(slug, bookEl)) {
        console.warn(`Blocked publishing "${slug}" because another book already uses this date.`);
        if (!silent) {
          const dateBtn = bookEl.querySelector(':scope > .book-meta > .book-meta-date');
          showDuplicateDateFeedback(dateBtn);
          syncAllBookMetaUI();
        }
        return null;
      }
      const title = getBookTitle(bookEl) || slug;
      const bookId = (bookEl.dataset.bookId || '').trim() || null;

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

        const rawPrevSlug =
          previousSlug ||
          (bookEl.dataset.publishSlug && bookEl.dataset.publishSlug !== slug
            ? bookEl.dataset.publishSlug
            : null);
        const prevSlug =
          rawPrevSlug && !isSlugOwnedByAnotherBook(rawPrevSlug, bookEl) ? rawPrevSlug : null;

        const res = await storage.publishTimedBook({
          slug,
          title,
          bookHtml: flatBook.outerHTML,
          classesCss: getPublishedClassesCss(bookEl),
          colorScheme: colorSchemeMeta.content,
          status,
          countdown: Boolean(countdown),
          permanent: Boolean(permanent),
          privateOnly: status === 'private',
          releaseAt,
          expiresAt,
          previousSlug: prevSlug,
          bookId,
        });

        bookEl.dataset.publishSlug = slug;
        delete bookEl.dataset.explicitUnpublished;
        delete bookEl.dataset.publishedDirty;
        if (status === 'private') {
          bookEl.dataset.explicitPrivate = '1';
        } else {
          delete bookEl.dataset.explicitPrivate;
        }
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

        if (status === 'published') {
          bookEl.dataset.bookEverLive = '1';
          recordPublishedBookSnapshot(bookEl);
        } else {
          bookLastSyncedSig.set(bookEl, getBookContentSignature(bookEl));
        }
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

    function scheduleStagedAutoSync(bookEl, previousSlug = null, { allowLive = false } = {}) {
      if (!bookEl || !booksContainer.contains(bookEl)) return;
      if (bookEl.dataset.explicitPrivate === '1') return;
      const curStatus = getBookStatus(bookEl);
      if (curStatus !== 'staged' && !(allowLive && curStatus === 'published')) return;
      const prevTimer = stagedAutoSyncTimers.get(bookEl);
      if (prevTimer) clearTimeout(prevTimer);
      const timer = setTimeout(() => {
        stagedAutoSyncTimers.delete(bookEl);
        if (!booksContainer.contains(bookEl) || bookEl.dataset.explicitPrivate === '1') return;
        const win = parseYYMMDDWindow(getBookTitle(bookEl));
        const now = Date.now();
        const releaseAt = win ? win.releaseIso : bookEl.dataset.timedRelease || null;
        const expiresAt = win ? win.expiresIso : bookEl.dataset.timedExpires || null;
        const releaseMs = win ? win.releaseMs : Date.parse(releaseAt || '');
        const expireMs = win ? win.expiresMs : Date.parse(expiresAt || '');
        if (!releaseAt || !expiresAt || !Number.isFinite(expireMs) || now >= expireMs) return;
        const targetStatus = Number.isFinite(releaseMs) && now >= releaseMs ? 'published' : 'staged';
        if (targetStatus === 'published' && !allowLive) return;
        void pushBookStateToWorker(bookEl, {
          status: targetStatus,
          countdown: true,
          permanent: false,
          releaseAt,
          expiresAt,
          previousSlug,
          silent: true,
        });
      }, 1500);
      stagedAutoSyncTimers.set(bookEl, timer);
    }

    function scheduleMetaAutoSync(bookEl) {
      if (!bookEl || !booksContainer.contains(bookEl)) return;
      const curStatus = getBookStatus(bookEl);
      if (curStatus === 'staged') {
        scheduleStagedAutoSync(bookEl);
        return;
      }
      if (curStatus !== 'published') return;
      if (bookEl.dataset.publishedDirty === '1') return;
      const prevTimer = metaAutoSyncTimers.get(bookEl);
      if (prevTimer) clearTimeout(prevTimer);
      const timer = setTimeout(() => {
        metaAutoSyncTimers.delete(bookEl);
        if (!booksContainer.contains(bookEl)) return;
        if (getBookStatus(bookEl) !== 'published' || bookEl.dataset.publishedDirty === '1') return;
        if (getIsOffline()) return;
        const user = cloud ? cloud.getCurrentUser() : null;
        if (!user || !user.emailVerified) return;
        const inActive24h = isBookInActiveTimedWindow(bookEl);
        const isPermanent = bookEl.dataset.bookPermanent === '1' || !inActive24h;
        void pushBookStateToWorker(bookEl, {
          status: 'published',
          countdown: inActive24h,
          permanent: inActive24h ? false : isPermanent,
          releaseAt: inActive24h ? bookEl.dataset.timedRelease || null : null,
          expiresAt: inActive24h ? bookEl.dataset.timedExpires || null : null,
          silent: true,
          skipFlushMeta: true,
        });
      }, 1200);
      metaAutoSyncTimers.set(bookEl, timer);
    }

    function trackPublishedAndStagedBookEdits() {
      if (isSharePreview || getIsApplyingCloudState()) return;
      const inArchivesView = document.body.classList.contains('archives-open');
      let metaDirty = false;
      for (const b of getBooks()) {
        const st = getBookStatus(b);
        if (st !== 'staged' && st !== 'published') continue;
        const archived = typeof isArchivedBook === 'function' && isArchivedBook(b);
        if (archived) {
          if (b.dataset.publishedDirty === '1') {
            delete b.dataset.publishedDirty;
            metaDirty = true;
          }
          bookLastSyncedSig.set(b, getBookContentSignature(b));
          continue;
        }
        const sig = getBookContentSignature(b);
        let prev = bookLastSyncedSig.get(b);
        if (prev === undefined) {
          if (st === 'published') {
            const savedSnap = getPublishedBookSnapshot(b);
            if (savedSnap && savedSnap.signature) {
              prev = savedSnap.signature;
              bookLastSyncedSig.set(b, prev);
            } else if (b.dataset.publishedDirty !== '1') {
              recordPublishedBookSnapshot(b);
              continue;
            } else {
              continue;
            }
          } else {
            bookLastSyncedSig.set(b, sig);
            continue;
          }
        }
        if (sig === prev) {
          if (st === 'published' && b.dataset.publishedDirty === '1') {
            delete b.dataset.publishedDirty;
            metaDirty = true;
          }
          continue;
        }
        if (st === 'staged') {
          bookLastSyncedSig.set(b, sig);
          scheduleStagedAutoSync(b);
        } else if (st === 'published' && !inArchivesView) {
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

    function applyBookDateChange(bookEl, rawNextDate, triggerEl = null) {
      if (!bookEl || !booksContainer.contains(bookEl)) return false;
      if (hasBookBeenLive(bookEl)) return false;
      const nextDate = String(rawNextDate || '').trim();
      const prevDate = getBookDateYYMMDD(bookEl);
      const prevTitle = getBookTitle(bookEl);
      const prevStatus = getBookStatus(bookEl);
      const prevSlug = bookEl.dataset.publishSlug || prevDate || prevTitle || null;

      if (nextDate) {
        const nextWin = parseYYMMDDWindow(nextDate);
        if (!nextWin) return false;
        if (findConflictingBookForDate(bookEl, nextWin.slug)) {
          showDuplicateDateFeedback(triggerEl || bookEl.querySelector(':scope > .book-meta > .book-meta-date'));
          return false;
        }
        if (nextWin.slug === prevDate && (prevStatus !== 'unpublished' || bookEl.dataset.explicitUnpublished === '1')) {
          return true;
        }

        const nowMs = Date.now();
        const stayDraftInEditor = prevStatus === 'unpublished' && nextWin.expiresMs > nowMs;
        recordChange(
          () => {
            bookEl.dataset.bookTitle = nextWin.slug;
            if (stayDraftInEditor) {
              delete bookEl.dataset.explicitPrivate;
              delete bookEl.dataset.bookCountdown;
              delete bookEl.dataset.bookPermanent;
              delete bookEl.dataset.timedRelease;
              delete bookEl.dataset.timedExpires;
              bookEl.dataset.explicitUnpublished = '1';
              setBookStatus(bookEl, 'unpublished');
            } else if (nextWin.expiresMs > nowMs) {
              delete bookEl.dataset.explicitUnpublished;
              delete bookEl.dataset.explicitPrivate;
              bookEl.dataset.timedRelease = nextWin.releaseIso;
              bookEl.dataset.timedExpires = nextWin.expiresIso;
              bookEl.dataset.bookCountdown = '1';
              delete bookEl.dataset.bookPermanent;
              const nextSt = nowMs >= nextWin.releaseMs ? 'published' : 'staged';
              if (nextSt === 'published') bookEl.dataset.bookEverLive = '1';
              setBookStatus(bookEl, nextSt);
            } else {
              delete bookEl.dataset.explicitUnpublished;
              bookEl.dataset.timedRelease = nextWin.releaseIso;
              bookEl.dataset.timedExpires = nextWin.expiresIso;
              delete bookEl.dataset.bookCountdown;
              bookEl.dataset.explicitPrivate = '1';
              bookEl.dataset.bookEverLive = '1';
              setBookStatus(bookEl, 'private');
            }
          },
          () => {
            if (!booksContainer.contains(bookEl)) return;
            const u = cloud ? cloud.getCurrentUser() : null;
            const canSyncWorker = Boolean(!getIsOffline() && u && u.emailVerified);
            if (!stayDraftInEditor) {
              if (nextWin.expiresMs > Date.now()) {
                scheduleStagedAutoSync(bookEl, prevSlug && prevSlug !== nextWin.slug ? prevSlug : null, {
                  allowLive: true,
                });
              } else if (canSyncWorker) {
                void pushBookStateToWorker(bookEl, {
                  status: 'private',
                  countdown: false,
                  permanent: false,
                  releaseAt: nextWin.releaseIso,
                  expiresAt: nextWin.expiresIso,
                  previousSlug: prevSlug && prevSlug !== nextWin.slug ? prevSlug : null,
                  silent: true,
                });
              }
            }
            sortBooksByTitleDesc();
            syncTimedBookShelves({ persist: false });
            syncAllBookMetaUI();
            scheduleUpcomingDraftDatesSync({ immediate: true });
            if (!stayDraftInEditor && typeof openBookInShelf === 'function') {
              if (typeof isLiveBook === 'function' && isLiveBook(bookEl)) {
                closeBookMetaPopover({ commit: false });
                openBookInShelf('live', bookEl);
                return;
              }
              if (typeof isArchivedBook === 'function' && isArchivedBook(bookEl)) {
                closeBookMetaPopover({ commit: false });
                openBookInShelf('archives', bookEl);
                return;
              }
            }
            if (isBookMode()) {
              setCurrentBook(bookEl);
              scrollBookCenteredHorizontalInstant(bookEl);
            }
            if (metaPopoverEl && metaPopoverEl.parentElement && metaPopoverBookEl === bookEl) {
              metaPopoverAnchorEl =
                bookEl.querySelector(':scope > .book-meta > .book-meta-date') || metaPopoverAnchorEl;
              renderBookMetaPopover();
            }
          }
        );
        return true;
      }

      // Clearing date: unpublish back to unpublished state
      if (prevStatus === 'unpublished' && !prevDate && !prevTitle) return true;
      const wasInStage = document.body.classList.contains('stage-open');
      recordChange(
        () => {
          delete bookEl.dataset.bookTitle;
          delete bookEl.dataset.timedRelease;
          delete bookEl.dataset.timedExpires;
          delete bookEl.dataset.bookCountdown;
          delete bookEl.dataset.bookPermanent;
          delete bookEl.dataset.explicitPrivate;
          delete bookEl.dataset.publishSlug;
          delete bookEl.dataset.publishedDirty;
          bookEl.dataset.explicitUnpublished = '1';
          setBookStatus(bookEl, 'unpublished');
        },
        () => {
          if (!booksContainer.contains(bookEl)) return;
          const u = cloud ? cloud.getCurrentUser() : null;
          const canSyncWorker = Boolean(!getIsOffline() && u && u.emailVerified);
          if (canSyncWorker && prevSlug && !isSlugOwnedByAnotherBook(prevSlug, bookEl)) {
            void storage.unpublishBook(prevSlug).catch(() => {});
          }
          sortBooksByTitleDesc();
          syncTimedBookShelves({ persist: false });
          syncAllBookMetaUI();
          scheduleUpcomingDraftDatesSync({ immediate: true });
          if (wasInStage && typeof openBookInShelf === 'function') {
            closeBookMetaPopover({ commit: false });
            openBookInShelf('editor', bookEl);
            return;
          }
          if (isBookMode()) {
            setCurrentBook(bookEl);
            scrollBookCenteredHorizontalInstant(bookEl);
          }
          if (metaPopoverEl && metaPopoverEl.parentElement && metaPopoverBookEl === bookEl) {
            metaPopoverAnchorEl = bookEl.querySelector(':scope > .book-meta > .book-meta-date') || metaPopoverAnchorEl;
            renderBookMetaPopover();
          }
        }
      );
      return true;
    }

    function stageBookFromEditor(bookEl) {
      if (!bookEl || !booksContainer.contains(bookEl)) return false;
      if (hasBookBeenLive(bookEl) || getBookStatus(bookEl) !== 'unpublished') return false;
      const dateYYMMDD = getBookDateYYMMDD(bookEl);
      const win = parseYYMMDDWindow(dateYYMMDD);
      const nowMs = Date.now();
      if (!win || win.expiresMs <= nowMs) return false;
      if (findConflictingBookForDate(bookEl, win.slug)) {
        showDuplicateDateFeedback(
          metaPopoverAnchorEl || bookEl.querySelector(':scope > .book-meta > .book-meta-date')
        );
        return false;
      }

      const nextSt = nowMs >= win.releaseMs ? 'published' : 'staged';
      recordChange(
        () => {
          bookEl.dataset.bookTitle = win.slug;
          delete bookEl.dataset.explicitUnpublished;
          delete bookEl.dataset.explicitPrivate;
          delete bookEl.dataset.bookPermanent;
          bookEl.dataset.timedRelease = win.releaseIso;
          bookEl.dataset.timedExpires = win.expiresIso;
          bookEl.dataset.bookCountdown = '1';
          if (nextSt === 'published') bookEl.dataset.bookEverLive = '1';
          setBookStatus(bookEl, nextSt);
        },
        () => {
          if (!booksContainer.contains(bookEl)) return;
          sortBooksByTitleDesc();
          syncTimedBookShelves({ persist: false });
          syncAllBookMetaUI();
          closeBookMetaPopover({ commit: false });
          const u = cloud ? cloud.getCurrentUser() : null;
          if (!getIsOffline() && u && u.emailVerified) {
            void pushBookStateToWorker(bookEl, {
              status: nextSt,
              countdown: true,
              permanent: false,
              releaseAt: win.releaseIso,
              expiresAt: win.expiresIso,
              silent: true,
            });
          }
          if (typeof openBookInShelf === 'function') {
            openBookInShelf(nextSt === 'published' ? 'live' : 'stage', bookEl);
          }
          scheduleUpcomingDraftDatesSync({ immediate: true });
          replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
        }
      );
      return true;
    }

    function unstageBookToEditor(bookEl) {
      if (!bookEl || !booksContainer.contains(bookEl)) return false;
      if (hasBookBeenLive(bookEl)) return false;
      const prevSlug =
        bookEl.dataset.publishSlug || getBookDateYYMMDD(bookEl) || getBookTitle(bookEl) || null;
      recordChange(
        () => {
          delete bookEl.dataset.timedRelease;
          delete bookEl.dataset.timedExpires;
          delete bookEl.dataset.bookCountdown;
          delete bookEl.dataset.bookPermanent;
          delete bookEl.dataset.explicitPrivate;
          delete bookEl.dataset.publishSlug;
          delete bookEl.dataset.publishedDirty;
          bookEl.dataset.explicitUnpublished = '1';
          setBookStatus(bookEl, 'unpublished');
        },
        () => {
          if (!booksContainer.contains(bookEl)) return;
          const u = cloud ? cloud.getCurrentUser() : null;
          const canSyncWorker = Boolean(!getIsOffline() && u && u.emailVerified);
          if (canSyncWorker && prevSlug && !isSlugOwnedByAnotherBook(prevSlug, bookEl)) {
            void storage.unpublishBook(prevSlug).catch(() => {});
          }
          sortBooksByTitleDesc();
          syncTimedBookShelves({ persist: false });
          syncAllBookMetaUI();
          closeBookMetaPopover({ commit: false });
          if (typeof openBookInShelf === 'function') {
            openBookInShelf('editor', bookEl);
          }
          scheduleUpcomingDraftDatesSync({ immediate: true });
          replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
        }
      );
      return true;
    }

    // Shared minimalist book metadata edit popover (date picker + title + authors + description)
    let metaPopoverEl = null;
    let metaPopoverBookEl = null;
    let metaPopoverAnchorEl = null;
    let metaPopoverViewYear = 2026;
    let metaPopoverViewMonth = 1;
    let metaPopoverListenersBound = false;
    let metaPopoverFields = null;

    async function publishCopiedBookAsOriginalsShare(copiedHtml) {
      if (!copiedHtml || typeof copiedHtml !== 'string') return null;
      const u = cloud ? cloud.getCurrentUser() : null;
      if (!u || !u.emailVerified || getIsOffline() || typeof cloud.publishShare !== 'function') {
        throw new Error('Sign in to save a pasted book as a link');
      }
      const wrapper = document.createElement('div');
      wrapper.appendChild(parseHtmlForLiveDom(copiedHtml));
      const tempBook = wrapper.querySelector('.book');
      if (!tempBook) return null;
      storage.hydrateImages(tempBook);
      await storage.uploadLocalImagesInRoot(tempBook);
      const flatBook = buildFlattenedBookElement(tempBook, {
        includeSignatureMarkers: false,
        forPublish: true,
        flattenGroups: true,
      });
      if (!flatBook) return null;
      const firstInput = tempBook.querySelector(INPUT_SELECTOR);
      const firstText = firstInput ? (firstInput.textContent || '').trim() : '';
      const rawTitle =
        getBookName(tempBook) || getBookTitle(tempBook) || firstText || 'Originals';
      const shareId = await cloud.publishShare({
        shareId: null,
        title: rawTitle.slice(0, 120),
        bookHtml: flatBook.outerHTML,
        classesCss: getPublishedClassesCss(tempBook),
        colorScheme: colorSchemeMeta.content,
      });
      if (!shareId) return null;
      return `?share=${shareId}`;
    }

    function flushMetaPopoverInputs({
      recordUndo = true,
      onBeforeCommit = null,
      onAfterCommit = null,
    } = {}) {
      const bookEl = metaPopoverBookEl;
      if (!bookEl || !booksContainer.contains(bookEl) || !metaPopoverFields) return false;
      const { nameInput, authorsInput, descInput, originalsInput, initial } = metaPopoverFields;
      const rawNextName = nameInput ? normalizeBookMetaLine(nameInput.value) : getBookName(bookEl);
      const nextName =
        rawNextName && typeof ensureUniqueBookName === 'function'
          ? ensureUniqueBookName(rawNextName, bookEl)
          : rawNextName;
      const nextAuthors = authorsInput ? normalizeBookMetaLine(authorsInput.value) : getBookAuthors(bookEl);
      const nextDesc = descInput ? normalizeBookDescription(descInput.value) : getBookDescription(bookEl);
      const nextOriginals = originalsInput && !originalsInput.disabled
        ? normalizeBookOriginals(originalsInput.value)
        : getBookOriginals(bookEl);

      if (nameInput) nameInput.value = nextName;
      if (authorsInput) authorsInput.value = nextAuthors;
      if (descInput) descInput.value = nextDesc;
      if (originalsInput && !originalsInput.disabled) originalsInput.value = nextOriginals;

      const changed =
        nextName !== initial.name ||
        nextAuthors !== initial.authors ||
        nextDesc !== initial.description ||
        nextOriginals !== initial.originals;

      if (!changed && !onBeforeCommit) return false;

      if (recordUndo) {
        // Restore initial values before recordChange so undo cleanly reverts to them
        if (initial.name) bookEl.dataset.bookName = initial.name;
        else delete bookEl.dataset.bookName;
        if (initial.authors) bookEl.dataset.bookAuthors = initial.authors;
        else delete bookEl.dataset.bookAuthors;
        if (initial.description) bookEl.dataset.bookDescription = initial.description;
        else delete bookEl.dataset.bookDescription;
        if (initial.originals) bookEl.dataset.bookOriginals = initial.originals;
        else delete bookEl.dataset.bookOriginals;

        recordChange(
          () => {
            if (nextName) bookEl.dataset.bookName = nextName;
            else delete bookEl.dataset.bookName;
            if (nextAuthors) bookEl.dataset.bookAuthors = nextAuthors;
            else delete bookEl.dataset.bookAuthors;
            if (nextDesc) bookEl.dataset.bookDescription = nextDesc;
            else delete bookEl.dataset.bookDescription;
            if (nextOriginals) bookEl.dataset.bookOriginals = nextOriginals;
            else delete bookEl.dataset.bookOriginals;
            if (typeof onBeforeCommit === 'function') onBeforeCommit();
          },
          () => {
            if (typeof onAfterCommit === 'function') onAfterCommit();
            if (typeof onBookMetaChanged === 'function') onBookMetaChanged(bookEl);
            if (booksContainer.contains(bookEl)) {
              scheduleMetaAutoSync(bookEl);
            }
          }
        );
      } else {
        if (nextName) bookEl.dataset.bookName = nextName;
        else delete bookEl.dataset.bookName;
        if (nextAuthors) bookEl.dataset.bookAuthors = nextAuthors;
        else delete bookEl.dataset.bookAuthors;
        if (nextDesc) bookEl.dataset.bookDescription = nextDesc;
        else delete bookEl.dataset.bookDescription;
        if (nextOriginals) bookEl.dataset.bookOriginals = nextOriginals;
        else delete bookEl.dataset.bookOriginals;
        if (typeof onBeforeCommit === 'function') onBeforeCommit();
        if (typeof onAfterCommit === 'function') onAfterCommit();
        if (typeof onBookMetaChanged === 'function') onBookMetaChanged(bookEl);
        trackPublishedAndStagedBookEdits();
        replaceCurrentSnapshot({ immediateSave: false, syncCloud: true });
        if (booksContainer.contains(bookEl)) {
          scheduleMetaAutoSync(bookEl);
        }
      }

      initial.name = nextName;
      initial.authors = nextAuthors;
      initial.description = nextDesc;
      initial.originals = nextOriginals;
      return true;
    }

    function closeBookMetaPopover({ commit = true } = {}) {
      if (commit && metaPopoverEl && metaPopoverEl.parentElement && metaPopoverBookEl) {
        flushMetaPopoverInputs({ recordUndo: true });
      }
      if (metaPopoverEl && metaPopoverEl.parentElement) {
        metaPopoverEl.remove();
      }
      if (metaPopoverAnchorEl) {
        metaPopoverAnchorEl.setAttribute('aria-expanded', 'false');
      }
      metaPopoverBookEl = null;
      metaPopoverAnchorEl = null;
      metaPopoverFields = null;
    }

    function positionBookMetaPopover() {
      if (!metaPopoverEl || !metaPopoverAnchorEl || !document.body.contains(metaPopoverAnchorEl)) {
        closeBookMetaPopover({ commit: true });
        return;
      }
      const rect = metaPopoverAnchorEl.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth || 360;
      const vh = window.innerHeight || document.documentElement.clientHeight || 640;
      const pad = 8;
      const pw = metaPopoverEl.offsetWidth || 236;
      const ph = metaPopoverEl.offsetHeight || 260;

      let left = rect.left + rect.width / 2 - pw / 2;
      left = Math.max(pad, Math.min(vw - pw - pad, left));

      let top = rect.bottom + 6;
      if (top + ph > vh - pad && rect.top - ph - 6 >= pad) {
        top = rect.top - ph - 6;
      } else if (top + ph > vh - pad) {
        top = Math.max(pad, vh - ph - pad);
      }

      metaPopoverEl.style.left = `${Math.round(left)}px`;
      metaPopoverEl.style.top = `${Math.round(top)}px`;
    }

    function ensureMetaPopoverListeners() {
      if (metaPopoverListenersBound) return;
      metaPopoverListenersBound = true;
      document.addEventListener(
        'pointerdown',
        (e) => {
          if (!metaPopoverEl || !metaPopoverEl.parentElement) return;
          const target = e.target;
          if (metaPopoverEl.contains(target)) return;
          if (metaPopoverAnchorEl && metaPopoverAnchorEl.contains(target)) return;
          closeBookMetaPopover({ commit: true });
        },
        true
      );
      document.addEventListener(
        'keydown',
        (e) => {
          if (!metaPopoverEl || !metaPopoverEl.parentElement) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            const anchorToFocus = metaPopoverAnchorEl;
            closeBookMetaPopover({ commit: true });
            if (anchorToFocus && document.body.contains(anchorToFocus)) {
              anchorToFocus.focus({ preventScroll: true });
            }
          }
        },
        true
      );
      window.addEventListener('resize', () => {
        if (metaPopoverEl && metaPopoverEl.parentElement) positionBookMetaPopover();
      });
      if (booksContainer) {
        booksContainer.addEventListener(
          'scroll',
          () => {
            if (metaPopoverEl && metaPopoverEl.parentElement) closeBookMetaPopover({ commit: true });
          },
          { passive: true }
        );
      }
    }

    function renderBookMetaPopover() {
      if (!metaPopoverEl || !metaPopoverBookEl) return;
      const bookEl = metaPopoverBookEl;
      const status = getBookStatus(bookEl);
      const dateYYMMDD = getBookDateYYMMDD(bookEl);
      const dateLocked = hasBookBeenLive(bookEl);
      const inActive24h = isBookInActiveTimedWindow(bookEl);
      const isPermanent = bookEl.dataset.bookPermanent === '1';
      const isDirtyLive = status === 'published' && bookEl.dataset.publishedDirty === '1';
      const isBusy = bookBusySet.has(bookEl);
      const user = cloud ? cloud.getCurrentUser() : null;
      const canRemote = Boolean(!getIsOffline() && user && user.emailVerified);

      const statusLabel = isBusy
        ? '...'
        : status === 'published' && inActive24h
          ? 'live'
          : status === 'staged'
            ? 'staged'
            : status === 'published'
              ? 'public'
              : status === 'private'
                ? 'private'
                : '';

      metaPopoverEl.innerHTML = '';

      // 1. Date section (uneditable if the book has been live; inline calendar picker otherwise)
      const dateSection = document.createElement('div');
      dateSection.className = 'book-meta-popover-section';

      const dateHeadRow = document.createElement('div');
      dateHeadRow.className = 'book-meta-popover-label-row';
      const dateLabel = document.createElement('span');
      dateLabel.className = 'book-meta-popover-label';
      dateLabel.textContent = 'date';
      dateHeadRow.appendChild(dateLabel);
      if (statusLabel) {
        const statusSpan = document.createElement('span');
        statusSpan.className = 'book-meta-popover-status';
        statusSpan.textContent = statusLabel;
        dateHeadRow.appendChild(statusSpan);
      }
      dateSection.appendChild(dateHeadRow);

      if (dateLocked) {
        const readOnlyEl = document.createElement('div');
        readOnlyEl.className = 'book-meta-popover-date-readonly';
        const readable = dateYYMMDD ? formatReadableDateFromYYMMDD(dateYYMMDD) : '';
        readOnlyEl.textContent = dateYYMMDD
          ? readable
            ? `${dateYYMMDD} (${readable})`
            : dateYYMMDD
          : getBookTitle(bookEl) || '—';
        readOnlyEl.title = 'Date cannot be edited once a book has been live';
        dateSection.appendChild(readOnlyEl);
      } else {
        const todayYMD = getChicagoTodayYMD();
        const todayYYMMDD = formatYYMMDD(todayYMD.year, todayYMD.month, todayYMD.day);
        const takenDates = getTakenBookDates(bookEl);

        const dateValRow = document.createElement('div');
        dateValRow.className = 'book-meta-popover-date-current';
        const valText = document.createElement('span');
        const readable = dateYYMMDD ? formatReadableDateFromYYMMDD(dateYYMMDD) : '';
        valText.textContent = dateYYMMDD ? `${dateYYMMDD} (${readable})` : 'none';
        dateValRow.appendChild(valText);
        if (dateYYMMDD) {
          const clearBtn = document.createElement('button');
          clearBtn.type = 'button';
          clearBtn.className = 'book-date-picker-action';
          clearBtn.textContent = 'clear';
          clearBtn.title = 'Remove date';
          clearBtn.disabled = isBusy;
          clearBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (bookBusySet.has(bookEl)) return;
            flushMetaPopoverInputs({ recordUndo: false });
            applyBookDateChange(bookEl, '', metaPopoverAnchorEl);
          });
          dateValRow.appendChild(clearBtn);
        }
        dateSection.appendChild(dateValRow);

        const calWrap = document.createElement('div');
        calWrap.className = 'book-date-picker-inline';

        const header = document.createElement('div');
        header.className = 'book-date-picker-header';

        const makeNavBtn = (label, ariaLabel, deltaMonths) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'book-date-picker-nav';
          b.textContent = label;
          b.setAttribute('aria-label', ariaLabel);
          b.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            flushMetaPopoverInputs({ recordUndo: false });
            let total = metaPopoverViewYear * 12 + (metaPopoverViewMonth - 1) + deltaMonths;
            const minTotal = 2000 * 12;
            const maxTotal = 2099 * 12 + 11;
            total = Math.max(minTotal, Math.min(maxTotal, total));
            metaPopoverViewYear = Math.floor(total / 12);
            metaPopoverViewMonth = (total % 12) + 1;
            renderBookMetaPopover();
          });
          return b;
        };

        const prevYearBtn = makeNavBtn('«', 'Previous year', -12);
        const prevMonthBtn = makeNavBtn('‹', 'Previous month', -1);
        const labelEl = document.createElement('div');
        labelEl.className = 'book-date-picker-month';
        labelEl.textContent = `${MONTH_NAMES[metaPopoverViewMonth - 1]} ${metaPopoverViewYear}`;
        const nextMonthBtn = makeNavBtn('›', 'Next month', 1);
        const nextYearBtn = makeNavBtn('»', 'Next year', 12);

        header.append(prevYearBtn, prevMonthBtn, labelEl, nextMonthBtn, nextYearBtn);
        calWrap.appendChild(header);

        const weekdays = document.createElement('div');
        weekdays.className = 'book-date-picker-weekdays';
        for (const wd of WEEKDAY_LABELS) {
          const cell = document.createElement('div');
          cell.className = 'book-date-picker-weekday';
          cell.textContent = wd;
          weekdays.appendChild(cell);
        }
        calWrap.appendChild(weekdays);

        const grid = document.createElement('div');
        grid.className = 'book-date-picker-grid';
        const firstWeekday = new Date(Date.UTC(metaPopoverViewYear, metaPopoverViewMonth - 1, 1)).getUTCDay();
        const daysInMonth = new Date(Date.UTC(metaPopoverViewYear, metaPopoverViewMonth, 0)).getUTCDate();

        for (let i = 0; i < firstWeekday; i++) {
          const empty = document.createElement('div');
          empty.className = 'book-date-picker-empty';
          grid.appendChild(empty);
        }

        for (let day = 1; day <= daysInMonth; day++) {
          const yymmdd = formatYYMMDD(metaPopoverViewYear, metaPopoverViewMonth, day);
          const dayBtn = document.createElement('button');
          dayBtn.type = 'button';
          dayBtn.className = 'book-date-picker-day';
          dayBtn.textContent = String(day);
          if (yymmdd === dateYYMMDD) {
            dayBtn.classList.add('selected');
            dayBtn.setAttribute('aria-pressed', 'true');
          }
          if (yymmdd === todayYYMMDD) {
            dayBtn.classList.add('today');
          }
          if (takenDates.has(yymmdd)) {
            dayBtn.classList.add('taken');
            dayBtn.disabled = true;
            dayBtn.title = 'Another book already has this date';
          } else {
            dayBtn.disabled = isBusy;
            dayBtn.title = formatReadableDateFromYYMMDD(yymmdd);
            dayBtn.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              if (bookBusySet.has(bookEl)) return;
              flushMetaPopoverInputs({ recordUndo: false });
              applyBookDateChange(bookEl, yymmdd, metaPopoverAnchorEl);
            });
          }
          grid.appendChild(dayBtn);
        }
        calWrap.appendChild(grid);

        const calFoot = document.createElement('div');
        calFoot.className = 'book-date-picker-footer';
        const todayBtn = document.createElement('button');
        todayBtn.type = 'button';
        todayBtn.className = 'book-date-picker-action';
        todayBtn.textContent = 'today';
        todayBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          flushMetaPopoverInputs({ recordUndo: false });
          metaPopoverViewYear = todayYMD.year;
          metaPopoverViewMonth = todayYMD.month;
          renderBookMetaPopover();
        });
        calFoot.appendChild(todayBtn);
        calWrap.appendChild(calFoot);

        dateSection.appendChild(calWrap);
      }

      metaPopoverEl.appendChild(dateSection);

      // Helper for live + undoable text fields
      const initial = {
        name: getBookName(bookEl),
        authors: getBookAuthors(bookEl),
        description: getBookDescription(bookEl),
        originals: getBookOriginals(bookEl),
      };

      let originalsOpenLink = null;
      const syncOriginalsOpenLink = (rawVal) => {
        if (!originalsOpenLink) return;
        const href = resolveOriginalsHref(rawVal);
        if (href) {
          originalsOpenLink.href = href;
          originalsOpenLink.hidden = false;
        } else {
          originalsOpenLink.removeAttribute('href');
          originalsOpenLink.hidden = true;
        }
      };

      const onLiveFieldInput = () => {
        if (!metaPopoverFields || !booksContainer.contains(bookEl)) return;
        const liveName = normalizeBookMetaLine(metaPopoverFields.nameInput.value);
        if (liveName) bookEl.dataset.bookName = liveName;
        else delete bookEl.dataset.bookName;

        const liveAuthors = normalizeBookMetaLine(metaPopoverFields.authorsInput.value);
        if (liveAuthors) bookEl.dataset.bookAuthors = liveAuthors;
        else delete bookEl.dataset.bookAuthors;

        const liveDesc = normalizeBookDescription(metaPopoverFields.descInput.value);
        if (liveDesc) bookEl.dataset.bookDescription = liveDesc;
        else delete bookEl.dataset.bookDescription;

        if (!metaPopoverFields.originalsInput.disabled) {
          const liveOriginals = normalizeBookOriginals(metaPopoverFields.originalsInput.value);
          if (liveOriginals) bookEl.dataset.bookOriginals = liveOriginals;
          else delete bookEl.dataset.bookOriginals;
          syncOriginalsOpenLink(liveOriginals);
        }

        trackPublishedAndStagedBookEdits();
        if (typeof onBookMetaChanged === 'function') onBookMetaChanged(bookEl);
        replaceCurrentSnapshot({ immediateSave: false, syncCloud: true });
        scheduleMetaAutoSync(bookEl);
      };

      const onFieldBlur = () => {
        flushMetaPopoverInputs({ recordUndo: true });
      };

      const bindFieldKeys = (el, { isTextarea = false } = {}) => {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') return; // handled by popover listener
          e.stopPropagation();
          if (!isTextarea && e.key === 'Enter') {
            e.preventDefault();
            el.blur();
          } else if (isTextarea && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            el.blur();
          }
        });
        el.addEventListener('keyup', (e) => e.stopPropagation());
      };

      const makeLabeledField = (labelText, inputEl, extraHeadEl = null) => {
        const section = document.createElement('div');
        section.className = 'book-meta-popover-section';
        if (extraHeadEl) {
          const headRow = document.createElement('div');
          headRow.className = 'book-meta-popover-label-row';
          const textSpan = document.createElement('span');
          textSpan.className = 'book-meta-popover-label';
          textSpan.textContent = labelText;
          headRow.appendChild(textSpan);
          headRow.appendChild(extraHeadEl);
          section.appendChild(headRow);
          section.appendChild(inputEl);
          return section;
        }
        const label = document.createElement('label');
        label.className = 'book-meta-popover-label';
        const textSpan = document.createElement('span');
        textSpan.className = 'book-meta-popover-label-text';
        textSpan.textContent = labelText;
        label.appendChild(textSpan);
        label.appendChild(inputEl);
        section.appendChild(label);
        return section;
      };

      // 2. Title field
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'book-meta-field-input';
      nameInput.placeholder = 'title';
      nameInput.autocomplete = 'off';
      nameInput.value = initial.name;
      nameInput.addEventListener('input', onLiveFieldInput);
      nameInput.addEventListener('blur', onFieldBlur);
      bindFieldKeys(nameInput);
      metaPopoverEl.appendChild(makeLabeledField('title', nameInput));

      // 3. Authors field
      const authorsInput = document.createElement('input');
      authorsInput.type = 'text';
      authorsInput.className = 'book-meta-field-input';
      authorsInput.placeholder = 'authors';
      authorsInput.autocomplete = 'off';
      authorsInput.value = initial.authors;
      authorsInput.addEventListener('input', onLiveFieldInput);
      authorsInput.addEventListener('blur', onFieldBlur);
      bindFieldKeys(authorsInput);
      metaPopoverEl.appendChild(makeLabeledField('authors', authorsInput));

      // 4. Description field
      const descInput = document.createElement('textarea');
      descInput.className = 'book-meta-field-textarea';
      descInput.rows = 3;
      descInput.placeholder = 'description';
      descInput.autocomplete = 'off';
      descInput.value = initial.description;
      descInput.addEventListener('input', onLiveFieldInput);
      descInput.addEventListener('blur', onFieldBlur);
      bindFieldKeys(descInput, { isTextarea: true });
      metaPopoverEl.appendChild(makeLabeledField('description', descInput));

      // 5. Originals field (accepts share link or pasted book -> auto-saves as persistent share link)
      originalsOpenLink = document.createElement('a');
      originalsOpenLink.className = 'book-meta-popover-link';
      originalsOpenLink.textContent = 'open';
      originalsOpenLink.target = '_blank';
      originalsOpenLink.rel = 'noopener noreferrer';
      originalsOpenLink.hidden = true;
      syncOriginalsOpenLink(initial.originals);

      const originalsInputWrap = document.createElement('div');
      originalsInputWrap.className = 'book-meta-field-input-wrap';

      const originalsInput = document.createElement('input');
      originalsInput.type = 'text';
      originalsInput.className = 'book-meta-field-input';
      originalsInput.placeholder = 'paste book or share link';
      originalsInput.autocomplete = 'off';
      originalsInput.setAttribute('aria-label', 'Originals link');
      originalsInput.value = initial.originals;

      const originalsCheckEl = document.createElement('span');
      originalsCheckEl.className = 'book-meta-originals-check';
      originalsCheckEl.setAttribute('aria-hidden', 'true');
      originalsCheckEl.hidden = true;
      const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      checkSvg.setAttribute('viewBox', '0 0 24 24');
      checkSvg.setAttribute('fill', 'none');
      checkSvg.setAttribute('stroke', 'currentColor');
      checkSvg.setAttribute('stroke-width', '2.25');
      checkSvg.setAttribute('stroke-linecap', 'round');
      checkSvg.setAttribute('stroke-linejoin', 'round');
      const checkPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      checkPath.setAttribute('d', 'M20 6 9 17l-5-5');
      checkSvg.appendChild(checkPath);
      originalsCheckEl.appendChild(checkSvg);
      originalsInputWrap.append(originalsInput, originalsCheckEl);

      const setOriginalsCheckVisible = (visible) => {
        const show = Boolean(visible);
        originalsCheckEl.hidden = !show;
        originalsInputWrap.classList.toggle('has-check', show);
      };

      originalsInput.addEventListener('input', () => {
        setOriginalsCheckVisible(false);
        onLiveFieldInput();
      });
      originalsInput.addEventListener('blur', onFieldBlur);
      originalsInput.addEventListener('paste', (e) => {
        const pastedBook =
          typeof getCopiedBookFromPaste === 'function'
            ? getCopiedBookFromPaste(e.clipboardData)
            : null;
        if (!pastedBook || !pastedBook.html) {
          const pastedText = e.clipboardData ? e.clipboardData.getData('text/plain') || '' : '';
          const normalized = normalizeBookOriginals(pastedText);
          const isFullReplace =
            !originalsInput.value ||
            (originalsInput.selectionStart === 0 &&
              originalsInput.selectionEnd === originalsInput.value.length);
          if (normalized && isFullReplace && (normalized.startsWith('?share=') || /^https?:\/\//i.test(normalized))) {
            e.preventDefault();
            e.stopPropagation();
            setOriginalsCheckVisible(false);
            originalsInput.disabled = true;
            originalsInput.value = '...';
            setTimeout(() => {
              originalsInput.disabled = false;
              originalsInput.value = normalized;
              setOriginalsCheckVisible(true);
              if (booksContainer.contains(bookEl)) {
                syncOriginalsOpenLink(normalized);
                if (
                  metaPopoverBookEl === bookEl &&
                  metaPopoverFields &&
                  metaPopoverFields.originalsInput === originalsInput
                ) {
                  bookEl.dataset.bookOriginals = normalized;
                  flushMetaPopoverInputs({ recordUndo: true });
                } else {
                  recordChange(
                    () => {
                      bookEl.dataset.bookOriginals = normalized;
                    },
                    () => {
                      if (typeof onBookMetaChanged === 'function') onBookMetaChanged(bookEl);
                      scheduleMetaAutoSync(bookEl);
                    }
                  );
                }
              }
            }, 220);
          }
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const prevVal = originalsInput.value;
        setOriginalsCheckVisible(false);
        originalsInput.disabled = true;
        originalsInput.value = '...';
        void publishCopiedBookAsOriginalsShare(pastedBook.html)
          .then((shareUrl) => {
            originalsInput.disabled = false;
            if (!shareUrl) {
              originalsInput.value = prevVal;
              return;
            }
            originalsInput.value = shareUrl;
            setOriginalsCheckVisible(true);
            if (booksContainer.contains(bookEl)) {
              syncOriginalsOpenLink(shareUrl);
              let removedCutBook = false;
              const consumeCut = () => {
                if (
                  pastedBook.isCut &&
                  pastedBook.clipId &&
                  typeof consumeCutBookForOriginalsPaste === 'function'
                ) {
                  removedCutBook = Boolean(
                    consumeCutBookForOriginalsPaste(
                      pastedBook.clipId,
                      bookEl,
                      pastedBook.bookItemIndex
                    )
                  );
                }
              };
              const afterConsumeCut = () => {
                if (
                  removedCutBook &&
                  metaPopoverEl &&
                  metaPopoverEl.parentElement &&
                  metaPopoverBookEl === bookEl
                ) {
                  positionBookMetaPopover();
                }
              };
              if (
                metaPopoverBookEl === bookEl &&
                metaPopoverFields &&
                metaPopoverFields.originalsInput === originalsInput
              ) {
                bookEl.dataset.bookOriginals = shareUrl;
                flushMetaPopoverInputs({
                  recordUndo: true,
                  onBeforeCommit: pastedBook.isCut ? consumeCut : null,
                  onAfterCommit: pastedBook.isCut ? afterConsumeCut : null,
                });
              } else {
                recordChange(
                  () => {
                    bookEl.dataset.bookOriginals = shareUrl;
                    consumeCut();
                  },
                  () => {
                    afterConsumeCut();
                    if (typeof onBookMetaChanged === 'function') onBookMetaChanged(bookEl);
                    scheduleMetaAutoSync(bookEl);
                  }
                );
              }
            }
          })
          .catch((err) => {
            console.error('Failed to save pasted book for originals:', err);
            originalsInput.disabled = false;
            originalsInput.value = prevVal;
            setOriginalsCheckVisible(false);
            originalsInput.placeholder = 'sign in to paste book';
            setTimeout(() => {
              if (originalsInput.placeholder === 'sign in to paste book') {
                originalsInput.placeholder = 'paste book or share link';
              }
            }, 2500);
          });
      });
      bindFieldKeys(originalsInput);
      metaPopoverEl.appendChild(makeLabeledField('originals', originalsInputWrap, originalsOpenLink));

      metaPopoverFields = { nameInput, authorsInput, descInput, originalsInput, initial };

      // 6. Stage / Unstage / Reimport / Dirty live actions below originals
      const isBookArchived = typeof isArchivedBook === 'function' && isArchivedBook(bookEl);
      const isBookStaged = typeof isStagedBook === 'function' && isStagedBook(bookEl);
      const isBookLive = typeof isLiveBook === 'function' && isLiveBook(bookEl);
      const inReaderShelf = document.body.classList.contains('archives-open');
      const showStageAction =
        status === 'unpublished' && !isBookArchived && !isBookStaged && !isBookLive && !inReaderShelf;
      const showUnstageAction = isBookStaged && !dateLocked;
      const showDirtyLiveActions =
        status === 'published' &&
        isDirtyLive &&
        !isBookArchived &&
        !isBookLive &&
        !isBookStaged &&
        !inReaderShelf;
      const showReimportAction =
        isBookArchived &&
        typeof reimportArchivedBookToEditor === 'function';

      if (showStageAction || showUnstageAction || showDirtyLiveActions || showReimportAction) {
        const actionsRow = document.createElement('div');
        actionsRow.className = 'book-meta-popover-actions';

        const makeActionBtn = (label, onClick, { disabled = false, titleText = '' } = {}) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'book-meta-popover-btn';
          btn.textContent = label;
          if (titleText) btn.title = titleText;
          btn.disabled = disabled || isBusy;
          btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (btn.disabled) return;
            flushMetaPopoverInputs({ recordUndo: true });
            onClick();
          });
          return btn;
        };

        if (showStageAction) {
          const stageWin = parseYYMMDDWindow(dateYYMMDD);
          const canStage = Boolean(stageWin && stageWin.expiresMs > Date.now());
          actionsRow.appendChild(
            makeActionBtn(
              'stage',
              () => {
                stageBookFromEditor(bookEl);
              },
              {
                disabled: !canStage,
                titleText: canStage ? 'Move this book to stage' : 'Pick a release date first',
              }
            )
          );
        }

        if (showUnstageAction) {
          actionsRow.appendChild(
            makeActionBtn(
              'unstage',
              () => {
                unstageBookToEditor(bookEl);
              },
              { titleText: 'Move this book back to edit' }
            )
          );
        }

        if (showDirtyLiveActions) {
          actionsRow.appendChild(
            makeActionBtn(
              'republish',
              () => {
                const keepWindow = inActive24h;
                void pushBookStateToWorker(bookEl, {
                  status: 'published',
                  countdown: keepWindow,
                  permanent: keepWindow ? false : isPermanent || true,
                  releaseAt: keepWindow ? bookEl.dataset.timedRelease : null,
                  expiresAt: keepWindow ? bookEl.dataset.timedExpires : null,
                }).then(() => {
                  if (metaPopoverEl && metaPopoverEl.parentElement && metaPopoverBookEl === bookEl) {
                    renderBookMetaPopover();
                  }
                });
              },
              { disabled: !canRemote, titleText: 'Push edits to live published book' }
            )
          );

          const hasLocalSnapshot = Boolean(getPublishedBookSnapshot(bookEl));
          actionsRow.appendChild(
            makeActionBtn(
              'discard changes',
              () => {
                closeBookMetaPopover({ commit: false });
                void discardPublishedBookChanges(bookEl);
              },
              { disabled: !hasLocalSnapshot && !canRemote, titleText: 'Revert to last published state' }
            )
          );
        }

        if (showReimportAction) {
          actionsRow.appendChild(
            makeActionBtn(
              'reimport to editor',
              () => {
                closeBookMetaPopover({ commit: true });
                reimportArchivedBookToEditor(bookEl);
              },
              { titleText: 'Copy this archived book into the editor as a new draft' }
            )
          );
        }

        metaPopoverEl.appendChild(actionsRow);
      }

      positionBookMetaPopover();
    }

    function openBookMetaPopover(bookEl, anchorEl) {
      if (!bookEl || !anchorEl || !booksContainer.contains(bookEl)) return;
      if (
        metaPopoverEl &&
        metaPopoverEl.parentElement &&
        metaPopoverBookEl === bookEl &&
        metaPopoverAnchorEl === anchorEl
      ) {
        closeBookMetaPopover({ commit: true });
        return;
      }
      closeBookMetaPopover({ commit: true });
      ensureMetaPopoverListeners();

      if (!metaPopoverEl) {
        metaPopoverEl = document.createElement('div');
        metaPopoverEl.className = 'book-meta-popover';
        metaPopoverEl.setAttribute('role', 'dialog');
        metaPopoverEl.setAttribute('aria-label', 'Edit book details');
        const stopPopover = (e) => e.stopPropagation();
        metaPopoverEl.addEventListener('mousedown', stopPopover);
        metaPopoverEl.addEventListener('pointerdown', stopPopover);
        metaPopoverEl.addEventListener('click', stopPopover);
        metaPopoverEl.addEventListener('dblclick', stopPopover);
        metaPopoverEl.addEventListener('wheel', stopPopover, { passive: true });
        metaPopoverEl.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') e.stopPropagation();
        });
        metaPopoverEl.addEventListener('keyup', stopPopover);
      }

      metaPopoverBookEl = bookEl;
      metaPopoverAnchorEl = anchorEl;
      metaPopoverAnchorEl.setAttribute('aria-expanded', 'true');

      const existingDate = getBookDateYYMMDD(bookEl);
      const existingWin = parseYYMMDDWindow(existingDate);
      if (existingWin) {
        metaPopoverViewYear = existingWin.year;
        metaPopoverViewMonth = existingWin.month;
      } else {
        const todayYMD = getChicagoTodayYMD();
        metaPopoverViewYear = todayYMD.year;
        metaPopoverViewMonth = todayYMD.month;
      }

      document.body.appendChild(metaPopoverEl);
      renderBookMetaPopover();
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
      const hasListedStatus = status === 'published' || status === 'private' || status === 'staged';
      const dateYYMMDD = getBookDateYYMMDD(bookEl);
      const isBusy = bookBusySet.has(bookEl);

      // Keep only the single date (or '...') trigger above the book
      let dateBtn = metaEl.querySelector(':scope > .book-meta-date');
      for (const child of Array.from(metaEl.children)) {
        if (child !== dateBtn) child.remove();
      }
      if (!dateBtn) {
        dateBtn = document.createElement('button');
        dateBtn.type = 'button';
        dateBtn.className = 'book-meta-date';
        dateBtn.setAttribute('aria-haspopup', 'dialog');
        dateBtn.setAttribute('aria-expanded', 'false');
        dateBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        dateBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (bookBusySet.has(bookEl)) return;
          openBookMetaPopover(bookEl, dateBtn);
        });
        dateBtn.addEventListener('keydown', (e) => {
          e.stopPropagation();
        });
        metaEl.appendChild(dateBtn);
      }

      const displayDate = dateYYMMDD
        ? dateYYMMDD
        : hasListedStatus && !isDefaultOrEmptyBookTitle(title)
          ? title
          : '...';
      const hasDateText = displayDate !== '...';
      if (dateBtn.textContent !== displayDate) {
        dateBtn.textContent = displayDate;
      }
      dateBtn.classList.toggle('is-empty', !hasDateText);
      dateBtn.setAttribute('aria-label', hasDateText ? `Edit book ${displayDate}` : 'Pick date and edit book details');
      const readableDate = dateYYMMDD ? formatReadableDateFromYYMMDD(dateYYMMDD) : '';
      const nextTooltip = readableDate
        ? `${readableDate} — click to edit book details`
        : 'Click to pick date and edit book details';
      if (!dateBtn.classList.contains('book-meta-date-conflict')) {
        dateBtn.title = nextTooltip;
      }
      dateBtn.disabled = isBusy;
      dateBtn.classList.toggle('disabled', isBusy);
      dateBtn.setAttribute(
        'aria-expanded',
        metaPopoverEl && metaPopoverEl.parentElement && metaPopoverAnchorEl === dateBtn ? 'true' : 'false'
      );
      if (typeof onBookMetaChanged === 'function') onBookMetaChanged(bookEl);
    }

    function syncAllBookMetaUI() {
      if (isSharePreview) return;
      const allowPopover = isBookMode() || document.body.classList.contains('archive-reader-open');
      if (metaPopoverBookEl && (!booksContainer.contains(metaPopoverBookEl) || !allowPopover)) {
        closeBookMetaPopover({ commit: true });
      }
      getBooks().forEach((b) => syncBookMetaUI(b));
      if (upcomingDraftsBootSynced) {
        scheduleUpcomingDraftDatesSync();
      }
    }

    async function syncRemoteBookStatusesFromWorker() {
      if (isSharePreview || getIsOffline()) return;
      const user = cloud ? cloud.getCurrentUser() : null;
      if (!user || !user.emailVerified) return;
      try {
        const res = await storage.fetchRemoteBookStatuses();
        const remoteBooks = res && res.books && typeof res.books === 'object' ? res.books : {};
        const hiddenStatic = new Set(Array.isArray(res && res.hiddenStaticSlugs) ? res.hiddenStaticSlugs : []);
        let changed = false;

        const localBooks = getBooks();
        const matchedRemoteSlugs = new Set();
        const matchedBooks = new WeakSet();
        const remoteSlugByLower = new Map();
        for (const [rSlug, rInfo] of Object.entries(remoteBooks)) {
          if (rSlug && rInfo) {
            remoteSlugByLower.set(rSlug.toLowerCase(), { slug: rSlug, info: rInfo });
          }
        }

        const staleRemoteSlugsToUnpublish = new Set();

        const applyRemoteInfoToBook = (b, slug, info) => {
          if (b.dataset.explicitUnpublished === '1' && info.status === 'staged') {
            if (
              b.dataset.bookStatus ||
              b.dataset.timedRelease ||
              b.dataset.timedExpires ||
              b.dataset.bookCountdown ||
              b.dataset.publishSlug
            ) {
              delete b.dataset.publishSlug;
              setBookStatus(b, 'unpublished');
              changed = true;
            }
            if (!isSlugOwnedByAnotherBook(slug, b)) {
              staleRemoteSlugsToUnpublish.add(slug);
            }
            matchedRemoteSlugs.add(slug.toLowerCase());
            matchedBooks.add(b);
            return;
          }
          if (info.status && getBookStatus(b) !== info.status) {
            setBookStatus(b, info.status);
            changed = true;
            const winForSlug = parseYYMMDDWindow(slug);
            if (info.status === 'published') {
              b.dataset.bookEverLive = '1';
            }
            if (info.status === 'private' && winForSlug && Date.now() < winForSlug.expiresMs) {
              b.dataset.explicitPrivate = '1';
            } else if (info.status !== 'private') {
              delete b.dataset.explicitPrivate;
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
          if (getBookStatus(b) !== 'published' && b.dataset.publishedDirty !== '1') {
            bookLastSyncedSig.set(b, getBookContentSignature(b));
          }
          matchedRemoteSlugs.add(slug.toLowerCase());
          matchedBooks.add(b);
        };

        // Pass 1: exact match by bookId so a duplicate-title book can never hijack another book's remote entry
        const booksById = new Map();
        for (const b of localBooks) {
          const bid = (b.dataset && b.dataset.bookId ? b.dataset.bookId : '').trim();
          if (bid) booksById.set(bid, b);
        }
        for (const [slug, info] of Object.entries(remoteBooks)) {
          const rBookId = info && typeof info.bookId === 'string' ? info.bookId.trim() : '';
          if (!rBookId) continue;
          const targetBook = booksById.get(rBookId);
          if (targetBook && !matchedBooks.has(targetBook)) {
            applyRemoteInfoToBook(targetBook, slug, info);
          }
        }

        // Pass 2: match remaining books by publishSlug / title (prioritizing books that already own the slug)
        const prioritizedRemaining = localBooks
          .filter((b) => !matchedBooks.has(b))
          .sort((a, b) => {
            const aOwned = Boolean(a.dataset && a.dataset.publishSlug) || getBookStatus(a) !== 'unpublished';
            const bOwned = Boolean(b.dataset && b.dataset.publishSlug) || getBookStatus(b) !== 'unpublished';
            if (aOwned !== bOwned) return aOwned ? -1 : 1;
            return 0;
          });

        for (const b of prioritizedRemaining) {
          const slug = (b.dataset.publishSlug || getBookTitle(b) || '').trim();
          if (!slug) continue;
          const lowerSlug = slug.toLowerCase();
          if (matchedRemoteSlugs.has(lowerSlug)) continue;
          const entry = remoteSlugByLower.get(lowerSlug);
          if (entry && entry.info) {
            const rBookId =
              typeof entry.info.bookId === 'string' ? entry.info.bookId.trim() : '';
            const localBookId = (b.dataset && b.dataset.bookId ? b.dataset.bookId : '').trim();
            if (rBookId && localBookId && rBookId !== localBookId) {
              continue;
            }
            applyRemoteInfoToBook(b, entry.slug, entry.info);
          } else if (hiddenStatic.has(slug) && getBookStatus(b) === 'published') {
            setBookStatus(b, 'unpublished');
            b.dataset.explicitUnpublished = '1';
            changed = true;
          }
        }

        // Sync explicitly staged or live timed books sequentially so manifest updates don't race
        const nowMs = Date.now();
        const booksToPush = [];
        const queuedPushSlugs = new Set();
        for (const b of localBooks) {
          if (b.dataset.explicitPrivate === '1') continue;
          const localStatus = getBookStatus(b);
          if (localStatus !== 'staged' && localStatus !== 'published') continue;
          const slug = getSlugForBook(b);
          if (!slug) continue;
          const lowerSlug = slug.toLowerCase();
          if (queuedPushSlugs.has(lowerSlug) || isSlugOwnedByAnotherBook(slug, b)) continue;
          const win = parseYYMMDDWindow(getBookTitle(b));
          if (!win || nowMs >= win.expiresMs) continue;
          const entry = remoteSlugByLower.get(lowerSlug);
          const info = entry ? entry.info : null;
          if (info && info.bookId && b.dataset.bookId && info.bookId !== b.dataset.bookId) {
            continue;
          }
          const needsSync = !info || (info.status !== 'private' && !info.countdown);
          if (needsSync) {
            const st = nowMs >= win.releaseMs ? 'published' : 'staged';
            queuedPushSlugs.add(lowerSlug);
            booksToPush.push({
              bookEl: b,
              opts: {
                status: st,
                countdown: true,
                permanent: false,
                releaseAt: win.releaseIso,
                expiresAt: win.expiresIso,
                silent: true,
              },
            });
          }
        }

        syncTimedBookShelves({ persist: false });
        snapshotBookSyncedSignatures();
        lastSyncedUpcomingDraftsSig = JSON.stringify(
          normalizeUpcomingDraftsList(res && res.upcomingDrafts)
        );
        upcomingDraftsBootSynced = true;
        syncAllBookMetaUI();
        scheduleUpcomingDraftDatesSync({ immediate: true });
        if (changed) {
          replaceCurrentSnapshot({ immediateSave: true, syncCloud: true, immediateCloud: true });
        }
        if (staleRemoteSlugsToUnpublish.size > 0 || booksToPush.length > 0) {
          void (async () => {
            for (const staleSlug of staleRemoteSlugsToUnpublish) {
              await storage.unpublishBook(staleSlug).catch(() => {});
            }
            for (const item of booksToPush) {
              if (!booksContainer.contains(item.bookEl)) continue;
              await pushBookStateToWorker(item.bookEl, item.opts).catch(() => {});
            }
          })();
        }

        // Reconcile any published book marked dirty without a local snapshot against the live server copy
        for (const b of getBooks()) {
          if (getBookStatus(b) !== 'published') continue;
          if (b.dataset.publishedDirty !== '1') continue;
          if (getPublishedBookSnapshot(b)) continue;
          const slug = (b.dataset.publishSlug || getBookTitle(b) || '').trim();
          if (!slug) continue;
          void (async () => {
            try {
              const remoteSnap = await buildRemoteSnapshotForBook(b, slug);
              if (!remoteSnap || !booksContainer.contains(b)) return;
              const store = getPublishedSnapshotsStore();
              for (const key of getPublishedSnapshotKeys(b)) {
                store[key] = remoteSnap;
              }
              persistPublishedSnapshotsStore();
              bookLastSyncedSig.set(b, remoteSnap.signature);
              if (getBookContentSignature(b) === remoteSnap.signature) {
                delete b.dataset.publishedDirty;
                syncAllBookMetaUI();
                replaceCurrentSnapshot({ immediateSave: true, syncCloud: true });
              }
            } catch (_) {}
          })();
        }
      } catch (err) {
        console.warn('Unable to sync remote book statuses:', err);
      }
    }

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
        const clsMatch = selRaw.match(/\.(ucls_[a-zA-Z0-9_-]+|page-number|threshold)\b/);
        if (!clsMatch) continue;
        const cls = clsMatch[1];
        const clsToken = '.' + cls;
        const notToken = ':not(.' + getNotClassName(cls) + ')';
        const selectors = splitCssSelectors(selRaw);
        const isPlainClass = selectors.length === 1 && selectors[0] === clsToken;
        if (!byClass.has(cls)) byClass.set(cls, []);
        if (selectors.every((s) => /:nth-(?:last-)?child\(/i.test(s))) {
          continue;
        }
        if (/^\s*counter-reset\s*:/i.test(body) && !/content\s*:/i.test(body)) {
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
            subSels.every((s) =>
              /^(?::is\(img,\s*p(?:,\s*h[1-6]|,\s*blockquote)*\)|img|p|child|\*)$/i.test(s)
            );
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

      const bookCustomClasses = getCustomClasses(rawBook, getBookSystemClasses());
      const pubBook = document.createElement('div');
      pubBook.className = ['book', 'published', ...bookCustomClasses].join(' ');
      pubBook.dataset.publishSlug = slug;
      pubBook.dataset.bookTitle = slug;
      const rawName = normalizeBookMetaLine(rawBook.dataset.bookName || '');
      if (rawName) {
        pubBook.dataset.bookName = rawName;
      }
      const rawAuthors = normalizeBookMetaLine(rawBook.dataset.bookAuthors || '');
      if (rawAuthors) {
        pubBook.dataset.bookAuthors = rawAuthors;
      }
      const rawDescNode = rawBook.querySelector(':scope > .book-description');
      const rawDesc = normalizeBookDescription(
        rawBook.dataset.bookDescription || (rawDescNode ? rawDescNode.textContent : '') || ''
      );
      if (rawDesc) {
        pubBook.dataset.bookDescription = rawDesc;
      }
      const rawOriginals = normalizeBookOriginals(rawBook.dataset.bookOriginals || '');
      if (rawOriginals) {
        pubBook.dataset.bookOriginals = rawOriginals;
      }
      pubBook.dataset.bookPermanent = '1';
      pubBook.dataset.bookEverLive = '1';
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
      if (isSharePreview || getIsOffline() || publishedSyncRunning) return 0;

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
          recordPublishedBookSnapshot(pubBook);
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

    return {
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
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorPublishing = createEditorPublishing;
})();
