(() => {
  const DB_NAME = 'bookEditorDB';
  const DB_VERSION = 2;
  const STORE_NAME = 'state';
  const IMG_STORE_NAME = 'images';
  const STATE_KEY = 'current';
  const OPTIMIZED_KEY = 'optimizedImageIds';
  const THUMB_PREFIX = 'thumb700_';
  const MICRO_THUMB_PREFIX = 'micro70_';
  const LEGACY_THUMB_PREFIXES = ['thumb_', 'thumb518_', 'micro35_'];
  const THUMB_MAX_HEIGHT = 700;
  const THUMB_MAX_WIDTH = 1400;
  const MICRO_THUMB_WIDTH = 70;
  const MICRO_THUMB_MAX_HEIGHT = 400;
  const IMAGE_TIERS = new Set(['micro', 'thumb', 'full']);
  const IMAGE_GC_GRACE_MS = 60000;

  const R2_WORKER_URL = 'https://altcomics-r2-worker.blaiselarmee.workers.dev';
  const MAX_R2_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB (matches Worker limit)
  const R2_ALLOWED_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'image/avif',
    'image/bmp',
    'image/apng',
    'image/x-icon',
  ]);

  const MIME_BY_EXT = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jfif: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    avif: 'image/avif',
    ico: 'image/x-icon',
    apng: 'image/apng',
    png: 'image/png',
    pnj: 'image/png',
  };

  function inferImageMime(file) {
    if (file && file.type && file.type.startsWith('image/')) {
      return file.type.split(';')[0].trim().toLowerCase();
    }
    const ext = ((file && file.name) || '').toLowerCase().split('.').pop() || '';
    return MIME_BY_EXT[ext] || 'image/png';
  }

  function getWorkerBaseUrl() {
    const override = window.BookApp && window.BookApp.r2WorkerUrl;
    return (typeof override === 'string' && override.trim() ? override.trim() : R2_WORKER_URL).replace(/\/+$/, '');
  }

  function isSafeHttpsUrl(value) {
    if (typeof value !== 'string') return false;
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  const R2_CACHE_PREFIX = 'r2_';
  const R2_FETCH_CONCURRENCY = 4;

  function normalizeRawR2Url(url) {
    if (!isSafeHttpsUrl(url)) return '';
    try {
      const parsed = new URL(url);
      const cgiPrefix = '/cdn-cgi/image/';
      if (parsed.pathname.startsWith(cgiPrefix)) {
        const rest = parsed.pathname.slice(cgiPrefix.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx > 0) {
          const innerPath = rest.slice(slashIdx + 1).replace(/^\/+/, '');
          if (innerPath) return `${parsed.origin}/${innerPath}${parsed.search}`;
        }
      }
      return `${parsed.origin}${parsed.pathname}${parsed.search}`;
    } catch (_) {
      return '';
    }
  }

  function getR2CacheId(r2Url) {
    const raw = normalizeRawR2Url(r2Url);
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      const path = parsed.pathname.replace(/^\/+/, '');
      if (!path) return null;
      return `${R2_CACHE_PREFIX}${parsed.host}/${path}`;
    } catch (_) {
      return null;
    }
  }

  function formatAutoImageUrl(url) {
    const raw = normalizeRawR2Url(url);
    if (!raw) return url;
    try {
      const parsed = new URL(raw);
      if (parsed.hostname.endsWith('.r2.dev')) return raw;
      if (parsed.pathname.startsWith('/cdn-cgi/image/')) return raw;
      const cleanPath = parsed.pathname.replace(/^\/+/, '');
      if (!cleanPath) return raw;
      return `${parsed.origin}/cdn-cgi/image/format=auto/${cleanPath}${parsed.search}`;
    } catch (_) {
      return url;
    }
  }

  function formatResizedImageUrl(url, width) {
    const raw = normalizeRawR2Url(url);
    if (!raw) return url;
    try {
      const parsed = new URL(raw);
      if (parsed.hostname.endsWith('.r2.dev')) return raw;
      if (parsed.pathname.startsWith('/cdn-cgi/image/')) return raw;
      const cleanPath = parsed.pathname.replace(/^\/+/, '');
      if (!cleanPath) return raw;
      const w = Number.isFinite(width) && width > 0 ? Math.round(width) : 800;
      return `${parsed.origin}/cdn-cgi/image/width=${w},format=auto/${cleanPath}${parsed.search}`;
    } catch (_) {
      return url;
    }
  }

  function formatThumbImageUrl(url) {
    return formatAutoImageUrl(url);
  }

  function emitNetworkState(online) {
    try {
      window.dispatchEvent(new CustomEvent('bookapp:network', { detail: { online } }));
    } catch (_) {}
  }

  function isBrowserOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  class EditorStorage {
    constructor() {
      this.dbPromise = null;
      this.blobMemoryCache = new Map();
      this.blobUrlCache = new Map();
      this.blobUrlPromises = new Map();
      this.thumbUrlCache = new Map();
      this.thumbUrlPromises = new Map();
      this.microThumbUrlCache = new Map();
      this.microThumbUrlPromises = new Map();
      this.r2FetchPromises = new Map();
      this.r2FetchFailedUrls = new Map();
      this.r2FetchActive = 0;
      this.r2FetchQueue = [];
      this.r2UploadPromises = new Map();
      this.r2UploadedByImgId = new Map();
      this.thumbCanvas = null;
      this.thumbQueueTail = Promise.resolve();
      this.thumbQueueDepth = 0;
      this.recentImgTimestamps = new Map();
      this.optimizePromises = new Map();
      this.optimizedIdsPromise = null;
      this.optimizedIds = null;
      this.gcRunning = false;
      this.imageTier = 'full';
      this.preferThumbnails = false;
      this._hydrateBatchCancels = new WeakMap();
    }

    setImageTier(tier) {
      const next = IMAGE_TIERS.has(tier) ? tier : 'thumb';
      this.imageTier = next;
      this.preferThumbnails = next !== 'full';
    }

    setPreferThumbnails(enabled) {
      this.setImageTier(enabled ? 'thumb' : 'full');
    }

    openDB() {
      if (!this.dbPromise) {
        this.dbPromise = new Promise((resolve, reject) => {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
            if (!db.objectStoreNames.contains(IMG_STORE_NAME)) db.createObjectStore(IMG_STORE_NAME);
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => {
            this.dbPromise = null;
            reject(req.error);
          };
        });
      }
      return this.dbPromise;
    }

    async uploadBlobToR2(blob, filename = '') {
      if (isBrowserOffline()) return null;
      const cloud = window.BookApp && window.BookApp.cloud;
      const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
      if (!user || !user.emailVerified || typeof cloud.getIdToken !== 'function') return null;

      const mime = inferImageMime(blob);
      if (!R2_ALLOWED_MIMES.has(mime)) {
        console.warn('Skipping R2 upload for unsupported image type:', mime);
        return null;
      }
      if (!blob || blob.size === 0 || blob.size > MAX_R2_UPLOAD_BYTES) {
        console.warn('Skipping R2 upload: image size out of bounds:', blob ? blob.size : 0);
        return null;
      }

      try {
        const token = await cloud.getIdToken();
        if (!token) return null;

        const cleanName =
          typeof filename === 'string'
            ? filename.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 160)
            : '';
        const uploadUrl = cleanName
          ? `${getWorkerBaseUrl()}/upload?filename=${encodeURIComponent(cleanName)}`
          : `${getWorkerBaseUrl()}/upload`;

        const res = await fetch(uploadUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': mime,
          },
          body: blob,
        });

        emitNetworkState(true);
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          console.warn(`R2 upload failed (${res.status}):`, text);
          return null;
        }

        const data = await res.json();
        if (!data || !isSafeHttpsUrl(data.url) || typeof data.key !== 'string') {
          console.warn('Unexpected R2 upload response:', data);
          return null;
        }
        return { r2Url: data.url, r2Key: data.key };
      } catch (err) {
        if (isBrowserOffline()) emitNetworkState(false);
        console.warn('R2 upload error (keeping local copy):', err);
        return null;
      }
    }

    async uploadUrlToR2(imageUrl) {
      if (isBrowserOffline()) return null;
      if (typeof imageUrl !== 'string' || !/^https?:\/\//i.test(imageUrl.trim())) return null;
      const cloud = window.BookApp && window.BookApp.cloud;
      const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
      if (!user || !user.emailVerified || typeof cloud.getIdToken !== 'function') return null;

      try {
        const token = await cloud.getIdToken();
        if (!token) return null;

        const res = await fetch(`${getWorkerBaseUrl()}/upload-url`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ url: imageUrl.trim() }),
        });

        emitNetworkState(true);
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          console.warn(`R2 URL upload failed (${res.status}):`, text);
          return null;
        }

        const data = await res.json();
        if (!data || !isSafeHttpsUrl(data.url) || typeof data.key !== 'string') {
          console.warn('Unexpected R2 URL upload response:', data);
          return null;
        }
        return { r2Url: data.url, r2Key: data.key };
      } catch (err) {
        if (isBrowserOffline()) emitNetworkState(false);
        console.warn('R2 URL upload error (keeping external src):', err);
        return null;
      }
    }

    async deleteFromR2(r2Key) {
      if (isBrowserOffline()) return false;
      if (!r2Key || typeof r2Key !== 'string') return false;
      const cleanKey = r2Key.trim().replace(/^\/+/, '');
      if (!cleanKey) return false;

      const cloud = window.BookApp && window.BookApp.cloud;
      const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
      if (!user || !user.emailVerified || typeof cloud.getIdToken !== 'function') return false;

      const encodedPath = cleanKey.split('/').map(encodeURIComponent).join('/');
      const endpoint = `${getWorkerBaseUrl()}/images/${encodedPath}`;

      const attemptDelete = async (forceRefreshToken = false) => {
        const token = await cloud.getIdToken(forceRefreshToken);
        if (!token) return null;
        return fetch(endpoint, {
          method: 'DELETE',
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
      };

      const evictDeletedCaches = () => {
        const suffix = `/${cleanKey}`;
        const evictMap = (map, revoke = false) => {
          if (!map) return;
          for (const [k, v] of Array.from(map.entries())) {
            if (k.startsWith(R2_CACHE_PREFIX) && k.endsWith(suffix)) {
              if (revoke && typeof v === 'string' && v.startsWith('blob:')) {
                try {
                  URL.revokeObjectURL(v);
                } catch (_) {}
              }
              map.delete(k);
            }
          }
        };
        evictMap(this.recentImgTimestamps, false);
        evictMap(this.blobMemoryCache, false);
        evictMap(this.blobUrlCache, true);
        evictMap(this.thumbUrlCache, true);
        evictMap(this.microThumbUrlCache, true);
      };

      try {
        let res = await attemptDelete(false);
        if (!res) return false;
        emitNetworkState(true);

        if (res.status === 401) {
          res = await attemptDelete(true);
          if (!res) return false;
        } else if (res.status >= 500) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          res = await attemptDelete(false);
          if (!res) return false;
        }

        if (res.ok || res.status === 404) {
          evictDeletedCaches();
          return true;
        }

        const errText = await res.text().catch(() => '');
        console.warn(`R2 delete failed (${res.status}) for ${cleanKey}:`, errText);
        return false;
      } catch (err) {
        if (isBrowserOffline()) {
          emitNetworkState(false);
          return false;
        }
        try {
          await new Promise((resolve) => setTimeout(resolve, 350));
          const retryRes = await attemptDelete(false);
          if (retryRes && (retryRes.ok || retryRes.status === 404)) {
            evictDeletedCaches();
            emitNetworkState(true);
            return true;
          }
        } catch (_) {}
        console.warn('R2 delete error:', err);
        return false;
      }
    }

    async getR2Usage() {
      if (isBrowserOffline()) return null;
      const cloud = window.BookApp && window.BookApp.cloud;
      const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
      if (!user || !user.emailVerified || typeof cloud.getIdToken !== 'function') return null;

      try {
        const token = await cloud.getIdToken();
        if (!token) return null;

        const res = await fetch(`${getWorkerBaseUrl()}/usage`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        emitNetworkState(true);
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          console.warn(`R2 usage failed (${res.status}):`, text);
          return null;
        }
        return await res.json();
      } catch (_) {
        if (isBrowserOffline()) emitNetworkState(false);
        return null;
      }
    }

    async listR2Images() {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/images`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const err = new Error((data && data.error) || `List R2 images failed (${res.status})`);
        err.status = res.status;
        throw err;
      }
      const raw = data && Array.isArray(data.images) ? data.images : [];
      const images = raw
        .filter((item) => item && typeof item.key === 'string' && isSafeHttpsUrl(item.url))
        .map((item) => ({
          key: item.key,
          url: item.url,
          size: Number(item.size || 0),
          uploaded: Number(item.uploaded || 0),
          filename: typeof item.filename === 'string' ? item.filename : '',
        }));
      return { images, truncated: Boolean(data && data.truncated) };
    }

    async getWorkerAuthToken() {
      if (isBrowserOffline()) {
        throw new Error('Offline');
      }
      const cloud = window.BookApp && window.BookApp.cloud;
      const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
      if (!user || !user.emailVerified || typeof cloud.getIdToken !== 'function') {
        throw new Error('Sign in first');
      }
      const token = await cloud.getIdToken();
      if (!token) throw new Error('Sign in first');
      return token;
    }

    async publishBookToGitHub({ slug, title, bookHtml, classesCss, colorScheme }) {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/publish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          slug,
          title,
          bookHtml,
          classesCss,
          colorScheme,
        }),
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Publish failed (${res.status})`);
      }
      return data;
    }

    async publishTimedBook({
      slug,
      title,
      bookHtml,
      classesCss,
      colorScheme,
      status = null,
      countdown = null,
      permanent = false,
      releaseAt = null,
      expiresAt = null,
      privateOnly = false,
      closedMessage = '',
      previousSlug = null,
      bookId = null,
    }) {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/timed-publish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          slug,
          title,
          bookHtml,
          classesCss,
          colorScheme,
          status,
          countdown,
          permanent,
          releaseAt,
          expiresAt,
          privateOnly,
          closedMessage,
          previousSlug,
          bookId,
        }),
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Timed publish failed (${res.status})`);
      }
      return data;
    }

    async unpublishBook(slug) {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/book-unpublish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ slug }),
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Unpublish failed (${res.status})`);
      }
      return data;
    }

    async fetchBookStatuses() {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/book-statuses`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Status load failed (${res.status})`);
      }
      return data;
    }

    async fetchRemoteBookStatuses() {
      return this.fetchBookStatuses();
    }

    async syncUpcomingDrafts(drafts) {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/upcoming-drafts`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ drafts: Array.isArray(drafts) ? drafts : [] }),
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Upcoming drafts sync failed (${res.status})`);
      }
      return data;
    }

    async fetchPublishedSite() {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/published`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Load failed (${res.status})`);
      }
      return data;
    }

    async fetchPublishedBook(slug) {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/published/${encodeURIComponent(slug)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Load book failed (${res.status})`);
      }
      return data;
    }

    async fetchPublicBook(slug) {
      const headers = {};
      try {
        const token = await this.getWorkerAuthToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch (_) {}
      const res = await fetch(`${getWorkerBaseUrl()}/public-book/${encodeURIComponent(slug)}`, {
        method: 'GET',
        headers,
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Load book failed (${res.status})`);
      }
      return data;
    }

    async saveIndexHtmlToGitHub(html) {
      const token = await this.getWorkerAuthToken();
      const res = await fetch(`${getWorkerBaseUrl()}/index`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ html }),
      });

      emitNetworkState(true);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((data && data.error) || `Save index failed (${res.status})`);
      }
      return data;
    }

    async uploadBlobForImgId(imgId, filename = '') {
      if (!imgId) return null;
      if (this.r2UploadedByImgId.has(imgId)) {
        return this.r2UploadedByImgId.get(imgId);
      }
      if (this.r2UploadPromises.has(imgId)) {
        return this.r2UploadPromises.get(imgId);
      }
      const task = (async () => {
        try {
          const blob = await this.getBlob(imgId);
          if (!blob) return null;
          const remote = await this.uploadBlobToR2(blob, filename);
          if (remote && remote.r2Url) {
            this.r2UploadedByImgId.set(imgId, remote);
            void this.replaceBlobWithTransformed(imgId, remote.r2Url);
            return remote;
          }
          return null;
        } finally {
          this.r2UploadPromises.delete(imgId);
        }
      })();
      this.r2UploadPromises.set(imgId, task);
      return task;
    }

    async saveBlob(blob, { deferUpload = false } = {}) {
      const imgId = 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      this.recentImgTimestamps.set(imgId, Date.now());
      const filename =
        blob && typeof blob.name === 'string'
          ? blob.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 160)
          : '';

      const buffer = await blob.arrayBuffer();
      const storableBlob = new Blob([buffer], { type: inferImageMime(blob) });

      this.blobMemoryCache.set(imgId, storableBlob);
      const url = URL.createObjectURL(storableBlob);
      this.blobUrlCache.set(imgId, url);

      try {
        const db = await this.openDB();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IMG_STORE_NAME, 'readwrite');
          tx.objectStore(IMG_STORE_NAME).put(storableBlob, imgId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (_) {}

      if (deferUpload) {
        return {
          imgId,
          url,
          r2Url: null,
          r2Key: null,
          filename,
        };
      }

      const remote = await this.uploadBlobForImgId(imgId, filename);
      return {
        imgId,
        url,
        r2Url: remote ? remote.r2Url : null,
        r2Key: remote ? remote.r2Key : null,
        filename,
      };
    }

    async loadOptimizedIds() {
      if (this.optimizedIds) return this.optimizedIds;
      if (this.optimizedIdsPromise) return this.optimizedIdsPromise;
      this.optimizedIdsPromise = (async () => {
        try {
          const db = await this.openDB();
          const list = await new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(OPTIMIZED_KEY);
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => resolve([]);
          });
          this.optimizedIds = new Set(list);
        } catch (_) {
          this.optimizedIds = new Set();
        }
        return this.optimizedIds;
      })();
      return this.optimizedIdsPromise;
    }

    async saveOptimizedIds() {
      if (!this.optimizedIds) return;
      try {
        const db = await this.openDB();
        await new Promise((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(Array.from(this.optimizedIds), OPTIMIZED_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch (_) {}
    }

    async fetchTransformedBlob(r2Url) {
      if (isBrowserOffline()) return null;
      const transformedUrl = formatAutoImageUrl(r2Url);
      if (!transformedUrl || !transformedUrl.includes('/cdn-cgi/image/')) return null;

      try {
        const res = await fetch(transformedUrl, {
          mode: 'cors',
          headers: {
            Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
          },
        });
        if (!res.ok) return null;
        const contentType = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (!contentType.startsWith('image/')) return null;
        const buf = await res.arrayBuffer();
        if (!buf || buf.byteLength === 0) return null;
        return new Blob([buf], { type: contentType });
      } catch (err) {
        console.warn('Transformed image fetch failed (keeping original local copy):', err);
        return null;
      }
    }

    async replaceBlobWithTransformed(imgId, r2Url) {
      if (!imgId || !r2Url) return false;
      const transformedUrl = formatAutoImageUrl(r2Url);
      if (!transformedUrl || !transformedUrl.includes('/cdn-cgi/image/')) return false;

      if (this.optimizePromises.has(imgId)) return this.optimizePromises.get(imgId);

      const task = (async () => {
        try {
          const optimizedIds = await this.loadOptimizedIds();
          if (optimizedIds.has(imgId)) return false;

          const transformedBlob = await this.fetchTransformedBlob(r2Url);
          if (!transformedBlob) return false;

          const prevBlob = await this.getBlob(imgId);
          const isModernFormat =
            transformedBlob.type === 'image/avif' || transformedBlob.type === 'image/webp';
          const shouldReplace =
            !prevBlob ||
            transformedBlob.size < prevBlob.size ||
            (isModernFormat && prevBlob.type !== transformedBlob.type);

          if (shouldReplace) {
            const db = await this.openDB();
            await new Promise((resolve, reject) => {
              const tx = db.transaction(IMG_STORE_NAME, 'readwrite');
              tx.objectStore(IMG_STORE_NAME).put(transformedBlob, imgId);
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
            });

            this.blobMemoryCache.set(imgId, transformedBlob);
            const oldUrl = this.blobUrlCache.get(imgId);
            const newUrl = URL.createObjectURL(transformedBlob);
            this.blobUrlCache.set(imgId, newUrl);

            document.querySelectorAll('img[data-img-id]').forEach((img) => {
              if (img.dataset.imgId !== imgId) return;
              if (this.imageTier !== 'full' || img.closest('.storage, .trash, .bookbutton, .signaturebutton')) {
                this.hydrateImage(img);
              } else if (img.getAttribute('src') !== newUrl) {
                img.dataset.imgTier = 'full';
                img.src = newUrl;
              }
            });

            if (oldUrl && oldUrl !== newUrl) {
              setTimeout(() => URL.revokeObjectURL(oldUrl), 2000);
            }
          }

          optimizedIds.add(imgId);
          await this.saveOptimizedIds();
          return shouldReplace;
        } catch (_) {
          return false;
        } finally {
          this.optimizePromises.delete(imgId);
        }
      })();

      this.optimizePromises.set(imgId, task);
      return task;
    }

    async optimizeStoredImages(roots) {
      if (isBrowserOffline()) return 0;
      const rootList = Array.isArray(roots) ? roots : [roots];
      const optimizedIds = await this.loadOptimizedIds();
      const pending = new Map();

      for (const root of rootList) {
        if (!root) continue;
        root.querySelectorAll('img[data-img-id][data-r2-url]').forEach((img) => {
          const id = img.dataset.imgId;
          const r2Url = img.dataset.r2Url;
          if (!id || !r2Url || optimizedIds.has(id) || pending.has(id)) return;
          if (!formatAutoImageUrl(r2Url).includes('/cdn-cgi/image/')) return;
          pending.set(id, r2Url);
        });
      }

      if (pending.size === 0) return 0;

      const entries = Array.from(pending.entries());
      let replacedCount = 0;
      let cursor = 0;
      const concurrency = 3;

      const worker = async () => {
        while (cursor < entries.length) {
          const [id, r2Url] = entries[cursor++];
          const replaced = await this.replaceBlobWithTransformed(id, r2Url);
          if (replaced) replacedCount++;
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, entries.length) }, () => worker())
      );
      return replacedCount;
    }

    async uploadLocalImagesInRoot(root) {
      if (!root) return 0;
      const cloud = window.BookApp && window.BookApp.cloud;
      const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
      if (!user || !user.emailVerified) return 0;

      const byId = new Map();
      root.querySelectorAll('img[data-img-id]').forEach((img) => {
        const id = img.dataset.imgId;
        if (!id || img.dataset.r2Url) return;
        if (!byId.has(id)) byId.set(id, []);
        byId.get(id).push(img);
      });

      if (byId.size === 0) return 0;

      const items = Array.from(byId.entries());
      let nextIdx = 0;
      let uploadedCount = 0;
      const concurrency = Math.min(4, items.length);

      const worker = async () => {
        while (nextIdx < items.length) {
          const [id, imgs] = items[nextIdx++];
          const filename =
            (imgs.find((el) => el.dataset && el.dataset.filename) || {}).dataset?.filename || '';
          const remote = await this.uploadBlobForImgId(id, filename);
          if (!remote || !remote.r2Url) continue;

          uploadedCount++;
          for (const img of imgs) {
            img.dataset.r2Url = remote.r2Url;
            img.dataset.r2Key = remote.r2Key;
            if (!img.getAttribute('src')) {
              img.src = formatAutoImageUrl(remote.r2Url);
            }
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      return uploadedCount;
    }

    async getBlob(imgId) {
      if (this.blobMemoryCache.has(imgId)) return this.blobMemoryCache.get(imgId);
      try {
        const db = await this.openDB();
        const blob = await new Promise((resolve) => {
          const tx = db.transaction(IMG_STORE_NAME, 'readonly');
          const req = tx.objectStore(IMG_STORE_NAME).get(imgId);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        });
        if (blob) this.blobMemoryCache.set(imgId, blob);
        return blob;
      } catch (_) {
        return null;
      }
    }

    async getBlobUrl(imgId) {
      if (this.blobUrlCache.has(imgId)) return this.blobUrlCache.get(imgId);
      if (this.blobUrlPromises.has(imgId)) return this.blobUrlPromises.get(imgId);

      const promise = this.getBlob(imgId).then((blob) => {
        this.blobUrlPromises.delete(imgId);
        if (!blob) return null;
        if (this.blobUrlCache.has(imgId)) return this.blobUrlCache.get(imgId);
        const url = URL.createObjectURL(blob);
        this.blobUrlCache.set(imgId, url);
        return url;
      });

      this.blobUrlPromises.set(imgId, promise);
      return promise;
    }

    getCachedBlobUrl(imgId) {
      return this.blobUrlCache.get(imgId);
    }

    getCachedThumbnailUrl(imgId) {
      return this.thumbUrlCache.get(imgId);
    }

    getCachedMicroThumbnailUrl(imgId) {
      return this.microThumbUrlCache.get(imgId);
    }

    getCachedUrlForTier(imgId, tier = this.imageTier) {
      if (!imgId) return null;
      if (tier === 'micro') return this.microThumbUrlCache.get(imgId) || null;
      if (tier === 'thumb') return this.thumbUrlCache.get(imgId) || null;
      return this.blobUrlCache.get(imgId) || null;
    }

    getCachedR2UrlForTier(r2Url, tier = this.imageTier) {
      const cacheId = getR2CacheId(r2Url);
      if (!cacheId) return null;
      return this.getCachedUrlForTier(cacheId, tier);
    }

    getCachedR2Url(r2Url, useThumb = false) {
      const tier = typeof useThumb === 'string' && IMAGE_TIERS.has(useThumb)
        ? useThumb
        : useThumb
          ? 'thumb'
          : 'full';
      return this.getCachedR2UrlForTier(r2Url, tier);
    }

    getDisplayUrl(url) {
      return formatAutoImageUrl(url);
    }

    getPublishedDisplayUrl(url, { spread = false } = {}) {
      return formatResizedImageUrl(url, spread ? 1600 : 800);
    }

    getThumbUrl(url) {
      return formatAutoImageUrl(url);
    }

    runWithR2FetchSlot(fn) {
      return new Promise((resolve, reject) => {
        const start = () => {
          this.r2FetchActive++;
          Promise.resolve()
            .then(fn)
            .then(resolve, reject)
            .finally(() => {
              this.r2FetchActive--;
              const next = this.r2FetchQueue.shift();
              if (next) next();
            });
        };
        if (this.r2FetchActive < R2_FETCH_CONCURRENCY) {
          start();
        } else {
          this.r2FetchQueue.push(start);
        }
      });
    }

    async fetchAndCacheR2Blob(r2Url, targetId = null) {
      const rawUrl = normalizeRawR2Url(r2Url);
      if (!rawUrl) return null;
      const cacheId = targetId || getR2CacheId(rawUrl);
      if (!cacheId) return null;

      const existing = await this.getBlob(cacheId);
      if (existing) return existing;

      const failedAt = this.r2FetchFailedUrls.get(rawUrl) || 0;
      if (isBrowserOffline() || (failedAt && Date.now() - failedAt < 60_000)) return null;
      if (failedAt) this.r2FetchFailedUrls.delete(rawUrl);
      if (this.r2FetchPromises.has(cacheId)) return this.r2FetchPromises.get(cacheId);

      const promise = this.runWithR2FetchSlot(async () => {
        try {
          const again = await this.getBlob(cacheId);
          if (again) return again;

          const autoUrl = formatAutoImageUrl(rawUrl);
          const candidates = autoUrl && autoUrl !== rawUrl ? [autoUrl, rawUrl] : [rawUrl];
          let blob = null;
          let fetchedFromAuto = false;

          for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i];
            try {
              const res = await fetch(candidate, {
                mode: 'cors',
                headers: {
                  Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
                },
              });
              if (!res.ok) continue;
              const contentType = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
              if (!contentType.startsWith('image/')) continue;
              const buf = await res.arrayBuffer();
              if (!buf || buf.byteLength === 0) continue;
              blob = new Blob([buf], { type: contentType });
              fetchedFromAuto = candidate.includes('/cdn-cgi/image/');
              break;
            } catch (_) {
              if (isBrowserOffline()) return null;
            }
          }

          if (!blob) {
            if (!isBrowserOffline()) this.r2FetchFailedUrls.set(rawUrl, Date.now());
            return null;
          }
          this.r2FetchFailedUrls.delete(rawUrl);

          const db = await this.openDB();
          await new Promise((resolve) => {
            const tx = db.transaction(IMG_STORE_NAME, 'readwrite');
            tx.objectStore(IMG_STORE_NAME).put(blob, cacheId);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });

          this.recentImgTimestamps.set(cacheId, Date.now());
          this.blobMemoryCache.set(cacheId, blob);
          if (!this.blobUrlCache.has(cacheId)) {
            this.blobUrlCache.set(cacheId, URL.createObjectURL(blob));
          }
          if (fetchedFromAuto) {
            const optimizedIds = await this.loadOptimizedIds();
            if (!optimizedIds.has(cacheId)) {
              optimizedIds.add(cacheId);
              await this.saveOptimizedIds();
            }
          }
          return blob;
        } catch (_) {
          return null;
        } finally {
          this.r2FetchPromises.delete(cacheId);
        }
      });

      this.r2FetchPromises.set(cacheId, promise);
      return promise;
    }

    async getUrlForTier(imgId, tier = this.imageTier) {
      if (!imgId) return null;
      if (tier === 'micro') return this.getMicroThumbnailUrl(imgId);
      if (tier === 'thumb') return this.getThumbnailUrl(imgId);
      return this.getBlobUrl(imgId);
    }

    async getR2LocalUrlForTier(r2Url, tier = this.imageTier) {
      const cacheId = getR2CacheId(r2Url);
      if (!cacheId) return null;
      const existing = await this.getUrlForTier(cacheId, tier);
      if (existing) return existing;
      const blob = await this.fetchAndCacheR2Blob(r2Url, cacheId);
      if (!blob) return null;
      return this.getUrlForTier(cacheId, tier);
    }

    async getR2LocalUrl(r2Url, useThumb = false) {
      const tier = typeof useThumb === 'string' && IMAGE_TIERS.has(useThumb)
        ? useThumb
        : useThumb
          ? 'thumb'
          : 'full';
      return this.getR2LocalUrlForTier(r2Url, tier);
    }

    async bakeThumbnailBlob(sourceBlob, tier = 'thumb') {
      if (!sourceBlob) return null;
      const isMicro = tier === 'micro';
      const maxW = isMicro ? MICRO_THUMB_WIDTH : THUMB_MAX_WIDTH;
      const maxH = isMicro ? MICRO_THUMB_MAX_HEIGHT : THUMB_MAX_HEIGHT;
      let width = 0;
      let height = 0;
      let drawable = null;
      let tempUrl = null;

      try {
        if (typeof createImageBitmap === 'function') {
          try {
            drawable = await createImageBitmap(sourceBlob);
            width = drawable.width;
            height = drawable.height;
          } catch (_) {
            drawable = null;
          }
        }

        if (!drawable) {
          tempUrl = URL.createObjectURL(sourceBlob);
          drawable = await new Promise((resolve) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = () => resolve(null);
            im.src = tempUrl;
          });
          if (!drawable) return null;
          width = drawable.naturalWidth || drawable.width || 0;
          height = drawable.naturalHeight || drawable.height || 0;
        }

        if (!width || !height) return null;
        if (height <= maxH && width <= maxW) {
          return sourceBlob;
        }

        const scale = Math.min(maxH / height, maxW / width);
        const tw = Math.max(1, Math.round(width * scale));
        const th = Math.max(1, Math.round(height * scale));

        if (!this.thumbCanvas) this.thumbCanvas = document.createElement('canvas');
        this.thumbCanvas.width = tw;
        this.thumbCanvas.height = th;
        const ctx = this.thumbCanvas.getContext('2d');
        if (!ctx) return null;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = isMicro ? 'medium' : 'high';
        ctx.clearRect(0, 0, tw, th);
        ctx.drawImage(drawable, 0, 0, tw, th);

        const toBlob = (type, quality) =>
          new Promise((resolve) => {
            try {
              this.thumbCanvas.toBlob((b) => resolve(b || null), type, quality);
            } catch (_) {
              resolve(null);
            }
          });

        const webp = await toBlob('image/webp', isMicro ? 0.75 : 0.86);
        if (webp && webp.size > 0) return webp;
        return await toBlob('image/jpeg', isMicro ? 0.78 : 0.88);
      } finally {
        if (drawable && typeof drawable.close === 'function') {
          try {
            drawable.close();
          } catch (_) {}
        }
        if (tempUrl) URL.revokeObjectURL(tempUrl);
      }
    }

    enqueueThumbnailBake(sourceBlob, tier = 'thumb') {
      this.thumbQueueDepth++;
      const run = async () => {
        try {
          return await this.bakeThumbnailBlob(sourceBlob, tier);
        } finally {
          this.thumbQueueDepth--;
          if (this.thumbQueueDepth === 0 && this.thumbCanvas) {
            this.thumbCanvas.width = 1;
            this.thumbCanvas.height = 1;
          }
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      };
      const next = this.thumbQueueTail.then(run, run);
      this.thumbQueueTail = next.then(
        () => {},
        () => {}
      );
      return next;
    }

    async getVariantThumbnailUrl(imgId, tier = 'thumb') {
      if (!imgId) return null;
      const isMicro = tier === 'micro';
      const urlCache = isMicro ? this.microThumbUrlCache : this.thumbUrlCache;
      const promiseMap = isMicro ? this.microThumbUrlPromises : this.thumbUrlPromises;
      const prefix = isMicro ? MICRO_THUMB_PREFIX : THUMB_PREFIX;

      if (urlCache.has(imgId)) return urlCache.get(imgId);
      if (promiseMap.has(imgId)) return promiseMap.get(imgId);

      const promise = (async () => {
        try {
          const db = await this.openDB();
          const thumbKey = prefix + imgId;
          let thumbBlob = await new Promise((resolve) => {
            const tx = db.transaction(IMG_STORE_NAME, 'readonly');
            const req = tx.objectStore(IMG_STORE_NAME).get(thumbKey);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
          });

          if (!thumbBlob) {
            let sourceBlob = null;
            if (isMicro) {
              // Downscale from existing 700px thumb when present to avoid decoding huge originals
              sourceBlob = await new Promise((resolve) => {
                const tx = db.transaction(IMG_STORE_NAME, 'readonly');
                const req = tx.objectStore(IMG_STORE_NAME).get(THUMB_PREFIX + imgId);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => resolve(null);
              });
            }
            if (!sourceBlob) {
              sourceBlob = await this.getBlob(imgId);
            }
            if (!sourceBlob) return null;
            thumbBlob = await this.enqueueThumbnailBake(sourceBlob, isMicro ? 'micro' : 'thumb');
            if (!thumbBlob) return isMicro ? await this.getThumbnailUrl(imgId) : await this.getBlobUrl(imgId);

            try {
              await new Promise((resolve) => {
                const tx = db.transaction(IMG_STORE_NAME, 'readwrite');
                tx.objectStore(IMG_STORE_NAME).put(thumbBlob, thumbKey);
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
              });
            } catch (_) {}
          }

          if (urlCache.has(imgId)) return urlCache.get(imgId);
          const url = URL.createObjectURL(thumbBlob);
          urlCache.set(imgId, url);
          return url;
        } catch (_) {
          return isMicro ? await this.getThumbnailUrl(imgId) : await this.getBlobUrl(imgId);
        } finally {
          promiseMap.delete(imgId);
        }
      })();

      promiseMap.set(imgId, promise);
      return promise;
    }

    async getThumbnailUrl(imgId) {
      return this.getVariantThumbnailUrl(imgId, 'thumb');
    }

    async getMicroThumbnailUrl(imgId) {
      return this.getVariantThumbnailUrl(imgId, 'micro');
    }

    resolveImageTierForElement(img, tierOrUseThumb = false) {
      const isTrayThumb = Boolean(
        img && img.closest && img.closest('.storage, .trash, .storage-class-view, .bookbutton, .signaturebutton')
      );
      if (typeof tierOrUseThumb === 'string' && IMAGE_TIERS.has(tierOrUseThumb)) {
        return tierOrUseThumb;
      }
      if (tierOrUseThumb === true || isTrayThumb) {
        return 'thumb';
      }
      return this.imageTier;
    }

    hydrateImage(img, tierOrUseThumb = false) {
      if (!img || img.tagName !== 'IMG') return;
      img.decoding = 'async';
      const isTrayThumb = Boolean(
        tierOrUseThumb === true ||
          img.closest('.storage, .trash, .storage-class-view, .bookbutton, .signaturebutton')
      );
      const targetTier = this.resolveImageTierForElement(img, tierOrUseThumb);
      if (isTrayThumb) img.loading = 'lazy';

      const applyResolvedSrc = (url, tier) => {
        if (!url) return;
        img.dataset.imgTier = tier;
        if (img.getAttribute('src') !== url) {
          img.src = url;
        }
      };

      const applyFallbackR2Src = (r2Url) => {
        const displayUrl =
          img.dataset.r2RawFallback === '1'
            ? normalizeRawR2Url(r2Url) || r2Url
            : formatAutoImageUrl(r2Url);
        if (displayUrl && img.getAttribute('src') !== displayUrl) {
          img.dataset.imgTier = 'full';
          img.src = displayUrl;
        }
      };

      const loadFromR2Cache = (r2Url) => {
        const cachedR2 = this.getCachedR2UrlForTier(r2Url, targetTier);
        if (cachedR2) {
          applyResolvedSrc(cachedR2, targetTier);
          return;
        }
        const expectedTier = targetTier;
        this.getR2LocalUrlForTier(r2Url, expectedTier).then((url) => {
          if (img.dataset.r2Url !== r2Url) return;
          const currentTier = this.resolveImageTierForElement(img, tierOrUseThumb);
          if (currentTier !== expectedTier) {
            if (img.isConnected) this.hydrateImage(img, tierOrUseThumb);
            return;
          }
          if (url) {
            applyResolvedSrc(url, expectedTier);
          } else {
            applyFallbackR2Src(r2Url);
          }
        });
      };

      const id = img.dataset.imgId;
      if (id) {
        const cached = this.getCachedUrlForTier(id, targetTier);
        if (cached) {
          applyResolvedSrc(cached, targetTier);
        } else if (img.dataset.r2Url && this.getCachedR2UrlForTier(img.dataset.r2Url, targetTier)) {
          applyResolvedSrc(this.getCachedR2UrlForTier(img.dataset.r2Url, targetTier), targetTier);
        } else {
          const expectedTier = targetTier;
          this.getUrlForTier(id, expectedTier).then((url) => {
            const currentTier = this.resolveImageTierForElement(img, tierOrUseThumb);
            if (currentTier !== expectedTier) {
              if (img.isConnected && img.dataset.imgId === id) {
                this.hydrateImage(img, tierOrUseThumb);
              }
              return;
            }
            if (url && img.dataset.imgId === id) {
              applyResolvedSrc(url, expectedTier);
            } else if (!url && img.dataset.r2Url && img.dataset.imgId === id) {
              loadFromR2Cache(img.dataset.r2Url);
            }
          });
        }
        return;
      }

      if (img.dataset.r2Url) {
        loadFromR2Cache(img.dataset.r2Url);
        return;
      }

      if (img.dataset.extFull || img.dataset.extThumb) {
        const inCloseUp =
          !isTrayThumb &&
          typeof document !== 'undefined' &&
          document.body &&
          (document.body.classList.contains('mode-spread') ||
            document.body.classList.contains('mode-page') ||
            document.body.classList.contains('custom-zoomed') ||
            document.body.classList.contains('share-preview'));
        const useFull = targetTier === 'full' || inCloseUp;
        const extUrl = useFull
          ? img.dataset.extFull || img.dataset.extThumb
          : img.dataset.extThumb || img.dataset.extFull;
        if (extUrl) {
          applyResolvedSrc(extUrl, useFull ? 'full' : targetTier);
        }
      }
    }

    hydrateImages(root, tierOrUseThumb = false) {
      if (!root) return;
      if (this._hydrateBatchCancels) {
        const prevCancel = this._hydrateBatchCancels.get(root);
        if (typeof prevCancel === 'function') {
          prevCancel();
          this._hydrateBatchCancels.delete(root);
        }
      }
      const effectiveTier =
        typeof tierOrUseThumb === 'string' && IMAGE_TIERS.has(tierOrUseThumb)
          ? tierOrUseThumb
          : tierOrUseThumb === true
            ? 'thumb'
            : this.imageTier;

      // Narrow scope on the main books container so hidden books never stall the visible view.
      let imgs = null;
      const isBooksRoot = Boolean(root.classList && root.classList.contains('books'));
      const body = typeof document !== 'undefined' ? document.body : null;
      const inBookMode = Boolean(body && body.classList.contains('mode-book'));
      const inSharePreview = Boolean(body && body.classList.contains('share-preview'));
      if (isBooksRoot && body && !inBookMode && !inSharePreview) {
        const curBook = root.querySelector(':scope > .book.currentbook');
        if (curBook) {
          imgs = Array.from(curBook.querySelectorAll('img'));
        }
      } else if (isBooksRoot && inBookMode) {
        const visibleBooks = root.querySelectorAll(
          ':scope > .book:not(.shelf-hidden):not(.pending-new-book)'
        );
        imgs = [];
        for (let i = 0; i < visibleBooks.length; i++) {
          const bookImgs = visibleBooks[i].querySelectorAll('img');
          for (let j = 0; j < bookImgs.length; j++) {
            imgs.push(bookImgs[j]);
          }
        }
      }
      if (!imgs) {
        imgs = Array.from(root.querySelectorAll('img'));
      }
      if (imgs.length === 0) return;

      const inCloseUp = Boolean(
        body &&
          (body.classList.contains('mode-spread') ||
            body.classList.contains('mode-page') ||
            body.classList.contains('custom-zoomed') ||
            inSharePreview)
      );
      const pendingImgs = [];
      for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i];
        const targetTier = this.resolveImageTierForElement(img, tierOrUseThumb);
        const isExtOnly =
          !img.dataset.imgId &&
          !img.dataset.r2Url &&
          Boolean(img.dataset.extFull || img.dataset.extThumb);
        const expectedTier =
          isExtOnly &&
          inCloseUp &&
          !(
            tierOrUseThumb === true ||
            img.closest('.storage, .trash, .storage-class-view, .bookbutton, .signaturebutton')
          )
            ? 'full'
            : targetTier;
        if (img.dataset.imgTier === expectedTier && img.getAttribute('src')) {
          continue;
        }
        pendingImgs.push(img);
      }

      if (pendingImgs.length === 0) return;
      if (pendingImgs.length <= 1 || typeof window === 'undefined') {
        pendingImgs.forEach((img) => this.hydrateImage(img, tierOrUseThumb));
        return;
      }

      const vw = window.innerWidth || 1024;
      const vh = window.innerHeight || 768;
      const cx = vw / 2;
      const cy = vh / 2;
      const visibleItems = [];
      const offscreenItems = [];
      for (let idx = 0; idx < pendingImgs.length; idx++) {
        const img = pendingImgs[idx];
        const r = img.getBoundingClientRect();
        const hasBox = r.width > 0 && r.height > 0;
        const visible =
          hasBox &&
          r.right >= -vw * 0.5 &&
          r.left <= vw * 1.5 &&
          r.bottom >= -vh * 0.5 &&
          r.top <= vh * 1.5;
        const dist = hasBox
          ? Math.hypot((r.left + r.right) / 2 - cx, (r.top + r.bottom) / 2 - cy)
          : 1e9;
        const missingSrc = !img.getAttribute('src');
        const entry = { img, dist, idx, missingSrc };
        if (visible) {
          visibleItems.push(entry);
        } else {
          offscreenItems.push(entry);
        }
      }

      const sortByPriority = (a, b) => {
        if (a.missingSrc !== b.missingSrc) return a.missingSrc ? -1 : 1;
        if (a.dist !== b.dist) return a.dist - b.dist;
        return a.idx - b.idx;
      };
      visibleItems.sort(sortByPriority);
      offscreenItems.sort(sortByPriority);

      for (let i = 0; i < visibleItems.length; i++) {
        this.hydrateImage(visibleItems[i].img, tierOrUseThumb);
      }

      if (offscreenItems.length === 0) return;
      const shouldChunk = effectiveTier === 'micro' || offscreenItems.length > 24;
      if (!shouldChunk) {
        for (let i = 0; i < offscreenItems.length; i++) {
          this.hydrateImage(offscreenItems[i].img, tierOrUseThumb);
        }
        return;
      }

      const CHUNK_SIZE = 24;
      let cursor = 0;
      let canceled = false;
      let scheduledHandle = null;
      const useRaf = typeof requestAnimationFrame === 'function';
      const expectedGlobalTier =
        typeof tierOrUseThumb === 'string' || tierOrUseThumb === true ? null : this.imageTier;

      const cancel = () => {
        canceled = true;
        if (scheduledHandle !== null) {
          if (useRaf && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(scheduledHandle);
          } else {
            clearTimeout(scheduledHandle);
          }
          scheduledHandle = null;
        }
      };
      if (this._hydrateBatchCancels) {
        this._hydrateBatchCancels.set(root, cancel);
      }

      const runChunk = () => {
        scheduledHandle = null;
        if (canceled) return;
        if (expectedGlobalTier !== null && this.imageTier !== expectedGlobalTier) {
          if (this._hydrateBatchCancels && this._hydrateBatchCancels.get(root) === cancel) {
            this._hydrateBatchCancels.delete(root);
          }
          return;
        }
        const end = Math.min(cursor + CHUNK_SIZE, offscreenItems.length);
        for (; cursor < end; cursor++) {
          const img = offscreenItems[cursor].img;
          if (!img.isConnected) continue;
          this.hydrateImage(img, tierOrUseThumb);
        }
        if (cursor < offscreenItems.length && !canceled) {
          scheduledHandle = useRaf ? requestAnimationFrame(runChunk) : setTimeout(runChunk, 0);
        } else if (this._hydrateBatchCancels && this._hydrateBatchCancels.get(root) === cancel) {
          this._hydrateBatchCancels.delete(root);
        }
      };

      scheduledHandle = useRaf ? requestAnimationFrame(runChunk) : setTimeout(runChunk, 0);
    }

    dehydrateImages(root) {
      root.querySelectorAll('img').forEach((img) => {
        delete img.dataset.imgTier;
        if (img.dataset.r2Url) {
          img.setAttribute('src', formatAutoImageUrl(img.dataset.r2Url));
        } else if (img.dataset.extFull || img.dataset.extThumb) {
          img.setAttribute('src', img.dataset.extFull || img.dataset.extThumb);
        } else {
          const src = img.getAttribute('src') || '';
          if (src.startsWith('blob:')) img.removeAttribute('src');
        }
      });
    }

    async saveState(state) {
      const db = await this.openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(state, STATE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    async loadState() {
      try {
        const db = await this.openDB();
        return await new Promise((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(STATE_KEY);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        });
      } catch (_) {
        return null;
      }
    }

    collectReferencedIds(root, history, clipboardPool) {
      const ids = new Set();
      const now = Date.now();

      for (const [id, ts] of this.recentImgTimestamps.entries()) {
        if (now - ts < IMAGE_GC_GRACE_MS) ids.add(id);
        else this.recentImgTimestamps.delete(id);
      }

      const addR2Url = (url) => {
        const cacheId = getR2CacheId(url);
        if (cacheId) ids.add(cacheId);
      };

      const scanText = (str) => {
        if (!str) return;
        const idRegex = /data-img-id="([^"]+)"/g;
        let m;
        while ((m = idRegex.exec(str))) ids.add(m[1]);
        const r2Regex = /data-r2-url="([^"]+)"/g;
        while ((m = r2Regex.exec(str))) addR2Url(m[1]);
      };

      root.querySelectorAll('img[data-img-id]').forEach((img) => {
        if (img.dataset.imgId) ids.add(img.dataset.imgId);
      });
      root.querySelectorAll('img[data-r2-url]').forEach((img) => {
        if (img.dataset.r2Url) addR2Url(img.dataset.r2Url);
      });
      for (const snap of history) {
        if (!snap) continue;
        if (snap.html) scanText(snap.html);
        if (snap.storageHTML) scanText(snap.storageHTML);
        if (snap.trashHTML) scanText(snap.trashHTML);
      }
      for (const clip of Object.values(clipboardPool)) {
        if (!clip) continue;
        if (clip.imgId) ids.add(clip.imgId);
        if (clip.r2Url) addR2Url(clip.r2Url);
        scanText(clip.html);
        if (Array.isArray(clip.pageHTMLs)) clip.pageHTMLs.forEach(scanText);
        if (Array.isArray(clip.nonPageHTMLs)) clip.nonPageHTMLs.forEach(scanText);
      }
      return ids;
    }

    async gcOrphanedImages(root, history, clipboardPool, persistBeforeSweep) {
      if (this.gcRunning) return;
      this.gcRunning = true;
      try {
        await persistBeforeSweep().catch(() => {});

        const db = await this.openDB();
        const keys = await new Promise((resolve) => {
          const tx = db.transaction(IMG_STORE_NAME, 'readonly');
          const req = tx.objectStore(IMG_STORE_NAME).getAllKeys();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => resolve([]);
        });

        const now = Date.now();
        const referenced = this.collectReferencedIds(root, history, clipboardPool);
        const isLegacyThumbKey = (k) => LEGACY_THUMB_PREFIXES.some((p) => k.startsWith(p));
        const stripThumbPrefix = (k) => {
          if (k.startsWith(THUMB_PREFIX)) return k.slice(THUMB_PREFIX.length);
          if (k.startsWith(MICRO_THUMB_PREFIX)) return k.slice(MICRO_THUMB_PREFIX.length);
          return k;
        };
        const toDelete = keys
          .map((k) => String(k))
          .filter((k) => {
            if (isLegacyThumbKey(k)) return true;
            const baseId = stripThumbPrefix(k);
            if (referenced.has(baseId)) return false;
            const match = /^img_(\d+)_/.exec(baseId);
            return !(match && now - Number(match[1]) < IMAGE_GC_GRACE_MS);
          });

        if (toDelete.length > 0) {
          const optimizedIds = await this.loadOptimizedIds();
          let optimizedChanged = false;
          await new Promise((resolve) => {
            const tx = db.transaction(IMG_STORE_NAME, 'readwrite');
            const store = tx.objectStore(IMG_STORE_NAME);
            for (const k of toDelete) {
              store.delete(k);
              if (k.startsWith(THUMB_PREFIX)) {
                const baseId = k.slice(THUMB_PREFIX.length);
                const tUrl = this.thumbUrlCache.get(baseId);
                if (tUrl) {
                  URL.revokeObjectURL(tUrl);
                  this.thumbUrlCache.delete(baseId);
                }
              } else if (k.startsWith(MICRO_THUMB_PREFIX)) {
                const baseId = k.slice(MICRO_THUMB_PREFIX.length);
                const mUrl = this.microThumbUrlCache.get(baseId);
                if (mUrl) {
                  URL.revokeObjectURL(mUrl);
                  this.microThumbUrlCache.delete(baseId);
                }
              } else if (!isLegacyThumbKey(k)) {
                this.blobMemoryCache.delete(k);
                if (optimizedIds.delete(k)) optimizedChanged = true;
                const url = this.blobUrlCache.get(k);
                if (url) {
                  URL.revokeObjectURL(url);
                  this.blobUrlCache.delete(k);
                }
              }
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
          if (optimizedChanged) await this.saveOptimizedIds();
        }
      } catch (_) {
      } finally {
        this.gcRunning = false;
      }
    }
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.EditorStorage = EditorStorage;
})();
