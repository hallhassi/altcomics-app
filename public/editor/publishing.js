(() => {
  function createEditorPublishing(ctx) {
    const {
      INPUT_SELECTOR,
      PUBLISH_SLUG_RE,
      RESERVED_PUBLISH_SLUGS,
      getNotClassName,
      splitCssSelectors,
      stripTransientClasses,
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
      getBookDescription,
      normalizeBookDescription,
      parseYYMMDDWindow,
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
      recordChange,
      replaceCurrentSnapshot,
      scheduleSaveToDB,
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

        const status = getBookStatus(b);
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
    const PUBLISHED_SNAPSHOTS_KEY = 'altcomics:published-snapshots:v1';
    let publishedSnapshotsCache = null;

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

    const PUBLISHED_SNAPSHOT_SIG_VERSION = 3;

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
      return `${getBookTitle(bookEl)}||${getBookDescription(bookEl)}||${bookCustomClasses}||${clone.innerHTML}||${getPublishedClassesCss(bookEl)}`;
    }

    function computeNormalizedSnapshotSignature(snap) {
      if (!snap || typeof snap.innerHtml !== 'string') return '';
      const tempBook = document.createElement('div');
      const customClasses = Array.isArray(snap.bookCustomClasses)
        ? snap.bookCustomClasses.filter(Boolean)
        : [];
      tempBook.className = ['book', ...customClasses].join(' ');
      if (snap.title) tempBook.dataset.bookTitle = snap.title;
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
        description: getBookDescription(bookEl),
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

    function findConflictingBookForTitle(bookEl, rawTitle) {
      const cleanTitle = String(rawTitle || '').replace(/[\r\n]+/g, '').trim();
      if (isDefaultOrEmptyBookTitle(cleanTitle)) return null;
      const lowerTitle = cleanTitle.toLowerCase();
      const targetSlug = slugifyBookTitle(cleanTitle);
      const lowerSlug = targetSlug ? targetSlug.toLowerCase() : '';

      for (const other of getBooks()) {
        if (!other || other === bookEl) continue;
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
        const otherPublishSlug = ((other.dataset && other.dataset.publishSlug) || '').trim().toLowerCase();
        if (otherPublishSlug === lowerSlug) {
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

    function showDuplicateTitleFeedback(titleInput) {
      if (!titleInput) return;
      titleInput.classList.add('book-meta-title-conflict');
      titleInput.title = 'Another book already has this title';
      if (titleInput._conflictTimer) clearTimeout(titleInput._conflictTimer);
      titleInput._conflictTimer = setTimeout(() => {
        titleInput._conflictTimer = null;
        titleInput.classList.remove('book-meta-title-conflict');
        if (titleInput.title === 'Another book already has this title') {
          titleInput.removeAttribute('title');
        }
      }, 1800);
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
          if (findConflictingBookForTitle(bookEl, nextTitle)) {
            titleInput.value = prevTitle;
            showDuplicateTitleFeedback(titleInput);
          } else {
            if (nextTitle) bookEl.dataset.bookTitle = nextTitle;
            else delete bookEl.dataset.bookTitle;
            changed = true;
          }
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
        console.warn(`Blocked publishing "${slug}" because another book already uses this title.`);
        if (!silent) {
          const titleInput = bookEl.querySelector(':scope > .book-meta > .book-meta-title');
          showDuplicateTitleFeedback(titleInput);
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

    function trackPublishedAndStagedBookEdits() {
      if (isSharePreview || getIsApplyingCloudState()) return;
      let metaDirty = false;
      for (const b of getBooks()) {
        const st = getBookStatus(b);
        if (st !== 'staged' && st !== 'published') continue;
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
      const inActive24h = isBookInActiveTimedWindow(bookEl);
      const isScheduledCountdown = status === 'staged';
      const isLiveCountingDown = status === 'published' && inActive24h;
      const isPermanent = bookEl.dataset.bookPermanent === '1';
      const isDirtyLive = status === 'published' && bookEl.dataset.publishedDirty === '1';
      const isBusy = bookBusySet.has(bookEl);
      const user = cloud ? cloud.getCurrentUser() : null;
      const canRemote = Boolean(!getIsOffline() && user && user.emailVerified);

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
        titleInput.addEventListener('focus', () => {
          titleInput._initialTitle = getBookTitle(bookEl);
        });
        titleInput.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            titleInput.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            titleInput.value =
              typeof titleInput._initialTitle === 'string' ? titleInput._initialTitle : getBookTitle(bookEl);
            titleInput.blur();
          }
        });
        titleInput.addEventListener('keyup', (e) => e.stopPropagation());
        titleInput.addEventListener('blur', () => {
          const prevTitle =
            typeof titleInput._initialTitle === 'string' ? titleInput._initialTitle : getBookTitle(bookEl);
          delete titleInput._initialTitle;
          const nextTitle = titleInput.value.replace(/[\r\n]+/g, '').trim().slice(0, 64);
          if (nextTitle !== prevTitle && findConflictingBookForTitle(bookEl, nextTitle)) {
            titleInput.value = prevTitle;
            showDuplicateTitleFeedback(titleInput);
            return;
          }
          titleInput.value = nextTitle;
          if (nextTitle === prevTitle) return;
          const prevSlug = bookEl.dataset.publishSlug || prevTitle || null;
          const prevStatus = getBookStatus(bookEl);
          const prevCountdown = bookEl.dataset.bookCountdown === '1';
          const wasPermanent = bookEl.dataset.bookPermanent === '1';
          const nextWin = parseYYMMDDWindow(nextTitle);
          const nowMs = Date.now();
          recordChange(
            () => {
              if (nextTitle) bookEl.dataset.bookTitle = nextTitle;
              else delete bookEl.dataset.bookTitle;
              if (nextWin && nextWin.expiresMs > nowMs) {
                delete bookEl.dataset.explicitPrivate;
                delete bookEl.dataset.explicitUnpublished;
                bookEl.dataset.timedRelease = nextWin.releaseIso;
                bookEl.dataset.timedExpires = nextWin.expiresIso;
                bookEl.dataset.bookCountdown = '1';
                setBookStatus(bookEl, nowMs >= nextWin.releaseMs ? 'published' : 'staged');
              } else if (nextWin && nextWin.expiresMs <= nowMs) {
                bookEl.dataset.timedRelease = nextWin.releaseIso;
                bookEl.dataset.timedExpires = nextWin.expiresIso;
                delete bookEl.dataset.bookCountdown;
                if (!wasPermanent) {
                  setBookStatus(bookEl, 'private');
                }
              } else if (
                prevStatus === 'staged' ||
                (prevStatus === 'published' && prevCountdown && !wasPermanent)
              ) {
                delete bookEl.dataset.timedRelease;
                delete bookEl.dataset.timedExpires;
                delete bookEl.dataset.bookCountdown;
                delete bookEl.dataset.publishSlug;
                setBookStatus(bookEl, 'unpublished');
              }
            },
            () => {
              if (booksContainer.contains(bookEl)) {
                const u = cloud ? cloud.getCurrentUser() : null;
                const canSyncWorker = Boolean(!getIsOffline() && u && u.emailVerified);
                if (nextWin && nextWin.expiresMs > Date.now()) {
                  scheduleStagedAutoSync(bookEl, prevSlug, { allowLive: true });
                } else if (nextWin && nextWin.expiresMs <= Date.now()) {
                  if (canSyncWorker && !wasPermanent && (prevStatus === 'staged' || prevStatus === 'published' || prevSlug)) {
                    void pushBookStateToWorker(bookEl, {
                      status: 'private',
                      countdown: false,
                      permanent: false,
                      releaseAt: nextWin.releaseIso,
                      expiresAt: nextWin.expiresIso,
                      previousSlug: prevSlug && prevSlug !== nextTitle ? prevSlug : null,
                      silent: true,
                    });
                  } else if (canSyncWorker && wasPermanent && prevStatus === 'published' && prevSlug && prevSlug !== nextTitle) {
                    void pushBookStateToWorker(bookEl, {
                      status: 'published',
                      countdown: false,
                      permanent: true,
                      previousSlug: prevSlug,
                      silent: true,
                    });
                  }
                } else if (
                  !nextWin &&
                  (prevStatus === 'staged' || (prevStatus === 'published' && prevCountdown && !wasPermanent)) &&
                  prevSlug
                ) {
                  if (canSyncWorker) {
                    void storage.unpublishBook(prevSlug).catch(() => {});
                  }
                }
                syncTimedBookShelves({ persist: false });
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
          const computedMax = parseFloat(getComputedStyle(el).maxHeight);
          const maxH = Number.isFinite(computedMax) && computedMax > 0 ? computedMax : 48;
          el.style.height = `${Math.min(el.scrollHeight, maxH)}px`;
        }
      };
      const setDescEditingState = (editing) => {
        bookEl.classList.toggle('editing-description', editing);
        metaEl.classList.toggle('editing-description', editing);
        if (descInput) descInput.classList.toggle('editing-description', editing);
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
          setDescEditingState(true);
          if (booksContainer && typeof booksContainer.scrollTo === 'function') {
            const containerRect = booksContainer.getBoundingClientRect();
            const bookRect = bookEl.getBoundingClientRect();
            const delta =
              bookRect.left + bookRect.width / 2 - (containerRect.left + containerRect.width / 2);
            if (Math.abs(delta) > 4) {
              booksContainer.scrollTo({
                left: Math.max(0, booksContainer.scrollLeft + delta),
                behavior: 'smooth',
              });
            }
          }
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
          setDescEditingState(false);
          descInput.scrollTop = 0;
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
      setDescEditingState(descFocused);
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
        statusEl.textContent = isBusy
          ? '...'
          : isLiveCountingDown
            ? 'live'
            : isScheduledCountdown
              ? 'scheduled'
              : status === 'published'
                ? 'public'
                : status;
        metaEl.appendChild(statusEl);
      } else if (isBusy) {
        const statusEl = document.createElement('div');
        statusEl.className = 'book-meta-status';
        statusEl.textContent = '...';
        metaEl.appendChild(statusEl);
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

      if (status === 'published' && isDirtyLive) {
        actionsEl.appendChild(
          makeBtn(
            'republish',
            () => {
              const keepWindow = inActive24h;
              void pushBookStateToWorker(bookEl, {
                status: 'published',
                countdown: keepWindow,
                permanent: keepWindow ? false : isPermanent || true,
                releaseAt: keepWindow ? bookEl.dataset.timedRelease : null,
                expiresAt: keepWindow ? bookEl.dataset.timedExpires : null,
              });
            },
            { pressed: true, disabled: !canRemote, titleText: 'Push edits to live published book' }
          )
        );
        const hasLocalSnapshot = Boolean(getPublishedBookSnapshot(bookEl));
        actionsEl.appendChild(
          makeBtn(
            'discard changes',
            () => {
              void discardPublishedBookChanges(bookEl);
            },
            {
              disabled: !hasLocalSnapshot && !canRemote,
              titleText: 'Revert to last published state',
            }
          )
        );
        metaEl.appendChild(actionsEl);
      }
    }

    function syncAllBookMetaUI() {
      if (isSharePreview) return;
      getBooks().forEach((b) => syncBookMetaUI(b));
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

        const applyRemoteInfoToBook = (b, slug, info) => {
          if (info.status && getBookStatus(b) !== info.status) {
            setBookStatus(b, info.status);
            changed = true;
            const winForSlug = parseYYMMDDWindow(slug);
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

        // Automatically sync any book with a current or future YYMMDD title sequentially so manifest updates don't race
        const nowMs = Date.now();
        const booksToPush = [];
        const queuedPushSlugs = new Set();
        for (const b of localBooks) {
          if (b.dataset.explicitPrivate === '1') continue;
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
        syncAllBookMetaUI();
        if (changed) {
          replaceCurrentSnapshot({ immediateSave: true, syncCloud: true });
        }
        if (booksToPush.length > 0) {
          void (async () => {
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
      syncRemoteBookStatusesFromWorker,
      mergeClassesFromCss,
      buildPublishedBookElementFromHtml,
      syncPublishedBooksFromGitHub,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorPublishing = createEditorPublishing;
})();
