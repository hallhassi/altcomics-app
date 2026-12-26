(() => {
  const PDF_CANVAS_W = 2550; // 8.5 in * 300 dpi
  const PDF_CANVAS_H = 3300; // 11 in * 300 dpi
  const PDF_PAGE_W_PT = 612; // 8.5 in * 72 pt
  const PDF_PAGE_H_PT = 792; // 11 in * 72 pt

  function dataUrlToUint8Array(dataUrl) {
    const base64 = dataUrl.split(',')[1] || '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function loadDrawableImage(imgEl, storage) {
    const localUrl = imgEl.dataset.imgId ? await storage.getBlobUrl(imgEl.dataset.imgId) : null;
    const remoteUrl =
      imgEl.dataset.r2Url ||
      imgEl.dataset.extFull ||
      imgEl.currentSrc ||
      imgEl.getAttribute('src') ||
      imgEl.dataset.extThumb;
    const url = localUrl || remoteUrl;
    if (!url) return null;

    return new Promise((resolve) => {
      const im = new Image();
      if (!localUrl && !url.startsWith('blob:') && !url.startsWith('data:')) {
        im.crossOrigin = 'anonymous';
      }
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = url;
    });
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
    if (!sw || !sh || dw <= 0 || dh <= 0) return;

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

    ctx.save();
    ctx.beginPath();
    ctx.rect(dx, dy, dw, dh);
    ctx.clip();
    ctx.drawImage(drawable, 0, 0, sw, sh, ox, oy, drawW, drawH);
    ctx.restore();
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

  async function renderChildToCanvas(
    ctx,
    child,
    probeChild,
    pageRect,
    scaleX,
    scaleY,
    scaleAvg,
    storage,
    skipExternalImages = false
  ) {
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

    ctx.save();
    const opacity = parseFloat(cs.opacity);
    if (!Number.isNaN(opacity)) ctx.globalAlpha = opacity;

    if (
      lightStyle.backgroundColor &&
      lightStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
      lightStyle.backgroundColor !== 'transparent'
    ) {
      ctx.fillStyle = lightStyle.backgroundColor;
      ctx.fillRect(boxX, boxY, boxW, boxH);
    }

    if (child.tagName === 'IMG') {
      const isExternalImg = Boolean(
        child.dataset && (child.dataset.extFull || child.dataset.extThumb || child.dataset.extSource)
      );
      const drawable = skipExternalImages && isExternalImg ? null : await loadDrawableImage(child, storage);
      if (drawable) {
        const isSpreadLeft = child.classList.contains('spread-left');
        const isSpreadRight = child.classList.contains('spread-right');
        const fit = cs.objectFit || 'cover';
        const objectPos = cs.objectPosition || '50% 50%';
        if (isSpreadLeft || isSpreadRight) {
          const spreadX = isSpreadLeft ? 0 : -PDF_CANVAS_W;
          drawImageFitted(
            ctx,
            drawable,
            spreadX,
            0,
            PDF_CANVAS_W * 2,
            PDF_CANVAS_H,
            fit,
            objectPos,
            scaleX,
            scaleY
          );
        } else {
          drawImageFitted(
            ctx,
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
      }
    } else {
      const text = child.innerText || child.textContent || '';
      if (text.trim()) {
        const fontSize = (parseFloat(cs.fontSize) || 16) * scaleAvg;
        const lineHeightRaw = parseFloat(cs.lineHeight);
        const lineHeight = Number.isNaN(lineHeightRaw) ? fontSize * 1.25 : lineHeightRaw * scaleAvg;
        ctx.font = `${cs.fontStyle || 'normal'} ${cs.fontWeight || '400'} ${fontSize}px ${cs.fontFamily || 'sans-serif'}`;
        ctx.fillStyle = lightStyle.color || '#000000';
        drawWrappedText(ctx, text, contentX, contentY, contentW, lineHeight, cs.textAlign);
      }
    }

    ctx.restore();
  }

  async function renderPageToJpeg(pageEl, storage, pageNum, skipExternalImages = false) {
    const canvas = document.createElement('canvas');
    canvas.width = PDF_CANVAS_W;
    canvas.height = PDF_CANVAS_H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);

    const pageRect = pageEl.getBoundingClientRect();
    const scaleX = pageRect.width > 0 ? PDF_CANVAS_W / pageRect.width : 1;
    const scaleY = pageRect.height > 0 ? PDF_CANVAS_H / pageRect.height : 1;
    const scaleAvg = (scaleX + scaleY) / 2;

    const probe = createLightModeProbe(pageEl);

    try {
      const spread = pageEl.closest('.spread');
      if (spread) {
        const spreadChildren = Array.from(spread.children).filter(
          (child) => !child.classList.contains('page')
        );
        if (spreadChildren.length > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
          ctx.clip();
          for (const child of spreadChildren) {
            await renderChildToCanvas(
              ctx,
              child,
              probe.probeChildren.get(child),
              pageRect,
              scaleX,
              scaleY,
              scaleAvg,
              storage,
              skipExternalImages
            );
          }
          ctx.restore();
        }
      }

      const pageBg = getComputedStyle(probe.probePage).backgroundColor;
      if (hasCustomBackground(pageBg)) {
        ctx.fillStyle = pageBg;
        ctx.fillRect(0, 0, PDF_CANVAS_W, PDF_CANVAS_H);
      }

      const pageChildren = Array.from(pageEl.children);
      const spreadBgChildren = pageChildren.filter(
        (c) =>
          c.tagName === 'IMG' &&
          (c.classList.contains('spread-left') || c.classList.contains('spread-right'))
      );
      const foregroundChildren = pageChildren.filter((c) => !spreadBgChildren.includes(c));
      for (const child of [...spreadBgChildren, ...foregroundChildren]) {
        await renderChildToCanvas(
          ctx,
          child,
          probe.probeChildren.get(child),
          pageRect,
          scaleX,
          scaleY,
          scaleAvg,
          storage,
          skipExternalImages
        );
      }

      if (pageNum) {
        const afterCs = getComputedStyle(pageEl, '::after');
        const probeAfterCs = getComputedStyle(probe.probePage, '::after');
        const fontSize = (parseFloat(afterCs.fontSize) || 12) * scaleAvg;
        const bottomOffset = (parseFloat(afterCs.bottom) || 0) * scaleY;
        ctx.save();
        ctx.font = `${afterCs.fontStyle || 'normal'} ${afterCs.fontWeight || '400'} ${fontSize}px ${afterCs.fontFamily || 'sans-serif'}`;
        ctx.fillStyle = probeAfterCs.color || '#000000';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(pageNum, PDF_CANVAS_W / 2, PDF_CANVAS_H - bottomOffset);
        ctx.restore();
      }
    } finally {
      probe.cleanup();
    }

    try {
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      return dataUrlToUint8Array(dataUrl);
    } catch (err) {
      if (!skipExternalImages) {
        console.warn('PDF page canvas tainted by cross-origin image; retrying without external images:', err);
        return renderPageToJpeg(pageEl, storage, pageNum, true);
      }
      throw err;
    }
  }

  function buildPdfBytes(jpegPages) {
    const encoder = new TextEncoder();
    const chunks = [];
    let offset = 0;

    const pushBytes = (arr) => {
      chunks.push(arr);
      offset += arr.length;
    };
    const pushStr = (str) => pushBytes(encoder.encode(str));

    pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

    const numPages = jpegPages.length;
    const totalObjs = 2 + numPages * 3;
    const offsets = new Array(totalObjs + 1).fill(0);

    const startObj = (id) => {
      offsets[id] = offset;
      pushStr(`${id} 0 obj\n`);
    };
    const endObj = () => pushStr('endobj\n');

    startObj(1);
    pushStr('<< /Type /Catalog /Pages 2 0 R >>\n');
    endObj();

    const kidsRefs = jpegPages.map((_, i) => `${3 + i * 3} 0 R`);
    startObj(2);
    pushStr(`<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${numPages} >>\n`);
    endObj();

    for (let i = 0; i < numPages; i++) {
      const pageObjId = 3 + i * 3;
      const imgObjId = pageObjId + 1;
      const contentObjId = pageObjId + 2;
      const imgName = `Im${i + 1}`;
      const jpeg = jpegPages[i];

      startObj(pageObjId);
      pushStr(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_W_PT} ${PDF_PAGE_H_PT}] ` +
          `/Resources << /XObject << /${imgName} ${imgObjId} 0 R >> >> ` +
          `/Contents ${contentObjId} 0 R >>\n`
      );
      endObj();

      startObj(imgObjId);
      pushStr(
        `<< /Type /XObject /Subtype /Image /Width ${PDF_CANVAS_W} /Height ${PDF_CANVAS_H} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
      );
      pushBytes(jpeg);
      pushStr('\nendstream\n');
      endObj();

      const contentStream = `q\n${PDF_PAGE_W_PT} 0 0 ${PDF_PAGE_H_PT} 0 0 cm\n/${imgName} Do\nQ\n`;
      const contentBytes = encoder.encode(contentStream);
      startObj(contentObjId);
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

    const pageNumberClasses = ['page-number'];
    document.querySelectorAll('.userclass').forEach((pill) => {
      const cls = pill.dataset && pill.dataset.className;
      const css = (pill.dataset && pill.dataset.cssText) || '';
      if (cls && !pageNumberClasses.includes(cls) && /counter\(\s*book-page\s*\)/i.test(css)) {
        pageNumberClasses.push(cls);
      }
    });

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

    const getEffectivePageNumberEnabled = (pageEl) =>
      pageNumberClasses.some((cls) => isClassEffectiveOnPage(pageEl, cls));

    const jpegPages = [];
    for (let i = 0; i < pages.length; i++) {
      if (onProgress) onProgress(i + 1, pages.length);
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
      const pageEl = pages[i];
      const pageNum = getEffectivePageNumberEnabled(pageEl) ? String(i - 1) : '';
      jpegPages.push(await renderPageToJpeg(pageEl, storage, pageNum));
    }

    const pdfBytes = buildPdfBytes(jpegPages);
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
})();
