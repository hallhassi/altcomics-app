(() => {
  const DB_NAME = 'bookEditorDB';
  const DB_VERSION = 2;
  const STORE_NAME = 'state';
  const IMG_STORE_NAME = 'images';
  const STATE_KEY = 'current';
  const OPTIMIZED_KEY = 'optimizedImageIds';
  const THUMB_PREFIX = 'thumb_';
  const THUMB_MAX_DIM = 340;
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

  function formatAutoImageUrl(url) {
    if (!isSafeHttpsUrl(url)) return url;
    try {
      const parsed = new URL(url);
      if (parsed.hostname.endsWith('.r2.dev')) return url;
      if (parsed.pathname.startsWith('/cdn-cgi/image/')) return url;
      const cleanPath = parsed.pathname.replace(/^\/+/, '');
      if (!cleanPath) return url;
      return `${parsed.origin}/cdn-cgi/image/format=auto/${cleanPath}${parsed.search}`;
    } catch (_) {
      return url;
    }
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
      this.thumbCanvas = null;
      this.thumbQueueTail = Promise.resolve();
      this.thumbQueueDepth = 0;
      this.recentImgTimestamps = new Map();
      this.optimizePromises = new Map();
      this.optimizedIdsPromise = null;
      this.optimizedIds = null;
      this.gcRunning = false;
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
          req.onerror = () => reject(req.error);
        });
      }
      return this.dbPromise;
    }

    async uploadBlobToR2(blob) {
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

        const res = await fetch(`${getWorkerBaseUrl()}/upload`, {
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
      const cloud = window.BookApp && window.BookApp.cloud;
      const user = cloud && typeof cloud.getCurrentUser === 'function' ? cloud.getCurrentUser() : null;
      if (!user || !user.emailVerified || typeof cloud.getIdToken !== 'function') return false;

      try {
        const token = await cloud.getIdToken();
        if (!token) return false;

        const res = await fetch(`${getWorkerBaseUrl()}/images/${r2Key}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        emitNetworkState(true);
        return res.ok;
      } catch (err) {
        if (isBrowserOffline()) emitNetworkState(false);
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

    async saveBlob(blob) {
      const imgId = 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      this.recentImgTimestamps.set(imgId, Date.now());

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

      const remote = await this.uploadBlobToR2(storableBlob);
      if (remote && remote.r2Url) {
        void this.replaceBlobWithTransformed(imgId, remote.r2Url);
      }
      return {
        imgId,
        url,
        r2Url: remote ? remote.r2Url : null,
        r2Key: remote ? remote.r2Key : null,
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
              if (
                img.dataset.imgId === imgId &&
                !img.closest('.storage, .trash, .bookbutton') &&
                img.getAttribute('src') !== newUrl
              ) {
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

      let uploadedCount = 0;
      for (const [id, imgs] of byId.entries()) {
        const blob = await this.getBlob(id);
        if (!blob) continue;
        const remote = await this.uploadBlobToR2(blob);
        if (!remote) continue;

        uploadedCount++;
        for (const img of imgs) {
          img.dataset.r2Url = remote.r2Url;
          img.dataset.r2Key = remote.r2Key;
          if (!img.getAttribute('src')) {
            img.src = formatAutoImageUrl(remote.r2Url);
          }
        }
        void this.replaceBlobWithTransformed(id, remote.r2Url);
      }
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

    getDisplayUrl(url) {
      return formatAutoImageUrl(url);
    }

    async bakeThumbnailBlob(sourceBlob) {
      if (!sourceBlob) return null;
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
        if (Math.max(width, height) <= THUMB_MAX_DIM) {
          return sourceBlob;
        }

        const scale = THUMB_MAX_DIM / Math.max(width, height);
        const tw = Math.max(1, Math.round(width * scale));
        const th = Math.max(1, Math.round(height * scale));

        if (!this.thumbCanvas) this.thumbCanvas = document.createElement('canvas');
        this.thumbCanvas.width = tw;
        this.thumbCanvas.height = th;
        const ctx = this.thumbCanvas.getContext('2d');
        if (!ctx) return null;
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

        const webp = await toBlob('image/webp', 0.8);
        if (webp && webp.size > 0) return webp;
        return await toBlob('image/jpeg', 0.82);
      } finally {
        if (drawable && typeof drawable.close === 'function') {
          try {
            drawable.close();
          } catch (_) {}
        }
        if (tempUrl) URL.revokeObjectURL(tempUrl);
      }
    }

    enqueueThumbnailBake(sourceBlob) {
      this.thumbQueueDepth++;
      const run = async () => {
        try {
          return await this.bakeThumbnailBlob(sourceBlob);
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

    async getThumbnailUrl(imgId) {
      if (!imgId) return null;
      if (this.thumbUrlCache.has(imgId)) return this.thumbUrlCache.get(imgId);
      if (this.thumbUrlPromises.has(imgId)) return this.thumbUrlPromises.get(imgId);

      const promise = (async () => {
        try {
          const db = await this.openDB();
          const thumbKey = THUMB_PREFIX + imgId;
          let thumbBlob = await new Promise((resolve) => {
            const tx = db.transaction(IMG_STORE_NAME, 'readonly');
            const req = tx.objectStore(IMG_STORE_NAME).get(thumbKey);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
          });

          if (!thumbBlob) {
            const fullBlob = await this.getBlob(imgId);
            if (!fullBlob) return null;
            thumbBlob = await this.enqueueThumbnailBake(fullBlob);
            if (!thumbBlob) return await this.getBlobUrl(imgId);

            try {
              await new Promise((resolve) => {
                const tx = db.transaction(IMG_STORE_NAME, 'readwrite');
                tx.objectStore(IMG_STORE_NAME).put(thumbBlob, thumbKey);
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
              });
            } catch (_) {}
          }

          if (this.thumbUrlCache.has(imgId)) return this.thumbUrlCache.get(imgId);
          const url = URL.createObjectURL(thumbBlob);
          this.thumbUrlCache.set(imgId, url);
          return url;
        } catch (_) {
          return await this.getBlobUrl(imgId);
        } finally {
          this.thumbUrlPromises.delete(imgId);
        }
      })();

      this.thumbUrlPromises.set(imgId, promise);
      return promise;
    }

    hydrateImage(img, useThumb = false) {
      if (!img || img.tagName !== 'IMG') return;
      img.decoding = 'async';
      const thumbMode = Boolean(useThumb || img.closest('.storage, .trash, .bookbutton'));
      if (thumbMode) img.loading = 'lazy';

      const id = img.dataset.imgId;
      if (id) {
        const cached = thumbMode ? this.thumbUrlCache.get(id) : this.blobUrlCache.get(id);
        if (cached) {
          if (img.getAttribute('src') !== cached) img.src = cached;
        } else {
          const loader = thumbMode ? this.getThumbnailUrl(id) : this.getBlobUrl(id);
          loader.then((url) => {
            if (url && img.dataset.imgId === id) {
              if (img.getAttribute('src') !== url) img.src = url;
            } else if (!url && img.dataset.r2Url && img.dataset.imgId === id && !img.getAttribute('src')) {
              img.src =
                img.dataset.r2RawFallback === '1'
                  ? img.dataset.r2Url
                  : formatAutoImageUrl(img.dataset.r2Url);
            }
          });
        }
        return;
      }

      if (img.dataset.r2Url && img.dataset.r2RawFallback !== '1') {
        const displayUrl = formatAutoImageUrl(img.dataset.r2Url);
        if (img.getAttribute('src') !== displayUrl) {
          img.src = displayUrl;
        }
      }
    }

    hydrateImages(root, useThumb = false) {
      if (!root) return;
      root.querySelectorAll('img').forEach((img) => {
        this.hydrateImage(img, useThumb);
      });
    }

    dehydrateImages(root) {
      root.querySelectorAll('img').forEach((img) => {
        if (img.dataset.r2Url) {
          img.setAttribute('src', formatAutoImageUrl(img.dataset.r2Url));
        } else if (img.dataset.imgId) {
          img.removeAttribute('src');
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

      const scanText = (str) => {
        if (!str) return;
        const regex = /data-img-id="([^"]+)"/g;
        let m;
        while ((m = regex.exec(str))) ids.add(m[1]);
      };

      root.querySelectorAll('img[data-img-id]').forEach((img) => {
        if (img.dataset.imgId) ids.add(img.dataset.imgId);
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
        const toDelete = keys
          .map((k) => String(k))
          .filter((k) => {
            const baseId = k.startsWith(THUMB_PREFIX) ? k.slice(THUMB_PREFIX.length) : k;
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
              } else {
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
