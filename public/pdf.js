(() => {
  const PDF_CANVAS_W = 2550; // 8.5 in * 300 dpi
  const PDF_CANVAS_H = 3300; // 11 in * 300 dpi
  const PDF_PAGE_W_PT = 612; // 8.5 in * 72 pt
  const PDF_PAGE_H_PT = 792; // 11 in * 72 pt
  const PDF_THRESHOLD_DPI = 1200;
  const PDF_BITMAP_PX_PER_PT = PDF_THRESHOLD_DPI / 72;
  const PDF_BITMAP_STRIP_H = 512;

  function dataUrlToUint8Array(dataUrl) {
    const base64 = dataUrl.split(',')[1] || '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function deflateBytes(rawBytes) {
    if (typeof CompressionStream === 'function') {
      try {
        const cs = new CompressionStream('deflate');
        const writer = cs.writable.getWriter();
        writer.write(rawBytes);
        writer.close();
        const chunks = [];
        let totalLen = 0;
        const reader = cs.readable.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length) {
            chunks.push(value);
            totalLen += value.length;
          }
        }
        const out = new Uint8Array(totalLen);
        let offset = 0;
        for (const chunk of chunks) {
          out.set(chunk, offset);
          offset += chunk.length;
        }
        return { bytes: out, compressed: true };
      } catch (_) {}
    }
    return { bytes: rawBytes, compressed: false };
  }

  function applyPngPredictor1Bit(packed, rowBytes, height) {
    // PNG Optimum (Predictor 15): per-row 1-byte filter prefix choosing None (0) vs Up (2)
    const stride = rowBytes + 1;
    const out = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
      const srcOff = y * rowBytes;
      const dstOff = y * stride;
      if (y === 0) {
        out[dstOff] = 0; // PNG None
        out.set(packed.subarray(srcOff, srcOff + rowBytes), dstOff + 1);
        continue;
      }
      const prevOff = srcOff - rowBytes;
      let scoreNone = 0;
      let scoreUp = 0;
      for (let i = 0; i < rowBytes; i++) {
        const cur = packed[srcOff + i];
        const up = (cur - packed[prevOff + i]) & 0xff;
        scoreNone += cur < 128 ? cur : 256 - cur;
        scoreUp += up < 128 ? up : 256 - up;
      }
      if (scoreUp < scoreNone) {
        out[dstOff] = 2; // PNG Up
        for (let i = 0; i < rowBytes; i++) {
          out[dstOff + 1 + i] = (packed[srcOff + i] - packed[prevOff + i]) & 0xff;
        }
      } else {
        out[dstOff] = 0; // PNG None
        out.set(packed.subarray(srcOff, srcOff + rowBytes), dstOff + 1);
      }
    }
    return out;
  }

  function loadImageUrl(url, useCors) {
    return new Promise((resolve) => {
      const im = new Image();
      if (useCors) {
        im.crossOrigin = 'anonymous';
      }
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = url;
    });
  }

  async function loadDrawableImage(imgEl, storage) {
    const localUrl = imgEl.dataset.imgId ? await storage.getBlobUrl(imgEl.dataset.imgId) : null;
    if (localUrl) {
      const im = await loadImageUrl(localUrl, false);
      if (im) return im;
    }

    if (imgEl.dataset.r2Url && storage && typeof storage.getR2LocalUrl === 'function') {
      try {
        const cachedR2Url = await storage.getR2LocalUrl(imgEl.dataset.r2Url);
        if (cachedR2Url) {
          const im = await loadImageUrl(cachedR2Url, false);
          if (im) return im;
        }
      } catch (_) {}
    }

    const curSrc = imgEl.currentSrc || imgEl.getAttribute('src') || '';
    if (curSrc.startsWith('blob:') || curSrc.startsWith('data:')) {
      const im = await loadImageUrl(curSrc, false);
      if (im) return im;
    }

    const remoteUrl =
      imgEl.dataset.r2Url ||
      imgEl.dataset.extFull ||
      imgEl.currentSrc ||
      imgEl.getAttribute('src') ||
      imgEl.dataset.extThumb;
    if (!remoteUrl) return null;

    const isLocalScheme = remoteUrl.startsWith('blob:') || remoteUrl.startsWith('data:');
    const corsImg = await loadImageUrl(remoteUrl, !isLocalScheme);
    if (corsImg) return corsImg;
    if (!isLocalScheme) {
      return loadImageUrl(remoteUrl, false);
    }
    return null;
  }

  function parseObjectPositionAxis(token, containerSize, renderedSize, scale) {
    const raw = (token || '50%').trim().toLowerCase();
    if (raw === 'left' || raw === 'top') return 0;
    if (raw === 'center') return (containerSize - renderedSize) * 0.5;
    if (raw === 'right' || raw === 'bottom') return containerSize - renderedSize;
    if (raw.endsWith('%')) {
      const pct = parseFloat(raw);
      if (!Number.isNaN(pct)) {
        return (containerSize - renderedSize) * (pct / 100);
      }
    }
    if (raw.endsWith('px')) {
      const px = parseFloat(raw);
      if (!Number.isNaN(px)) {
        return px * (scale || 1);
      }
    }
    return (containerSize - renderedSize) * 0.5;
  }

  function computeFittedImageRect(
    sw,
    sh,
    dx,
    dy,
    dw,
    dh,
    fitMode,
    objectPosition = '50% 50%',
    scaleX = 1,
    scaleY = 1
  ) {
    if (!sw || !sh || dw <= 0 || dh <= 0) return null;

    const srcAspect = sw / sh;
    const dstAspect = dw / dh;
    const fit = (fitMode || 'contain').trim().toLowerCase();

    let drawW = dw;
    let drawH = dh;
    if (fit === 'fill') {
      drawW = dw;
      drawH = dh;
    } else if (fit === 'cover') {
      if (srcAspect > dstAspect) {
        drawH = dh;
        drawW = dh * srcAspect;
      } else {
        drawW = dw;
        drawH = dw / srcAspect;
      }
    } else if (fit === 'none') {
      drawW = sw * scaleX;
      drawH = sh * scaleY;
    } else if (fit === 'scale-down') {
      const noneW = sw * scaleX;
      const noneH = sh * scaleY;
      const containW = srcAspect > dstAspect ? dw : dh * srcAspect;
      const containH = srcAspect > dstAspect ? dw / srcAspect : dh;
      if (noneW <= containW && noneH <= containH) {
        drawW = noneW;
        drawH = noneH;
      } else {
        drawW = containW;
        drawH = containH;
      }
    } else {
      // 'contain'
      if (srcAspect > dstAspect) {
        drawW = dw;
        drawH = dw / srcAspect;
      } else {
        drawH = dh;
        drawW = dh * srcAspect;
      }
    }

    const posTokens = (objectPosition || '50% 50%').trim().split(/\s+/);
    const posXToken = posTokens[0] || '50%';
    const posYToken = posTokens[1] || '50%';
    const ox = dx + parseObjectPositionAxis(posXToken, dw, drawW, scaleX);
    const oy = dy + parseObjectPositionAxis(posYToken, dh, drawH, scaleY);
    return { ox, oy, drawW, drawH };
  }

  function drawImageFitted(
    ctx,
    drawable,
    dx,
    dy,
    dw,
    dh,
    fitMode,
    objectPosition = '50% 50%',
    scaleX = 1,
    scaleY = 1
  ) {
    const sw = drawable.naturalWidth || drawable.width || 0;
    const sh = drawable.naturalHeight || drawable.height || 0;
    const rect = computeFittedImageRect(
      sw,
      sh,
      dx,
      dy,
      dw,
      dh,
      fitMode,
      objectPosition,
      scaleX,
      scaleY
    );
    if (!rect) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(dx, dy, dw, dh);
    ctx.clip();
    ctx.drawImage(drawable, 0, 0, sw, sh, rect.ox, rect.oy, rect.drawW, rect.drawH);
    ctx.restore();
  }

  function parseCssFilterFunctions(filterStr) {
    const raw = String(filterStr || '').trim();
    if (!raw || raw.toLowerCase() === 'none') return [];
    const out = [];
    let i = 0;
    const len = raw.length;
    while (i < len) {
      while (i < len && /\s/.test(raw[i])) i++;
      if (i >= len) break;
      const start = i;
      while (i < len && /[a-zA-Z0-9_-]/.test(raw[i])) i++;
      const name = raw.slice(start, i).toLowerCase();
      if (!name || i >= len || raw[i] !== '(') {
        while (i < len && !/\s/.test(raw[i])) i++;
        continue;
      }
      const argStart = i + 1;
      let depth = 1;
      let quote = '';
      i++;
      while (i < len && depth > 0) {
        const ch = raw[i];
        if (quote) {
          if (ch === quote && raw[i - 1] !== '\\') quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '(') {
          depth++;
        } else if (ch === ')') {
          depth--;
          if (depth === 0) break;
        }
        i++;
      }
      const args = raw.slice(argStart, i).trim();
      if (i < len && raw[i] === ')') i++;
      out.push({ name, args, raw: raw.slice(start, i) });
    }
    return out;
  }

  function splitFilterArgTokens(str) {
    const tokens = [];
    let cur = '';
    let depth = 0;
    let quote = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        cur += ch;
        if (ch === quote && str[i - 1] !== '\\') quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
      } else if (ch === '(') {
        depth++;
        cur += ch;
      } else if (ch === ')') {
        if (depth > 0) depth--;
        cur += ch;
      } else if (/\s/.test(ch) && depth === 0) {
        if (cur) {
          tokens.push(cur);
          cur = '';
        }
      } else {
        cur += ch;
      }
    }
    if (cur) tokens.push(cur);
    return tokens;
  }

  function scalePxToken(tok, factor) {
    const m = String(tok || '').match(/^(-?(?:\d+\.?\d*|\.\d+))px$/i);
    if (!m) return null;
    const val = parseFloat(m[1]) * factor;
    const rounded = Math.round(val * 100) / 100;
    return `${rounded}px`;
  }

  function scaleCssFilterForCanvas(filterStr, scaleX = 1, scaleY = 1) {
    const fns = parseCssFilterFunctions(filterStr);
    if (!fns.length) return '';
    const scaleAvg = (scaleX + scaleY) / 2;
    return fns
      .map((fn) => {
        if (fn.name === 'blur') {
          const scaled = scalePxToken(fn.args, scaleAvg);
          return scaled ? `blur(${scaled})` : fn.raw;
        }
        if (fn.name === 'drop-shadow') {
          const tokens = splitFilterArgTokens(fn.args);
          let pxIdx = 0;
          const scaledTokens = tokens.map((tok) => {
            const isZero = tok === '0';
            const scaled = isZero
              ? '0px'
              : scalePxToken(tok, pxIdx === 0 ? scaleX : pxIdx === 1 ? scaleY : scaleAvg);
            if (scaled !== null) {
              pxIdx++;
              return scaled;
            }
            return tok;
          });
          return `drop-shadow(${scaledTokens.join(' ')})`;
        }
        return fn.raw;
      })
      .join(' ');
  }

  function splitFilterAroundThreshold(filterStr) {
    const fns = parseCssFilterFunctions(filterStr);
    let thresholdIdx = -1;
    let thresholdVal = null;
    for (let i = 0; i < fns.length; i++) {
      if (fns[i].name === 'url') {
        const m = fns[i].args.match(/svg-threshold-(\d+)/i);
        if (m) {
          thresholdIdx = i;
          thresholdVal = Math.max(0, Math.min(256, parseInt(m[1], 10)));
          break;
        }
      }
    }
    if (thresholdIdx === -1) {
      return {
        hasThresholdUrl: false,
        thresholdVal: null,
        beforeFilter: fns.map((f) => f.raw).join(' '),
        afterFilter: '',
      };
    }
    return {
      hasThresholdUrl: true,
      thresholdVal,
      beforeFilter: fns.slice(0, thresholdIdx).map((f) => f.raw).join(' '),
      afterFilter: fns.slice(thresholdIdx + 1).map((f) => f.raw).join(' '),
    };
  }

  function parseFilterNumericArg(arg, defaultVal = 1) {
    const s = String(arg || '').trim().toLowerCase();
    if (!s) return defaultVal;
    if (s.endsWith('%')) {
      const n = parseFloat(s);
      return Number.isFinite(n) ? n / 100 : defaultVal;
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : defaultVal;
  }

  function parseFilterAngleDeg(arg) {
    const s = String(arg || '').trim().toLowerCase();
    if (!s) return 0;
    const n = parseFloat(s);
    if (!Number.isFinite(n)) return 0;
    if (s.endsWith('rad')) return (n * 180) / Math.PI;
    if (s.endsWith('turn')) return n * 360;
    if (s.endsWith('grad')) return n * 0.9;
    return n;
  }

  function isFullInvertFilterOnly(filterStr) {
    const fns = parseCssFilterFunctions(filterStr);
    if (fns.length !== 1 || fns[0].name !== 'invert') return false;
    const amt = parseFilterNumericArg(fns[0].args, 1);
    return Math.abs(amt - 1) < 0.001;
  }

  function hasSpatialFilter(filterStr) {
    return parseCssFilterFunctions(filterStr).some(
      (fn) => fn.name === 'blur' || fn.name === 'drop-shadow'
    );
  }

  function applyPixelFiltersToImageData(imgData, filterStr) {
    const fns = parseCssFilterFunctions(filterStr);
    if (!fns.length || !imgData || !imgData.data) return;
    const data = imgData.data;
    const clamp255 = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

    for (const fn of fns) {
      if (fn.name === 'brightness') {
        const b = Math.max(0, parseFilterNumericArg(fn.args, 1));
        for (let i = 0; i < data.length; i += 4) {
          data[i] = clamp255(data[i] * b);
          data[i + 1] = clamp255(data[i + 1] * b);
          data[i + 2] = clamp255(data[i + 2] * b);
        }
      } else if (fn.name === 'contrast') {
        const c = Math.max(0, parseFilterNumericArg(fn.args, 1));
        const offset = 127.5 * (1 - c);
        for (let i = 0; i < data.length; i += 4) {
          data[i] = clamp255(data[i] * c + offset);
          data[i + 1] = clamp255(data[i + 1] * c + offset);
          data[i + 2] = clamp255(data[i + 2] * c + offset);
        }
      } else if (fn.name === 'invert') {
        const a = Math.max(0, Math.min(1, parseFilterNumericArg(fn.args, 1)));
        const k = 1 - 2 * a;
        const off = 255 * a;
        for (let i = 0; i < data.length; i += 4) {
          data[i] = clamp255(data[i] * k + off);
          data[i + 1] = clamp255(data[i + 1] * k + off);
          data[i + 2] = clamp255(data[i + 2] * k + off);
        }
      } else if (fn.name === 'grayscale') {
        const a = Math.max(0, Math.min(1, parseFilterNumericArg(fn.args, 1)));
        const inv = 1 - a;
        const m00 = 0.2126 + 0.7874 * inv;
        const m01 = 0.7152 - 0.7152 * inv;
        const m02 = 0.0722 - 0.0722 * inv;
        const m10 = 0.2126 - 0.2126 * inv;
        const m11 = 0.7152 + 0.2848 * inv;
        const m12 = 0.0722 - 0.0722 * inv;
        const m20 = 0.2126 - 0.2126 * inv;
        const m21 = 0.7152 - 0.7152 * inv;
        const m22 = 0.0722 + 0.9278 * inv;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          data[i] = clamp255(r * m00 + g * m01 + b * m02);
          data[i + 1] = clamp255(r * m10 + g * m11 + b * m12);
          data[i + 2] = clamp255(r * m20 + g * m21 + b * m22);
        }
      } else if (fn.name === 'sepia') {
        const a = Math.max(0, Math.min(1, parseFilterNumericArg(fn.args, 1)));
        const inv = 1 - a;
        const m00 = 0.393 + 0.607 * inv;
        const m01 = 0.769 - 0.769 * inv;
        const m02 = 0.189 - 0.189 * inv;
        const m10 = 0.349 - 0.349 * inv;
        const m11 = 0.686 + 0.314 * inv;
        const m12 = 0.168 - 0.168 * inv;
        const m20 = 0.272 - 0.272 * inv;
        const m21 = 0.534 - 0.534 * inv;
        const m22 = 0.131 + 0.869 * inv;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          data[i] = clamp255(r * m00 + g * m01 + b * m02);
          data[i + 1] = clamp255(r * m10 + g * m11 + b * m12);
          data[i + 2] = clamp255(r * m20 + g * m21 + b * m22);
        }
      } else if (fn.name === 'saturate') {
        const s = Math.max(0, parseFilterNumericArg(fn.args, 1));
        const m00 = 0.213 + 0.787 * s;
        const m01 = 0.715 - 0.715 * s;
        const m02 = 0.072 - 0.072 * s;
        const m10 = 0.213 - 0.213 * s;
        const m11 = 0.715 + 0.285 * s;
        const m12 = 0.072 - 0.072 * s;
        const m20 = 0.213 - 0.213 * s;
        const m21 = 0.715 - 0.715 * s;
        const m22 = 0.072 + 0.928 * s;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          data[i] = clamp255(r * m00 + g * m01 + b * m02);
          data[i + 1] = clamp255(r * m10 + g * m11 + b * m12);
          data[i + 2] = clamp255(r * m20 + g * m21 + b * m22);
        }
      } else if (fn.name === 'hue-rotate') {
        const rad = (parseFilterAngleDeg(fn.args) * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const m00 = 0.213 + cos * 0.787 - sin * 0.213;
        const m01 = 0.715 - cos * 0.715 - sin * 0.715;
        const m02 = 0.072 - cos * 0.072 + sin * 0.928;
        const m10 = 0.213 - cos * 0.213 + sin * 0.143;
        const m11 = 0.715 + cos * 0.285 + sin * 0.14;
        const m12 = 0.072 - cos * 0.072 - sin * 0.283;
        const m20 = 0.213 - cos * 0.213 - sin * 0.787;
        const m21 = 0.715 - cos * 0.715 + sin * 0.715;
        const m22 = 0.072 + cos * 0.928 + sin * 0.072;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          data[i] = clamp255(r * m00 + g * m01 + b * m02);
          data[i + 1] = clamp255(r * m10 + g * m11 + b * m12);
          data[i + 2] = clamp255(r * m20 + g * m21 + b * m22);
        }
      } else if (fn.name === 'opacity') {
        const a = Math.max(0, Math.min(1, parseFilterNumericArg(fn.args, 1)));
        for (let i = 3; i < data.length; i += 4) {
          data[i] = clamp255(data[i] * a);
        }
      }
    }
  }

  function collectFilterChain(el, probeEl = null) {
    const readNodeFilter = (node, pNode) => {
      for (const n of [node, pNode]) {
        if (!n || n.nodeType !== 1) continue;
        const f = (getComputedStyle(n).filter || '').trim();
        if (f && f !== 'none') return f;
      }
      return '';
    };
    const parts = [];
    let cur = el;
    let pCur = probeEl;
    while (cur && cur.nodeType === 1) {
      const f = readNodeFilter(cur, pCur);
      if (f) parts.push(f);
      if (cur.classList && cur.classList.contains('book')) break;
      cur = cur.parentElement;
      pCur = pCur && pCur.parentElement ? pCur.parentElement : null;
    }
    return parts.join(' ');
  }

  function resolveThresholdValue(el, probeEl) {
    const readNodeThreshold = (node) => {
      if (!node || node.nodeType !== 1) return null;
      const cs = getComputedStyle(node);
      const f = (cs.filter || '').trim();
      const m = f.match(/svg-threshold-(\d+)/i);
      if (m) return Math.max(0, Math.min(256, parseInt(m[1], 10)));
      if (f && f !== 'none') return null;
      const rawVar = (cs.getPropertyValue('--threshold') || '').trim();
      if (/^-?\d+$/.test(rawVar)) {
        return Math.max(0, Math.min(256, parseInt(rawVar, 10)));
      }
      return null;
    };
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const val = readNodeThreshold(cur);
      if (val !== null) return val;
      if (cur.classList && cur.classList.contains('book')) break;
      cur = cur.parentElement;
    }
    if (probeEl) {
      let pCur = probeEl;
      while (pCur && pCur.nodeType === 1) {
        const val = readNodeThreshold(pCur);
        if (val !== null) return val;
        if (pCur.classList && pCur.classList.contains('book')) break;
        pCur = pCur.parentElement;
      }
    }
    return null;
  }

  async function renderThresholdBitmap1200({
    drawable,
    contentXPt,
    contentYPtTop,
    contentWPt,
    contentHPt,
    fit,
    objectPos,
    cssToPtX,
    cssToPtY,
    thresholdVal,
    isSpreadLeft,
    isSpreadRight,
    opacity,
    preFilter = '',
    invertOutput = false,
  }) {
    const sw = drawable.naturalWidth || drawable.width || 0;
    const sh = drawable.naturalHeight || drawable.height || 0;
    if (!sw || !sh) return null;

    const containerX = contentXPt;
    const containerY = contentYPtTop;
    const containerW = contentWPt;
    const containerH = contentHPt;

    const halfX1 = isSpreadRight ? contentXPt + contentWPt / 2 : contentXPt;
    const halfX2 = isSpreadLeft ? contentXPt + contentWPt / 2 : contentXPt + contentWPt;
    const clipX1 = Math.max(0, halfX1);
    const clipY1 = Math.max(0, contentYPtTop);
    const clipX2 = Math.min(PDF_PAGE_W_PT, halfX2);
    const clipY2 = Math.min(PDF_PAGE_H_PT, contentYPtTop + contentHPt);

    const fitted = computeFittedImageRect(
      sw,
      sh,
      containerX,
      containerY,
      containerW,
      containerH,
      fit,
      objectPos,
      cssToPtX,
      cssToPtY
    );
    if (!fitted) return null;

    const visX1 = Math.max(clipX1, fitted.ox);
    const visY1 = Math.max(clipY1, fitted.oy);
    const visX2 = Math.min(clipX2, fitted.ox + fitted.drawW);
    const visY2 = Math.min(clipY2, fitted.oy + fitted.drawH);
    const visW = visX2 - visX1;
    const visH = visY2 - visY1;
    if (visW <= 0.01 || visH <= 0.01) return null;

    const bmpW = Math.max(1, Math.round(visW * PDF_BITMAP_PX_PER_PT));
    const bmpH = Math.max(1, Math.round(visH * PDF_BITMAP_PX_PER_PT));
    const rowBytes = (bmpW + 7) >> 3;
    const packed = new Uint8Array(rowBytes * bmpH);
    let maskPacked = null;

    const scaleToBmpX = bmpW / visW;
    const scaleToBmpY = bmpH / visH;
    const drawX = (fitted.ox - visX1) * scaleToBmpX;
    const drawY = (fitted.oy - visY1) * scaleToBmpY;
    const drawW = fitted.drawW * scaleToBmpX;
    const drawH = fitted.drawH * scaleToBmpY;

    const stripCanvas = document.createElement('canvas');
    stripCanvas.width = bmpW;
    stripCanvas.height = Math.min(bmpH, PDF_BITMAP_STRIP_H);
    const stripCtx = stripCanvas.getContext('2d', { willReadFrequently: true });
    stripCtx.imageSmoothingEnabled = true;
    stripCtx.imageSmoothingQuality = 'high';
    const useNativePreFilter = Boolean(preFilter && typeof stripCtx.filter === 'string');

    const cutoff255 = (thresholdVal * 255) / 256;
    const alwaysWhite = thresholdVal <= 0;
    const alwaysBlack = thresholdVal >= 256;

    let stripIdx = 0;
    for (let y0 = 0; y0 < bmpH; y0 += PDF_BITMAP_STRIP_H) {
      const stripH = Math.min(PDF_BITMAP_STRIP_H, bmpH - y0);
      stripCtx.clearRect(0, 0, bmpW, stripH);
      if (useNativePreFilter) {
        stripCtx.save();
        stripCtx.filter = preFilter;
        stripCtx.drawImage(drawable, 0, 0, sw, sh, drawX, drawY - y0, drawW, drawH);
        stripCtx.restore();
      } else {
        stripCtx.drawImage(drawable, 0, 0, sw, sh, drawX, drawY - y0, drawW, drawH);
      }

      let imgData;
      try {
        imgData = stripCtx.getImageData(0, 0, bmpW, stripH);
      } catch (_) {
        // Cross-origin tainted image; fall back to standard canvas rendering
        return null;
      }
      if (preFilter && !useNativePreFilter) {
        applyPixelFiltersToImageData(imgData, preFilter);
      }
      const data = imgData.data;

      for (let y = 0; y < stripH; y++) {
        const dstRowStart = (y0 + y) * rowBytes;
        let pxOff = y * bmpW * 4;
        for (let byteIdx = 0; byteIdx < rowBytes; byteIdx++) {
          let byteVal = 0;
          let maskByteVal = 0;
          const xBase = byteIdx << 3;
          const bitsInByte = Math.min(8, bmpW - xBase);
          for (let b = 0; b < bitsInByte; b++) {
            const bit = 0x80 >> b;
            const a = data[pxOff + 3];
            if (a < 128) {
              if (!maskPacked) {
                maskPacked = new Uint8Array(rowBytes * bmpH);
                maskPacked.fill(0xff, 0, dstRowStart + byteIdx);
              }
              byteVal |= bit;
            } else {
              maskByteVal |= bit;
              let isWhite = false;
              if (alwaysWhite) {
                isWhite = true;
              } else if (!alwaysBlack) {
                const lum =
                  0.2126 * data[pxOff] + 0.7152 * data[pxOff + 1] + 0.0722 * data[pxOff + 2];
                isWhite = lum >= cutoff255;
              }
              if (invertOutput) isWhite = !isWhite;
              if (isWhite) {
                byteVal |= bit;
              }
            }
            pxOff += 4;
          }
          packed[dstRowStart + byteIdx] = byteVal;
          if (maskPacked) {
            maskPacked[dstRowStart + byteIdx] = maskByteVal;
          }
        }
      }

      stripIdx++;
      if (stripIdx % 4 === 0 && y0 + stripH < bmpH) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    // Release strip canvas backing store immediately
    stripCanvas.width = 0;
    stripCanvas.height = 0;

    // Apply PNG Optimum row predictor (Predictor 15) before FlateDecode when CompressionStream is available
    const pngPredicted = applyPngPredictor1Bit(packed, rowBytes, bmpH);
    let deflated = await deflateBytes(pngPredicted);
    let pngPredictor = deflated.compressed;
    if (!deflated.compressed) {
      deflated = { bytes: packed, compressed: false };
    }

    let maskDeflated = null;
    let maskPngPredictor = false;
    if (maskPacked) {
      const maskPredicted = applyPngPredictor1Bit(maskPacked, rowBytes, bmpH);
      maskDeflated = await deflateBytes(maskPredicted);
      maskPngPredictor = maskDeflated.compressed;
      if (!maskDeflated.compressed) {
        maskDeflated = { bytes: maskPacked, compressed: false };
      }
    }

    return {
      kind: 'bitmap1',
      width: bmpW,
      height: bmpH,
      data: deflated.bytes,
      compressed: deflated.compressed,
      pngPredictor,
      maskData: maskDeflated ? maskDeflated.bytes : null,
      maskCompressed: maskDeflated ? maskDeflated.compressed : false,
      maskPngPredictor,
      pdfX: visX1,
      pdfY: PDF_PAGE_H_PT - visY2,
      pdfW: visW,
      pdfH: visH,
      opacity: Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1,
    };
  }

  async function extractOverlayCanvasLayer(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    const w = canvas.width;
    const h = canvas.height;

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      let off = y * w * 4 + 3;
      for (let x = 0; x < w; x++) {
        if (data[off] > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        off += 4;
      }
    }
    if (maxX < minX || maxY < minY) return null;

    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    const rgb = new Uint8Array(cropW * cropH * 3);
    const alpha = new Uint8Array(cropW * cropH);
    let rPos = 0;
    let aPos = 0;
    for (let y = minY; y <= maxY; y++) {
      let off = (y * w + minX) * 4;
      for (let x = 0; x < cropW; x++) {
        rgb[rPos++] = data[off];
        rgb[rPos++] = data[off + 1];
        rgb[rPos++] = data[off + 2];
        alpha[aPos++] = data[off + 3];
        off += 4;
      }
    }

    const rgbDeflated = await deflateBytes(rgb);
    const alphaDeflated = await deflateBytes(alpha);

    const ptPerPxX = PDF_PAGE_W_PT / PDF_CANVAS_W;
    const ptPerPxY = PDF_PAGE_H_PT / PDF_CANVAS_H;

    return {
      kind: 'rgba',
      width: cropW,
      height: cropH,
      data: rgbDeflated.bytes,
      compressed: rgbDeflated.compressed,
      maskData: alphaDeflated.bytes,
      maskCompressed: alphaDeflated.compressed,
      pdfX: minX * ptPerPxX,
      pdfY: PDF_PAGE_H_PT - (maxY + 1) * ptPerPxY,
      pdfW: cropW * ptPerPxX,
      pdfH: cropH * ptPerPxY,
      opacity: 1,
    };
  }

  function breakLongWord(ctx, word, maxWidth) {
    if (!word || maxWidth <= 0 || ctx.measureText(word).width <= maxWidth) return [word];
    const parts = [];
    let chunk = '';
    for (const ch of Array.from(word)) {
      if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
        parts.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    if (chunk) parts.push(chunk);
    return parts;
  }

  function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, align) {
    const paragraphs = (text || '').split(/\r?\n/);
    let curY = y;
    ctx.textBaseline = 'top';
    ctx.textAlign = align === 'center' || align === 'right' ? align : 'left';
    const drawX = align === 'center' ? x + maxWidth / 2 : align === 'right' ? x + maxWidth : x;

    for (const para of paragraphs) {
      if (!para) {
        curY += lineHeight;
        continue;
      }
      const rawTokens = para.split(/(\s+)/);
      const tokens = [];
      for (const tok of rawTokens) {
        if (tok && !/^\s+$/.test(tok) && maxWidth > 0 && ctx.measureText(tok).width > maxWidth) {
          tokens.push(...breakLongWord(ctx, tok, maxWidth));
        } else {
          tokens.push(tok);
        }
      }
      let line = '';
      for (const word of tokens) {
        const testLine = line + word;
        if (line && ctx.measureText(testLine).width > maxWidth) {
          ctx.fillText(line.trimEnd(), drawX, curY);
          line = word.trimStart();
          curY += lineHeight;
        } else {
          line = testLine;
        }
      }
      if (line) {
        ctx.fillText(line.trimEnd(), drawX, curY);
        curY += lineHeight;
      }
    }
  }

  function hasCustomBackground(bg) {
    return Boolean(
      bg &&
        bg !== 'rgba(0, 0, 0, 0)' &&
        bg !== 'transparent' &&
        bg !== 'rgba(128, 128, 128, 0.2)'
    );
  }

  function createLightModeProbe(pageEl) {
    const host = document.createElement('div');
    host.style.cssText =
      'position:fixed;left:-99999px;top:0;visibility:hidden;pointer-events:none;color-scheme:light;color:black;';

    const bookEl = pageEl.closest('.book');
    const sigEl = pageEl.closest('.signature');
    const spreadEl = pageEl.closest('.spread');

    let parent = host;
    if (bookEl) {
      const probeBook = document.createElement('div');
      probeBook.className = bookEl.className;
      parent.appendChild(probeBook);
      parent = probeBook;
    }
    if (sigEl) {
      const probeSig = document.createElement('div');
      probeSig.className = sigEl.className;
      parent.appendChild(probeSig);
      parent = probeSig;
    }
    if (spreadEl) {
      const probeSpread = document.createElement('div');
      probeSpread.className = spreadEl.className;
      parent.appendChild(probeSpread);
      parent = probeSpread;
    }

    const probeChildren = new Map();
    if (spreadEl) {
      for (const child of Array.from(spreadEl.children)) {
        if (child.classList.contains('page')) continue;
        const probeChild = document.createElement(child.tagName.toLowerCase());
        probeChild.className = child.className;
        parent.appendChild(probeChild);
        probeChildren.set(child, probeChild);
      }
    }

    // Preserve exact element sibling position (and even/odd parity) so :nth-child rules (e.g. mirrored margins) match
    let prevSiblingCount = 0;
    let prevSib = pageEl.previousElementSibling;
    while (prevSib) {
      prevSiblingCount++;
      prevSib = prevSib.previousElementSibling;
    }
    const existingProbeSiblings = parent.children.length;
    const spacersNeeded =
      prevSiblingCount >= existingProbeSiblings
        ? prevSiblingCount - existingProbeSiblings
        : prevSiblingCount % 2 !== existingProbeSiblings % 2
          ? 1
          : 0;
    for (let s = 0; s < spacersNeeded; s++) {
      const spacer = document.createElement('div');
      spacer.className = 'page';
      spacer.setAttribute('aria-hidden', 'true');
      parent.appendChild(spacer);
    }

    const probePage = document.createElement('div');
    probePage.className = pageEl.className;
    parent.appendChild(probePage);

    for (const child of Array.from(pageEl.children)) {
      if (child.classList && child.classList.contains('blank-page-ui')) continue;
      const probeChild = document.createElement(child.tagName.toLowerCase());
      probeChild.className = child.className;
      probePage.appendChild(probeChild);
      probeChildren.set(child, probeChild);
    }

    document.body.appendChild(host);
    return {
      probePage,
      probeChildren,
      cleanup: () => host.remove(),
    };
  }

  async function renderPageToLayers(pageEl, storage, pageNum, skipExternalImages = false) {
    const layers = [];
    let canvas = null;
    let ctx = null;
    let canvasDirty = false;
    let canvasIsBase = true;
    let hasBaseWhitePainted = false;

    const ensureCanvas = () => {
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = PDF_CANVAS_W;
        canvas.height = PDF_CANVAS_H;
        ctx = canvas.getContext('2d');
        if (canvasIsBase) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
        }
      }
      return ctx;
    };

    const flushCanvas = async () => {
      if (!canvas || !canvasDirty) {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
          canvas = null;
          ctx = null;
        }
        canvasIsBase = false;
        canvasDirty = false;
        return;
      }
      if (canvasIsBase) {
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        layers.push({
          kind: 'jpeg',
          width: PDF_CANVAS_W,
          height: PDF_CANVAS_H,
          data: dataUrlToUint8Array(dataUrl),
          pdfX: 0,
          pdfY: 0,
          pdfW: PDF_PAGE_W_PT,
          pdfH: PDF_PAGE_H_PT,
          opacity: 1,
        });
        hasBaseWhitePainted = true;
      } else {
        const overlayLayer = await extractOverlayCanvasLayer(canvas);
        if (overlayLayer) {
          layers.push(overlayLayer);
        }
      }
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
      ctx = null;
      canvasIsBase = false;
      canvasDirty = false;
    };

    const pageRect = pageEl.getBoundingClientRect();
    const scaleX = pageRect.width > 0 ? PDF_CANVAS_W / pageRect.width : 1;
    const scaleY = pageRect.height > 0 ? PDF_CANVAS_H / pageRect.height : 1;
    const scaleAvg = (scaleX + scaleY) / 2;
    const cssToPtX = pageRect.width > 0 ? PDF_PAGE_W_PT / pageRect.width : 1;
    const cssToPtY = pageRect.height > 0 ? PDF_PAGE_H_PT / pageRect.height : 1;

    const probe = createLightModeProbe(pageEl);

    const pageAncestorFilter = collectFilterChain(pageEl, probe.probePage);

    const drawToFilteredScratch = (targetCtx, clipX, clipY, clipW, clipH, filterStr, drawFn) => {
      const rx1 = Math.max(0, Math.floor(clipX));
      const ry1 = Math.max(0, Math.floor(clipY));
      const rx2 = Math.min(PDF_CANVAS_W, Math.ceil(clipX + clipW));
      const ry2 = Math.min(PDF_CANVAS_H, Math.ceil(clipY + clipH));
      const rw = rx2 - rx1;
      const rh = ry2 - ry1;
      if (rw <= 0 || rh <= 0) return;

      const tmp = document.createElement('canvas');
      tmp.width = rw;
      tmp.height = rh;
      const tCtx = tmp.getContext('2d', { willReadFrequently: true });
      tCtx.save();
      tCtx.translate(-rx1, -ry1);
      drawFn(tCtx);
      tCtx.restore();

      if (typeof targetCtx.filter === 'string') {
        targetCtx.save();
        targetCtx.filter = filterStr;
        targetCtx.drawImage(tmp, rx1, ry1);
        targetCtx.restore();
      } else {
        try {
          const imgData = tCtx.getImageData(0, 0, rw, rh);
          applyPixelFiltersToImageData(imgData, filterStr);
          tCtx.putImageData(imgData, 0, 0);
        } catch (_) {}
        targetCtx.drawImage(tmp, rx1, ry1);
      }
      tmp.width = 0;
      tmp.height = 0;
    };

    const renderChild = async (child, probeChild, clipToPage = false) => {
      const r = child.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;

      const cs = getComputedStyle(child);
      const lightStyle = probeChild ? getComputedStyle(probeChild) : cs;

      const padL = parseFloat(cs.paddingLeft) || 0;
      const padR = parseFloat(cs.paddingRight) || 0;
      const padT = parseFloat(cs.paddingTop) || 0;
      const padB = parseFloat(cs.paddingBottom) || 0;

      const boxX = (r.left - pageRect.left) * scaleX;
      const boxY = (r.top - pageRect.top) * scaleY;
      const boxW = r.width * scaleX;
      const boxH = r.height * scaleY;

      const contentX = (r.left - pageRect.left + padL) * scaleX;
      const contentY = (r.top - pageRect.top + padT) * scaleY;
      const contentW = Math.max(1, (r.width - padL - padR) * scaleX);
      const contentH = Math.max(1, (r.height - padT - padB) * scaleY);

      const opacityRaw = parseFloat(cs.opacity);
      const opacity = Number.isNaN(opacityRaw) ? 1 : Math.max(0, Math.min(1, opacityRaw));
      const fullFilterRaw = collectFilterChain(child, probeChild);
      const scaledFullFilter = scaleCssFilterForCanvas(fullFilterRaw, scaleX, scaleY);

      if (
        lightStyle.backgroundColor &&
        lightStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
        lightStyle.backgroundColor !== 'transparent'
      ) {
        const targetCtx = ensureCanvas();
        targetCtx.save();
        if (clipToPage) {
          targetCtx.beginPath();
          targetCtx.rect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
          targetCtx.clip();
        }
        targetCtx.globalAlpha = opacity;
        if (scaledFullFilter && typeof targetCtx.filter === 'string') {
          targetCtx.filter = scaledFullFilter;
          targetCtx.fillStyle = lightStyle.backgroundColor;
          targetCtx.fillRect(boxX, boxY, boxW, boxH);
        } else if (scaledFullFilter) {
          drawToFilteredScratch(targetCtx, boxX, boxY, boxW, boxH, scaledFullFilter, (tCtx) => {
            tCtx.fillStyle = lightStyle.backgroundColor;
            tCtx.fillRect(boxX, boxY, boxW, boxH);
          });
        } else {
          targetCtx.fillStyle = lightStyle.backgroundColor;
          targetCtx.fillRect(boxX, boxY, boxW, boxH);
        }
        targetCtx.restore();
        canvasDirty = true;
      }

      if (child.tagName === 'IMG') {
        const isExternalImg = Boolean(
          child.dataset && (child.dataset.extFull || child.dataset.extThumb || child.dataset.extSource)
        );
        const drawable =
          skipExternalImages && isExternalImg ? null : await loadDrawableImage(child, storage);
        if (!drawable) return;

        const isSpreadLeft = child.classList.contains('spread-left');
        const isSpreadRight = child.classList.contains('spread-right');
        const fit = cs.objectFit || 'cover';
        const objectPos = cs.objectPosition || '50% 50%';
        const filterSplit = splitFilterAroundThreshold(fullFilterRaw);
        const thresholdVal = filterSplit.hasThresholdUrl
          ? filterSplit.thresholdVal
          : !fullFilterRaw
            ? resolveThresholdValue(child, probeChild)
            : null;
        const canUse1200Threshold =
          thresholdVal !== null &&
          Number.isFinite(thresholdVal) &&
          !hasSpatialFilter(filterSplit.beforeFilter) &&
          (!filterSplit.afterFilter || isFullInvertFilterOnly(filterSplit.afterFilter));

        if (canUse1200Threshold) {
          const contentXPt = (r.left - pageRect.left + padL) * cssToPtX;
          const contentYPtTop = (r.top - pageRect.top + padT) * cssToPtY;
          const contentWPt = Math.max(0.1, (r.width - padL - padR) * cssToPtX);
          const contentHPt = Math.max(0.1, (r.height - padT - padB) * cssToPtY);

          const bitmapLayer = await renderThresholdBitmap1200({
            drawable,
            contentXPt,
            contentYPtTop,
            contentWPt,
            contentHPt,
            fit,
            objectPos,
            cssToPtX,
            cssToPtY,
            thresholdVal,
            isSpreadLeft,
            isSpreadRight,
            opacity,
            preFilter: filterSplit.beforeFilter,
            invertOutput: isFullInvertFilterOnly(filterSplit.afterFilter),
          });
          if (bitmapLayer) {
            await flushCanvas();
            layers.push(bitmapLayer);
            return;
          }
        }

        const targetCtx = ensureCanvas();
        targetCtx.save();
        if (clipToPage) {
          targetCtx.beginPath();
          targetCtx.rect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
          targetCtx.clip();
        }
        targetCtx.globalAlpha = opacity;
        const drawImgContent = (drawCtx) => {
          if (isSpreadLeft || isSpreadRight) {
            const halfW = contentW / 2;
            const halfX = isSpreadRight ? contentX + halfW : contentX;
            drawCtx.save();
            drawCtx.beginPath();
            drawCtx.rect(halfX, contentY, halfW, contentH);
            drawCtx.clip();
            drawImageFitted(
              drawCtx,
              drawable,
              contentX,
              contentY,
              contentW,
              contentH,
              fit,
              objectPos,
              scaleX,
              scaleY
            );
            drawCtx.restore();
          } else {
            drawImageFitted(
              drawCtx,
              drawable,
              contentX,
              contentY,
              contentW,
              contentH,
              fit,
              objectPos,
              scaleX,
              scaleY
            );
          }
        };
        const filterHasDropShadow = parseCssFilterFunctions(scaledFullFilter).some(
          (fn) => fn.name === 'drop-shadow'
        );
        if (scaledFullFilter && (filterHasDropShadow || typeof targetCtx.filter !== 'string')) {
          const clipX = isSpreadRight ? contentX + contentW / 2 : contentX;
          const clipW = isSpreadLeft || isSpreadRight ? contentW / 2 : contentW;
          drawToFilteredScratch(
            targetCtx,
            clipX,
            contentY,
            clipW,
            contentH,
            scaledFullFilter,
            drawImgContent
          );
        } else {
          if (scaledFullFilter) {
            targetCtx.filter = scaledFullFilter;
          }
          drawImgContent(targetCtx);
        }
        targetCtx.restore();
        canvasDirty = true;
      } else {
        const text = child.innerText || child.textContent || '';
        if (text.trim()) {
          const targetCtx = ensureCanvas();
          targetCtx.save();
          if (clipToPage) {
            targetCtx.beginPath();
            targetCtx.rect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
            targetCtx.clip();
          }
          targetCtx.globalAlpha = opacity;
          const fontSize = (parseFloat(cs.fontSize) || 16) * scaleAvg;
          const lineHeightRaw = parseFloat(cs.lineHeight);
          const lineHeight = Number.isNaN(lineHeightRaw)
            ? fontSize * 1.25
            : lineHeightRaw * scaleAvg;
          const fontSpec = `${cs.fontStyle || 'normal'} ${cs.fontWeight || '400'} ${fontSize}px ${cs.fontFamily || 'sans-serif'}`;
          const fillSpec = lightStyle.color || '#000000';
          if (scaledFullFilter && typeof targetCtx.filter === 'string') {
            targetCtx.filter = scaledFullFilter;
            targetCtx.font = fontSpec;
            targetCtx.fillStyle = fillSpec;
            drawWrappedText(targetCtx, text, contentX, contentY, contentW, lineHeight, cs.textAlign);
          } else if (scaledFullFilter) {
            drawToFilteredScratch(
              targetCtx,
              contentX,
              contentY,
              contentW,
              contentH,
              scaledFullFilter,
              (tCtx) => {
                tCtx.font = fontSpec;
                tCtx.fillStyle = fillSpec;
                drawWrappedText(tCtx, text, contentX, contentY, contentW, lineHeight, cs.textAlign);
              }
            );
          } else {
            targetCtx.font = fontSpec;
            targetCtx.fillStyle = fillSpec;
            drawWrappedText(targetCtx, text, contentX, contentY, contentW, lineHeight, cs.textAlign);
          }
          targetCtx.restore();
          canvasDirty = true;
        }
      }
    };

    try {
      const spread = pageEl.closest('.spread');
      if (spread) {
        const spreadChildren = Array.from(spread.children).filter(
          (child) => !child.classList.contains('page')
        );
        for (const child of spreadChildren) {
          await renderChild(child, probe.probeChildren.get(child), true);
        }
      }

      const pageBg = getComputedStyle(probe.probePage).backgroundColor;
      const pageBgFilter = scaleCssFilterForCanvas(
        splitFilterAroundThreshold(pageAncestorFilter).beforeFilter +
          (splitFilterAroundThreshold(pageAncestorFilter).afterFilter
            ? ' ' + splitFilterAroundThreshold(pageAncestorFilter).afterFilter
            : ''),
        scaleX,
        scaleY
      );
      if (hasCustomBackground(pageBg) || pageBgFilter) {
        const targetCtx = ensureCanvas();
        const fillCol = hasCustomBackground(pageBg) ? pageBg : '#ffffff';
        targetCtx.save();
        if (pageBgFilter && typeof targetCtx.filter === 'string') {
          targetCtx.filter = pageBgFilter;
          targetCtx.fillStyle = fillCol;
          targetCtx.fillRect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
        } else if (pageBgFilter) {
          drawToFilteredScratch(
            targetCtx,
            0,
            0,
            PDF_CANVAS_W,
            PDF_CANVAS_H,
            pageBgFilter,
            (tCtx) => {
              tCtx.fillStyle = fillCol;
              tCtx.fillRect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
            }
          );
        } else {
          targetCtx.fillStyle = fillCol;
          targetCtx.fillRect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
        }
        targetCtx.restore();
        canvasDirty = true;
      }

      const pageChildren = Array.from(pageEl.children).filter(
        (c) => !(c.classList && c.classList.contains('blank-page-ui'))
      );
      const spreadBgChildren = pageChildren.filter(
        (c) =>
          c.tagName === 'IMG' &&
          (c.classList.contains('spread-left') || c.classList.contains('spread-right'))
      );
      const foregroundChildren = pageChildren.filter((c) => !spreadBgChildren.includes(c));
      for (const child of [...spreadBgChildren, ...foregroundChildren]) {
        await renderChild(child, probe.probeChildren.get(child), false);
      }

      if (pageNum) {
        const targetCtx = ensureCanvas();
        const afterCs = getComputedStyle(pageEl, '::after');
        const probeAfterCs = getComputedStyle(probe.probePage, '::after');
        const fontSize = (parseFloat(afterCs.fontSize) || 12) * scaleAvg;
        const bottomOffset = (parseFloat(afterCs.bottom) || 0) * scaleY;
        const leftPx = parseFloat(afterCs.left);
        const leftRatio =
          Number.isFinite(leftPx) && pageRect.width > 0
            ? Math.max(0, Math.min(1, leftPx / pageRect.width))
            : 0.5;
        const afterOwnFilter = (afterCs.filter || '').trim();
        const afterFilterRaw = [
          afterOwnFilter && afterOwnFilter !== 'none' ? afterOwnFilter : '',
          pageAncestorFilter,
        ]
          .filter(Boolean)
          .join(' ');
        const scaledAfterFilter = scaleCssFilterForCanvas(afterFilterRaw, scaleX, scaleY);
        targetCtx.save();
        if (scaledAfterFilter && typeof targetCtx.filter === 'string') {
          targetCtx.filter = scaledAfterFilter;
        }
        targetCtx.font = `${afterCs.fontStyle || 'normal'} ${afterCs.fontWeight || '400'} ${fontSize}px ${afterCs.fontFamily || 'sans-serif'}`;
        targetCtx.fillStyle = probeAfterCs.color || '#000000';
        targetCtx.textAlign = 'left';
        targetCtx.textBaseline = 'bottom';
        const textWidth = targetCtx.measureText(pageNum).width;
        const rawX = Number.isFinite(leftPx) ? leftPx * scaleX : PDF_CANVAS_W / 2;
        const drawX = rawX - textWidth * leftRatio;
        targetCtx.fillText(pageNum, drawX, PDF_CANVAS_H - bottomOffset);
        targetCtx.restore();
        canvasDirty = true;
      }

      await flushCanvas();
      return { layers, hasBaseWhitePainted };
    } catch (err) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (!skipExternalImages) {
        console.warn(
          'PDF page canvas tainted by cross-origin image; retrying without external images:',
          err
        );
        return renderPageToLayers(pageEl, storage, pageNum, true);
      }
      throw err;
    } finally {
      probe.cleanup();
    }
  }

  function fmtPdfNum(n) {
    if (!Number.isFinite(n)) return '0';
    const rounded = Math.round(n * 10000) / 10000;
    return String(rounded);
  }

  function buildPdfBytes(pageSpecs) {
    const encoder = new TextEncoder();
    const chunks = [];
    let offset = 0;

    const pushBytes = (arr) => {
      chunks.push(arr);
      offset += arr.length;
    };
    const pushStr = (str) => pushBytes(encoder.encode(str));

    pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

    let nextObjId = 3; // 1 = Catalog, 2 = Pages
    const allocObjId = () => nextObjId++;

    const pageEntries = pageSpecs.map((spec) => {
      const pageObjId = allocObjId();
      const contentObjId = allocObjId();
      const xObjects = [];
      const extGStates = [];

      for (let idx = 0; idx < spec.layers.length; idx++) {
        const layer = spec.layers[idx];
        const imgObjId = allocObjId();
        const maskObjId = layer.maskData ? allocObjId() : null;
        let gsName = null;
        let gsObjId = null;
        if (typeof layer.opacity === 'number' && layer.opacity < 0.999) {
          gsObjId = allocObjId();
          gsName = `GS${extGStates.length + 1}`;
          extGStates.push({ gsName, gsObjId, opacity: layer.opacity });
        }
        xObjects.push({
          name: `Im${idx + 1}`,
          imgObjId,
          maskObjId,
          gsName,
          layer,
        });
      }

      return {
        pageObjId,
        contentObjId,
        xObjects,
        extGStates,
        hasBaseWhitePainted: spec.hasBaseWhitePainted,
      };
    });

    const totalObjs = nextObjId - 1;
    const offsets = new Array(totalObjs + 1).fill(0);

    const startObj = (id) => {
      offsets[id] = offset;
      pushStr(`${id} 0 obj\n`);
    };
    const endObj = () => pushStr('endobj\n');

    startObj(1);
    pushStr('<< /Type /Catalog /Pages 2 0 R >>\n');
    endObj();

    const kidsRefs = pageEntries.map((p) => `${p.pageObjId} 0 R`);
    startObj(2);
    pushStr(`<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pageEntries.length} >>\n`);
    endObj();

    for (const entry of pageEntries) {
      const xObjDict = entry.xObjects.map((x) => `/${x.name} ${x.imgObjId} 0 R`).join(' ');
      const gsDict = entry.extGStates.map((g) => `/${g.gsName} ${g.gsObjId} 0 R`).join(' ');
      const resourcesParts = [];
      if (xObjDict) resourcesParts.push(`/XObject << ${xObjDict} >>`);
      if (gsDict) resourcesParts.push(`/ExtGState << ${gsDict} >>`);

      startObj(entry.pageObjId);
      pushStr(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_W_PT} ${PDF_PAGE_H_PT}] ` +
          `/Resources << ${resourcesParts.join(' ')} >> ` +
          `/Contents ${entry.contentObjId} 0 R >>\n`
      );
      endObj();

      for (const g of entry.extGStates) {
        const opStr = fmtPdfNum(g.opacity);
        startObj(g.gsObjId);
        pushStr(`<< /Type /ExtGState /ca ${opStr} /CA ${opStr} >>\n`);
        endObj();
      }

      const contentOps = [];
      if (!entry.hasBaseWhitePainted) {
        contentOps.push(`1 1 1 rg 0 0 ${PDF_PAGE_W_PT} ${PDF_PAGE_H_PT} re f`);
      }

      for (const x of entry.xObjects) {
        const { layer } = x;
        if (layer.kind === 'jpeg') {
          startObj(x.imgObjId);
          pushStr(
            `<< /Type /XObject /Subtype /Image /Width ${layer.width} /Height ${layer.height} ` +
              `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${layer.data.length} >>\nstream\n`
          );
          pushBytes(layer.data);
          pushStr('\nendstream\n');
          endObj();
        } else if (layer.kind === 'bitmap1') {
          if (x.maskObjId && layer.maskData) {
            const maskFilter = layer.maskCompressed ? '/Filter /FlateDecode ' : '';
            const maskDecodeParms = layer.maskPngPredictor
              ? `/DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 1 /Columns ${layer.width} >> `
              : '';
            startObj(x.maskObjId);
            pushStr(
              `<< /Type /XObject /Subtype /Image /Width ${layer.width} /Height ${layer.height} ` +
                `/ColorSpace /DeviceGray /BitsPerComponent 1 ${maskFilter}${maskDecodeParms}/Length ${layer.maskData.length} >>\nstream\n`
            );
            pushBytes(layer.maskData);
            pushStr('\nendstream\n');
            endObj();
          }
          const imgFilter = layer.compressed ? '/Filter /FlateDecode ' : '';
          const imgDecodeParms = layer.pngPredictor
            ? `/DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 1 /Columns ${layer.width} >> `
            : '';
          const smaskRef = x.maskObjId ? `/SMask ${x.maskObjId} 0 R ` : '';
          startObj(x.imgObjId);
          pushStr(
            `<< /Type /XObject /Subtype /Image /Width ${layer.width} /Height ${layer.height} ` +
              `/ColorSpace /DeviceGray /BitsPerComponent 1 ${imgFilter}${imgDecodeParms}${smaskRef}/Length ${layer.data.length} >>\nstream\n`
          );
          pushBytes(layer.data);
          pushStr('\nendstream\n');
          endObj();
        } else if (layer.kind === 'rgba') {
          if (x.maskObjId && layer.maskData) {
            const maskFilter = layer.maskCompressed ? '/Filter /FlateDecode ' : '';
            startObj(x.maskObjId);
            pushStr(
              `<< /Type /XObject /Subtype /Image /Width ${layer.width} /Height ${layer.height} ` +
                `/ColorSpace /DeviceGray /BitsPerComponent 8 ${maskFilter}/Length ${layer.maskData.length} >>\nstream\n`
            );
            pushBytes(layer.maskData);
            pushStr('\nendstream\n');
            endObj();
          }
          const imgFilter = layer.compressed ? '/Filter /FlateDecode ' : '';
          const smaskRef = x.maskObjId ? `/SMask ${x.maskObjId} 0 R ` : '';
          startObj(x.imgObjId);
          pushStr(
            `<< /Type /XObject /Subtype /Image /Width ${layer.width} /Height ${layer.height} ` +
              `/ColorSpace /DeviceRGB /BitsPerComponent 8 ${imgFilter}${smaskRef}/Length ${layer.data.length} >>\nstream\n`
          );
          pushBytes(layer.data);
          pushStr('\nendstream\n');
          endObj();
        }

        const gsOp = x.gsName ? `/${x.gsName} gs\n` : '';
        contentOps.push(
          `q\n${gsOp}${fmtPdfNum(layer.pdfW)} 0 0 ${fmtPdfNum(layer.pdfH)} ${fmtPdfNum(layer.pdfX)} ${fmtPdfNum(layer.pdfY)} cm\n/${x.name} Do\nQ`
        );
      }

      const contentStream = `${contentOps.join('\n')}\n`;
      const contentBytes = encoder.encode(contentStream);
      startObj(entry.contentObjId);
      pushStr(`<< /Length ${contentBytes.length} >>\nstream\n`);
      pushBytes(contentBytes);
      pushStr('endstream\n');
      endObj();
    }

    const xrefOffset = offset;
    pushStr(`xref\n0 ${totalObjs + 1}\n`);
    pushStr('0000000000 65535 f \n');
    for (let id = 1; id <= totalObjs; id++) {
      pushStr(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
    }

    pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

    const out = new Uint8Array(offset);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }

  async function exportPagesToPdf(pages, storage, onProgress) {
    if (!pages.length) return;

    const parsePnRange = (css) => {
      const startMatch = String(css || '').match(/--pn-start\s*:\s*(\d+)/i);
      const stopMatch = String(css || '').match(/--pn-stop\s*:\s*(\d+)/i);
      return {
        start: startMatch ? parseInt(startMatch[1], 10) : 0,
        stop: stopMatch ? parseInt(stopMatch[1], 10) : 0,
      };
    };

    const pageNumberEntries = [];
    const seenPnClasses = new Set();
    document.querySelectorAll('.userclass').forEach((pill) => {
      const cls = pill.dataset && pill.dataset.className;
      const css = (pill.dataset && pill.dataset.cssText) || '';
      if (cls && (cls === 'page-number' || /counter\(\s*book-page\s*\)/i.test(css))) {
        if (!seenPnClasses.has(cls)) {
          seenPnClasses.add(cls);
          pageNumberEntries.push({ cls, ...parsePnRange(css) });
        }
      }
    });
    if (!seenPnClasses.has('page-number')) {
      pageNumberEntries.push({ cls: 'page-number', start: 0, stop: 0 });
    }

    const isClassEffectiveOnPage = (pageEl, cls) => {
      const notCls = `not-${cls}`;
      let cur = pageEl;
      while (cur) {
        if (cur.classList) {
          if (cur.classList.contains(cls)) return true;
          if (cur.classList.contains(notCls)) return false;
        }
        if (cur.classList && cur.classList.contains('book')) break;
        cur = cur.parentElement;
      }
      return false;
    };

    const getEffectivePageNumberText = (pageEl, pageIndex, totalPages) => {
      for (const entry of pageNumberEntries) {
        if (!isClassEffectiveOnPage(pageEl, entry.cls)) continue;
        if (pageIndex < entry.start || pageIndex >= totalPages - entry.stop) continue;
        return String(pageIndex + 1 - entry.start);
      }
      return '';
    };

    const pageSpecs = [];
    for (let i = 0; i < pages.length; i++) {
      if (onProgress) onProgress(i + 1, pages.length);
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
      const pageEl = pages[i];
      const pageNum = getEffectivePageNumberText(pageEl, i, pages.length);
      pageSpecs.push(await renderPageToLayers(pageEl, storage, pageNum));
    }

    const pdfBytes = buildPdfBytes(pageSpecs);
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'book.pdf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.exportPagesToPdf = exportPagesToPdf;
  window.BookApp.pdfFilterUtils = {
    parseCssFilterFunctions,
    scaleCssFilterForCanvas,
    splitFilterAroundThreshold,
    applyPixelFiltersToImageData,
  };
})();
