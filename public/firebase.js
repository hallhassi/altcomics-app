(() => {
  const FIREBASE_VERSION = '11.4.0';
  const CDN_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
  const DEFAULT_WORKER_URL = 'https://altcomics-r2-worker.blaiselarmee.workers.dev';

  // Blueprint volumetric & regex constraints (synced verbatim with firebase-blueprint.json)
  const LIMITS = {
    BOOKS_HTML_MAX: 500000,
    CLASSES_HTML_MAX: 50000,
    STORAGE_HTML_MAX: 320000,
    TRASH_HTML_MAX: 150000,
    BOOK_HTML_MAX: 400000,
    SECTION_HTML_MAX: 350000,
    R2_BOOKS_HTML_MAX: 2000000,
    R2_CLASSES_HTML_MAX: 200000,
    R2_STORAGE_HTML_MAX: 1500000,
    R2_TRASH_HTML_MAX: 500000,
    CLASSES_CSS_MAX: 50000,
    TITLE_MAX: 120,
    ID_MAX: 128,
    SHARE_ID_MIN: 12,
    ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
    MAX_REVISIONS: 25,
    AUTO_REVISION_INTERVAL_MS: 5 * 60 * 1000,
    BOOK_COUNT_MAX: 500,
    IMAGE_COUNT_MAX: 5000,
  };

  const SPLIT_VERSION = 2;
  const SECTION_IDS = ['storage', 'trash', 'classes'];
  const VALID_REVISION_REASONS = new Set(['auto', 'manual', 'pre-restore', 'pre-sync']);
  const OWNER_EMAIL = 'blaise.larmee@gmail.com';
  const DAY_ID_PATTERN = /^20[2-9][0-9]-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
  const INDEX_VISIT_SESSION_KEY = 'altcomics_index_visit_day_v1';
  const INDEX_UNIQUE_STORAGE_KEY = 'altcomics_index_unique_day_v1';

  const OperationType = {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  };

  let sdk = null;
  let app = null;
  let auth = null;
  let db = null;
  let googleProvider = null;
  let initPromise = null;

  // Primary R2 workspace sync state (null = untested, true = R2 active, false = fallback to Firestore)
  let r2WorkspaceSupported = null;
  let lastSavedR2Fingerprint = null;

  // Fallback per-document Firestore sync tracking (used only if Worker hasn't been redeployed with /workspace yet)
  let workspaceExists = false;
  let workspaceSplitVersion = 0;
  let lastSavedMetaFingerprint = null;
  let existingBookIds = new Set();
  let lastSavedBookHtml = new Map();
  let existingSections = new Set();
  let lastSavedSectionHtml = new Map();

  let lastRevisionFingerprint = null;
  let lastRevisionAt = 0;
  let knownRevisionCount = null;

  function resetSyncTracking() {
    r2WorkspaceSupported = null;
    lastSavedR2Fingerprint = null;
    workspaceExists = false;
    workspaceSplitVersion = 0;
    lastSavedMetaFingerprint = null;
    existingBookIds = new Set();
    lastSavedBookHtml = new Map();
    existingSections = new Set();
    lastSavedSectionHtml = new Map();
    lastRevisionFingerprint = null;
    lastRevisionAt = 0;
    knownRevisionCount = null;
  }

  function getWorkerUrl() {
    const raw =
      (window.BookApp && typeof window.BookApp.r2WorkerUrl === 'string' && window.BookApp.r2WorkerUrl.trim()) ||
      DEFAULT_WORKER_URL;
    return raw.replace(/\/+$/, '');
  }

  async function workerAuthedFetch(path, { method = 'GET', body = null } = {}) {
    const user = auth ? auth.currentUser : null;
    if (!user || !user.emailVerified) return null;
    const token = await user.getIdToken();
    const headers = {
      Authorization: `Bearer ${token}`,
    };
    const initOpts = {
      method,
      headers,
      cache: 'no-store',
    };
    if (body !== null) {
      headers['Content-Type'] = 'application/json';
      initOpts.body = JSON.stringify(body);
    }
    return fetch(`${getWorkerUrl()}${path}`, initOpts);
  }

  function wrapTimestampMs(ms) {
    const safeMs = Number.isFinite(Number(ms)) ? Number(ms) : 0;
    return {
      toMillis: () => safeMs,
    };
  }

  function handleFirestoreError(error, operationType, path) {
    const user = auth ? auth.currentUser : null;
    const errInfo = {
      error: error instanceof Error ? error.message : String(error),
      authInfo: {
        userId: user ? user.uid : null,
        email: user ? user.email : null,
        emailVerified: user ? user.emailVerified : null,
        isAnonymous: user ? user.isAnonymous : null,
        tenantId: user ? user.tenantId : null,
        providerInfo:
          user && Array.isArray(user.providerData)
            ? user.providerData.map((p) => ({
                providerId: p.providerId,
                email: p.email,
              }))
            : [],
      },
      operationType,
      path,
    };
    console.error('Firestore Error: ', JSON.stringify(errInfo));
    throw new Error(JSON.stringify(errInfo));
  }

  function normalizeColorScheme(val) {
    return val === 'dark' ? 'dark' : 'light';
  }

  function isValidId(id) {
    return (
      typeof id === 'string' &&
      id.length >= 1 &&
      id.length <= LIMITS.ID_MAX &&
      LIMITS.ID_PATTERN.test(id)
    );
  }

  function isValidShareId(id) {
    return (
      typeof id === 'string' &&
      id.length >= LIMITS.SHARE_ID_MIN &&
      id.length <= LIMITS.ID_MAX &&
      LIMITS.ID_PATTERN.test(id)
    );
  }

  function sanitizeBookDocId(raw, fallbackIndex) {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[^a-zA-Z0-9_\-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    if (cleaned && isValidId(cleaned)) return cleaned;
    return `book_${fallbackIndex}`;
  }

  function splitBooksHtmlToDocs(booksHtml) {
    const html = typeof booksHtml === 'string' ? booksHtml : '';
    if (!html.trim()) return [];
    const inertDoc = document.implementation.createHTMLDocument('');
    const wrapper = inertDoc.createElement('div');
    wrapper.innerHTML = html;
    const bookEls = Array.from(wrapper.children).filter((el) => el.classList && el.classList.contains('book'));
    const usedIds = new Set();
    const docs = [];

    for (let i = 0; i < bookEls.length && docs.length < LIMITS.BOOK_COUNT_MAX; i++) {
      const bookEl = bookEls[i];
      const rawId =
        bookEl.getAttribute('data-book-id') ||
        (bookEl.getAttribute('data-publish-slug') ? `book_${bookEl.getAttribute('data-publish-slug')}` : '') ||
        (bookEl.getAttribute('data-book-title') ? `book_${bookEl.getAttribute('data-book-title')}` : '');
      const baseId = sanitizeBookDocId(rawId, i);
      let id = baseId;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${baseId.slice(0, 56)}_${suffix++}`;
      }
      usedIds.add(id);
      if (bookEl.getAttribute('data-book-id') !== id) {
        bookEl.setAttribute('data-book-id', id);
      }
      docs.push({
        id,
        html: truncateHtml(bookEl.outerHTML, LIMITS.BOOK_HTML_MAX),
      });
    }
    return docs;
  }

  function generateShareId() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(20);
    crypto.getRandomValues(bytes);
    let id = '';
    for (let i = 0; i < bytes.length; i++) {
      id += chars[bytes[i] % chars.length];
    }
    return id;
  }

  function generateRevisionId() {
    const revTs = String(Math.max(0, 9999999999999 - Date.now())).padStart(13, '0');
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    let rand = '';
    for (let i = 0; i < bytes.length; i++) {
      rand += chars[bytes[i] % chars.length];
    }
    return `rev_${revTs}_${rand}`;
  }

  function normalizeRevisionReason(reason) {
    return VALID_REVISION_REASONS.has(reason) ? reason : 'auto';
  }

  function clampInt(val, min, max) {
    const n = Number(val);
    if (!Number.isFinite(n)) return min;
    return Math.max(min, Math.min(max, Math.floor(n)));
  }

  function estimateWorkspaceCounts(booksHtml, storageHtml, trashHtml) {
    const bHtml = typeof booksHtml === 'string' ? booksHtml : '';
    const sHtml = typeof storageHtml === 'string' ? storageHtml : '';
    const tHtml = typeof trashHtml === 'string' ? trashHtml : '';
    const bookMatches = bHtml.match(/<div\b[^>]*\bclass="[^"]*\bbook\b/gi);
    const imgMatches = (bHtml + sHtml + tHtml).match(/<img\b/gi);
    return {
      bookCount: clampInt(bookMatches ? bookMatches.length : 0, 0, LIMITS.BOOK_COUNT_MAX),
      imageCount: clampInt(imgMatches ? imgMatches.length : 0, 0, LIMITS.IMAGE_COUNT_MAX),
    };
  }

  function truncateString(val, maxLen) {
    const s = typeof val === 'string' ? val : '';
    return s.length > maxLen ? s.slice(0, maxLen) : s;
  }

  function truncateHtml(val, maxLen) {
    const s = typeof val === 'string' ? val : '';
    if (s.length <= maxLen) return s;
    const cut = s.slice(0, maxLen);
    const lastClose = cut.lastIndexOf('>');
    return lastClose >= 0 ? cut.slice(0, lastClose + 1) : '';
  }

  async function fetchFirebaseConfigWithRetry(attempts = 3) {
    let lastErr;
    for (let i = 0; i < attempts; i++) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineErr = new Error('Client is offline');
        offlineErr.code = 'offline';
        throw offlineErr;
      }
      try {
        const res = await fetch('./firebase-applet-config.json');
        if (!res.ok) throw new Error(`Failed to load firebase-applet-config.json (${res.status})`);
        return await res.json();
      } catch (err) {
        lastErr = err;
        if (i < attempts - 1) {
          await new Promise((r) => setTimeout(r, 400 * (i + 1)));
        }
      }
    }
    throw lastErr;
  }

  async function ensureInitialized() {
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        const [cfg, appMod, authMod, fsMod] = await Promise.all([
          fetchFirebaseConfigWithRetry(3),
          import(`${CDN_BASE}/firebase-app.js`),
          import(`${CDN_BASE}/firebase-auth.js`),
          import(`${CDN_BASE}/firebase-firestore.js`),
        ]);

        sdk = { appMod, authMod, fsMod };
        app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(cfg);
        // CRITICAL: Always pass cfg.firestoreDatabaseId (never default to '(default)')
        db = fsMod.getFirestore(app, cfg.firestoreDatabaseId);
        auth = authMod.getAuth(app);
        googleProvider = new authMod.GoogleAuthProvider();
        googleProvider.setCustomParameters({ prompt: 'select_account' });

        testConnection();
        return { app, auth, db };
      } catch (err) {
        initPromise = null;
        throw err;
      }
    })();

    return initPromise;
  }

  async function testConnection() {
    if (!sdk || !db) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      await sdk.fsMod.getDocFromServer(sdk.fsMod.doc(db, 'test', 'connection'));
    } catch (error) {
      if (
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        error instanceof Error &&
        error.message.includes('the client is offline')
      ) {
        console.warn('Firestore server connection unavailable:', error.message);
      }
    }
  }

  async function init(onAuthChange) {
    await ensureInitialized();
    return sdk.authMod.onAuthStateChanged(auth, (user) => {
      if (!user) {
        resetSyncTracking();
      }
      if (onAuthChange) onAuthChange({ user, authReady: true });
    });
  }

  async function signIn() {
    await ensureInitialized();
    return sdk.authMod.signInWithPopup(auth, googleProvider);
  }

  async function signOut() {
    await ensureInitialized();
    resetSyncTracking();
    return sdk.authMod.signOut(auth);
  }

  function getCurrentUser() {
    return auth ? auth.currentUser : null;
  }

  async function getIdToken(forceRefresh = false) {
    await ensureInitialized();
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken(forceRefresh);
  }

  async function verifyEditAccess() {
    await ensureInitialized();
    const user = auth ? auth.currentUser : null;
    if (!user || !user.emailVerified || !isValidId(user.uid)) {
      return { allowed: false, reason: 'unauthenticated' };
    }

    // 1. Prefer Worker /book-statuses (RS256 Firebase JWT + ALLOWED_EMAILS fail-closed check; 0 Firestore reads)
    try {
      const res = await workerAuthedFetch('/book-statuses', { method: 'GET' });
      if (res) {
        if (res.ok) {
          return { allowed: true };
        }
        if (res.status === 401) {
          return { allowed: false, reason: 'unauthorized' };
        }
        if (res.status === 403) {
          const payload = await res.json().catch(() => null);
          if (payload && payload.error === 'Forbidden') {
            return { allowed: false, reason: 'unauthorized' };
          }
        }
      }
    } catch (_) {
      // Worker may be unreachable or CORS-restricted on preview origins; fall back to Firestore rules check
    }

    // 2. Fallback: Firestore security rules enforce isAllowedOwner() on workspaces/{uid}
    try {
      await sdk.fsMod.getDoc(sdk.fsMod.doc(db, 'workspaces', user.uid));
      return { allowed: true };
    } catch (err) {
      const code = err && err.code;
      if (code === 'permission-denied') {
        return { allowed: false, reason: 'unauthorized' };
      }
      return { allowed: false, reason: 'error' };
    }
  }

  async function loadWorkspaceFromFirestore(user) {
    const path = `workspaces/${user.uid}`;
    try {
      const snap = await sdk.fsMod.getDoc(sdk.fsMod.doc(db, 'workspaces', user.uid));
      if (!snap.exists()) {
        workspaceExists = false;
        workspaceSplitVersion = 0;
        return { exists: false, data: null };
      }
      const data = snap.data();
      workspaceExists = true;
      const splitVer = typeof data.splitVersion === 'number' ? data.splitVersion : 1;
      workspaceSplitVersion = splitVer;

      if (splitVer >= SPLIT_VERSION) {
        const booksCol = sdk.fsMod.collection(db, 'workspaces', user.uid, 'books');
        const sectionsCol = sdk.fsMod.collection(db, 'workspaces', user.uid, 'sections');
        const [booksSnap, sectionsSnap] = await Promise.all([
          sdk.fsMod.getDocs(
            sdk.fsMod.query(
              booksCol,
              sdk.fsMod.where('ownerId', '==', user.uid),
              sdk.fsMod.limit(LIMITS.BOOK_COUNT_MAX)
            )
          ),
          sdk.fsMod.getDocs(
            sdk.fsMod.query(sectionsCol, sdk.fsMod.where('ownerId', '==', user.uid), sdk.fsMod.limit(10))
          ),
        ]);

        existingBookIds = new Set();
        lastSavedBookHtml = new Map();
        const bookMap = new Map();
        booksSnap.forEach((docSnap) => {
          const docData = docSnap.data();
          const html = typeof docData.html === 'string' ? docData.html : '';
          existingBookIds.add(docSnap.id);
          lastSavedBookHtml.set(docSnap.id, html);
          bookMap.set(docSnap.id, html);
        });

        existingSections = new Set();
        lastSavedSectionHtml = new Map();
        sectionsSnap.forEach((docSnap) => {
          if (!SECTION_IDS.includes(docSnap.id)) return;
          const docData = docSnap.data();
          const html = typeof docData.html === 'string' ? docData.html : '';
          existingSections.add(docSnap.id);
          lastSavedSectionHtml.set(docSnap.id, html);
        });

        const orderedBookIds = Array.isArray(data.bookIds)
          ? data.bookIds.filter((id) => typeof id === 'string' && bookMap.has(id))
          : [];
        const seen = new Set(orderedBookIds);
        for (const id of bookMap.keys()) {
          if (!seen.has(id)) orderedBookIds.push(id);
        }

        const booksHtml = orderedBookIds.map((id) => bookMap.get(id) || '').join('');
        const storageHtml = lastSavedSectionHtml.get('storage') || '';
        const trashHtml = lastSavedSectionHtml.get('trash') || '';
        const classesHtml = lastSavedSectionHtml.get('classes') || '';
        const cleanScheme = normalizeColorScheme(data.colorScheme);

        lastSavedMetaFingerprint = JSON.stringify({
          colorScheme: cleanScheme,
          bookIds: orderedBookIds,
          splitVersion: SPLIT_VERSION,
        });

        return {
          exists: true,
          data: {
            ...data,
            booksHtml,
            classesHtml,
            storageHtml,
            trashHtml,
            colorScheme: cleanScheme,
          },
        };
      }

      existingBookIds = new Set();
      lastSavedBookHtml = new Map();
      existingSections = new Set();
      lastSavedSectionHtml = new Map();
      lastSavedMetaFingerprint = null;
      return { exists: true, data };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  async function loadWorkspace() {
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !isValidId(user.uid)) return null;

    // 1. Primary path: encrypted single-file workspace on Cloudflare R2 (0 Firestore ops)
    if (r2WorkspaceSupported !== false && user.emailVerified) {
      try {
        const res = await workerAuthedFetch('/workspace', { method: 'GET' });
        if (res && (res.status === 404 || res.status === 405)) {
          r2WorkspaceSupported = false;
        } else if (res && res.ok) {
          r2WorkspaceSupported = true;
          const payload = await res.json().catch(() => null);
          if (payload && payload.exists && payload.data) {
            const d = payload.data;
            const cleanBooksHtml = typeof d.booksHtml === 'string' ? d.booksHtml : '';
            const cleanClassesHtml = typeof d.classesHtml === 'string' ? d.classesHtml : '';
            const cleanStorageHtml = typeof d.storageHtml === 'string' ? d.storageHtml : '';
            const cleanTrashHtml = typeof d.trashHtml === 'string' ? d.trashHtml : '';
            const cleanScheme = normalizeColorScheme(d.colorScheme);
            lastSavedR2Fingerprint = JSON.stringify({
              booksHtml: cleanBooksHtml,
              classesHtml: cleanClassesHtml,
              storageHtml: cleanStorageHtml,
              trashHtml: cleanTrashHtml,
              colorScheme: cleanScheme,
            });
            const updatedAtMs = Number.isFinite(Number(d.updatedAtMs))
              ? Number(d.updatedAtMs)
              : Date.parse(d.updatedAt || '') || 0;
            return {
              exists: true,
              data: {
                ownerId: user.uid,
                booksHtml: cleanBooksHtml,
                classesHtml: cleanClassesHtml,
                storageHtml: cleanStorageHtml,
                trashHtml: cleanTrashHtml,
                colorScheme: cleanScheme,
                updatedAtMs,
                updatedAt: wrapTimestampMs(updatedAtMs),
              },
            };
          }

          // R2 is active but empty -> check Firestore once to seamlessly migrate existing cloud workspace into R2
          try {
            const legacy = await loadWorkspaceFromFirestore(user);
            if (legacy && legacy.exists && legacy.data) {
              void saveWorkspaceToR2({
                booksHtml: legacy.data.booksHtml || '',
                classesHtml: legacy.data.classesHtml || '',
                storageHtml: legacy.data.storageHtml || '',
                trashHtml: legacy.data.trashHtml || '',
                colorScheme: normalizeColorScheme(legacy.data.colorScheme),
              }).catch(() => {});
              return legacy;
            }
          } catch (_) {
            // Even if Firestore quota is currently exceeded, R2 is ready for fresh saves
          }
          return { exists: false, data: null };
        }
      } catch (err) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineErr = new Error('Client is offline');
          offlineErr.code = 'unavailable';
          throw offlineErr;
        }
        console.warn('R2 workspace load failed, falling back to Firestore:', err);
      }
    }

    // 2. Fallback path: Firestore (used only if Worker hasn't been redeployed with /workspace yet)
    return loadWorkspaceFromFirestore(user);
  }

  async function saveWorkspaceToR2({ booksHtml, classesHtml, storageHtml, trashHtml, colorScheme }) {
    const cleanBooksHtml = truncateHtml(booksHtml, LIMITS.R2_BOOKS_HTML_MAX);
    const cleanClassesHtml = truncateHtml(classesHtml, LIMITS.R2_CLASSES_HTML_MAX);
    const cleanStorageHtml = truncateHtml(storageHtml, LIMITS.R2_STORAGE_HTML_MAX);
    const cleanTrashHtml = truncateHtml(trashHtml, LIMITS.R2_TRASH_HTML_MAX);
    const cleanScheme = normalizeColorScheme(colorScheme);

    const fingerprint = JSON.stringify({
      booksHtml: cleanBooksHtml,
      classesHtml: cleanClassesHtml,
      storageHtml: cleanStorageHtml,
      trashHtml: cleanTrashHtml,
      colorScheme: cleanScheme,
    });
    if (fingerprint === lastSavedR2Fingerprint) {
      return { handled: true, saved: false };
    }

    const res = await workerAuthedFetch('/workspace', {
      method: 'POST',
      body: {
        booksHtml: cleanBooksHtml,
        classesHtml: cleanClassesHtml,
        storageHtml: cleanStorageHtml,
        trashHtml: cleanTrashHtml,
        colorScheme: cleanScheme,
      },
    });
    if (!res) return { handled: false, saved: false };
    if (res.status === 404 || res.status === 405) {
      r2WorkspaceSupported = false;
      return { handled: false, saved: false };
    }
    if (!res.ok) {
      const err = new Error(`R2 workspace save failed (${res.status})`);
      err.code = res.status >= 500 ? 'unavailable' : 'permission-denied';
      throw err;
    }
    r2WorkspaceSupported = true;
    lastSavedR2Fingerprint = fingerprint;
    return { handled: true, saved: true };
  }

  async function upsertChildHtmlDoc(collectionName, docId, html, existsSet, htmlMap, uid) {
    const ref = sdk.fsMod.doc(db, 'workspaces', uid, collectionName, docId);
    const path = `workspaces/${uid}/${collectionName}/${docId}`;
    if (existsSet.has(docId)) {
      try {
        await sdk.fsMod.updateDoc(ref, {
          html,
          updatedAt: sdk.fsMod.serverTimestamp(),
        });
        htmlMap.set(docId, html);
        return;
      } catch (error) {
        if (error && error.code === 'not-found') {
          existsSet.delete(docId);
        } else {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      }
    }

    try {
      await sdk.fsMod.setDoc(ref, {
        ownerId: uid,
        html,
        createdAt: sdk.fsMod.serverTimestamp(),
        updatedAt: sdk.fsMod.serverTimestamp(),
      });
      existsSet.add(docId);
      htmlMap.set(docId, html);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async function saveWorkspaceToFirestore(user, { booksHtml, classesHtml, storageHtml, trashHtml, colorScheme }) {
    const bookDocs = splitBooksHtmlToDocs(booksHtml);
    const bookIds = bookDocs.map((b) => b.id);
    const sectionPayloads = {
      storage: truncateHtml(storageHtml, LIMITS.STORAGE_HTML_MAX),
      trash: truncateHtml(trashHtml, LIMITS.TRASH_HTML_MAX),
      classes: truncateString(classesHtml, LIMITS.CLASSES_HTML_MAX),
    };
    const cleanScheme = normalizeColorScheme(colorScheme);

    const metaFingerprint = JSON.stringify({
      colorScheme: cleanScheme,
      bookIds,
      splitVersion: SPLIT_VERSION,
    });

    const isMigratingFromLegacy = workspaceExists && workspaceSplitVersion < SPLIT_VERSION;
    const metaChanged = !workspaceExists || isMigratingFromLegacy || metaFingerprint !== lastSavedMetaFingerprint;

    const changedBooks = bookDocs.filter(
      (b) => !existingBookIds.has(b.id) || lastSavedBookHtml.get(b.id) !== b.html
    );
    const currentBookIdSet = new Set(bookIds);
    const deletedBookIds = Array.from(existingBookIds).filter((id) => !currentBookIdSet.has(id));
    const changedSections = SECTION_IDS.filter(
      (secId) => !existingSections.has(secId) || lastSavedSectionHtml.get(secId) !== sectionPayloads[secId]
    );

    if (
      !metaChanged &&
      changedBooks.length === 0 &&
      deletedBookIds.length === 0 &&
      changedSections.length === 0
    ) {
      return false;
    }

    const parentRef = sdk.fsMod.doc(db, 'workspaces', user.uid);
    const parentPath = `workspaces/${user.uid}`;
    let createdParentNow = false;

    if (!workspaceExists) {
      try {
        await sdk.fsMod.setDoc(parentRef, {
          ownerId: user.uid,
          booksHtml: '',
          classesHtml: '',
          storageHtml: '',
          trashHtml: '',
          bookIds,
          splitVersion: SPLIT_VERSION,
          colorScheme: cleanScheme,
          createdAt: sdk.fsMod.serverTimestamp(),
          updatedAt: sdk.fsMod.serverTimestamp(),
        });
        workspaceExists = true;
        workspaceSplitVersion = SPLIT_VERSION;
        lastSavedMetaFingerprint = metaFingerprint;
        createdParentNow = true;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, parentPath);
      }
    }

    const childTasks = [];
    for (const book of changedBooks) {
      childTasks.push(
        upsertChildHtmlDoc('books', book.id, book.html, existingBookIds, lastSavedBookHtml, user.uid)
      );
    }
    for (const secId of changedSections) {
      childTasks.push(
        upsertChildHtmlDoc(
          'sections',
          secId,
          sectionPayloads[secId],
          existingSections,
          lastSavedSectionHtml,
          user.uid
        )
      );
    }
    for (const removedId of deletedBookIds) {
      const delPath = `workspaces/${user.uid}/books/${removedId}`;
      childTasks.push(
        sdk.fsMod
          .deleteDoc(sdk.fsMod.doc(db, 'workspaces', user.uid, 'books', removedId))
          .then(() => {
            existingBookIds.delete(removedId);
            lastSavedBookHtml.delete(removedId);
          })
          .catch((error) => {
            if (error && error.code === 'not-found') {
              existingBookIds.delete(removedId);
              lastSavedBookHtml.delete(removedId);
            } else {
              handleFirestoreError(error, OperationType.DELETE, delPath);
            }
          })
      );
    }

    if (childTasks.length > 0) {
      await Promise.all(childTasks);
    }

    if (metaChanged && !createdParentNow) {
      try {
        await sdk.fsMod.updateDoc(parentRef, {
          booksHtml: '',
          classesHtml: '',
          storageHtml: '',
          trashHtml: '',
          bookIds,
          splitVersion: SPLIT_VERSION,
          colorScheme: cleanScheme,
          updatedAt: sdk.fsMod.serverTimestamp(),
        });
        workspaceSplitVersion = SPLIT_VERSION;
        lastSavedMetaFingerprint = metaFingerprint;
      } catch (error) {
        if (error && error.code === 'not-found') {
          await sdk.fsMod.setDoc(parentRef, {
            ownerId: user.uid,
            booksHtml: '',
            classesHtml: '',
            storageHtml: '',
            trashHtml: '',
            bookIds,
            splitVersion: SPLIT_VERSION,
            colorScheme: cleanScheme,
            createdAt: sdk.fsMod.serverTimestamp(),
            updatedAt: sdk.fsMod.serverTimestamp(),
          });
          workspaceExists = true;
          workspaceSplitVersion = SPLIT_VERSION;
          lastSavedMetaFingerprint = metaFingerprint;
        } else {
          handleFirestoreError(error, OperationType.UPDATE, parentPath);
        }
      }
    }

    return true;
  }

  async function saveWorkspace(payload) {
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !user.emailVerified || !isValidId(user.uid)) return false;

    // 1. Primary path: single encrypted PUT to Cloudflare R2 (1 Class A op regardless of size)
    if (r2WorkspaceSupported !== false) {
      const result = await saveWorkspaceToR2(payload);
      if (result.handled) {
        return result.saved;
      }
    }

    // 2. Fallback path: split Firestore (only if Worker hasn't been redeployed yet)
    return saveWorkspaceToFirestore(user, payload);
  }

  async function publishShare({ shareId, title, bookHtml, classesCss, colorScheme }) {
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !user.emailVerified || !isValidId(user.uid)) {
      throw new Error('Sign in with a verified Google account to create a share link.');
    }

    const cleanTitle = truncateString(title || '', LIMITS.TITLE_MAX);
    const cleanBookHtml = truncateString(bookHtml || '', LIMITS.BOOK_HTML_MAX);
    const cleanClassesCss = truncateString(classesCss || '', LIMITS.CLASSES_CSS_MAX);
    const cleanScheme = normalizeColorScheme(colorScheme);

    let targetId = isValidShareId(shareId) ? shareId : null;
    let canUpdateExisting = false;

    if (targetId) {
      const existingPath = `shares/${targetId}`;
      try {
        const snap = await sdk.fsMod.getDoc(sdk.fsMod.doc(db, 'shares', targetId));
        if (snap.exists()) {
          if (snap.data().ownerId === user.uid) {
            canUpdateExisting = true;
          } else {
            targetId = null;
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, existingPath);
      }
    }

    if (!targetId) targetId = generateShareId();

    const ref = sdk.fsMod.doc(db, 'shares', targetId);
    const path = `shares/${targetId}`;

    if (canUpdateExisting) {
      try {
        await sdk.fsMod.updateDoc(ref, {
          title: cleanTitle,
          bookHtml: cleanBookHtml,
          classesCss: cleanClassesCss,
          colorScheme: cleanScheme,
          updatedAt: sdk.fsMod.serverTimestamp(),
        });
        return targetId;
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    }

    try {
      await sdk.fsMod.setDoc(ref, {
        ownerId: user.uid,
        title: cleanTitle,
        bookHtml: cleanBookHtml,
        classesCss: cleanClassesCss,
        colorScheme: cleanScheme,
        createdAt: sdk.fsMod.serverTimestamp(),
        updatedAt: sdk.fsMod.serverTimestamp(),
      });
      return targetId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async function loadShare(shareId) {
    if (!isValidShareId(shareId)) return null;
    await ensureInitialized();

    const path = `shares/${shareId}`;
    try {
      const snap = await sdk.fsMod.getDoc(sdk.fsMod.doc(db, 'shares', shareId));
      if (!snap.exists()) return null;
      return snap.data();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  async function listShares(maxCount = 50) {
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !user.emailVerified || !isValidId(user.uid)) return [];

    const safeLimit = clampInt(maxCount, 1, 100);
    const colRef = sdk.fsMod.collection(db, 'shares');
    const path = 'shares';

    try {
      const q = sdk.fsMod.query(
        colRef,
        sdk.fsMod.where('ownerId', '==', user.uid),
        sdk.fsMod.limit(safeLimit)
      );
      const snap = await sdk.fsMod.getDocs(q);
      const items = snap.docs.map((d) => {
        const data = d.data();
        const updatedAtMs =
          data.updatedAt && typeof data.updatedAt.toMillis === 'function'
            ? data.updatedAt.toMillis()
            : data.createdAt && typeof data.createdAt.toMillis === 'function'
              ? data.createdAt.toMillis()
              : 0;
        const createdAtMs =
          data.createdAt && typeof data.createdAt.toMillis === 'function'
            ? data.createdAt.toMillis()
            : updatedAtMs;
        return {
          id: d.id,
          title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Untitled',
          bookHtml: typeof data.bookHtml === 'string' ? data.bookHtml : '',
          classesCss: typeof data.classesCss === 'string' ? data.classesCss : '',
          colorScheme: normalizeColorScheme(data.colorScheme),
          createdAtMs,
          updatedAtMs,
        };
      });
      items.sort((a, b) => {
        if (b.updatedAtMs !== a.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
        return a.id.localeCompare(b.id);
      });
      return items;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  async function deleteShare(shareId) {
    if (!isValidShareId(shareId)) return false;
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !user.emailVerified) return false;

    const path = `shares/${shareId}`;
    try {
      await sdk.fsMod.deleteDoc(sdk.fsMod.doc(db, 'shares', shareId));
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  async function pruneOldRevisions(uid) {
    if (!uid || !isValidId(uid)) return;
    if (knownRevisionCount !== null && knownRevisionCount <= LIMITS.MAX_REVISIONS) return;
    try {
      const colRef = sdk.fsMod.collection(db, 'workspaces', uid, 'revisions');
      const q = sdk.fsMod.query(
        colRef,
        sdk.fsMod.where('ownerId', '==', uid),
        sdk.fsMod.limit(LIMITS.MAX_REVISIONS + 15)
      );
      const snap = await sdk.fsMod.getDocs(q);
      knownRevisionCount = snap.size;
      if (snap.size <= LIMITS.MAX_REVISIONS) return;
      const sorted = snap.docs.slice().sort((a, b) => {
        const aData = a.data();
        const bData = b.data();
        const aMs = aData.createdAt && typeof aData.createdAt.toMillis === 'function' ? aData.createdAt.toMillis() : 0;
        const bMs = bData.createdAt && typeof bData.createdAt.toMillis === 'function' ? bData.createdAt.toMillis() : 0;
        if (bMs !== aMs) return bMs - aMs;
        return a.id.localeCompare(b.id);
      });
      const toDelete = sorted.slice(LIMITS.MAX_REVISIONS);
      for (const d of toDelete) {
        await sdk.fsMod.deleteDoc(d.ref).catch(() => {});
        knownRevisionCount = Math.max(0, knownRevisionCount - 1);
      }
    } catch (_) {}
  }

  async function saveRevision({
    booksHtml,
    classesHtml,
    storageHtml,
    trashHtml,
    colorScheme,
    reason = 'auto',
    bookCount,
    imageCount,
    force = false,
  }) {
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !user.emailVerified || !isValidId(user.uid)) return null;

    const cleanBooksHtml = truncateString(
      booksHtml,
      r2WorkspaceSupported !== false ? LIMITS.R2_BOOKS_HTML_MAX : LIMITS.BOOKS_HTML_MAX
    );
    const cleanClassesHtml = truncateString(
      classesHtml,
      r2WorkspaceSupported !== false ? LIMITS.R2_CLASSES_HTML_MAX : LIMITS.CLASSES_HTML_MAX
    );
    const cleanStorageHtml = truncateHtml(
      storageHtml,
      r2WorkspaceSupported !== false ? LIMITS.R2_STORAGE_HTML_MAX : LIMITS.STORAGE_HTML_MAX
    );
    const cleanTrashHtml = truncateHtml(
      trashHtml,
      r2WorkspaceSupported !== false ? LIMITS.R2_TRASH_HTML_MAX : LIMITS.TRASH_HTML_MAX
    );
    const cleanScheme = normalizeColorScheme(colorScheme);
    const cleanReason = normalizeRevisionReason(reason);

    const fingerprint = JSON.stringify({
      booksHtml: cleanBooksHtml,
      classesHtml: cleanClassesHtml,
      storageHtml: cleanStorageHtml,
      trashHtml: cleanTrashHtml,
      colorScheme: cleanScheme,
    });
    if (!force && fingerprint === lastRevisionFingerprint) {
      return { skipped: true };
    }

    const estimated = estimateWorkspaceCounts(cleanBooksHtml, cleanStorageHtml, cleanTrashHtml);
    const safeBookCount = clampInt(
      typeof bookCount === 'number' ? bookCount : estimated.bookCount,
      0,
      LIMITS.BOOK_COUNT_MAX
    );
    const safeImageCount = clampInt(
      typeof imageCount === 'number' ? imageCount : estimated.imageCount,
      0,
      LIMITS.IMAGE_COUNT_MAX
    );

    // 1. Primary path: encrypted backup snapshot on Cloudflare R2 (1 write, free prune deletes)
    if (r2WorkspaceSupported !== false) {
      try {
        const res = await workerAuthedFetch('/workspace/revisions', {
          method: 'POST',
          body: {
            booksHtml: cleanBooksHtml,
            classesHtml: cleanClassesHtml,
            storageHtml: cleanStorageHtml,
            trashHtml: cleanTrashHtml,
            colorScheme: cleanScheme,
            reason: cleanReason,
            bookCount: safeBookCount,
            imageCount: safeImageCount,
          },
        });
        if (res && (res.status === 404 || res.status === 405)) {
          r2WorkspaceSupported = false;
        } else if (res && res.ok) {
          r2WorkspaceSupported = true;
          const data = await res.json().catch(() => ({}));
          lastRevisionFingerprint = fingerprint;
          lastRevisionAt = Date.now();
          return { id: data.id || '', skipped: false };
        } else if (res) {
          throw new Error(`R2 revision save failed (${res.status})`);
        }
      } catch (err) {
        if (r2WorkspaceSupported === true) throw err;
      }
    }

    // 2. Fallback path: Firestore revisions (only if Worker hasn't been redeployed yet)
    const fsBooksHtml = truncateString(cleanBooksHtml, LIMITS.BOOKS_HTML_MAX);
    const fsClassesHtml = truncateString(cleanClassesHtml, LIMITS.CLASSES_HTML_MAX);
    const fsStorageHtml = truncateHtml(cleanStorageHtml, LIMITS.STORAGE_HTML_MAX);
    const fsTrashHtml = truncateHtml(cleanTrashHtml, LIMITS.TRASH_HTML_MAX);

    if (!workspaceExists) {
      await saveWorkspaceToFirestore(user, {
        booksHtml: fsBooksHtml,
        classesHtml: fsClassesHtml,
        storageHtml: fsStorageHtml,
        trashHtml: fsTrashHtml,
        colorScheme: cleanScheme,
      });
    }

    const revId = generateRevisionId();
    const ref = sdk.fsMod.doc(db, 'workspaces', user.uid, 'revisions', revId);
    const path = `workspaces/${user.uid}/revisions/${revId}`;

    try {
      await sdk.fsMod.setDoc(ref, {
        ownerId: user.uid,
        booksHtml: fsBooksHtml,
        classesHtml: fsClassesHtml,
        storageHtml: fsStorageHtml,
        trashHtml: fsTrashHtml,
        colorScheme: cleanScheme,
        reason: cleanReason,
        bookCount: safeBookCount,
        imageCount: safeImageCount,
        createdAt: sdk.fsMod.serverTimestamp(),
      });
      lastRevisionFingerprint = fingerprint;
      lastRevisionAt = Date.now();
      if (knownRevisionCount !== null) knownRevisionCount += 1;
      void pruneOldRevisions(user.uid);
      return { id: revId, skipped: false };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async function maybeSaveAutoRevision(payload) {
    if (!payload) return null;
    const now = Date.now();
    if (lastRevisionAt > 0 && now - lastRevisionAt < LIMITS.AUTO_REVISION_INTERVAL_MS) {
      return { skipped: true };
    }
    return saveRevision({ ...payload, reason: 'auto', force: false });
  }

  async function listRevisionsFromFirestore(user, maxCount) {
    const safeLimit = clampInt(maxCount, 1, 50);
    const colRef = sdk.fsMod.collection(db, 'workspaces', user.uid, 'revisions');
    const path = `workspaces/${user.uid}/revisions`;

    try {
      const q = sdk.fsMod.query(
        colRef,
        sdk.fsMod.where('ownerId', '==', user.uid),
        sdk.fsMod.limit(safeLimit)
      );
      const snap = await sdk.fsMod.getDocs(q);
      knownRevisionCount = snap.size;
      const items = snap.docs.map((d) => {
        const data = d.data();
        const createdAtMs =
          data.createdAt && typeof data.createdAt.toMillis === 'function'
            ? data.createdAt.toMillis()
            : 0;
        return {
          id: d.id,
          booksHtml: typeof data.booksHtml === 'string' ? data.booksHtml : '',
          classesHtml: typeof data.classesHtml === 'string' ? data.classesHtml : '',
          storageHtml: typeof data.storageHtml === 'string' ? data.storageHtml : '',
          trashHtml: typeof data.trashHtml === 'string' ? data.trashHtml : '',
          colorScheme: normalizeColorScheme(data.colorScheme),
          reason: normalizeRevisionReason(data.reason),
          bookCount: clampInt(data.bookCount, 0, LIMITS.BOOK_COUNT_MAX),
          imageCount: clampInt(data.imageCount, 0, LIMITS.IMAGE_COUNT_MAX),
          createdAtMs,
        };
      });
      items.sort((a, b) => {
        if (b.createdAtMs !== a.createdAtMs) return b.createdAtMs - a.createdAtMs;
        return a.id.localeCompare(b.id);
      });
      return items;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  async function listRevisions(maxCount = LIMITS.MAX_REVISIONS) {
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !user.emailVerified || !isValidId(user.uid)) return [];

    const safeLimit = clampInt(maxCount, 1, 50);
    if (r2WorkspaceSupported !== false) {
      try {
        const res = await workerAuthedFetch(`/workspace/revisions?limit=${safeLimit}`, { method: 'GET' });
        if (res && (res.status === 404 || res.status === 405)) {
          r2WorkspaceSupported = false;
        } else if (res && res.ok) {
          r2WorkspaceSupported = true;
          const payload = await res.json().catch(() => null);
          const list = payload && Array.isArray(payload.revisions) ? payload.revisions : [];
          if (list.length > 0) return list;
          // If R2 has no backups yet, still show any older Firestore backups if accessible
          try {
            return await listRevisionsFromFirestore(user, safeLimit);
          } catch (_) {
            return [];
          }
        }
      } catch (_) {}
    }

    return listRevisionsFromFirestore(user, safeLimit);
  }

  async function deleteRevision(revisionId) {
    if (!isValidId(revisionId)) return false;
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !user.emailVerified || !isValidId(user.uid)) return false;

    if (r2WorkspaceSupported !== false) {
      try {
        const res = await workerAuthedFetch(`/workspace/revisions/${encodeURIComponent(revisionId)}`, {
          method: 'DELETE',
        });
        if (res && (res.status === 404 || res.status === 405)) {
          r2WorkspaceSupported = false;
        } else if (res && res.ok) {
          r2WorkspaceSupported = true;
          return true;
        }
      } catch (_) {}
    }

    const path = `workspaces/${user.uid}/revisions/${revisionId}`;
    try {
      await sdk.fsMod.deleteDoc(sdk.fsMod.doc(db, 'workspaces', user.uid, 'revisions', revisionId));
      if (knownRevisionCount !== null) knownRevisionCount = Math.max(0, knownRevisionCount - 1);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  function formatUtcDayKey(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    const yyyy = String(d.getUTCFullYear()).padStart(4, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function isValidDayId(id) {
    return typeof id === 'string' && id.length === 10 && DAY_ID_PATTERN.test(id);
  }

  function isOwnerAccount(user) {
    return Boolean(
      user &&
        user.emailVerified &&
        typeof user.email === 'string' &&
        user.email.trim().toLowerCase() === OWNER_EMAIL
    );
  }

  let indexVisitInFlight = null;

  async function recordIndexVisit() {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { recorded: false, skipped: 'offline' };
    }
    if (indexVisitInFlight) return indexVisitInFlight;

    indexVisitInFlight = (async () => {
      try {
        await ensureInitialized();
        const user = auth ? auth.currentUser : null;
        if (isOwnerAccount(user)) {
          return { recorded: false, skipped: 'owner' };
        }

        const todayKey = formatUtcDayKey(new Date());
        if (!isValidDayId(todayKey)) {
          return { recorded: false, skipped: 'invalid-day' };
        }

        try {
          if (sessionStorage.getItem(INDEX_VISIT_SESSION_KEY) === todayKey) {
            return { recorded: false, skipped: 'session' };
          }
        } catch (_) {}

        let isNewUnique = true;
        try {
          if (localStorage.getItem(INDEX_UNIQUE_STORAGE_KEY) === todayKey) {
            isNewUnique = false;
          }
        } catch (_) {}

        const ref = sdk.fsMod.doc(db, 'indexTraffic', todayKey);
        const buildUpdatePayload = () => {
          const payload = {
            views: sdk.fsMod.increment(1),
            updatedAt: sdk.fsMod.serverTimestamp(),
          };
          if (isNewUnique) {
            payload.uniques = sdk.fsMod.increment(1);
          }
          return payload;
        };

        try {
          await sdk.fsMod.updateDoc(ref, buildUpdatePayload());
        } catch (updateErr) {
          const code = updateErr && typeof updateErr.code === 'string' ? updateErr.code : '';
          const msg = updateErr instanceof Error ? updateErr.message : String(updateErr || '');
          const shouldCreate =
            code === 'not-found' ||
            code === 'permission-denied' ||
            /No document to update|Missing or insufficient permissions/i.test(msg);
          if (!shouldCreate) throw updateErr;

          try {
            await sdk.fsMod.setDoc(ref, {
              day: todayKey,
              views: 1,
              uniques: isNewUnique ? 1 : 0,
              createdAt: sdk.fsMod.serverTimestamp(),
              updatedAt: sdk.fsMod.serverTimestamp(),
            });
          } catch (createErr) {
            // Handle concurrent first-visitor race on a new UTC day by retrying update once
            await sdk.fsMod.updateDoc(ref, buildUpdatePayload());
          }
        }

        try {
          sessionStorage.setItem(INDEX_VISIT_SESSION_KEY, todayKey);
        } catch (_) {}
        if (isNewUnique) {
          try {
            localStorage.setItem(INDEX_UNIQUE_STORAGE_KEY, todayKey);
          } catch (_) {}
        }
        return { recorded: true, day: todayKey, isNewUnique };
      } catch (err) {
        console.warn('Index traffic tracking skipped:', err);
        return { recorded: false, skipped: 'error' };
      } finally {
        indexVisitInFlight = null;
      }
    })();

    return indexVisitInFlight;
  }

  async function getIndexTraffic(days = 30) {
    await ensureInitialized();
    const user = auth ? auth.currentUser : null;
    if (!isOwnerAccount(user)) return null;

    const safeDays = clampInt(days, 1, 90);
    const now = new Date();
    const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const dayKeys = [];
    for (let i = safeDays - 1; i >= 0; i--) {
      dayKeys.push(formatUtcDayKey(new Date(todayUtcMs - i * 86400000)));
    }
    const startDayKey = dayKeys[0];
    const todayKey = dayKeys[dayKeys.length - 1];
    const path = 'indexTraffic';

    try {
      const colRef = sdk.fsMod.collection(db, path);
      const q = sdk.fsMod.query(
        colRef,
        sdk.fsMod.where('day', '>=', startDayKey),
        sdk.fsMod.orderBy('day', 'desc'),
        sdk.fsMod.limit(safeDays)
      );
      const snap = await sdk.fsMod.getDocs(q);
      const byDay = new Map();
      snap.docs.forEach((docSnap) => {
        const data = docSnap.data() || {};
        const key = typeof data.day === 'string' && isValidDayId(data.day) ? data.day : docSnap.id;
        if (!isValidDayId(key)) return;
        const views = clampInt(data.views, 0, 10000000);
        const uniques = clampInt(data.uniques, 0, views);
        byDay.set(key, { day: key, views, uniques });
      });

      const fullSeries = dayKeys.map((key) => byDay.get(key) || { day: key, views: 0, uniques: 0 });
      const sumRange = (slice) =>
        slice.reduce(
          (acc, row) => {
            acc.views += row.views;
            acc.uniques += row.uniques;
            return acc;
          },
          { views: 0, uniques: 0 }
        );

      const todayRow = fullSeries[fullSeries.length - 1] || { day: todayKey, views: 0, uniques: 0 };
      const last7 = sumRange(fullSeries.slice(-7));
      const last30 = sumRange(fullSeries.slice(-30));
      const recent14 = fullSeries.slice(-14);

      return {
        todayKey,
        today: { views: todayRow.views, uniques: todayRow.uniques },
        last7,
        last30,
        recent14,
        days: fullSeries,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.cloud = {
    OperationType,
    LIMITS,
    init,
    signIn,
    signOut,
    getCurrentUser,
    getIdToken,
    verifyEditAccess,
    loadWorkspace,
    saveWorkspace,
    saveRevision,
    maybeSaveAutoRevision,
    listRevisions,
    deleteRevision,
    publishShare,
    loadShare,
    listShares,
    deleteShare,
    recordIndexVisit,
    getIndexTraffic,
  };
})();
