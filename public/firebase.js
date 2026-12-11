(() => {
  const FIREBASE_VERSION = '11.4.0';
  const CDN_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;

  // Blueprint volumetric & regex constraints (synced verbatim with firebase-blueprint.json)
  const LIMITS = {
    BOOKS_HTML_MAX: 500000,
    CLASSES_HTML_MAX: 50000,
    STORAGE_HTML_MAX: 150000,
    TRASH_HTML_MAX: 150000,
    BOOK_HTML_MAX: 400000,
    CLASSES_CSS_MAX: 50000,
    TITLE_MAX: 120,
    ID_MAX: 128,
    SHARE_ID_MIN: 12,
    ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  };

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
  let workspaceExists = false;
  let lastSavedFingerprint = null;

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

  function truncateString(val, maxLen) {
    const s = typeof val === 'string' ? val : '';
    return s.length > maxLen ? s.slice(0, maxLen) : s;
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
        workspaceExists = false;
        lastSavedFingerprint = null;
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
    workspaceExists = false;
    lastSavedFingerprint = null;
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

  async function loadWorkspace() {
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !isValidId(user.uid)) return null;

    const path = `workspaces/${user.uid}`;
    try {
      const snap = await sdk.fsMod.getDoc(sdk.fsMod.doc(db, 'workspaces', user.uid));
      if (!snap.exists()) {
        workspaceExists = false;
        lastSavedFingerprint = null;
        return { exists: false, data: null };
      }
      const data = snap.data();
      workspaceExists = true;
      lastSavedFingerprint = JSON.stringify({
        booksHtml: data.booksHtml || '',
        classesHtml: data.classesHtml || '',
        storageHtml: data.storageHtml || '',
        trashHtml: data.trashHtml || '',
        colorScheme: normalizeColorScheme(data.colorScheme),
      });
      return { exists: true, data };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  async function saveWorkspace({ booksHtml, classesHtml, storageHtml, trashHtml, colorScheme }) {
    await ensureInitialized();
    const user = auth.currentUser;
    if (!user || !user.emailVerified || !isValidId(user.uid)) return false;

    const cleanBooksHtml = truncateString(booksHtml, LIMITS.BOOKS_HTML_MAX);
    const cleanClassesHtml = truncateString(classesHtml, LIMITS.CLASSES_HTML_MAX);
    const cleanStorageHtml = truncateString(storageHtml, LIMITS.STORAGE_HTML_MAX);
    const cleanTrashHtml = truncateString(trashHtml, LIMITS.TRASH_HTML_MAX);
    const cleanScheme = normalizeColorScheme(colorScheme);

    const fingerprint = JSON.stringify({
      booksHtml: cleanBooksHtml,
      classesHtml: cleanClassesHtml,
      storageHtml: cleanStorageHtml,
      trashHtml: cleanTrashHtml,
      colorScheme: cleanScheme,
    });
    if (workspaceExists && fingerprint === lastSavedFingerprint) {
      return false;
    }

    const ref = sdk.fsMod.doc(db, 'workspaces', user.uid);
    const path = `workspaces/${user.uid}`;

    if (workspaceExists) {
      try {
        await sdk.fsMod.updateDoc(ref, {
          booksHtml: cleanBooksHtml,
          classesHtml: cleanClassesHtml,
          storageHtml: cleanStorageHtml,
          trashHtml: cleanTrashHtml,
          colorScheme: cleanScheme,
          updatedAt: sdk.fsMod.serverTimestamp(),
        });
        lastSavedFingerprint = fingerprint;
        return true;
      } catch (error) {
        if (error && error.code === 'not-found') {
          workspaceExists = false;
        } else {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      }
    }

    try {
      await sdk.fsMod.setDoc(ref, {
        ownerId: user.uid,
        booksHtml: cleanBooksHtml,
        classesHtml: cleanClassesHtml,
        storageHtml: cleanStorageHtml,
        trashHtml: cleanTrashHtml,
        colorScheme: cleanScheme,
        createdAt: sdk.fsMod.serverTimestamp(),
        updatedAt: sdk.fsMod.serverTimestamp(),
      });
      workspaceExists = true;
      lastSavedFingerprint = fingerprint;
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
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

  window.BookApp = window.BookApp || {};
  window.BookApp.cloud = {
    OperationType,
    LIMITS,
    init,
    signIn,
    signOut,
    getCurrentUser,
    getIdToken,
    loadWorkspace,
    saveWorkspace,
    publishShare,
    loadShare,
    deleteShare,
  };
})();
