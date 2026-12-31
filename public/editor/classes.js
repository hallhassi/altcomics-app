(() => {
  function createEditorClasses({
    ui,
    getSelectedEls,
    getWritableEl,
    isOverlayOpen,
    getVisibleBooks,
    getAllBooks,
    getCurrentBook,
    getBookPages,
    getRealPages,
    getRealSignatures,
    isGroupedSignature,
    getVisualSpreads,
    getEffectiveToggleTargets,
    getCurrentScopeElements,
    setWritable,
    recordChange,
  }) {
    const {
      INPUT_SELECTOR,
      PAGE_NUMBER_CLASS,
      PAGE_NUMBER_DEFAULT_CSS,
      isPageNumberCss,
      computePageNumberTransform,
      parsePageNumberConfig,
      buildPageNumberCss,
      THRESHOLD_CLASS,
      THRESHOLD_MIN,
      THRESHOLD_MAX,
      THRESHOLD_DEFAULT_VALUE,
      THRESHOLD_DEFAULT_CSS,
      clampThresholdValue,
      buildThresholdTableValues,
      isThresholdCss,
      parseThresholdConfig,
      buildThresholdCss,
      getNotClassName,
      readEditableCssText,
      parseClassRuleBlocks,
      getClassTargetInfo,
      compileUserClassCss,
      parseClassEditableParts,
      buildClassCssFromEditableParts,
      shortenClassCss,
      isMarginPositionClassCss,
      extractMarginBoxValues,
      buildMarginClassCss,
      imagesMatch,
    } = window.BookApp.editorUtils;
    const { booksContainer, classesContainer, userClassesStyle, classesBtn, spreadBtn } = ui;

    const CLASS_COLOR_PALETTE = [
      '#0000FF', // primary: blue
      '#D4B000', // primary: slightly darker yellow
      '#00AA00', // secondary: green
      '#8000FF', // secondary: purple
      '#FF8000', // secondary: orange
      '#00BBBB', // tertiary: cyan
      '#80CC00', // tertiary: chartreuse/lime
      '#0080FF', // tertiary: azure
      '#CC00FF', // tertiary: violet
      '#008080', // teal
      '#4B0082', // indigo
      '#804000', // brown
    ];
    const CLASS_COLOR_STORAGE_KEY = 'altcomics-class-colors';
    const BUILTIN_CLASS_COLOR_KEYS = new Set(['__spread__', '__margin__', '__threshold__']);
    const MARGIN_FIELD_LABELS = ['top', 'outside', 'bottom', 'inside'];
    const MARGIN_FIELD_ARIA = ['Top margin', 'Outside margin', 'Bottom margin', 'Inside margin'];

    let showAllClasses = false;
    let lastMarginCss = '';
    let marginEditState = null;
    let marginPreviewStyle = null;
    let lastThresholdCss = '';
    let thresholdEditState = null;
    let thresholdPreviewStyle = null;
    let userClassOverrideState = null;
    let userClassPreviewStyle = null;
    let lockedViewOrderKey = '';
    let lockedClassSignature = '';

    function parsePaletteIdx(raw) {
      if (raw === null || raw === undefined || raw === '') return null;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n >= CLASS_COLOR_PALETTE.length) return null;
      return n;
    }

    function loadClassColorMap() {
      const map = new Map();
      try {
        const raw = localStorage.getItem(CLASS_COLOR_STORAGE_KEY);
        if (!raw) return map;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return map;
        for (const [k, v] of Object.entries(parsed)) {
          const idx = parsePaletteIdx(v);
          if (k && idx !== null) map.set(k, idx);
        }
      } catch (_) {}
      return map;
    }

    function saveClassColorMap(map) {
      try {
        const obj = {};
        for (const [k, v] of map.entries()) {
          obj[k] = v;
        }
        localStorage.setItem(CLASS_COLOR_STORAGE_KEY, JSON.stringify(obj));
      } catch (_) {}
    }

    const classColorMap = loadClassColorMap();

    function syncClassColorRegistry() {
      if (!booksContainer.querySelector('.book')) return;
      const activeUserClassPills = new Map();
      for (const pill of getUserClassElements()) {
        const key = pill.dataset.className;
        if (!key) continue;
        const css = getUserClassFullCss(pill);
        if (isMarginPositionClassCss(css) || isThresholdCss(css)) continue;
        activeUserClassPills.set(key, pill);
      }

      let changed = false;
      for (const [key, pill] of activeUserClassPills.entries()) {
        const domIdx = parsePaletteIdx(pill.dataset.colorIdx);
        if (domIdx !== null) {
          if (classColorMap.get(key) !== domIdx) {
            classColorMap.set(key, domIdx);
            changed = true;
          }
        } else if (classColorMap.has(key)) {
          pill.dataset.colorIdx = String(classColorMap.get(key));
        }
      }

      for (const key of Array.from(classColorMap.keys())) {
        if (!BUILTIN_CLASS_COLOR_KEYS.has(key) && !activeUserClassPills.has(key)) {
          classColorMap.delete(key);
          changed = true;
        }
      }

      if (changed) saveClassColorMap(classColorMap);
    }

    function allocateNextColorIdx() {
      const usage = new Array(CLASS_COLOR_PALETTE.length).fill(0);
      for (const idx of classColorMap.values()) {
        if (idx >= 0 && idx < usage.length) usage[idx] += 1;
      }
      let minUsage = Infinity;
      let chosen = 0;
      for (let i = 0; i < usage.length; i++) {
        if (usage[i] < minUsage) {
          minUsage = usage[i];
          chosen = i;
          if (minUsage === 0) break;
        }
      }
      return chosen;
    }

    function createNewClassDiv() {
      const div = document.createElement('div');
      div.className = 'newclass';
      div.contentEditable = 'false';
      return div;
    }

    function getNewClassElement() {
      return classesContainer.querySelector(':scope > .newclass');
    }

    function ensureSpreadClass() {
      if (!spreadBtn) return null;
      classesContainer.querySelectorAll(':scope > .spreadtoggle').forEach((el) => {
        if (el !== spreadBtn) el.remove();
      });
      if (spreadBtn.parentElement !== classesContainer) {
        classesContainer.prepend(spreadBtn);
      }
      return spreadBtn;
    }

    function createMarginClassDiv() {
      const div = document.createElement('div');
      div.className = 'marginclass';
      div.contentEditable = 'false';
      const nameEl = document.createElement('div');
      nameEl.className = 'margin-class-name';
      nameEl.textContent = 'margin';
      const valsEl = document.createElement('div');
      valsEl.className = 'margin-class-values';
      div.append(nameEl, valsEl);
      return div;
    }

    function getMarginClassElement() {
      return classesContainer.querySelector(':scope > .marginclass');
    }

    function ensureMarginClass() {
      ensureSpreadClass();
      const existingList = Array.from(classesContainer.querySelectorAll(':scope > .marginclass'));
      while (existingList.length > 1) existingList.pop().remove();
      let marginEl = classesContainer.querySelector(':scope > .marginclass');
      if (!marginEl) {
        marginEl = createMarginClassDiv();
        classesContainer.prepend(marginEl);
        lockedViewOrderKey = '';
        lockedClassSignature = '';
      }
      return marginEl;
    }

    function createThresholdClassDiv() {
      const div = document.createElement('div');
      div.className = 'thresholdclass';
      div.contentEditable = 'false';
      const nameEl = document.createElement('div');
      nameEl.className = 'threshold-class-name';
      nameEl.textContent = 'threshold';
      const valsEl = document.createElement('div');
      valsEl.className = 'threshold-class-values';
      div.append(nameEl, valsEl);
      return div;
    }

    function getThresholdClassElement() {
      return classesContainer.querySelector(':scope > .thresholdclass');
    }

    function ensureThresholdClass() {
      ensureSpreadClass();
      const existingList = Array.from(classesContainer.querySelectorAll(':scope > .thresholdclass'));
      while (existingList.length > 1) existingList.pop().remove();
      let thresholdEl = classesContainer.querySelector(':scope > .thresholdclass');
      if (!thresholdEl) {
        thresholdEl = createThresholdClassDiv();
        const marginEl = getMarginClassElement();
        if (marginEl) marginEl.after(thresholdEl);
        else classesContainer.prepend(thresholdEl);
        lockedViewOrderKey = '';
        lockedClassSignature = '';
      }
      return thresholdEl;
    }

    function getUserClassElements() {
      return Array.from(classesContainer.querySelectorAll(':scope > .userclass'));
    }

    function getClassPillByName(className) {
      if (!className) return null;
      return classesContainer.querySelector(
        `:scope > .userclass[data-class-name="${CSS.escape(className)}"]`
      );
    }

    function isMarginClassPill(pill) {
      if (!pill || !pill.classList || !pill.classList.contains('userclass')) return false;
      return isMarginPositionClassCss(getUserClassFullCss(pill));
    }

    function getMarginClassPills() {
      return getUserClassElements().filter(isMarginClassPill);
    }

    function isThresholdClassPill(pill) {
      if (!pill || !pill.classList || !pill.classList.contains('userclass')) return false;
      return isThresholdCss(getUserClassFullCss(pill));
    }

    function getThresholdClassPills() {
      return getUserClassElements().filter(isThresholdClassPill);
    }

    function isShowAllClasses() {
      return showAllClasses;
    }

    function setShowAllClasses(next) {
      showAllClasses = Boolean(next);
      syncClassSelectionUI();
      return showAllClasses;
    }

    function toggleShowAllClasses() {
      return setShowAllClasses(!showAllClasses);
    }

    function generateUserClassName() {
      const existing = new Set(
        getUserClassElements()
          .map((el) => el.dataset.className)
          .filter(Boolean)
      );
      let n = 1;
      while (existing.has('ucls_' + n)) n++;
      return 'ucls_' + n;
    }

    function ensureNewClass() {
      const newClasses = Array.from(classesContainer.querySelectorAll(':scope > .newclass'));
      while (newClasses.length > 1) newClasses.pop().remove();
      const existing = classesContainer.querySelector(':scope > .newclass');
      if (!existing) {
        classesContainer.appendChild(createNewClassDiv());
      } else if (existing !== classesContainer.lastElementChild) {
        classesContainer.appendChild(existing);
      }
    }

    function sizeKvInput(inp, minCh = 4, maxCh = 24) {
      if (!inp) return;
      const len = (inp.value || inp.placeholder || '').length;
      inp.style.width = `${Math.max(minCh, Math.min(maxCh, len + 1))}ch`;
    }

    function isPageNumberClassEl(el, cssOverride = null) {
      if (!el) return false;
      if (el.dataset && el.dataset.editMode === 'page-number') return true;
      if (el.dataset && el.dataset.className === PAGE_NUMBER_CLASS) return true;
      const css =
        cssOverride !== null
          ? cssOverride
          : typeof el.dataset.cssText === 'string'
            ? el.dataset.cssText
            : readEditableCssText(el);
      return isPageNumberCss(css);
    }

    function isThresholdClassEl(el, cssOverride = null) {
      if (!el) return false;
      if (el.dataset && el.dataset.editMode === 'threshold') return true;
      if (el.dataset && el.dataset.className === THRESHOLD_CLASS) return true;
      const css =
        cssOverride !== null
          ? cssOverride
          : typeof el.dataset.cssText === 'string'
            ? el.dataset.cssText
            : readEditableCssText(el);
      return isThresholdCss(css);
    }

    function getUserClassDisplayName(el, cssOverride = null) {
      const custom =
        el && el.dataset && typeof el.dataset.displayName === 'string'
          ? el.dataset.displayName.trim()
          : '';
      if (custom) return custom;
      const css = cssOverride !== null ? cssOverride : getUserClassFullCss(el);
      if (el && el.dataset && el.dataset.className === PAGE_NUMBER_CLASS) {
        return shortenClassCss(css) || 'numbers';
      }
      if (el && el.dataset && el.dataset.className === THRESHOLD_CLASS) {
        return shortenClassCss(css) || 'threshold';
      }
      return shortenClassCss(css) || css;
    }

    function readUserClassEditorName(el) {
      if (!el) return '';
      const nameInput = el.querySelector('.class-name-input');
      if (!nameInput) {
        return typeof el.dataset.displayName === 'string' ? el.dataset.displayName.trim() : '';
      }
      if (nameInput.dataset.touched === '0' && !el.classList.contains('newclass')) {
        return '';
      }
      return nameInput.value.trim();
    }

    function parseCssFilterFunctions(rawVal) {
      let clean = String(rawVal || '').trim();
      if (!clean) return null;
      let important = false;
      const impMatch = clean.match(/\s*!important\s*$/i);
      if (impMatch) {
        important = true;
        clean = clean.slice(0, impMatch.index).trim();
      }
      if (!clean || /^none$/i.test(clean)) return null;
      const fns = [];
      let i = 0;
      const len = clean.length;
      while (i < len) {
        while (i < len && /\s/.test(clean[i])) i++;
        if (i >= len) break;
        const nameStart = i;
        while (i < len && /[A-Za-z0-9_-]/.test(clean[i])) i++;
        const fn = clean.slice(nameStart, i).trim();
        if (!fn || i >= len || clean[i] !== '(') return null;
        if (fn.toLowerCase() === 'url') return null;
        i++; // skip '('
        const argStart = i;
        let depth = 1;
        let quote = '';
        while (i < len && depth > 0) {
          const ch = clean[i];
          if (quote) {
            if (ch === '\\') {
              i += 2;
              continue;
            }
            if (ch === quote) quote = '';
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
        if (depth !== 0 || i >= len || clean[i] !== ')') return null;
        const arg = clean.slice(argStart, i).trim();
        i++; // skip ')'
        fns.push({ fn, arg });
      }
      return fns.length > 0 ? { important, fns } : null;
    }

    function readFilterGroupValue(groupEl) {
      const subRows = Array.from(groupEl.querySelectorAll('.class-filter-subrow'));
      const parts = [];
      for (const sr of subRows) {
        const fnEl = sr.querySelector('.class-filter-fn');
        const argEl = sr.querySelector('.class-filter-arg');
        const fn = fnEl ? fnEl.value.trim() : '';
        const arg = argEl ? argEl.value.trim() : '';
        if (!fn && !arg) continue;
        parts.push(`${fn}(${arg})`);
      }
      if (parts.length === 0) return '';
      const imp = groupEl.dataset && groupEl.dataset.important === '1' ? ' !important' : '';
      return `${parts.join(' ')}${imp}`;
    }

    function readUserClassEditorPairs(el) {
      if (!el) return null;
      const list = el.querySelector('.class-kv-list');
      if (!list) return null;
      const items = Array.from(list.children).filter(
        (child) =>
          child.classList &&
          (child.classList.contains('class-kv-row') || child.classList.contains('class-filter-group'))
      );
      if (items.length === 0) return null;
      const pairs = [];
      for (const item of items) {
        if (item.classList.contains('class-filter-group')) {
          const propName = (item.dataset && item.dataset.filterProp) || 'filter';
          const value = readFilterGroupValue(item);
          pairs.push({ key: propName, value });
        } else {
          const keyEl = item.querySelector('.class-kv-key');
          const fixedKey = item.dataset ? item.dataset.pnProp : '';
          const valEl = item.querySelector('.class-kv-val');
          pairs.push({
            key: keyEl ? keyEl.value.trim() : String(fixedKey || '').trim(),
            value: valEl ? valEl.value.trim() : '',
          });
        }
      }
      return pairs;
    }

    function readPageNumberEditorValues(el) {
      if (!el) return null;
      const startEl = el.querySelector('.class-pn-start');
      const stopEl = el.querySelector('.class-pn-stop');
      const fontSizeEl = el.querySelector('.class-kv-row[data-pn-prop="font-size"] .class-kv-val');
      const bottomEl = el.querySelector('.class-kv-row[data-pn-prop="bottom"] .class-kv-val');
      const leftEl = el.querySelector('.class-kv-row[data-pn-prop="left"] .class-kv-val');
      if (!startEl || !stopEl || !fontSizeEl || !bottomEl || !leftEl) return null;
      const extraRows = Array.from(el.querySelectorAll('.class-kv-row:not([data-pn-prop])')).map(
        (row) => {
          const keyEl = row.querySelector('.class-kv-key');
          const valEl = row.querySelector('.class-kv-val');
          return {
            row,
            key: keyEl ? keyEl.value.trim() : '',
            value: valEl ? valEl.value.trim() : '',
          };
        }
      );
      return {
        startRaw: startEl.value.trim(),
        stopRaw: stopEl.value.trim(),
        fontSize: fontSizeEl.value.trim(),
        bottom: bottomEl.value.trim(),
        left: leftEl.value.trim(),
        startEl,
        stopEl,
        fontSizeRow: fontSizeEl.closest('.class-kv-row'),
        bottomRow: bottomEl.closest('.class-kv-row'),
        leftRow: leftEl.closest('.class-kv-row'),
        extraRows,
      };
    }

    function isValidThresholdInputString(raw) {
      const trimmed = String(raw ?? '').trim();
      if (!/^\d+$/.test(trimmed)) return false;
      const n = parseInt(trimmed, 10);
      return Number.isFinite(n) && n >= THRESHOLD_MIN && n <= THRESHOLD_MAX;
    }

    function readUserClassEditorCss(el) {
      if (!el) return '';
      if (el.dataset && el.dataset.editMode === 'page-number') {
        const vals = readPageNumberEditorValues(el);
        if (!vals) return typeof el.dataset.cssText === 'string' ? el.dataset.cssText.trim() : '';
        const extraPairs = vals.extraRows
          .filter((r) => r.key && r.value)
          .map((r) => ({ key: r.key, value: r.value }));
        return buildPageNumberCss({
          start: vals.startRaw === '' ? 0 : vals.startRaw,
          stop: vals.stopRaw === '' ? 0 : vals.stopRaw,
          fontSize: vals.fontSize,
          bottom: vals.bottom,
          left: vals.left,
          extraPairs,
        });
      }
      if (el.dataset && el.dataset.editMode === 'threshold') {
        const inp = el.querySelector('.class-threshold-input');
        if (!inp) {
          return typeof el.dataset.cssText === 'string' && el.dataset.cssText.trim()
            ? el.dataset.cssText.trim()
            : THRESHOLD_DEFAULT_CSS;
        }
        const raw = inp.value.trim();
        if (isValidThresholdInputString(raw)) {
          return buildThresholdCss(parseInt(raw, 10));
        }
        return typeof el.dataset.cssText === 'string' && el.dataset.cssText.trim()
          ? el.dataset.cssText.trim()
          : THRESHOLD_DEFAULT_CSS;
      }
      const pairs = readUserClassEditorPairs(el);
      if (!pairs) return readEditableCssText(el);
      const sel = (el.dataset.editSelector || '').trim();
      const nonEmptyValPairs = pairs.filter((p) => p.value);
      if (nonEmptyValPairs.length === 0) return '';
      if (
        !sel &&
        nonEmptyValPairs.length === 1 &&
        nonEmptyValPairs[0].key.toLowerCase() === 'threshold' &&
        isValidThresholdInputString(nonEmptyValPairs[0].value)
      ) {
        return buildThresholdCss(parseInt(nonEmptyValPairs[0].value, 10));
      }
      const built = buildClassCssFromEditableParts(sel, nonEmptyValPairs);
      if (built) return built;
      // Preserve legacy value-only declaration if user didn't clear the value
      const fallbackDecls = nonEmptyValPairs
        .map((p) => (p.key ? `${p.key}: ${p.value};` : p.value))
        .join('\n');
      if (!fallbackDecls) return '';
      return sel ? `${sel} {\n${fallbackDecls}\n}` : fallbackDecls;
    }

    function getUserClassFullCss(el) {
      if (!el) return '';
      const writableEl = getWritableEl();
      if (el === writableEl || el.classList.contains('writeable')) {
        return readUserClassEditorCss(el);
      }
      if (typeof el.dataset.cssText === 'string') {
        return el.dataset.cssText.trim();
      }
      return readEditableCssText(el);
    }

    function hasBalancedCssSyntax(val) {
      let paren = 0;
      let quote = '';
      for (let i = 0; i < val.length; i++) {
        const ch = val[i];
        if (quote) {
          if (ch === '\\') {
            i++;
            continue;
          }
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '(') {
          paren++;
        } else if (ch === ')') {
          paren--;
          if (paren < 0) return false;
        } else if (ch === '{' || ch === '}' || ch === ';') {
          return false;
        }
      }
      return paren === 0 && !quote;
    }

    function testCssPropertyValue(prop, val) {
      if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
        try {
          return CSS.supports(prop, val);
        } catch (_) {
          return false;
        }
      }
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        try {
          const probe = document.createElement('div');
          probe.style.setProperty(prop, val);
          return probe.style.getPropertyValue(prop) !== '';
        } catch (_) {
          return false;
        }
      }
      return false;
    }

    function isValidCssDeclarationPair(rawKey, rawVal) {
      const key = String(rawKey || '').trim();
      const val = String(rawVal || '').trim();
      if (!key || !val) return false;
      if (/[{};]/.test(key) || /<\/style/i.test(key) || /<\/style/i.test(val)) return false;
      if (!hasBalancedCssSyntax(val)) return false;

      if (key.startsWith('--')) {
        return /^--[A-Za-z0-9_-]+$/.test(key);
      }
      if (!/^-?[A-Za-z][A-Za-z0-9-]*$/.test(key)) {
        return false;
      }

      let cleanVal = val;
      const impMatch = cleanVal.match(/\s*!important\s*$/i);
      if (impMatch) {
        cleanVal = cleanVal.slice(0, impMatch.index).trim();
      }
      if (!cleanVal) return false;

      if (key.toLowerCase() === 'm') {
        return testCssPropertyValue('margin', cleanVal);
      }

      if (key.toLowerCase() === 'threshold') {
        return isValidThresholdInputString(cleanVal);
      }

      return testCssPropertyValue(key, cleanVal);
    }

    function validateClassEditor(el) {
      if (!el) {
        return { isEmpty: true, isValid: false, invalidRows: [], fullCss: '', rawSignature: '' };
      }
      if (el.dataset && el.dataset.editMode === 'threshold') {
        const inp = el.querySelector('.class-threshold-input');
        if (!inp) {
          const raw = typeof el.dataset.cssText === 'string' ? el.dataset.cssText.trim() : '';
          return {
            isEmpty: !raw,
            isValid: Boolean(raw),
            invalidRows: [],
            fullCss: raw,
            rawSignature: raw,
          };
        }
        const rawVal = inp.value.trim();
        const isValid = isValidThresholdInputString(rawVal);
        const row = inp.closest('.class-kv-row') || inp;
        return {
          isEmpty: false,
          isValid,
          invalidRows: isValid ? [] : [row],
          fullCss: isValid ? buildThresholdCss(parseInt(rawVal, 10)) : '',
          rawSignature: `threshold:${rawVal}`,
        };
      }
      if (el.dataset && el.dataset.editMode === 'page-number') {
        const vals = readPageNumberEditorValues(el);
        if (!vals) {
          const raw = typeof el.dataset.cssText === 'string' ? el.dataset.cssText.trim() : '';
          return {
            isEmpty: !raw,
            isValid: Boolean(raw),
            invalidRows: [],
            fullCss: raw,
            rawSignature: raw,
          };
        }
        const invalidRows = [];
        const startValid = vals.startRaw === '' || /^\d+$/.test(vals.startRaw);
        const stopValid = vals.stopRaw === '' || /^\d+$/.test(vals.stopRaw);
        if (!startValid && vals.startEl) {
          invalidRows.push(vals.startEl.closest('.class-pn-field') || vals.startEl);
        }
        if (!stopValid && vals.stopEl) {
          invalidRows.push(vals.stopEl.closest('.class-pn-field') || vals.stopEl);
        }
        if (!isValidCssDeclarationPair('font-size', vals.fontSize) && vals.fontSizeRow) {
          invalidRows.push(vals.fontSizeRow);
        }
        if (!isValidCssDeclarationPair('bottom', vals.bottom) && vals.bottomRow) {
          invalidRows.push(vals.bottomRow);
        }
        if (!isValidCssDeclarationPair('left', vals.left) && vals.leftRow) {
          invalidRows.push(vals.leftRow);
        }
        const extraSigParts = [];
        for (const extra of vals.extraRows) {
          if (!extra.key && !extra.value) continue;
          extraSigParts.push(`${extra.key}:${extra.value}`);
          if (!isValidCssDeclarationPair(extra.key, extra.value)) {
            invalidRows.push(extra.row);
          }
        }
        const isValid = invalidRows.length === 0;
        const fullCss = isValid ? readUserClassEditorCss(el) : '';
        return {
          isEmpty: false,
          isValid,
          invalidRows,
          fullCss,
          rawSignature: `pn:${vals.startRaw}|${vals.stopRaw}|${vals.fontSize}|${vals.bottom}|${vals.left}|${extraSigParts.join(';')}`,
        };
      }
      const list = el.querySelector('.class-kv-list');
      const items = list
        ? Array.from(list.children).filter(
            (child) =>
              child.classList &&
              (child.classList.contains('class-kv-row') ||
                child.classList.contains('class-filter-group'))
          )
        : [];
      if (items.length === 0) {
        const raw = readEditableCssText(el);
        return {
          isEmpty: !raw,
          isValid: Boolean(raw),
          invalidRows: [],
          fullCss: raw,
          rawSignature: raw,
        };
      }
      const invalidRows = [];
      const sigParts = [];
      let nonEmptyCount = 0;
      for (const item of items) {
        if (item.classList.contains('class-filter-group')) {
          const propName = (item.dataset && item.dataset.filterProp) || 'filter';
          const subRows = Array.from(item.querySelectorAll('.class-filter-subrow'));
          const fnParts = [];
          for (const sr of subRows) {
            const fnEl = sr.querySelector('.class-filter-fn');
            const argEl = sr.querySelector('.class-filter-arg');
            const fn = fnEl ? fnEl.value.trim() : '';
            const arg = argEl ? argEl.value.trim() : '';
            if (!fn && !arg) continue;
            nonEmptyCount++;
            const callExpr = `${fn}(${arg})`;
            fnParts.push(callExpr);
            if (!fn || !arg || !isValidCssDeclarationPair(propName, callExpr)) {
              invalidRows.push(sr);
            }
          }
          if (fnParts.length > 0) {
            sigParts.push(`${propName}:${fnParts.join(' ')}`);
          }
          continue;
        }
        const keyEl = item.querySelector('.class-kv-key');
        const valEl = item.querySelector('.class-kv-val');
        const key = keyEl ? keyEl.value.trim() : '';
        const value = valEl ? valEl.value.trim() : '';
        if (!key && !value) continue;
        nonEmptyCount++;
        sigParts.push(`${key}:${value}`);
        if (!isValidCssDeclarationPair(key, value)) {
          invalidRows.push(item);
        }
      }
      if (nonEmptyCount === 0) {
        return { isEmpty: true, isValid: false, invalidRows: [], fullCss: '', rawSignature: '' };
      }
      const fullCss = readUserClassEditorCss(el);
      const isValid = invalidRows.length === 0 && Boolean(fullCss);
      return {
        isEmpty: false,
        isValid,
        invalidRows,
        fullCss,
        rawSignature: sigParts.join(';'),
      };
    }

    function syncClassEditorValidation(el) {
      const validation = validateClassEditor(el);
      if (!el) return validation;
      const invalidSet = new Set(validation.invalidRows);
      el.querySelectorAll('.class-kv-row, .class-pn-field').forEach((row) => {
        row.classList.toggle('css-invalid', invalidSet.has(row));
      });
      el.classList.toggle('css-invalid', !validation.isEmpty && !validation.isValid);
      return validation;
    }

    function focusFirstInvalidKvInput(el, validation) {
      if (!el || !validation || validation.invalidRows.length === 0) return;
      const row = validation.invalidRows[0];
      const threshInput = row.querySelector ? row.querySelector('.class-threshold-input') : null;
      if (threshInput) {
        threshInput.focus();
        const len = threshInput.value.length;
        try {
          threshInput.setSelectionRange(len, len);
        } catch (_) {}
        return;
      }
      const pnInput = row.querySelector ? row.querySelector('.class-pn-input') : null;
      if (pnInput) {
        pnInput.focus();
        const len = pnInput.value.length;
        try {
          pnInput.setSelectionRange(len, len);
        } catch (_) {}
        return;
      }
      const keyEl = row.querySelector ? row.querySelector('.class-kv-key') : null;
      const valEl = row.querySelector ? row.querySelector('.class-kv-val') : null;
      const key = keyEl ? keyEl.value.trim() : '';
      const val = valEl ? valEl.value.trim() : '';
      const target = !key && keyEl ? keyEl : !val && valEl ? valEl : valEl || keyEl;
      if (target) {
        target.focus();
        const len = target.value.length;
        try {
          target.setSelectionRange(len, len);
        } catch (_) {}
      }
    }

    function validateMarginEditor(marginEl) {
      const inputs = Array.from(marginEl.querySelectorAll('.margin-val-input'));
      const invalidCols = [];
      const sigParts = [];
      for (const inp of inputs) {
        const val = inp.value.trim();
        sigParts.push(val);
        const valid = !val || isValidCssDeclarationPair('margin-top', val);
        const col = inp.closest('.margin-val-col');
        if (col) col.classList.toggle('css-invalid', !valid);
        if (!valid) invalidCols.push(col || inp);
      }
      const isValid = invalidCols.length === 0;
      marginEl.classList.toggle('css-invalid', !isValid);
      return { isValid, invalidCols, rawSignature: `m:${sigParts.join('|')}` };
    }

    function validateThresholdEditor(thresholdEl) {
      const inp = thresholdEl ? thresholdEl.querySelector('.threshold-val-input') : null;
      const val = inp ? inp.value.trim() : '';
      const valid = !val || isValidThresholdInputString(val);
      const col = inp ? inp.closest('.threshold-val-col') : null;
      if (col) col.classList.toggle('css-invalid', !valid);
      if (thresholdEl) thresholdEl.classList.toggle('css-invalid', !valid);
      return { isValid: valid, input: inp, rawSignature: `t:${val}` };
    }

    function handleClassEditorEscape(el) {
      if (!el) return false;
      if (el.classList.contains('marginclass')) {
        const validation = validateMarginEditor(el);
        if (validation.isValid) {
          return finishEditingMarginClass(el, { cancel: false });
        }
        if (el.dataset.invalidEscapeKey === validation.rawSignature) {
          return finishEditingMarginClass(el, { cancel: true });
        }
        el.dataset.invalidEscapeKey = validation.rawSignature;
        const firstInvalid = validation.invalidCols[0];
        const targetInput =
          firstInvalid && firstInvalid.classList && firstInvalid.classList.contains('margin-val-input')
            ? firstInvalid
            : firstInvalid && firstInvalid.querySelector
              ? firstInvalid.querySelector('.margin-val-input')
              : null;
        if (targetInput) {
          targetInput.focus();
          const len = targetInput.value.length;
          try {
            targetInput.setSelectionRange(len, len);
          } catch (_) {}
        }
        return false;
      }
      if (el.classList.contains('thresholdclass')) {
        const validation = validateThresholdEditor(el);
        if (validation.isValid) {
          return finishEditingThresholdClass(el, { cancel: false });
        }
        if (el.dataset.invalidEscapeKey === validation.rawSignature) {
          return finishEditingThresholdClass(el, { cancel: true });
        }
        el.dataset.invalidEscapeKey = validation.rawSignature;
        if (validation.input) {
          validation.input.focus();
          const len = validation.input.value.length;
          try {
            validation.input.setSelectionRange(len, len);
          } catch (_) {}
        }
        return false;
      }
      const validation = syncClassEditorValidation(el);
      if (validation.isEmpty) {
        return finishEditingClass(el, { cancel: true });
      }
      if (validation.isValid) {
        return finishEditingClass(el, { applyToCurrentIfNoSelection: true, cancel: false });
      }
      if (el.dataset.invalidEscapeKey === validation.rawSignature) {
        return finishEditingClass(el, { cancel: true });
      }
      el.dataset.invalidEscapeKey = validation.rawSignature;
      focusFirstInvalidKvInput(el, validation);
      return false;
    }

    function ensureUserClassPreviewStyle() {
      if (!userClassPreviewStyle || !document.head.contains(userClassPreviewStyle)) {
        userClassPreviewStyle = document.getElementById('userclass-preview-style');
        if (!userClassPreviewStyle) {
          userClassPreviewStyle = document.createElement('style');
          userClassPreviewStyle.id = 'userclass-preview-style';
          document.head.appendChild(userClassPreviewStyle);
        }
      }
      if (userClassesStyle && userClassesStyle.parentNode === document.head) {
        if (
          userClassPreviewStyle.compareDocumentPosition(userClassesStyle) &
          Node.DOCUMENT_POSITION_FOLLOWING
        ) {
          userClassesStyle.after(userClassPreviewStyle);
        }
      }
      return userClassPreviewStyle;
    }

    function clearUserClassOverridePreview() {
      booksContainer.querySelectorAll('.userclass-edit-preview').forEach((node) => {
        node.classList.remove('userclass-edit-preview');
      });
      if (userClassPreviewStyle) {
        userClassPreviewStyle.textContent = '';
      }
      userClassOverrideState = null;
      syncThresholdSvgFilters(userClassesStyle.textContent || '');
    }

    function isUserClassOverrideEditing(el = null) {
      if (!userClassOverrideState) return false;
      return el ? userClassOverrideState.pill === el : true;
    }

    function buildOverridePreviewCss(origCss, nextCss, isEmpty) {
      const origParts = parseClassEditableParts(origCss || '');
      const nextParts = isEmpty ? { selectorPrefix: origParts.selectorPrefix, pairs: [] } : parseClassEditableParts(nextCss || '');
      const nextKeySet = new Set();
      const decls = [];
      for (const p of nextParts.pairs || []) {
        const k = String((p && p.key) || '').trim();
        const v = String((p && p.value) || '').trim();
        if (!k || !v) continue;
        nextKeySet.add(k.toLowerCase());
        if (k.startsWith('--')) {
          decls.push(`${k}: ${v};`);
        } else if (/\s*!important\s*$/i.test(v)) {
          decls.push(`${k}: ${v};`);
        } else {
          decls.push(`${k}: ${v} !important;`);
        }
      }
      for (const p of origParts.pairs || []) {
        const k = String((p && p.key) || '').trim();
        if (!k || k.startsWith('--') || nextKeySet.has(k.toLowerCase())) continue;
        const resetVal = k.toLowerCase() === 'filter' || k.toLowerCase() === 'backdrop-filter' ? 'none' : 'unset';
        decls.push(`${k}: ${resetVal} !important;`);
      }
      if (decls.length === 0) return '';
      const sel = String(nextParts.selectorPrefix || origParts.selectorPrefix || '').trim();
      return sel ? `${sel} {\n${decls.join('\n')}\n}` : decls.join('\n');
    }

    function applyUserClassOverridePreview(el, validation) {
      if (!userClassOverrideState || userClassOverrideState.pill !== el) return;
      if (!validation || (!validation.isValid && !validation.isEmpty)) return;
      const styleEl = ensureUserClassPreviewStyle();
      booksContainer.querySelectorAll('.userclass-edit-preview').forEach((node) => {
        node.classList.remove('userclass-edit-preview');
      });
      const previewCss = buildOverridePreviewCss(
        userClassOverrideState.origCss,
        validation.fullCss,
        validation.isEmpty
      );
      const compiled = previewCss
        ? compileUserClassCss('userclass-edit-preview', previewCss) || ''
        : '';
      syncThresholdSvgFilters(`${userClassesStyle.textContent || ''}\n${compiled}`);
      styleEl.textContent = compiled;
      for (const target of userClassOverrideState.targets) {
        if (target && booksContainer.contains(target)) {
          target.classList.add('userclass-edit-preview');
        }
      }
    }

    function syncLiveClassEditorCss(el) {
      delete el.dataset.invalidEscapeKey;
      const validation = syncClassEditorValidation(el);
      const nameInput = el.querySelector('.class-name-input');
      if (nameInput) {
        const defaultLabel = shortenClassCss(validation.fullCss) || '';
        nameInput.placeholder = defaultLabel || 'name';
        if (nameInput.dataset.touched !== '1' && !el.classList.contains('newclass')) {
          nameInput.value = defaultLabel;
          sizeKvInput(nameInput, 4, 24);
        }
      }
      if (userClassOverrideState && userClassOverrideState.pill === el) {
        if (validation.isValid || validation.isEmpty) {
          applyUserClassOverridePreview(el, validation);
        }
        return;
      }
      if (el.classList.contains('userclass')) {
        if (validation.isValid || validation.isEmpty) {
          el.dataset.cssText = validation.fullCss;
          syncUserClassStyles();
        }
      } else {
        el.dataset.cssText = validation.isValid ? validation.fullCss : '';
      }
    }

    function stepFilterArgValue(rawVal, delta, fnName) {
      const m = String(rawVal || '').trim().match(/^(-?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i);
      if (!m) return null;
      const numStr = m[1];
      const unit = m[2] || '';
      const num = parseFloat(numStr);
      if (!Number.isFinite(num)) return null;
      const isDecimal = numStr.includes('.');
      const step = isDecimal ? (Math.abs(delta) > 1 ? Math.sign(delta) : Math.sign(delta) * 0.1) : delta;
      let next = num + step;
      if (String(fnName || '').toLowerCase() !== 'hue-rotate') {
        next = Math.max(0, next);
      }
      const formatted = isDecimal
        ? String(Math.round(next * 100) / 100)
        : String(Math.round(next));
      return `${formatted}${unit}`;
    }

    function createFilterSubRow(el, groupEl, fnText = '', argText = '') {
      const row = document.createElement('div');
      row.className = 'class-kv-row class-filter-subrow';

      const fnInput = document.createElement('input');
      fnInput.type = 'text';
      fnInput.className = 'class-kv-key class-filter-fn';
      fnInput.value = fnText;
      fnInput.placeholder = 'filter';
      fnInput.spellcheck = false;
      fnInput.autocomplete = 'off';
      fnInput.setAttribute('aria-label', 'Filter function');

      const openParen = document.createElement('span');
      openParen.className = 'class-kv-sep';
      openParen.textContent = '(';

      const argInput = document.createElement('input');
      argInput.type = 'text';
      argInput.className = 'class-kv-val class-filter-arg';
      argInput.value = argText;
      argInput.placeholder = '100%';
      argInput.spellcheck = false;
      argInput.autocomplete = 'off';
      argInput.setAttribute('aria-label', `${fnText || 'filter'} value`);

      const closeParen = document.createElement('span');
      closeParen.className = 'class-kv-sep';
      closeParen.textContent = ')';

      sizeKvInput(fnInput, 3, 18);
      sizeKvInput(argInput, 3, 20);

      fnInput.addEventListener('input', () => {
        const raw = fnInput.value;
        if (raw.includes('(') || raw.includes(':')) {
          const sepIdx = raw.includes('(') ? raw.indexOf('(') : raw.indexOf(':');
          const before = raw.slice(0, sepIdx).trim();
          let after = raw.slice(sepIdx + 1).trim();
          if (after.endsWith(')')) after = after.slice(0, -1).trim();
          fnInput.value = before;
          if (after) {
            argInput.value = argInput.value ? `${after}${argInput.value}` : after;
          }
          sizeKvInput(fnInput, 3, 18);
          sizeKvInput(argInput, 3, 20);
          syncLiveClassEditorCss(el);
          argInput.focus();
          try {
            argInput.setSelectionRange(argInput.value.length, argInput.value.length);
          } catch (_) {}
          return;
        }
        argInput.setAttribute('aria-label', `${fnInput.value.trim() || 'filter'} value`);
        sizeKvInput(fnInput, 3, 18);
        syncLiveClassEditorCss(el);
      });

      argInput.addEventListener('input', () => {
        if (argInput.value.includes(';')) {
          const parts = argInput.value.split(';');
          argInput.value = parts[0];
          sizeKvInput(argInput, 3, 20);
          const nextRow = createClassKvRow(el, '', '');
          groupEl.after(nextRow);
          syncLiveClassEditorCss(el);
          const keyFocus = nextRow.querySelector('.class-kv-key');
          if (keyFocus) keyFocus.focus();
          return;
        }
        sizeKvInput(argInput, 3, 20);
        syncLiveClassEditorCss(el);
      });

      const handleKeyDown = (e) => {
        const mod = e.ctrlKey || e.metaKey || e.altKey;
        if (e.target === argInput && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          const stepDelta = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1);
          const stepped = stepFilterArgValue(argInput.value, stepDelta, fnInput.value);
          if (stepped !== null) {
            e.preventDefault();
            e.stopPropagation();
            argInput.value = stepped;
            sizeKvInput(argInput, 3, 20);
            syncLiveClassEditorCss(el);
            return;
          }
        }
        if ((e.key === '(' || e.key === ':') && e.target === fnInput && !mod) {
          e.preventDefault();
          e.stopPropagation();
          argInput.focus();
          try {
            argInput.setSelectionRange(0, argInput.value.length);
          } catch (_) {}
          return;
        }
        if (e.key === ';' && !mod) {
          e.preventDefault();
          e.stopPropagation();
          const nextRow = createClassKvRow(el, '', '');
          groupEl.after(nextRow);
          syncLiveClassEditorCss(el);
          const keyFocus = nextRow.querySelector('.class-kv-key');
          if (keyFocus) keyFocus.focus();
          return;
        }
        if (e.key === 'Enter' && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          const nextSub = createFilterSubRow(el, groupEl, '', '');
          row.after(nextSub);
          const nextFn = nextSub.querySelector('.class-filter-fn');
          if (nextFn) nextFn.focus();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          finishEditingClass(el, { applyToCurrentIfNoSelection: true, cancel: false });
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          handleClassEditorEscape(el);
          return;
        }
        if (e.key === 'Backspace' && e.target === argInput && !argInput.value) {
          e.preventDefault();
          e.stopPropagation();
          fnInput.focus();
          const len = fnInput.value.length;
          try {
            fnInput.setSelectionRange(len, len);
          } catch (_) {}
          return;
        }
        if (e.key === 'Backspace' && e.target === fnInput && !fnInput.value && !argInput.value) {
          const sublist = groupEl.querySelector('.class-filter-sublist');
          const list = el.querySelector('.class-kv-list');
          if (!sublist || !list) return;
          const prevSub = row.previousElementSibling;
          if (sublist.children.length > 1) {
            e.preventDefault();
            e.stopPropagation();
            row.remove();
            const focusEl = prevSub && prevSub.querySelector('.class-filter-arg');
            if (focusEl) focusEl.focus();
            syncLiveClassEditorCss(el);
          } else if (list.children.length > 1) {
            e.preventDefault();
            e.stopPropagation();
            const prevTop = groupEl.previousElementSibling;
            groupEl.remove();
            const focusEl =
              prevTop &&
              (prevTop.querySelector('.class-filter-arg:last-of-type') ||
                prevTop.querySelector('.class-kv-val'));
            if (focusEl) focusEl.focus();
            syncLiveClassEditorCss(el);
          } else {
            e.preventDefault();
            e.stopPropagation();
            const emptyRow = createClassKvRow(el, '', '');
            groupEl.replaceWith(emptyRow);
            const focusEl = emptyRow.querySelector('.class-kv-key');
            if (focusEl) focusEl.focus();
            syncLiveClassEditorCss(el);
          }
        }
      };

      fnInput.addEventListener('keydown', handleKeyDown);
      argInput.addEventListener('keydown', handleKeyDown);

      row.append(fnInput, openParen, argInput, closeParen);
      return row;
    }

    function createFilterGroupEl(el, propName, parsedFilter) {
      const groupEl = document.createElement('div');
      groupEl.className = 'class-filter-group';
      groupEl.dataset.filterProp = propName || 'filter';
      groupEl.dataset.important = parsedFilter && parsedFilter.important ? '1' : '0';

      const header = document.createElement('div');
      header.className = 'class-filter-header';
      const propLabel = document.createElement('span');
      propLabel.className = 'class-kv-key-fixed';
      propLabel.textContent = propName || 'filter';
      const sep = document.createElement('span');
      sep.className = 'class-kv-sep';
      sep.textContent = ':';
      header.append(propLabel, sep);

      const sublist = document.createElement('div');
      sublist.className = 'class-filter-sublist';
      const fns = (parsedFilter && parsedFilter.fns) || [];
      for (const item of fns) {
        sublist.appendChild(createFilterSubRow(el, groupEl, item.fn, item.arg));
      }

      groupEl.append(header, sublist);
      return groupEl;
    }

    function createClassKvRow(el, keyText = '', valText = '') {
      const row = document.createElement('div');
      row.className = 'class-kv-row';

      const keyInput = document.createElement('input');
      keyInput.type = 'text';
      keyInput.className = 'class-kv-key';
      keyInput.value = keyText;
      keyInput.placeholder = 'property';
      keyInput.spellcheck = false;
      keyInput.autocomplete = 'off';
      keyInput.setAttribute('aria-label', 'CSS property');

      const sep = document.createElement('span');
      sep.className = 'class-kv-sep';
      sep.textContent = ':';

      const valInput = document.createElement('input');
      valInput.type = 'text';
      valInput.className = 'class-kv-val';
      valInput.value = valText;
      valInput.placeholder = 'value';
      valInput.spellcheck = false;
      valInput.autocomplete = 'off';
      valInput.setAttribute('aria-label', 'CSS value');

      sizeKvInput(keyInput);
      sizeKvInput(valInput);

      const syncLiveEditorCss = () => syncLiveClassEditorCss(el);

      const splitPairChunk = (chunk) => {
        const trimmed = String(chunk || '').trim();
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx === -1) {
          return { key: trimmed, val: '', hadColon: false };
        }
        return {
          key: trimmed.slice(0, colonIdx).trim(),
          val: trimmed.slice(colonIdx + 1).trim(),
          hadColon: true,
        };
      };

      const insertNextRow = (afterRow, initialKey = '', initialVal = '', focusVal = false) => {
        const nextRow = createClassKvRow(el, initialKey, initialVal);
        afterRow.after(nextRow);
        const focusTarget = focusVal
          ? nextRow.querySelector('.class-kv-val')
          : nextRow.querySelector('.class-kv-key');
        if (focusTarget) {
          focusTarget.focus();
          const len = focusTarget.value.length;
          try {
            focusTarget.setSelectionRange(len, len);
          } catch (_) {}
        }
        return nextRow;
      };

      const maybeUpgradeRowToFilterGroup = (targetRow, propStr, valStr, focusFirstArg = true) => {
        const propLower = String(propStr || '').trim().toLowerCase();
        if (propLower !== 'filter' && propLower !== 'backdrop-filter') return false;
        const parsedFilter = parseCssFilterFunctions(valStr);
        if (!parsedFilter || parsedFilter.fns.length === 0) return false;
        const groupEl = createFilterGroupEl(el, String(propStr || '').trim(), parsedFilter);
        targetRow.replaceWith(groupEl);
        syncLiveEditorCss();
        if (focusFirstArg) {
          const firstArg = groupEl.querySelector('.class-filter-arg');
          if (firstArg) {
            firstArg.focus();
            try {
              firstArg.select();
            } catch (_) {}
          }
        }
        return true;
      };

      const handleInput = (e) => {
        const target = e.target;
        const raw = target.value;

        // Handle ';' (mobile keyboards, IME, or pasted multi-declaration CSS) -> start new key:value line(s)
        if (raw.includes(';')) {
          const parts = raw.split(';');
          const firstPart = parts[0];
          if (target === keyInput && firstPart.includes(':')) {
            const parsedFirst = splitPairChunk(firstPart);
            keyInput.value = parsedFirst.key;
            if (parsedFirst.val) {
              valInput.value = valInput.value ? `${parsedFirst.val} ${valInput.value}` : parsedFirst.val;
            }
          } else {
            target.value = firstPart;
          }
          sizeKvInput(keyInput);
          sizeKvInput(valInput);

          let anchorRow = row;
          let lastTargetRow = null;
          let lastHadColon = false;
          for (let i = 1; i < parts.length; i++) {
            const parsed = splitPairChunk(parts[i]);
            if (i < parts.length - 1 && !parsed.key && !parsed.val) continue;
            const newRow = createClassKvRow(el, parsed.key, parsed.val);
            if (lastTargetRow) lastTargetRow.after(newRow);
            else row.after(newRow);
            if (parsed.key && parsed.val) {
              maybeUpgradeRowToFilterGroup(newRow, parsed.key, parsed.val, false);
            }
            anchorRow = newRow;
            lastTargetRow = newRow.isConnected ? newRow : lastTargetRow;
            lastHadColon = parsed.hadColon;
          }
          const upgradedFirst = maybeUpgradeRowToFilterGroup(
            row,
            keyInput.value,
            valInput.value,
            !lastTargetRow
          );
          if (!upgradedFirst) {
            syncLiveEditorCss();
          }
          if (lastTargetRow) {
            const focusEl = lastHadColon
              ? lastTargetRow.querySelector('.class-kv-val')
              : lastTargetRow.querySelector('.class-kv-key');
            if (focusEl) {
              focusEl.focus();
              const len = focusEl.value.length;
              try {
                focusEl.setSelectionRange(len, len);
              } catch (_) {}
            }
          }
          return;
        }

        // Handle ':' typed/pasted in property input -> jump to value input
        if (target === keyInput && raw.includes(':')) {
          const colonIdx = raw.indexOf(':');
          const before = raw.slice(0, colonIdx).trim();
          const after = raw.slice(colonIdx + 1).trimStart();
          keyInput.value = before;
          if (after) {
            valInput.value = valInput.value ? `${after}${valInput.value}` : after;
          }
          sizeKvInput(keyInput);
          sizeKvInput(valInput);
          if (maybeUpgradeRowToFilterGroup(row, keyInput.value, valInput.value, true)) {
            return;
          }
          syncLiveEditorCss();
          valInput.focus();
          const len = after.length;
          try {
            valInput.setSelectionRange(len, len);
          } catch (_) {}
          return;
        }

        if (
          e.inputType === 'insertFromPaste' &&
          maybeUpgradeRowToFilterGroup(row, keyInput.value, valInput.value, true)
        ) {
          return;
        }

        sizeKvInput(target);
        syncLiveEditorCss();
      };
      keyInput.addEventListener('input', handleInput);
      valInput.addEventListener('input', handleInput);

      const handleKeyDown = (e) => {
        const mod = e.ctrlKey || e.metaKey || e.altKey;
        if (e.key === ';' && !mod) {
          e.preventDefault();
          e.stopPropagation();
          const target = e.target;
          const start = typeof target.selectionStart === 'number' ? target.selectionStart : target.value.length;
          const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : target.value.length;
          const before = target.value.slice(0, start);
          const after = target.value.slice(end);
          target.value = before;
          sizeKvInput(target);
          const parsedAfter = splitPairChunk(after);
          const list = el.querySelector('.class-kv-list');
          if (list) {
            insertNextRow(row, parsedAfter.key, parsedAfter.val, parsedAfter.hadColon);
          }
          syncLiveEditorCss();
          return;
        }
        if (e.key === ':' && e.target === keyInput && !mod) {
          e.preventDefault();
          e.stopPropagation();
          const start = typeof keyInput.selectionStart === 'number' ? keyInput.selectionStart : keyInput.value.length;
          const end = typeof keyInput.selectionEnd === 'number' ? keyInput.selectionEnd : keyInput.value.length;
          const before = keyInput.value.slice(0, start);
          const after = keyInput.value.slice(end).trimStart();
          keyInput.value = before;
          if (after) {
            valInput.value = valInput.value ? `${after}${valInput.value}` : after;
          }
          sizeKvInput(keyInput);
          sizeKvInput(valInput);
          syncLiveEditorCss();
          valInput.focus();
          try {
            valInput.setSelectionRange(after.length, after.length);
          } catch (_) {}
          return;
        }
        if (e.key === 'Enter' && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          const list = el.querySelector('.class-kv-list');
          if (list) {
            insertNextRow(row, '', '');
          }
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          finishEditingClass(el, { applyToCurrentIfNoSelection: true, cancel: false });
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          handleClassEditorEscape(el);
          return;
        }
        if (e.key === 'Backspace' && e.target === valInput && !valInput.value) {
          e.preventDefault();
          e.stopPropagation();
          keyInput.focus();
          const len = keyInput.value.length;
          try {
            keyInput.setSelectionRange(len, len);
          } catch (_) {}
          return;
        }
        if (e.key === 'Backspace' && e.target === keyInput && !keyInput.value && !valInput.value) {
          const list = el.querySelector('.class-kv-list');
          if (list) {
            const isPnMode = el.dataset && el.dataset.editMode === 'page-number';
            const removableCount = isPnMode
              ? list.querySelectorAll('.class-kv-row:not([data-pn-prop])').length
              : list.children.length;
            const prevRow = row.previousElementSibling;
            if (removableCount > 1) {
              e.preventDefault();
              e.stopPropagation();
              row.remove();
              const focusEl = prevRow && prevRow.querySelector('.class-kv-val');
              if (focusEl) focusEl.focus();
              syncLiveEditorCss();
            } else if (isPnMode && prevRow) {
              e.preventDefault();
              e.stopPropagation();
              const focusEl = prevRow.querySelector('.class-kv-val');
              if (focusEl) focusEl.focus();
            }
          }
        }
      };
      keyInput.addEventListener('keydown', handleKeyDown);
      valInput.addEventListener('keydown', handleKeyDown);

      row.append(keyInput, sep, valInput);
      return row;
    }

    function createClassNameRow(el, { isNew, defaultName, customName }) {
      const nameRow = document.createElement('div');
      nameRow.className = 'class-name-row';

      const label = document.createElement('span');
      label.className = 'class-field-label';
      label.textContent = 'name';

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'class-name-input';
      nameInput.spellcheck = false;
      nameInput.autocomplete = 'off';
      nameInput.setAttribute('aria-label', 'Class name');

      if (isNew) {
        nameInput.value = '';
        nameInput.placeholder = defaultName || 'name';
        nameInput.dataset.touched = '0';
      } else if (customName) {
        nameInput.value = customName;
        nameInput.placeholder = defaultName || 'name';
        nameInput.dataset.touched = '1';
      } else {
        nameInput.value = defaultName || '';
        nameInput.placeholder = defaultName || 'name';
        nameInput.dataset.touched = '0';
      }

      sizeKvInput(nameInput, 4, 24);

      nameInput.addEventListener('input', () => {
        nameInput.dataset.touched = nameInput.value.trim() ? '1' : '0';
        sizeKvInput(nameInput, 4, 24);
      });
      nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          finishEditingClass(el, { applyToCurrentIfNoSelection: true, cancel: false });
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          handleClassEditorEscape(el);
        }
      });

      nameRow.append(label, nameInput);
      return nameRow;
    }

    function createPageNumberEditorContents(el, fullCss) {
      const cfg = parsePageNumberConfig(fullCss);

      const syncLivePageNumber = () => {
        delete el.dataset.invalidEscapeKey;
        const validation = syncClassEditorValidation(el);
        if (validation.isValid && validation.fullCss) {
          el.dataset.cssText = validation.fullCss;
          syncUserClassStyles();
        }
      };

      const bindPnKeyDown = (inp) => {
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            finishEditingClass(el, { applyToCurrentIfNoSelection: true, cancel: false });
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            handleClassEditorEscape(el);
          }
        });
      };

      const rangeRow = document.createElement('div');
      rangeRow.className = 'class-pn-range-row';

      const makeRangeField = (labelText, clsName, val, aria) => {
        const field = document.createElement('span');
        field.className = 'class-pn-field';
        const lbl = document.createElement('span');
        lbl.className = 'class-field-label';
        lbl.textContent = labelText;
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.inputMode = 'numeric';
        inp.className = `class-pn-input ${clsName}`;
        inp.value = String(val);
        inp.placeholder = '0';
        inp.spellcheck = false;
        inp.autocomplete = 'off';
        inp.setAttribute('aria-label', aria);
        sizeKvInput(inp, 2, 6);
        inp.addEventListener('input', () => {
          sizeKvInput(inp, 2, 6);
          syncLivePageNumber();
        });
        bindPnKeyDown(inp);
        field.append(lbl, inp);
        return field;
      };

      rangeRow.append(
        makeRangeField('start', 'class-pn-start', cfg.start, 'Start page offset'),
        makeRangeField('stop', 'class-pn-stop', cfg.stop, 'Stop pages from last page')
      );

      const list = document.createElement('div');
      list.className = 'class-kv-list class-pn-kv-list';

      const propSpecs = [
        { prop: 'font-size', val: cfg.fontSize, placeholder: '12px' },
        { prop: 'bottom', val: cfg.bottom, placeholder: '2.5%' },
        { prop: 'left', val: cfg.left, placeholder: '50%' },
      ];

      const focusOrAddExtraRow = (initialKey = '', initialVal = '') => {
        const extraRows = Array.from(list.querySelectorAll('.class-kv-row:not([data-pn-prop])'));
        let targetRow = null;
        if (!initialKey && !initialVal) {
          targetRow = extraRows.find((r) => {
            const k = r.querySelector('.class-kv-key');
            const v = r.querySelector('.class-kv-val');
            return k && v && !k.value.trim() && !v.value.trim();
          });
        }
        if (!targetRow) {
          targetRow = createClassKvRow(el, initialKey, initialVal);
          list.appendChild(targetRow);
        }
        const focusTarget = initialVal
          ? targetRow.querySelector('.class-kv-val')
          : targetRow.querySelector('.class-kv-key');
        if (focusTarget) {
          focusTarget.focus();
          const len = focusTarget.value.length;
          try {
            focusTarget.setSelectionRange(len, len);
          } catch (_) {}
        }
        return targetRow;
      };

      for (const spec of propSpecs) {
        const row = document.createElement('div');
        row.className = 'class-kv-row';
        row.dataset.pnProp = spec.prop;

        const keyLbl = document.createElement('span');
        keyLbl.className = 'class-kv-key-fixed';
        keyLbl.textContent = spec.prop;

        const sep = document.createElement('span');
        sep.className = 'class-kv-sep';
        sep.textContent = ':';

        const valInput = document.createElement('input');
        valInput.type = 'text';
        valInput.className = 'class-kv-val';
        valInput.value = spec.val;
        valInput.placeholder = spec.placeholder;
        valInput.spellcheck = false;
        valInput.autocomplete = 'off';
        valInput.setAttribute('aria-label', spec.prop);
        sizeKvInput(valInput, 4, 24);
        valInput.addEventListener('input', () => {
          if (valInput.value.includes(';')) {
            const parts = valInput.value.split(';');
            valInput.value = parts[0];
            sizeKvInput(valInput, 4, 24);
            const rest = parts.slice(1).join(';').trim();
            const colonIdx = rest.indexOf(':');
            if (colonIdx !== -1) {
              focusOrAddExtraRow(rest.slice(0, colonIdx).trim(), rest.slice(colonIdx + 1).trim());
            } else {
              focusOrAddExtraRow(rest, '');
            }
            syncLivePageNumber();
            return;
          }
          sizeKvInput(valInput, 4, 24);
          syncLivePageNumber();
        });
        valInput.addEventListener('keydown', (e) => {
          const mod = e.ctrlKey || e.metaKey || e.altKey;
          if ((e.key === ';' && !mod) || (e.key === 'Enter' && e.shiftKey)) {
            e.preventDefault();
            e.stopPropagation();
            focusOrAddExtraRow('', '');
            return;
          }
        });
        bindPnKeyDown(valInput);

        row.append(keyLbl, sep, valInput);
        list.appendChild(row);
      }

      for (const pair of cfg.extraPairs || []) {
        list.appendChild(createClassKvRow(el, pair.key, pair.value));
      }
      list.appendChild(createClassKvRow(el, '', ''));

      return [rangeRow, list];
    }

    function createThresholdEditorContents(el, fullCss) {
      const cfg = parseThresholdConfig(fullCss);

      const list = document.createElement('div');
      list.className = 'class-kv-list class-threshold-kv-list';

      const row = document.createElement('div');
      row.className = 'class-kv-row';

      const keyLbl = document.createElement('span');
      keyLbl.className = 'class-kv-key-fixed';
      keyLbl.textContent = 'threshold';

      const sep = document.createElement('span');
      sep.className = 'class-kv-sep';
      sep.textContent = ':';

      const valInput = document.createElement('input');
      valInput.type = 'text';
      valInput.inputMode = 'numeric';
      valInput.className = 'class-threshold-input';
      valInput.value = String(cfg.value);
      valInput.placeholder = String(THRESHOLD_DEFAULT_VALUE);
      valInput.spellcheck = false;
      valInput.autocomplete = 'off';
      valInput.setAttribute('aria-label', 'Threshold value (0 to 256)');
      sizeKvInput(valInput, 3, 6);

      const syncLiveThreshold = () => syncLiveClassEditorCss(el);

      valInput.addEventListener('input', () => {
        sizeKvInput(valInput, 3, 6);
        syncLiveThreshold();
      });

      valInput.addEventListener('keydown', (e) => {
        const mod = e.ctrlKey || e.metaKey || e.altKey;
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !mod) {
          e.preventDefault();
          e.stopPropagation();
          const step = e.shiftKey ? 10 : 1;
          const delta = e.key === 'ArrowUp' ? step : -step;
          const trimmed = valInput.value.trim();
          const baseVal = /^-?\d+$/.test(trimmed)
            ? parseInt(trimmed, 10)
            : parseThresholdConfig(el.dataset.cssText).value;
          const nextVal = clampThresholdValue(baseVal + delta, THRESHOLD_DEFAULT_VALUE);
          valInput.value = String(nextVal);
          sizeKvInput(valInput, 3, 6);
          syncLiveThreshold();
          valInput.dispatchEvent(new Event('input', { bubbles: true }));
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          finishEditingClass(el, { applyToCurrentIfNoSelection: true, cancel: false });
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          handleClassEditorEscape(el);
        }
      });

      row.append(keyLbl, sep, valInput);
      list.appendChild(row);
      return [list];
    }

    function resolveChildOverrideTargets(el, cls, fullCss) {
      if (!el || !cls || el.classList.contains('newclass') || isPageNumberClassEl(el, fullCss)) {
        return null;
      }
      const targetInfo = getClassTargetInfo(fullCss);
      const rawTargets =
        typeof getEffectiveToggleTargets === 'function' ? getEffectiveToggleTargets() : [];
      const targets = expandClassTargets(rawTargets, targetInfo);
      if (targets.length === 0) return null;

      const appliedTargets = [];
      const seenTargets = new Set();
      for (const t of targets) {
        if (!t) continue;
        const effective = getEffectiveClassState(t, cls);
        const hasMarks = hasDescendantClassMarks(t, cls, targetInfo);
        if (effective && !hasMarks) {
          if (!seenTargets.has(t)) {
            seenTargets.add(t);
            appliedTargets.push(t);
          }
        } else if (hasMarks) {
          const innerLeaves = [];
          collectEffectiveLeaves(t, cls, targetInfo, innerLeaves);
          for (const leaf of innerLeaves) {
            if (leaf.cur && leaf.el && !seenTargets.has(leaf.el)) {
              seenTargets.add(leaf.el);
              appliedTargets.push(leaf.el);
            }
          }
        }
      }
      if (appliedTargets.length === 0) return null;

      const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
      let hasNeighborOutsideTargets = false;
      for (const b of allBooks) {
        const leaves = [];
        collectEffectiveLeaves(b, cls, targetInfo, leaves);
        for (const leaf of leaves) {
          if (!leaf.cur) continue;
          const covered = appliedTargets.some((t) => t === leaf.el || t.contains(leaf.el));
          if (!covered) {
            hasNeighborOutsideTargets = true;
            break;
          }
        }
        if (hasNeighborOutsideTargets) break;
      }
      return hasNeighborOutsideTargets ? appliedTargets : null;
    }

    function expandUserClassEl(el) {
      if (!el || (!el.classList.contains('userclass') && !el.classList.contains('newclass'))) return;
      clearUserClassOverridePreview();
      const isNew = el.classList.contains('newclass');
      const full = isNew
        ? ''
        : typeof el.dataset.cssText === 'string' && el.dataset.cssText.trim()
          ? el.dataset.cssText.trim()
          : readEditableCssText(el);
      el.dataset.cssText = full;
      el.dataset.editOriginalCss = full;
      el.dataset.editOriginalDisplayName =
        typeof el.dataset.displayName === 'string' ? el.dataset.displayName : '';
      el.contentEditable = 'false';
      el.classList.remove('css-invalid');
      delete el.dataset.invalidEscapeKey;

      const customName =
        !isNew && typeof el.dataset.displayName === 'string' ? el.dataset.displayName.trim() : '';

      if (!isNew && isPageNumberClassEl(el, full)) {
        el.dataset.editMode = 'page-number';
        el.dataset.editSelector = 'page::after';
        const nameRow = createClassNameRow(el, {
          isNew: false,
          defaultName: 'numbers',
          customName,
        });
        const pnNodes = createPageNumberEditorContents(el, full);
        el.replaceChildren(nameRow, ...pnNodes);
        return;
      }

      const cls = !isNew ? el.dataset.className : '';
      const overrideTargets = !isNew ? resolveChildOverrideTargets(el, cls, full) : null;
      if (overrideTargets && overrideTargets.length > 0) {
        userClassOverrideState = {
          pill: el,
          origCls: cls,
          origCss: full,
          targets: overrideTargets,
        };
      }

      if (!isNew && isThresholdClassEl(el, full)) {
        el.dataset.editMode = 'threshold';
        el.dataset.editSelector = '';
        const nameRow = createClassNameRow(el, {
          isNew: false,
          defaultName: 'threshold',
          customName,
        });
        const threshNodes = createThresholdEditorContents(el, full);
        el.replaceChildren(nameRow, ...threshNodes);
        return;
      }

      delete el.dataset.editMode;
      const { selectorPrefix, pairs } = parseClassEditableParts(full);
      el.dataset.editSelector = selectorPrefix;

      const defaultName = isNew ? '' : shortenClassCss(full);
      const nameRow = createClassNameRow(el, {
        isNew,
        defaultName,
        customName,
      });

      const list = document.createElement('div');
      list.className = 'class-kv-list';
      for (const pair of pairs) {
        const propLower = String((pair && pair.key) || '').trim().toLowerCase();
        const parsedFilter =
          (propLower === 'filter' || propLower === 'backdrop-filter')
            ? parseCssFilterFunctions(pair.value)
            : null;
        if (parsedFilter && parsedFilter.fns.length > 0) {
          list.appendChild(createFilterGroupEl(el, pair.key.trim(), parsedFilter));
        } else {
          list.appendChild(createClassKvRow(el, pair.key, pair.value));
        }
      }
      el.replaceChildren(nameRow, list);
    }

    function collapseUserClassEl(el) {
      if (!el) return;
      const writableEl = getWritableEl();
      if (el === writableEl || el.classList.contains('writeable')) return;
      if (userClassOverrideState && userClassOverrideState.pill === el) {
        clearUserClassOverridePreview();
      }
      el.classList.remove('css-invalid');
      delete el.dataset.invalidEscapeKey;
      delete el.dataset.editMode;
      delete el.dataset.editOriginalDisplayName;
      if (el.classList.contains('newclass')) {
        delete el.dataset.cssText;
        delete el.dataset.editSelector;
        delete el.dataset.editOriginalCss;
        delete el.dataset.displayName;
        el.replaceChildren();
        return;
      }
      if (!el.classList.contains('userclass')) return;
      const full =
        typeof el.dataset.cssText === 'string'
          ? el.dataset.cssText.trim()
          : (el.textContent || '').trim();
      el.dataset.cssText = full;
      delete el.dataset.editSelector;
      el.textContent = getUserClassDisplayName(el, full);
    }

    function ensureMarginPreviewStyle() {
      if (!marginPreviewStyle || !document.head.contains(marginPreviewStyle)) {
        marginPreviewStyle = document.getElementById('margin-preview-style');
        if (!marginPreviewStyle) {
          marginPreviewStyle = document.createElement('style');
          marginPreviewStyle.id = 'margin-preview-style';
          document.head.appendChild(marginPreviewStyle);
        }
      }
      return marginPreviewStyle;
    }

    function clearMarginEditPreview() {
      booksContainer.querySelectorAll('.margin-edit-preview').forEach((el) => {
        el.classList.remove('margin-edit-preview');
      });
      if (marginPreviewStyle) {
        marginPreviewStyle.textContent = '';
      }
    }

    function sizeMarginInput(inp) {
      if (!inp) return;
      const len = (inp.value || inp.placeholder || '').length;
      inp.style.width = `${Math.max(3, Math.min(14, len + 1))}ch`;
    }

    function readMarginEditorValues(marginEl) {
      if (!marginEl) return null;
      const inputs = Array.from(marginEl.querySelectorAll('.margin-val-input'));
      if (inputs.length === 0) return null;
      return [0, 1, 2, 3].map((i) => (inputs[i] ? inputs[i].value.trim() : ''));
    }

    function applyMarginEditPreview(marginEl) {
      if (!marginEditState || !marginEl) return;
      const vals = readMarginEditorValues(marginEl);
      if (!vals) return;
      const css = buildMarginClassCss(vals, { mirrored: true });
      const styleEl = ensureMarginPreviewStyle();
      clearMarginEditPreview();
      if (!css || !marginEditState.targets || marginEditState.targets.length === 0) {
        return;
      }
      const importantCss = css.replace(/;(\s*)$/, ' !important;$1');
      const compiled = compileUserClassCss('margin-edit-preview', importantCss);
      styleEl.textContent = compiled || '';
      for (const target of marginEditState.targets) {
        if (target && booksContainer.contains(target)) {
          target.classList.add('margin-edit-preview');
        }
      }
    }

    function getScopeMarginSummary(scopeEls) {
      const marginPills = getMarginClassPills();
      const appliedPills = [];
      for (const pill of marginPills) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        const targetInfo = getClassTargetInfo(getUserClassFullCss(pill));
        if (isClassAppliedToScope(cls, targetInfo, scopeEls)) {
          appliedPills.push(pill);
        }
      }
      if (appliedPills.length === 0) {
        return {
          active: false,
          appliedPills: [],
          values: ['0', '0', '0', '0'],
          mirrored: true,
        };
      }
      const parsed = appliedPills.map((p) => extractMarginBoxValues(getUserClassFullCss(p)));
      const values = [0, 1, 2, 3].map((idx) => {
        const first = parsed[0].values[idx];
        return parsed.every((item) => item.values[idx] === first) ? first : '–';
      });
      return {
        active: true,
        appliedPills,
        values,
        mirrored: true,
      };
    }

    function renderMarginClassDisplay(marginEl, summary) {
      if (!marginEl) return;
      const writableEl = getWritableEl();
      if (marginEl === writableEl || marginEl.classList.contains('writeable')) return;

      const nameEl = document.createElement('div');
      nameEl.className = 'margin-class-name';
      nameEl.textContent = 'margin';

      const valsEl = document.createElement('div');
      valsEl.className = 'margin-class-values';
      const vals = (summary && summary.values) || ['0', '0', '0', '0'];
      for (let i = 0; i < 4; i++) {
        const chip = document.createElement('span');
        chip.className = 'margin-val-chip';
        chip.textContent = vals[i];
        valsEl.appendChild(chip);
      }

      marginEl.dataset.marginValues = vals.join('\t');
      marginEl.dataset.marginActive = summary && summary.active ? '1' : '0';
      marginEl.replaceChildren(nameEl, valsEl);
    }

    function expandMarginClassEl(marginEl) {
      if (!marginEl || !marginEl.classList.contains('marginclass')) return;
      const scopeEls = getClassScopeElements();
      const summary = getScopeMarginSummary(scopeEls);
      const rawTargets =
        typeof getEffectiveToggleTargets === 'function' ? getEffectiveToggleTargets() : [];
      const targets = expandClassTargets(rawTargets, getClassTargetInfo('margin: 0;'));

      marginEditState = {
        targets,
        originalValues: summary.values.slice(),
        mirrored: true,
        wasActive: summary.active,
      };

      const nameEl = document.createElement('div');
      nameEl.className = 'margin-class-name';
      nameEl.textContent = 'margin';

      const fieldsEl = document.createElement('div');
      fieldsEl.className = 'margin-edit-fields';

      const initialVals = summary.active
        ? summary.values.map((v) => (v === '–' ? '' : v))
        : ['0', '0', '0', '0'];

      const inputs = [];
      for (let i = 0; i < 4; i++) {
        const col = document.createElement('div');
        col.className = 'margin-val-col';

        const lbl = document.createElement('span');
        lbl.className = 'margin-val-label';
        lbl.textContent = MARGIN_FIELD_LABELS[i];

        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'margin-val-input';
        inp.value = initialVals[i];
        inp.placeholder = '0';
        inp.spellcheck = false;
        inp.autocomplete = 'off';
        inp.setAttribute('aria-label', MARGIN_FIELD_ARIA[i]);
        sizeMarginInput(inp);

        inp.addEventListener('focus', () => {
          try {
            inp.select();
          } catch (_) {}
        });

        inp.addEventListener('paste', (e) => {
          const text = e.clipboardData && e.clipboardData.getData('text/plain');
          if (!text) return;
          const parts = text.includes('\t')
            ? text.split('\t').map((s) => s.trim())
            : !text.includes('(') && /\s/.test(text.trim())
              ? text.trim().split(/\s+/)
              : null;
          if (parts && parts.length > 1) {
            e.preventDefault();
            for (let offset = 0; offset < parts.length && i + offset < 4; offset++) {
              inputs[i + offset].value = parts[offset];
              sizeMarginInput(inputs[i + offset]);
            }
            const focusIdx = Math.min(3, i + parts.length - 1);
            inputs[focusIdx].focus();
            applyMarginEditPreview(marginEl);
          }
        });

        inp.addEventListener('input', () => {
          delete marginEl.dataset.invalidEscapeKey;
          sizeMarginInput(inp);
          validateMarginEditor(marginEl);
          applyMarginEditPreview(marginEl);
        });

        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            const validation = validateMarginEditor(marginEl);
            if (validation.isValid) {
              finishEditingMarginClass(marginEl, { cancel: false });
            }
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            handleClassEditorEscape(marginEl);
            return;
          }
        });

        inputs.push(inp);
        col.append(lbl, inp);
        fieldsEl.appendChild(col);
      }

      marginEl.classList.remove('css-invalid');
      delete marginEl.dataset.invalidEscapeKey;
      marginEl.contentEditable = 'false';
      marginEl.replaceChildren(nameEl, fieldsEl);
    }

    function collapseMarginClassEl(marginEl) {
      if (!marginEl || !marginEl.classList.contains('marginclass')) return;
      const writableEl = getWritableEl();
      if (marginEl === writableEl || marginEl.classList.contains('writeable')) return;
      marginEl.classList.remove('css-invalid');
      delete marginEl.dataset.invalidEscapeKey;
      clearMarginEditPreview();
      marginEditState = null;
      renderMarginClassDisplay(marginEl, getScopeMarginSummary(getClassScopeElements()));
    }

    function ensureThresholdPreviewStyle() {
      if (!thresholdPreviewStyle || !document.head.contains(thresholdPreviewStyle)) {
        thresholdPreviewStyle = document.getElementById('threshold-preview-style');
        if (!thresholdPreviewStyle) {
          thresholdPreviewStyle = document.createElement('style');
          thresholdPreviewStyle.id = 'threshold-preview-style';
          document.head.appendChild(thresholdPreviewStyle);
        }
      }
      return thresholdPreviewStyle;
    }

    function clearThresholdEditPreview() {
      booksContainer.querySelectorAll('.threshold-edit-preview').forEach((el) => {
        el.classList.remove('threshold-edit-preview');
      });
      if (thresholdPreviewStyle) {
        thresholdPreviewStyle.textContent = '';
      }
      syncThresholdSvgFilters(userClassesStyle.textContent || '');
    }

    function readThresholdEditorValue(thresholdEl) {
      if (!thresholdEl) return null;
      const inp = thresholdEl.querySelector('.threshold-val-input');
      if (!inp) return null;
      return inp.value.trim();
    }

    function applyThresholdEditPreview(thresholdEl) {
      if (!thresholdEditState || !thresholdEl) return;
      const rawVal = readThresholdEditorValue(thresholdEl);
      if (rawVal === null) return;
      if (rawVal !== '' && !isValidThresholdInputString(rawVal)) return;
      const styleEl = ensureThresholdPreviewStyle();
      booksContainer.querySelectorAll('.threshold-edit-preview').forEach((el) => {
        el.classList.remove('threshold-edit-preview');
      });
      if (!thresholdEditState.targets || thresholdEditState.targets.length === 0) {
        styleEl.textContent = '';
        return;
      }
      let importantCss = 'filter: none !important;';
      if (rawVal !== '') {
        const v = parseInt(rawVal, 10);
        const id = `svg-threshold-${v}`;
        importantCss = `--threshold: ${v};\nfilter: url(#${id}) !important;`;
      }
      const compiled = compileUserClassCss('threshold-edit-preview', importantCss) || '';
      syncThresholdSvgFilters(`${userClassesStyle.textContent || ''}\n${compiled}`);
      styleEl.textContent = compiled;
      for (const target of thresholdEditState.targets) {
        if (target && booksContainer.contains(target)) {
          target.classList.add('threshold-edit-preview');
        }
      }
    }

    function getScopeThresholdSummary(scopeEls) {
      const thresholdPills = getThresholdClassPills();
      const appliedPills = [];
      for (const pill of thresholdPills) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        const targetInfo = getClassTargetInfo(getUserClassFullCss(pill));
        if (isClassAppliedToScope(cls, targetInfo, scopeEls)) {
          appliedPills.push(pill);
        }
      }
      if (appliedPills.length === 0) {
        return {
          active: false,
          appliedPills: [],
          value: String(THRESHOLD_DEFAULT_VALUE),
        };
      }
      const parsed = appliedPills.map((p) => parseThresholdConfig(getUserClassFullCss(p)).value);
      const first = parsed[0];
      const allSame = parsed.every((v) => v === first);
      return {
        active: true,
        appliedPills,
        value: allSame ? String(first) : '–',
      };
    }

    function renderThresholdClassDisplay(thresholdEl, summary) {
      if (!thresholdEl) return;
      const writableEl = getWritableEl();
      if (thresholdEl === writableEl || thresholdEl.classList.contains('writeable')) return;

      const nameEl = document.createElement('div');
      nameEl.className = 'threshold-class-name';
      nameEl.textContent = 'threshold';

      const valsEl = document.createElement('div');
      valsEl.className = 'threshold-class-values';
      const val = (summary && summary.value) || String(THRESHOLD_DEFAULT_VALUE);
      const chip = document.createElement('span');
      chip.className = 'threshold-val-chip';
      chip.textContent = val;
      valsEl.appendChild(chip);

      thresholdEl.dataset.thresholdValue = val;
      thresholdEl.dataset.thresholdActive = summary && summary.active ? '1' : '0';
      thresholdEl.replaceChildren(nameEl, valsEl);
    }

    function expandThresholdClassEl(thresholdEl) {
      if (!thresholdEl || !thresholdEl.classList.contains('thresholdclass')) return;
      const scopeEls = getClassScopeElements();
      const summary = getScopeThresholdSummary(scopeEls);
      const rawTargets =
        typeof getEffectiveToggleTargets === 'function' ? getEffectiveToggleTargets() : [];
      const targets = expandClassTargets(rawTargets, getClassTargetInfo(THRESHOLD_DEFAULT_CSS));

      thresholdEditState = {
        targets,
        originalValue: summary.value,
        wasActive: summary.active,
        dirty: false,
      };

      const nameEl = document.createElement('div');
      nameEl.className = 'threshold-class-name';
      nameEl.textContent = 'threshold';

      const fieldsEl = document.createElement('div');
      fieldsEl.className = 'threshold-edit-fields';

      const col = document.createElement('div');
      col.className = 'threshold-val-col';

      const initialVal = summary.active
        ? summary.value === '–'
          ? ''
          : summary.value
        : String(THRESHOLD_DEFAULT_VALUE);

      const inp = document.createElement('input');
      inp.type = 'text';
      inp.inputMode = 'numeric';
      inp.className = 'threshold-val-input';
      inp.value = initialVal;
      inp.placeholder = String(THRESHOLD_DEFAULT_VALUE);
      inp.spellcheck = false;
      inp.autocomplete = 'off';
      inp.setAttribute('aria-label', 'Threshold value (0 to 256)');
      sizeKvInput(inp, 3, 6);

      inp.addEventListener('focus', () => {
        try {
          inp.select();
        } catch (_) {}
      });

      inp.addEventListener('input', () => {
        if (thresholdEditState) thresholdEditState.dirty = true;
        delete thresholdEl.dataset.invalidEscapeKey;
        sizeKvInput(inp, 3, 6);
        validateThresholdEditor(thresholdEl);
        applyThresholdEditPreview(thresholdEl);
      });

      inp.addEventListener('keydown', (e) => {
        const mod = e.ctrlKey || e.metaKey || e.altKey;
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !mod) {
          e.preventDefault();
          e.stopPropagation();
          const step = e.shiftKey ? 10 : 1;
          const delta = e.key === 'ArrowUp' ? step : -step;
          const trimmed = inp.value.trim();
          const baseVal = /^-?\d+$/.test(trimmed)
            ? parseInt(trimmed, 10)
            : THRESHOLD_DEFAULT_VALUE;
          const nextVal = clampThresholdValue(baseVal + delta, THRESHOLD_DEFAULT_VALUE);
          inp.value = String(nextVal);
          if (thresholdEditState) thresholdEditState.dirty = true;
          delete thresholdEl.dataset.invalidEscapeKey;
          sizeKvInput(inp, 3, 6);
          validateThresholdEditor(thresholdEl);
          applyThresholdEditPreview(thresholdEl);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const validation = validateThresholdEditor(thresholdEl);
          if (validation.isValid) {
            finishEditingThresholdClass(thresholdEl, { cancel: false });
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          handleClassEditorEscape(thresholdEl);
        }
      });

      col.appendChild(inp);
      fieldsEl.appendChild(col);

      thresholdEl.classList.remove('css-invalid');
      delete thresholdEl.dataset.invalidEscapeKey;
      thresholdEl.contentEditable = 'false';
      thresholdEl.replaceChildren(nameEl, fieldsEl);
      if (initialVal !== '') {
        applyThresholdEditPreview(thresholdEl);
      }
    }

    function collapseThresholdClassEl(thresholdEl) {
      if (!thresholdEl || !thresholdEl.classList.contains('thresholdclass')) return;
      const writableEl = getWritableEl();
      if (thresholdEl === writableEl || thresholdEl.classList.contains('writeable')) return;
      thresholdEl.classList.remove('css-invalid');
      delete thresholdEl.dataset.invalidEscapeKey;
      clearThresholdEditPreview();
      thresholdEditState = null;
      renderThresholdClassDisplay(thresholdEl, getScopeThresholdSummary(getClassScopeElements()));
    }

    function getClassTargetInfoForName(cls) {
      const pill = getClassPillByName(cls);
      const css = pill ? getUserClassFullCss(pill) : '';
      return getClassTargetInfo(css);
    }

    function getNodeLevel(el) {
      if (!el || !el.classList) return -1;
      if (el.classList.contains('book')) return 0;
      if (isGroupedSignature(el)) return 1;
      if (el.classList.contains('page') && !el.classList.contains('ghost')) return 2;
      if (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR))) return 3;
      return -1;
    }

    function nodeMatchesTargetType(el, targetType) {
      if (!el) return false;
      if (targetType === 'book') return el.classList && el.classList.contains('book');
      if (targetType === 'group') return isGroupedSignature(el);
      if (targetType === 'page' || targetType === 'spread') {
        return Boolean(el.classList && el.classList.contains('page') && !el.classList.contains('ghost'));
      }
      if (targetType === 'child') {
        return el.tagName === 'IMG' || Boolean(el.matches && el.matches(INPUT_SELECTOR));
      }
      if (targetType === 'img') return el.tagName === 'IMG';
      if (targetType === 'p') return Boolean(el.matches && el.matches(INPUT_SELECTOR));
      return true;
    }

    function nodeMatchesClassTarget(el, targetInfo) {
      if (!targetInfo || targetInfo.targets.length === 0) return true;
      return targetInfo.targets.some((t) => nodeMatchesTargetType(el, t));
    }

    function canApplyClassToNode(el, targetInfo) {
      const lvl = getNodeLevel(el);
      if (lvl === -1) return false;
      if (!targetInfo || targetInfo.targets.length === 0) return true;
      if (lvl < targetInfo.maxLevel) return true;
      if (lvl === targetInfo.maxLevel) return nodeMatchesClassTarget(el, targetInfo);
      return false;
    }

    function resolveToggleTargetForClass(el, targetInfo) {
      if (!el || !booksContainer.contains(el)) return null;
      const lvl = getNodeLevel(el);
      if (lvl === -1) return null;
      if (!targetInfo || targetInfo.targets.length === 0) return el;
      if (lvl < targetInfo.maxLevel) return el;
      if (lvl === targetInfo.maxLevel) {
        return nodeMatchesClassTarget(el, targetInfo) ? el : null;
      }
      // Walk upward when the focused/selected element is deeper than the class's target level
      let cur = getParentUnit(el);
      while (cur) {
        if (canApplyClassToNode(cur, targetInfo)) return cur;
        cur = getParentUnit(cur);
      }
      return null;
    }

    function getParentUnit(el) {
      if (!el || !booksContainer.contains(el)) return null;
      const lvl = getNodeLevel(el);
      if (lvl === 3) {
        return el.closest('.page:not(.ghost)');
      }
      if (lvl === 2) {
        const sig = el.closest('.signature:not(.newsignature)');
        if (sig && !sig.classList.contains('ungrouped')) return sig;
        return el.closest('.book');
      }
      if (lvl === 1) {
        return el.closest('.book');
      }
      return null;
    }

    function getDirectSubunits(el, targetInfo) {
      if (!el) return [];
      const lvl = getNodeLevel(el);
      const maxLevel = targetInfo ? targetInfo.maxLevel : 3;
      if (lvl === -1 || lvl >= maxLevel) return [];

      if (lvl === 0) {
        const subs = [];
        const sigs = getRealSignatures(el).filter((s) => !s.classList.contains('pending-new-sig'));
        for (const sig of sigs) {
          if (isGroupedSignature(sig)) {
            if (maxLevel >= 1) subs.push(sig);
          } else if (maxLevel >= 2) {
            subs.push(...getRealPages(sig));
          }
        }
        return subs;
      }
      if (lvl === 1) {
        return maxLevel >= 2 ? getRealPages(el) : [];
      }
      if (lvl === 2) {
        if (maxLevel < 3) return [];
        const wantAll =
          !targetInfo ||
          targetInfo.targets.length === 0 ||
          targetInfo.targets.includes('child');
        const wantImg = wantAll || targetInfo.targets.includes('img');
        const wantP = wantAll || targetInfo.targets.includes('p');
        return Array.from(el.children).filter(
          (c) => (wantImg && c.tagName === 'IMG') || (wantP && c.matches && c.matches(INPUT_SELECTOR))
        );
      }
      return [];
    }

    function getEffectiveClassState(el, cls) {
      if (!el || !cls) return false;
      const notCls = getNotClassName(cls);
      let cur = el;
      while (cur && cur !== booksContainer) {
        if (cur.classList) {
          if (cur.classList.contains(cls)) return true;
          if (cur.classList.contains(notCls)) return false;
        }
        if (cur.classList && cur.classList.contains('book')) break;
        cur = cur.parentElement;
      }
      return false;
    }

    function getInheritedClassState(el, cls) {
      const parent = getParentUnit(el);
      if (!parent) return false;
      return getEffectiveClassState(parent, cls);
    }

    function hasDescendantClassMarks(el, cls, targetInfo) {
      if (!el || !cls) return false;
      const notCls = getNotClassName(cls);
      const subs = getDirectSubunits(el, targetInfo);
      for (const sub of subs) {
        if (sub.classList.contains(cls) || sub.classList.contains(notCls)) return true;
        if (hasDescendantClassMarks(sub, cls, targetInfo)) return true;
      }
      return false;
    }

    function setDirectClassState(el, cls, wantOn) {
      if (!el || !cls) return;
      const notCls = getNotClassName(cls);
      const inherited = getInheritedClassState(el, cls);
      if (wantOn) {
        el.classList.remove(notCls);
        if (!inherited) el.classList.add(cls);
        else el.classList.remove(cls);
      } else {
        el.classList.remove(cls);
        if (inherited) el.classList.add(notCls);
        else el.classList.remove(notCls);
      }
    }

    function clearDescendantClassMarks(el, cls) {
      if (!el || !cls) return;
      const notCls = getNotClassName(cls);
      const sel = `.${CSS.escape(cls)}, .${CSS.escape(notCls)}`;
      el.querySelectorAll(sel).forEach((node) => {
        node.classList.remove(cls, notCls);
      });
    }

    function collectEffectiveLeaves(node, cls, targetInfo, out) {
      const subs = getDirectSubunits(node, targetInfo);
      if (subs.length === 0) {
        out.push({ el: node, cur: getEffectiveClassState(node, cls) });
        return;
      }
      for (const sub of subs) {
        collectEffectiveLeaves(sub, cls, targetInfo, out);
      }
    }

    function getClassScopeElements() {
      if (isOverlayOpen()) return [];
      if (typeof getCurrentScopeElements === 'function') {
        const els = getCurrentScopeElements();
        if (Array.isArray(els) && els.length > 0) return els.filter(Boolean);
      }
      const curBook = getCurrentBook();
      return curBook ? [curBook] : [];
    }

    function doesClassApplyToElement(el, cls, targetInfo) {
      if (!el || !cls) return false;
      const lvl = getNodeLevel(el);
      if (lvl === -1) return false;
      const maxLevel = targetInfo ? targetInfo.maxLevel : 3;
      if (maxLevel < lvl) return false;
      if (lvl === maxLevel) {
        if (!nodeMatchesClassTarget(el, targetInfo)) return false;
        return getEffectiveClassState(el, cls);
      }
      const leaves = [];
      collectEffectiveLeaves(el, cls, targetInfo, leaves);
      return leaves.some((leaf) => leaf.cur);
    }

    function isClassAppliedToScope(cls, targetInfo, scopeEls) {
      if (!cls || !scopeEls || scopeEls.length === 0) return false;
      return scopeEls.some((el) => doesClassApplyToElement(el, cls, targetInfo));
    }

    function getVisibleUserClassElements() {
      return getUserClassElements().filter(
        (el) =>
          !el.classList.contains('class-out-of-scope') &&
          !el.classList.contains('margin-backed-hidden') &&
          !el.classList.contains('threshold-backed-hidden')
      );
    }

    function isPageSpreadApplied(page) {
      return Boolean(page && page.querySelector(':scope > img.spread-left, :scope > img.spread-right'));
    }

    function isSpreadAppliedToElement(el) {
      if (!el) return false;
      const lvl = getNodeLevel(el);
      if (lvl === 0) {
        return getBookPages(el).some(isPageSpreadApplied);
      }
      if (lvl === 1) {
        return getRealPages(el).some(isPageSpreadApplied);
      }
      if (lvl === 2) {
        return isPageSpreadApplied(el);
      }
      if (lvl === 3) {
        return Boolean(
          el.tagName === 'IMG' &&
            (el.classList.contains('spread-left') || el.classList.contains('spread-right'))
        );
      }
      return false;
    }

    function isSpreadAppliedToScope(scopeEls) {
      if (!scopeEls || scopeEls.length === 0) return false;
      return scopeEls.some((el) => isSpreadAppliedToElement(el));
    }

    function countClassPopularity(cls, targetInfo, allBooks) {
      if (!cls || !allBooks || allBooks.length === 0) return 0;
      let count = 0;
      for (const bookEl of allBooks) {
        const leaves = [];
        collectEffectiveLeaves(bookEl, cls, targetInfo, leaves);
        for (const leaf of leaves) {
          if (leaf.cur) count++;
        }
      }
      return count;
    }

    function countSpreadPopularity(allBooks) {
      if (!allBooks || allBooks.length === 0) return 0;
      let count = 0;
      for (const bookEl of allBooks) {
        for (const page of getBookPages(bookEl)) {
          if (isPageSpreadApplied(page)) count++;
        }
      }
      return count;
    }

    function syncClassGroupsUI() {
      classesContainer.querySelectorAll(':scope > .class-group-header').forEach((h) => h.remove());
      ensureMarginClass();
      ensureThresholdClass();
      ensureNewClass();
    }

    function getClassScopeWithSiblings(scopeEls) {
      if (!scopeEls || scopeEls.length === 0) return [];
      const seen = new Set();
      const result = [];
      const add = (node) => {
        if (node && !seen.has(node)) {
          seen.add(node);
          result.push(node);
        }
      };
      for (const el of scopeEls) {
        add(el);
        const parent = getParentUnit(el);
        if (!parent) {
          for (const bookEl of getVisibleBooks()) {
            add(bookEl);
          }
        } else {
          for (const sib of getDirectSubunits(parent, null)) {
            add(sib);
          }
        }
      }
      return result;
    }

    function clearClassMatchHighlights() {
      booksContainer.querySelectorAll('.class-match-highlight').forEach((el) => {
        el.classList.remove('class-match-highlight');
        el.style.removeProperty('--class-ring-shadow');
      });
      classesContainer
        .querySelectorAll('.class-color-active, [style*="--class-color"]')
        .forEach((el) => {
          el.classList.remove('class-color-active');
          el.style.removeProperty('--class-color');
        });
    }

    function syncClassMatchHighlights(popularityByKey = null) {
      clearClassMatchHighlights();
      const showOutlines = Boolean(showAllClasses && !isOverlayOpen());
      document.body.classList.toggle('view-classes-open', showOutlines);
      if (!showOutlines) return;

      const elementKeys = new Map();
      const matchedKeys = new Set();
      const keyViewCount = new Map();
      const addKey = (el, key) => {
        if (!el || !key) return;
        matchedKeys.add(key);
        let list = elementKeys.get(el);
        if (!list) {
          list = [];
          elementKeys.set(el, list);
        }
        if (!list.includes(key)) {
          list.push(key);
          keyViewCount.set(key, (keyViewCount.get(key) || 0) + 1);
        }
      };

      const classEntries = [];
      for (const pill of getUserClassElements()) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        const css = getUserClassFullCss(pill);
        const key = isMarginPositionClassCss(css)
          ? '__margin__'
          : isThresholdCss(css)
            ? '__threshold__'
            : cls;
        classEntries.push({
          cls,
          key,
          targetInfo: getClassTargetInfo(css),
        });
      }

      const inBookMode = document.body.classList.contains('mode-book');

      const highlightBookHierarchy = (bookEl, cls, targetInfo, key) => {
        if (!bookEl || !cls) return;
        if (getEffectiveClassState(bookEl, cls) && !hasDescendantClassMarks(bookEl, cls, targetInfo)) {
          addKey(bookEl, key);
          return;
        }
        for (const sig of getRealSignatures(bookEl)) {
          if (sig.classList.contains('pending-new-sig')) continue;
          if (
            isGroupedSignature(sig) &&
            getEffectiveClassState(sig, cls) &&
            !hasDescendantClassMarks(sig, cls, targetInfo)
          ) {
            addKey(sig, key);
            continue;
          }
          for (const page of getRealPages(sig)) {
            if (doesClassApplyToElement(page, cls, targetInfo)) {
              addKey(page, key);
            }
          }
        }
      };

      if (inBookMode) {
        const visibleBooks = getVisibleBooks();
        for (const bookEl of visibleBooks) {
          if (bookEl.classList.contains('pending-new-book')) continue;
          const pages = getBookPages(bookEl);
          if (pages.length > 0) {
            const spreadPages = pages.filter(isPageSpreadApplied);
            if (spreadPages.length === pages.length) {
              addKey(bookEl, '__spread__');
            } else {
              for (const p of spreadPages) addKey(p, '__spread__');
            }
          }
          for (const entry of classEntries) {
            highlightBookHierarchy(bookEl, entry.cls, entry.targetInfo, entry.key);
          }
        }
      } else {
        const curBook = getCurrentBook();
        if (curBook) {
          const pages = getBookPages(curBook);
          for (const page of pages) {
            if (isPageSpreadApplied(page)) {
              addKey(page, '__spread__');
            }
            const children = getPageEditableChildren(page);
            for (const entry of classEntries) {
              const maxLvl = entry.targetInfo ? entry.targetInfo.maxLevel : 3;
              if (maxLvl <= 2) {
                if (doesClassApplyToElement(page, entry.cls, entry.targetInfo)) {
                  addKey(page, entry.key);
                }
              } else if (children.length > 0) {
                for (const child of children) {
                  if (doesClassApplyToElement(child, entry.cls, entry.targetInfo)) {
                    addKey(child, entry.key);
                  }
                }
              } else if (getEffectiveClassState(page, entry.cls)) {
                addKey(page, entry.key);
              }
            }
          }
        }
      }

      const keyToColor = new Map();
      const orderedButtons = Array.from(
        classesContainer.querySelectorAll(
          ':scope > .spreadtoggle, :scope > .marginclass, :scope > .thresholdclass, :scope > .userclass'
        )
      );
      const matchedCandidates = [];
      const seenCandidateKeys = new Set();
      orderedButtons.forEach((btn, orderIdx) => {
        let key = '';
        if (btn === spreadBtn || btn.classList.contains('spreadtoggle')) {
          key = '__spread__';
        } else if (btn.classList.contains('marginclass')) {
          key = '__margin__';
        } else if (btn.classList.contains('thresholdclass')) {
          key = '__threshold__';
        } else if (
          btn.classList.contains('userclass') &&
          !btn.classList.contains('margin-backed-hidden') &&
          !btn.classList.contains('threshold-backed-hidden')
        ) {
          key = btn.dataset.className || '';
        }
        if (!key || !matchedKeys.has(key) || seenCandidateKeys.has(key)) return;
        seenCandidateKeys.add(key);
        const pop =
          popularityByKey && popularityByKey.has(key)
            ? popularityByKey.get(key)
            : keyViewCount.get(key) || 0;
        matchedCandidates.push({
          btn,
          key,
          popularity: pop,
          viewCount: keyViewCount.get(key) || 0,
          orderIdx,
        });
      });

      syncClassColorRegistry();

      const unassignedCandidates = matchedCandidates.filter(({ key }) => !classColorMap.has(key));
      if (unassignedCandidates.length > 0) {
        unassignedCandidates.sort((a, b) => {
          if (b.popularity !== a.popularity) return b.popularity - a.popularity;
          if (b.viewCount !== a.viewCount) return b.viewCount - a.viewCount;
          return a.orderIdx - b.orderIdx;
        });
        for (const { btn, key } of unassignedCandidates) {
          const chosenIdx = allocateNextColorIdx();
          classColorMap.set(key, chosenIdx);
          if (btn.classList.contains('userclass')) {
            btn.dataset.colorIdx = String(chosenIdx);
          }
        }
        saveClassColorMap(classColorMap);
      }

      matchedCandidates.forEach(({ btn, key }) => {
        const paletteIdx = classColorMap.get(key);
        if (typeof paletteIdx !== 'number') return;
        const color = CLASS_COLOR_PALETTE[paletteIdx % CLASS_COLOR_PALETTE.length];
        keyToColor.set(key, color);
        btn.classList.add('class-color-active');
        btn.style.setProperty('--class-color', color);
      });

      const minOffset = 2;
      const ringWidth = 2;
      const ringGap = inBookMode ? 1.5 : 2;
      const getDepth = (el) => {
        let d = 0;
        let cur = el;
        while (cur && cur !== booksContainer) {
          d++;
          cur = cur.parentElement;
        }
        return d;
      };

      const entries = Array.from(elementKeys.entries())
        .map(([el, keys]) => ({
          el,
          colors: keys.map((k) => keyToColor.get(k)).filter(Boolean),
          depth: getDepth(el),
        }))
        .filter((item) => item.colors.length > 0)
        .sort((a, b) => b.depth - a.depth);

      const extentByEl = new Map();
      for (const { el, colors } of entries) {
        let maxDescExtent = 0;
        for (const [otherEl, otherExtent] of extentByEl.entries()) {
          if (otherEl !== el && el.contains(otherEl) && otherExtent > maxDescExtent) {
            maxDescExtent = otherExtent;
          }
        }
        const baseOffset = maxDescExtent > 0 ? maxDescExtent + ringGap : minOffset;
        const shadows = [];
        let cursor = baseOffset;
        for (let idx = 0; idx < colors.length; idx++) {
          shadows.push(`0 0 0 ${cursor}px Canvas`);
          cursor += ringWidth;
          shadows.push(`0 0 0 ${cursor}px ${colors[idx]}`);
          if (idx < colors.length - 1) {
            cursor += ringGap;
          }
        }
        extentByEl.set(el, cursor);
        el.classList.add('class-match-highlight');
        el.style.setProperty('--class-ring-shadow', shadows.join(', '));
      }
    }

    function getCurrentViewScopeInfo() {
      const clsList = document.body.classList;
      if (clsList.contains('mode-book')) {
        return {
          viewKey: 'book',
          viewScopeEls: getVisibleBooks(),
        };
      }
      const mode = clsList.contains('mode-page') ? 'page' : 'spread';
      const curBook = getCurrentBook();
      const bookKey = curBook
        ? curBook.dataset.bookId ||
          curBook.dataset.bookTitle ||
          String(getVisibleBooks().indexOf(curBook))
        : '';
      return {
        viewKey: `${mode}:${bookKey}`,
        viewScopeEls: curBook ? [curBook] : [],
      };
    }

    function syncUserClassUnusedState() {
      syncClassGroupsUI();

      const scopeEls = getClassScopeElements();
      const { viewKey, viewScopeEls } = getCurrentViewScopeInfo();
      const selectedSet = new Set(getSelectedEls());
      const writableEl = getWritableEl();
      const isEditingInDrawer = Boolean(writableEl && classesContainer.contains(writableEl));
      const allBooks =
        typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();

      const sortableItems = [];

      if (spreadBtn) {
        const spreadApplies = isSpreadAppliedToScope(scopeEls);
        const spreadAppliesInView = spreadApplies || isSpreadAppliedToScope(viewScopeEls);
        spreadBtn.classList.toggle('class-unapplied', !spreadApplies);
        const showSpread = showAllClasses || spreadAppliesInView;
        spreadBtn.classList.toggle('class-out-of-scope', !showSpread);
        sortableItems.push({
          el: spreadBtn,
          inView: spreadAppliesInView,
          hidden: false,
          popularity: countSpreadPopularity(allBooks),
          displayLabel: 'spread',
          fullCss: 'spread',
          idx: -2,
        });
      }

      const marginEl = ensureMarginClass();
      if (marginEl) {
        const marginSummary = getScopeMarginSummary(scopeEls);
        const viewMarginActive =
          marginSummary.active || getScopeMarginSummary(viewScopeEls).active;
        const isEditingMargin = marginEl === writableEl || marginEl.classList.contains('writeable');
        marginEl.classList.toggle('class-unapplied', !marginSummary.active);
        const showMargin = showAllClasses || isEditingMargin || viewMarginActive;
        marginEl.classList.toggle('class-out-of-scope', !showMargin);
        renderMarginClassDisplay(marginEl, marginSummary);
        let marginPop = 0;
        for (const mp of getMarginClassPills()) {
          const mCls = mp.dataset.className;
          if (!mCls) continue;
          marginPop += countClassPopularity(mCls, getClassTargetInfo(getUserClassFullCss(mp)), allBooks);
        }
        sortableItems.push({
          el: marginEl,
          inView: viewMarginActive,
          hidden: false,
          popularity: marginPop,
          displayLabel: 'margin',
          fullCss: 'margin',
          idx: -1,
        });
      }

      const thresholdEl = ensureThresholdClass();
      if (thresholdEl) {
        const thresholdSummary = getScopeThresholdSummary(scopeEls);
        const viewThresholdActive =
          thresholdSummary.active || getScopeThresholdSummary(viewScopeEls).active;
        const isEditingThreshold =
          thresholdEl === writableEl || thresholdEl.classList.contains('writeable');
        thresholdEl.classList.toggle('class-unapplied', !thresholdSummary.active);
        const showThreshold = showAllClasses || isEditingThreshold || viewThresholdActive;
        thresholdEl.classList.toggle('class-out-of-scope', !showThreshold);
        renderThresholdClassDisplay(thresholdEl, thresholdSummary);
        let thresholdPop = 0;
        for (const tp of getThresholdClassPills()) {
          const tCls = tp.dataset.className;
          if (!tCls) continue;
          thresholdPop += countClassPopularity(
            tCls,
            getClassTargetInfo(getUserClassFullCss(tp)),
            allBooks
          );
        }
        sortableItems.push({
          el: thresholdEl,
          inView: viewThresholdActive,
          hidden: false,
          popularity: thresholdPop,
          displayLabel: 'threshold',
          fullCss: 'threshold',
          idx: -0.5,
        });
      }

      const pills = getUserClassElements();
      const sigParts = ['__spread__', '__margin__', '__threshold__'];
      pills.forEach((el, idx) => {
        const cls = el.dataset.className;
        const css = getUserClassFullCss(el);
        const targetInfo = getClassTargetInfo(css);
        const notCls = getNotClassName(cls);
        const isUsedAnywhere = Boolean(
          cls &&
            booksContainer.querySelector(`.${CSS.escape(cls)}, .${CSS.escape(notCls)}`)
        );
        el.classList.toggle('unused', !isUsedAnywhere);
        const isEditing = el === writableEl || el.classList.contains('writeable');
        const isMarginBacked = !isEditing && isMarginPositionClassCss(css);
        const isThresholdBacked = !isEditing && !isMarginBacked && isThresholdCss(css);
        el.classList.toggle('margin-backed-hidden', isMarginBacked);
        el.classList.toggle('threshold-backed-hidden', isThresholdBacked);
        if (isMarginBacked || isThresholdBacked) {
          el.classList.add('class-out-of-scope');
          sortableItems.push({
            el,
            inView: false,
            hidden: true,
            popularity: -1,
            displayLabel: '',
            fullCss: css,
            idx,
          });
          return;
        }
        if (cls) sigParts.push(cls);
        const isSelected = selectedSet.has(el);
        const appliesToCurrent = isClassAppliedToScope(cls, targetInfo, scopeEls);
        const appliesInView =
          appliesToCurrent || isClassAppliedToScope(cls, targetInfo, viewScopeEls);
        el.classList.toggle('class-unapplied', !appliesToCurrent);
        const inScope = showAllClasses || isEditing || isSelected || appliesInView;
        el.classList.toggle('class-out-of-scope', !inScope);
        const displayLabel = getUserClassDisplayName(el, css);
        sortableItems.push({
          el,
          inView: appliesInView,
          hidden: false,
          popularity: countClassPopularity(cls, targetInfo, allBooks),
          displayLabel: String(displayLabel || '').trim(),
          fullCss: String(css || '').trim(),
          idx,
        });
      });

      const classSignature = sigParts.sort().join('|');
      const needsArrange =
        !isEditingInDrawer &&
        sortableItems.length > 0 &&
        (viewKey !== lockedViewOrderKey || classSignature !== lockedClassSignature);

      if (needsArrange) {
        sortableItems.sort((a, b) => {
          if (a.hidden !== b.hidden) return a.hidden ? 1 : -1;
          if (a.inView !== b.inView) return a.inView ? -1 : 1;
          if (b.popularity !== a.popularity) return b.popularity - a.popularity;
          const cmp = a.displayLabel.localeCompare(b.displayLabel, undefined, {
            sensitivity: 'base',
            numeric: true,
          });
          if (cmp !== 0) return cmp;
          const fullCmp = a.fullCss.localeCompare(b.fullCss, undefined, {
            sensitivity: 'base',
            numeric: true,
          });
          if (fullCmp !== 0) return fullCmp;
          return a.idx - b.idx;
        });
        const newCls = getNewClassElement();
        for (const item of sortableItems) {
          if (newCls) newCls.before(item.el);
          else classesContainer.appendChild(item.el);
        }
        ensureNewClass();
        lockedViewOrderKey = viewKey;
        lockedClassSignature = classSignature;
      }

      const popularityByKey = new Map();
      for (const item of sortableItems) {
        if (item.hidden) continue;
        let key = '';
        if (item.el === spreadBtn || item.el.classList.contains('spreadtoggle')) {
          key = '__spread__';
        } else if (item.el.classList.contains('marginclass')) {
          key = '__margin__';
        } else if (item.el.classList.contains('thresholdclass')) {
          key = '__threshold__';
        } else if (item.el.classList.contains('userclass')) {
          key = item.el.dataset.className || '';
        }
        if (key) popularityByKey.set(key, item.popularity || 0);
      }

      syncClassColorRegistry();
      syncClassMatchHighlights(popularityByKey);
    }

    const PROTECTED_BOOK_SCOPE = ':is(.published, .private)';
    const UNPROTECTED_BOOK_SCOPE = ':not(.published):not(.private)';

    function isProtectedBook(bookEl) {
      if (!bookEl || !bookEl.classList || !bookEl.classList.contains('book')) return false;
      if (bookEl.classList.contains('published') || bookEl.classList.contains('private')) {
        return true;
      }
      const st = bookEl.dataset && bookEl.dataset.bookStatus;
      return st === 'published' || st === 'private';
    }

    function isClassUsedInBook(bookEl, cls) {
      if (!bookEl || !cls) return false;
      const notCls = getNotClassName(cls);
      if (bookEl.classList.contains(cls) || bookEl.classList.contains(notCls)) return true;
      return Boolean(bookEl.querySelector(`.${CSS.escape(cls)}, .${CSS.escape(notCls)}`));
    }

    function isClassUsedByProtectedBook(cls) {
      if (!cls) return false;
      const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
      return allBooks.some((b) => isProtectedBook(b) && isClassUsedInBook(b, cls));
    }

    function getPublishedClassesCss(bookEl = null) {
      const writableEl = getWritableEl();
      const rules = [];
      for (const el of getUserClassElements()) {
        const cls = el.dataset.className;
        if (!cls) continue;
        if (bookEl && !isClassUsedInBook(bookEl, cls)) continue;
        const isEditing = el === writableEl || el.classList.contains('writeable');
        const hasOrig = typeof el.dataset.editOriginalCss === 'string';
        const isOverrideEditing = Boolean(userClassOverrideState && userClassOverrideState.pill === el);
        const rawCss =
          isEditing && hasOrig && (isOverrideEditing || isClassUsedByProtectedBook(cls))
            ? el.dataset.editOriginalCss.trim()
            : getUserClassFullCss(el);
        if (rawCss) {
          const compiled = compileUserClassCss(cls, rawCss);
          if (compiled) rules.push(compiled);
        }
      }
      return rules.join('\n\n');
    }

    function syncPageNumberBounds() {
      const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
      if (!allBooks || allBooks.length === 0) return;

      const pnEntries = [];
      for (const pill of getUserClassElements()) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        const css = getUserClassFullCss(pill);
        if (cls === PAGE_NUMBER_CLASS || isPageNumberCss(css)) {
          const cfg = parsePageNumberConfig(css);
          pnEntries.push({ cls, start: cfg.start, stop: cfg.stop });
        }
      }

      for (const bookEl of allBooks) {
        const pages = getBookPages(bookEl);
        const total = pages.length;
        for (let i = 0; i < total; i++) {
          const p = pages[i];
          let hasAnyPn = false;
          let hasInRangePn = false;
          for (const entry of pnEntries) {
            if (!getEffectiveClassState(p, entry.cls)) continue;
            hasAnyPn = true;
            const outOfRange =
              (entry.start > 0 && i < entry.start) ||
              (entry.stop > 0 && i >= total - entry.stop);
            if (!outOfRange) {
              hasInRangePn = true;
              break;
            }
          }
          p.classList.toggle('page-number-out-of-range', hasAnyPn && !hasInRangePn);
        }
      }
    }

    function syncThresholdSvgFilters(compiledCss) {
      if (typeof document === 'undefined' || !document.body) return;
      const raw = String(compiledCss || '');
      const values = new Set();
      const re = /svg-threshold-(\d+)/g;
      let match;
      while ((match = re.exec(raw))) {
        const n = parseInt(match[1], 10);
        if (Number.isFinite(n) && n >= THRESHOLD_MIN && n <= THRESHOLD_MAX) {
          values.add(n);
        }
      }
      let svg = document.getElementById('threshold-svg-filters');
      if (values.size === 0) {
        if (svg) svg.remove();
        return;
      }
      const SVG_NS = 'http://www.w3.org/2000/svg';
      if (!svg) {
        svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('id', 'threshold-svg-filters');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('width', '0');
        svg.setAttribute('height', '0');
        document.body.appendChild(svg);
      }
      const wantedIds = new Set();
      for (const v of values) {
        const id = `svg-threshold-${v}`;
        wantedIds.add(id);
        if (svg.querySelector(`#${id}`)) continue;
        const filter = document.createElementNS(SVG_NS, 'filter');
        filter.setAttribute('id', id);
        filter.setAttribute('x', '0%');
        filter.setAttribute('y', '0%');
        filter.setAttribute('width', '100%');
        filter.setAttribute('height', '100%');
        filter.setAttribute('color-interpolation-filters', 'sRGB');

        const sat = document.createElementNS(SVG_NS, 'feColorMatrix');
        sat.setAttribute('type', 'saturate');
        sat.setAttribute('values', '0');

        const transfer = document.createElementNS(SVG_NS, 'feComponentTransfer');
        const table = buildThresholdTableValues(v);
        for (const tag of ['feFuncR', 'feFuncG', 'feFuncB']) {
          const fn = document.createElementNS(SVG_NS, tag);
          fn.setAttribute('type', 'discrete');
          fn.setAttribute('tableValues', table);
          transfer.appendChild(fn);
        }
        filter.append(sat, transfer);
        svg.appendChild(filter);
      }
      Array.from(svg.children).forEach((child) => {
        if (!wantedIds.has(child.id)) child.remove();
      });
    }

    function pruneUnusedUserClasses() {
      const writableEl = getWritableEl();
      const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
      let removedAny = false;
      for (const pill of getUserClassElements()) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        if (cls === PAGE_NUMBER_CLASS) continue;
        if (pill === writableEl || pill.classList.contains('writeable')) continue;
        const escCls = CSS.escape(cls);
        const isAppliedAnywhere = allBooks.some(
          (b) => b.classList.contains(cls) || Boolean(b.querySelector(`.${escCls}`))
        );
        if (!isAppliedAnywhere) {
          const notCls = getNotClassName(cls);
          if (notCls) {
            const escNot = CSS.escape(notCls);
            for (const b of allBooks) {
              if (isProtectedBook(b)) continue;
              b.classList.remove(notCls);
              b.querySelectorAll(`.${escNot}`).forEach((node) => node.classList.remove(notCls));
            }
          }
          pill.remove();
          removedAny = true;
        }
      }
      if (removedAny) {
        lockedClassSignature = '';
      }
      return removedAny;
    }

    function syncUserClassStyles() {
      pruneUnusedUserClasses();
      const writableEl = getWritableEl();
      const rules = [];
      for (const el of getUserClassElements()) {
        const cls = el.dataset.className;
        const isEditing = el === writableEl || el.classList.contains('writeable');
        const isOverrideEditing = Boolean(userClassOverrideState && userClassOverrideState.pill === el);
        if (isEditing && !isOverrideEditing) {
          el.dataset.cssText = readUserClassEditorCss(el);
        } else if (typeof el.dataset.cssText !== 'string') {
          el.dataset.cssText = readEditableCssText(el);
          el.textContent = getUserClassDisplayName(el, el.dataset.cssText);
        } else if (!isEditing) {
          el.textContent = getUserClassDisplayName(el, el.dataset.cssText);
        }
        const css = isOverrideEditing
          ? userClassOverrideState.origCss
          : getUserClassFullCss(el);
        if (cls) {
          const hasOrig = typeof el.dataset.editOriginalCss === 'string';
          if (isEditing && !isOverrideEditing && hasOrig && isClassUsedByProtectedBook(cls)) {
            const origCss = el.dataset.editOriginalCss.trim();
            if (origCss) {
              const compiledProtected = compileUserClassCss(cls, origCss, {
                bookScope: PROTECTED_BOOK_SCOPE,
              });
              if (compiledProtected) rules.push(compiledProtected);
            }
            if (css) {
              const compiledUnprotected = compileUserClassCss(cls, css, {
                bookScope: UNPROTECTED_BOOK_SCOPE,
              });
              if (compiledUnprotected) rules.push(compiledUnprotected);
            }
          } else if (css) {
            const compiled = compileUserClassCss(cls, css);
            if (compiled) rules.push(compiled);
          }
        }
      }
      const compiledAll = rules.join('\n\n');
      const previewCss = [
        thresholdPreviewStyle && typeof thresholdPreviewStyle.textContent === 'string'
          ? thresholdPreviewStyle.textContent
          : '',
        userClassPreviewStyle && typeof userClassPreviewStyle.textContent === 'string'
          ? userClassPreviewStyle.textContent
          : '',
      ]
        .filter(Boolean)
        .join('\n');
      syncThresholdSvgFilters(previewCss ? `${compiledAll}\n${previewCss}` : compiledAll);
      userClassesStyle.textContent = compiledAll;
      syncPageNumberBounds();
      syncUserClassUnusedState();
    }

    function resolveClassTarget(el) {
      if (!el || isOverlayOpen() || !booksContainer.contains(el)) return null;
      if (el.classList.contains('book')) return el;
      if (isGroupedSignature(el)) return el;
      if (el.classList.contains('page') && !el.classList.contains('ghost')) return el;
      if (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR))) return el;
      return null;
    }

    function spreadImgsMatch(a, b) {
      if (!a || !b) return false;
      if (imagesMatch(a, b)) return true;
      const srcA = a.getAttribute('src') || '';
      const srcB = b.getAttribute('src') || '';
      return Boolean(srcA && srcB && srcA === srcB);
    }

    function getPairedSpreadImg(imgEl) {
      if (!imgEl || imgEl.tagName !== 'IMG') return null;
      const isLeft = imgEl.classList.contains('spread-left');
      const isRight = imgEl.classList.contains('spread-right');
      if (!isLeft && !isRight) return null;
      const page = imgEl.parentElement;
      if (!page || !page.classList.contains('page') || page.classList.contains('ghost')) return null;
      const bookEl = page.closest('.book');
      if (!bookEl) return null;
      const spreads = getVisualSpreads(bookEl);
      for (const pair of spreads) {
        if (pair.length < 2) continue;
        if (isLeft && pair[0] === page) {
          const right = pair[1].querySelector(':scope > img.spread-right');
          if (right && spreadImgsMatch(imgEl, right)) return right;
        } else if (isRight && pair[1] === page) {
          const left = pair[0].querySelector(':scope > img.spread-left');
          if (left && spreadImgsMatch(imgEl, left)) return left;
        }
      }
      const pages = getBookPages(bookEl);
      const pageIdx = pages.indexOf(page);
      if (pageIdx !== -1) {
        const adjPage = isLeft ? pages[pageIdx + 1] : pages[pageIdx - 1];
        if (adjPage && !adjPage.classList.contains('ghost')) {
          const partnerSel = isLeft ? ':scope > img.spread-right' : ':scope > img.spread-left';
          const partner = adjPage.querySelector(partnerSel);
          if (partner && spreadImgsMatch(imgEl, partner)) return partner;
        }
      }
      return null;
    }

    function expandClassTargets(list, targetInfo = null) {
      const seen = new Set();
      const targets = [];
      const expandedInput = [];
      for (const el of list) {
        if (
          el &&
          el.classList &&
          el.classList.contains('signature') &&
          !el.classList.contains('newsignature') &&
          !isGroupedSignature(el) &&
          booksContainer.contains(el)
        ) {
          expandedInput.push(...getRealPages(el));
        } else {
          expandedInput.push(el);
        }
      }
      for (const el of expandedInput) {
        const resolved = targetInfo
          ? resolveToggleTargetForClass(el, targetInfo)
          : resolveClassTarget(el);
        if (!resolved) continue;
        if (!seen.has(resolved)) {
          seen.add(resolved);
          targets.push(resolved);
        }
      }
      const baseTargets = targets.slice();
      for (const resolved of baseTargets) {
        if (resolved.tagName === 'IMG') {
          const paired = getPairedSpreadImg(resolved);
          if (
            paired &&
            !seen.has(paired) &&
            !(paired.parentElement && seen.has(paired.parentElement)) &&
            (!targetInfo || nodeMatchesClassTarget(paired, targetInfo))
          ) {
            seen.add(paired);
            targets.push(paired);
          }
          continue;
        }
        if (resolved.classList.contains('page') && !resolved.classList.contains('ghost')) {
          const spreadImg = resolved.querySelector(':scope > img.spread-left, :scope > img.spread-right');
          if (!spreadImg) continue;
          const pairedImg = getPairedSpreadImg(spreadImg);
          if (!pairedImg) continue;
          if (!targetInfo || targetInfo.maxLevel >= 3) {
            if (
              !seen.has(pairedImg) &&
              !(pairedImg.parentElement && seen.has(pairedImg.parentElement)) &&
              (!targetInfo || nodeMatchesClassTarget(pairedImg, targetInfo))
            ) {
              seen.add(pairedImg);
              targets.push(pairedImg);
            }
          } else if (
            targetInfo.maxLevel === 2 &&
            Array.isArray(targetInfo.targets) &&
            targetInfo.targets.includes('spread')
          ) {
            const pairedPage = pairedImg.parentElement;
            if (pairedPage && !seen.has(pairedPage)) {
              seen.add(pairedPage);
              targets.push(pairedPage);
            }
          }
        }
      }
      return targets;
    }

    function getSelectedClassTargets(targetInfo = null) {
      const selectedEls = getSelectedEls();
      if (isOverlayOpen() || selectedEls.length === 0) return [];
      if (selectedEls.some((el) => classesContainer.contains(el))) return [];
      return expandClassTargets(selectedEls, targetInfo);
    }

    function applyClassToElements(className, rawTargets = null, { record = true } = {}) {
      const cls = className;
      if (!cls || isOverlayOpen()) return false;
      const targetInfo = getClassTargetInfoForName(cls);
      const source =
        Array.isArray(rawTargets) && rawTargets.length > 0
          ? rawTargets
          : typeof getEffectiveToggleTargets === 'function'
            ? getEffectiveToggleTargets()
            : [];
      const targets = expandClassTargets(source, targetInfo);
      if (targets.length === 0) return false;

      const mutate = () => {
        const affectedBooks = new Set();
        for (const el of targets) {
          const b = el.classList.contains('book') ? el : el.closest('.book');
          if (b) affectedBooks.add(b);
          clearDescendantClassMarks(el, cls);
          setDirectClassState(el, cls, true);
        }
        for (const bookEl of affectedBooks) {
          hoistClassInBook(bookEl, cls, targetInfo);
        }
        syncUserClassUnusedState();
      };

      if (record) {
        recordChange(mutate);
      } else {
        mutate();
      }
      return true;
    }

    function toggleClassOnElements(className, rawTargets = null) {
      const cls = className;
      if (!cls || isOverlayOpen()) return false;
      const targetInfo = getClassTargetInfoForName(cls);
      const source =
        Array.isArray(rawTargets) && rawTargets.length > 0
          ? rawTargets
          : typeof getEffectiveToggleTargets === 'function'
            ? getEffectiveToggleTargets()
            : [];
      const targets = expandClassTargets(source, targetInfo);
      if (targets.length === 0) return false;

      const states = targets.map((el) => ({
        el,
        effective: getEffectiveClassState(el, cls),
        hasMarks: hasDescendantClassMarks(el, cls, targetInfo),
      }));

      const anyHasMarks = states.some((s) => s.hasMarks);
      const allUniformOn = !anyHasMarks && states.every((s) => s.effective);
      const action = allUniformOn ? 'remove-all' : 'apply-all';

      recordChange(() => {
        const affectedBooks = new Set();
        for (const el of targets) {
          const b = el.classList.contains('book') ? el : el.closest('.book');
          if (b) affectedBooks.add(b);
        }
        if (action === 'apply-all') {
          for (const el of targets) {
            clearDescendantClassMarks(el, cls);
            setDirectClassState(el, cls, true);
          }
        } else {
          for (const el of targets) {
            clearDescendantClassMarks(el, cls);
            setDirectClassState(el, cls, false);
          }
        }
        for (const bookEl of affectedBooks) {
          hoistClassInBook(bookEl, cls, targetInfo);
        }
        syncUserClassUnusedState();
      });

      return true;
    }

    function pruneUnusedMarginPills() {
      return pruneUnusedUserClasses();
    }

    function findOrCreateClassPillForCss(fullCss) {
      const key = getCanonicalClassCssKey(fullCss);
      const existingMatch = key
        ? getUserClassElements().find(
            (p) => p.dataset.className && getCanonicalClassCssKey(getUserClassFullCss(p)) === key
          )
        : null;
      if (existingMatch) {
        return existingMatch.dataset.className;
      }
      const cls = generateUserClassName();
      ensureClassPillExists(cls, fullCss);
      return cls;
    }

    function applyMarginCssToTargets(targets, newCss) {
      const marginPills = getMarginClassPills();
      const affectedBooks = new Set();
      for (const el of targets) {
        const b = el.classList.contains('book') ? el : el.closest('.book');
        if (b) affectedBooks.add(b);
      }

      const removedClasses = [];
      for (const pill of marginPills) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        const tInfo = getClassTargetInfo(getUserClassFullCss(pill));
        const matchingTargets = expandClassTargets(targets, tInfo);
        let touched = false;
        for (const el of matchingTargets) {
          if (getEffectiveClassState(el, cls) || hasDescendantClassMarks(el, cls, tInfo)) {
            clearDescendantClassMarks(el, cls);
            setDirectClassState(el, cls, false);
            touched = true;
          }
        }
        if (touched) removedClasses.push({ cls, tInfo });
      }
      for (const { cls, tInfo } of removedClasses) {
        for (const bookEl of affectedBooks) {
          hoistClassInBook(bookEl, cls, tInfo);
        }
      }

      if (newCss) {
        const nextCls = findOrCreateClassPillForCss(newCss);
        const nextInfo = getClassTargetInfo(newCss);
        const validTargets = expandClassTargets(targets, nextInfo);
        for (const el of validTargets) {
          clearDescendantClassMarks(el, nextCls);
          setDirectClassState(el, nextCls, true);
        }
        for (const bookEl of affectedBooks) {
          hoistClassInBook(bookEl, nextCls, nextInfo);
        }
      }

      const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
      pruneUnusedMarginPills();
      collapseDuplicateClasses(allBooks);
      syncUserClassStyles();
    }

    function toggleMarginOnElements(rawTargets = null) {
      if (isOverlayOpen()) return false;
      const source =
        Array.isArray(rawTargets) && rawTargets.length > 0
          ? rawTargets
          : typeof getEffectiveToggleTargets === 'function'
            ? getEffectiveToggleTargets()
            : [];
      const targets = expandClassTargets(source, getClassTargetInfo('margin: 0;'));
      if (targets.length === 0) return false;

      const summary = getScopeMarginSummary(targets);
      if (summary.active) {
        const firstCss = getUserClassFullCss(summary.appliedPills[0]);
        if (firstCss) lastMarginCss = firstCss;
        recordChange(() => {
          applyMarginCssToTargets(targets, '');
        });
        return 'toggled';
      }

      let targetCss = lastMarginCss;
      if (!targetCss) {
        const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
        let bestPill = null;
        let bestPop = -1;
        for (const pill of getMarginClassPills()) {
          const cls = pill.dataset.className;
          const css = getUserClassFullCss(pill);
          if (!cls || !css) continue;
          const pop = countClassPopularity(cls, getClassTargetInfo(css), allBooks);
          if (pop > bestPop) {
            bestPop = pop;
            bestPill = pill;
          }
        }
        if (bestPill) {
          targetCss = getUserClassFullCss(bestPill);
        }
      }

      if (!targetCss) {
        return 'edit';
      }

      lastMarginCss = targetCss;
      recordChange(() => {
        applyMarginCssToTargets(targets, targetCss);
      });
      return 'toggled';
    }

    function finishEditingMarginClass(marginEl, { cancel = false } = {}) {
      if (!marginEl || finishingClassEl === marginEl) return false;
      const isCurrentlyEditable =
        marginEl === getWritableEl() ||
        marginEl.classList.contains('writeable') ||
        Boolean(marginEl.querySelector('.margin-edit-fields'));
      if (!isCurrentlyEditable) return false;
      finishingClassEl = marginEl;
      try {
        clearMarginEditPreview();
        const state = marginEditState;
        const editedValues = cancel ? null : readMarginEditorValues(marginEl);
        marginEditState = null;
        setWritable(null);
        if (!cancel && editedValues && state && state.targets && state.targets.length > 0) {
          const newCss = buildMarginClassCss(editedValues, { mirrored: true });
          if (newCss) lastMarginCss = newCss;
          recordChange(() => {
            applyMarginCssToTargets(state.targets, newCss);
          });
        } else {
          collapseMarginClassEl(marginEl);
          syncUserClassUnusedState();
        }
        if (document.activeElement && marginEl.contains(document.activeElement)) {
          document.activeElement.blur();
        }
        marginEl.blur();
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
        return !cancel;
      } finally {
        finishingClassEl = null;
      }
    }

    function applyThresholdCssToTargets(targets, newCss) {
      const thresholdPills = getThresholdClassPills();
      const affectedBooks = new Set();
      for (const el of targets) {
        const b = el.classList.contains('book') ? el : el.closest('.book');
        if (b) affectedBooks.add(b);
      }

      const removedClasses = [];
      for (const pill of thresholdPills) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        const tInfo = getClassTargetInfo(getUserClassFullCss(pill));
        const matchingTargets = expandClassTargets(targets, tInfo);
        let touched = false;
        for (const el of matchingTargets) {
          if (getEffectiveClassState(el, cls) || hasDescendantClassMarks(el, cls, tInfo)) {
            clearDescendantClassMarks(el, cls);
            setDirectClassState(el, cls, false);
            touched = true;
          }
        }
        if (touched) removedClasses.push({ cls, tInfo });
      }
      for (const { cls, tInfo } of removedClasses) {
        for (const bookEl of affectedBooks) {
          hoistClassInBook(bookEl, cls, tInfo);
        }
      }

      if (newCss) {
        const nextCls = findOrCreateClassPillForCss(newCss);
        const nextInfo = getClassTargetInfo(newCss);
        const validTargets = expandClassTargets(targets, nextInfo);
        for (const el of validTargets) {
          clearDescendantClassMarks(el, nextCls);
          setDirectClassState(el, nextCls, true);
        }
        for (const bookEl of affectedBooks) {
          hoistClassInBook(bookEl, nextCls, nextInfo);
        }
      }

      const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
      pruneUnusedUserClasses();
      collapseDuplicateClasses(allBooks);
      syncUserClassStyles();
    }

    function toggleThresholdOnElements(rawTargets = null) {
      if (isOverlayOpen()) return false;
      const source =
        Array.isArray(rawTargets) && rawTargets.length > 0
          ? rawTargets
          : typeof getEffectiveToggleTargets === 'function'
            ? getEffectiveToggleTargets()
            : [];
      const targets = expandClassTargets(source, getClassTargetInfo(THRESHOLD_DEFAULT_CSS));
      if (targets.length === 0) return false;

      const summary = getScopeThresholdSummary(targets);
      if (summary.active) {
        const firstCss = getUserClassFullCss(summary.appliedPills[0]);
        if (firstCss) lastThresholdCss = firstCss;
        recordChange(() => {
          applyThresholdCssToTargets(targets, '');
        });
        return 'toggled';
      }

      let targetCss = lastThresholdCss;
      if (!targetCss) {
        const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
        let bestPill = null;
        let bestPop = -1;
        for (const pill of getThresholdClassPills()) {
          const cls = pill.dataset.className;
          const css = getUserClassFullCss(pill);
          if (!cls || !css) continue;
          const pop = countClassPopularity(cls, getClassTargetInfo(css), allBooks);
          if (pop > bestPop) {
            bestPop = pop;
            bestPill = pill;
          }
        }
        if (bestPill) {
          targetCss = getUserClassFullCss(bestPill);
        }
      }

      if (!targetCss) {
        targetCss = THRESHOLD_DEFAULT_CSS;
      }

      lastThresholdCss = targetCss;
      recordChange(() => {
        applyThresholdCssToTargets(targets, targetCss);
      });
      return 'toggled';
    }

    function finishEditingThresholdClass(thresholdEl, { cancel = false, discardIfInvalid = false } = {}) {
      if (!thresholdEl || finishingClassEl === thresholdEl) return false;
      const isCurrentlyEditable =
        thresholdEl === getWritableEl() ||
        thresholdEl.classList.contains('writeable') ||
        Boolean(thresholdEl.querySelector('.threshold-edit-fields'));
      if (!isCurrentlyEditable) return false;
      finishingClassEl = thresholdEl;
      try {
        let shouldCancel = cancel;
        let rawVal = null;
        if (!shouldCancel) {
          const validation = validateThresholdEditor(thresholdEl);
          if (!validation.isValid) {
            if (discardIfInvalid) {
              shouldCancel = true;
            } else {
              if (validation.input) {
                validation.input.focus();
                const len = validation.input.value.length;
                try {
                  validation.input.setSelectionRange(len, len);
                } catch (_) {}
              }
              return false;
            }
          } else {
            rawVal = readThresholdEditorValue(thresholdEl);
          }
        }
        clearThresholdEditPreview();
        const state = thresholdEditState;
        thresholdEditState = null;
        setWritable(null);
        const keepMixedUnchanged =
          rawVal === '' && state && state.originalValue === '–' && !state.dirty;
        if (
          !shouldCancel &&
          !keepMixedUnchanged &&
          rawVal !== null &&
          state &&
          state.targets &&
          state.targets.length > 0
        ) {
          const newCss = rawVal === '' ? '' : buildThresholdCss(parseInt(rawVal, 10));
          if (newCss) lastThresholdCss = newCss;
          recordChange(() => {
            applyThresholdCssToTargets(state.targets, newCss);
          });
        } else {
          collapseThresholdClassEl(thresholdEl);
          syncUserClassUnusedState();
        }
        if (document.activeElement && thresholdEl.contains(document.activeElement)) {
          document.activeElement.blur();
        }
        thresholdEl.blur();
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
        return !shouldCancel;
      } finally {
        finishingClassEl = null;
      }
    }

    function syncClassSelectionUI() {
      const pills = getUserClassElements();
      const selectedEls = getSelectedEls();

      if (classesBtn) {
        classesBtn.classList.toggle('classes-open', showAllClasses);
        if (typeof classesBtn.setAttribute === 'function') {
          classesBtn.setAttribute('aria-pressed', showAllClasses ? 'true' : 'false');
          classesBtn.setAttribute('aria-expanded', showAllClasses ? 'true' : 'false');
        }
        const drawerEl = classesBtn.closest && classesBtn.closest('.classes-drawer');
        if (drawerEl) {
          drawerEl.classList.toggle('open', showAllClasses);
        }
      }

      for (const pill of pills) {
        pill.classList.toggle('selected', selectedEls.includes(pill));
      }
      syncUserClassUnusedState();
    }

    function removeUserClassEverywhere(className) {
      if (!className) return { removedFromBooks: false, canRemovePill: true };
      const notCls = getNotClassName(className);
      const sel = `.${CSS.escape(className)}, .${CSS.escape(notCls)}`;
      let removedFromBooks = false;
      const allBooks = typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
      for (const bookEl of allBooks) {
        if (isProtectedBook(bookEl)) continue;
        if (bookEl.classList.contains(className) || bookEl.classList.contains(notCls)) {
          bookEl.classList.remove(className, notCls);
          removedFromBooks = true;
        }
        bookEl.querySelectorAll(sel).forEach((el) => {
          el.classList.remove(className, notCls);
          removedFromBooks = true;
        });
      }
      const canRemovePill = !isClassUsedByProtectedBook(className);
      return { removedFromBooks, canRemovePill };
    }

    function ensureClassPillExists(className, css) {
      let pill = getClassPillByName(className);
      if (!pill) {
        pill = document.createElement('div');
        pill.className = 'userclass';
        pill.dataset.className = className;
        pill.contentEditable = 'false';
        pill.dataset.cssText = (css || '').trim();
        pill.textContent = getUserClassDisplayName(pill, pill.dataset.cssText);
        const newCls = classesContainer.querySelector(':scope > .newclass');
        if (newCls) newCls.before(pill);
        else classesContainer.appendChild(pill);
      }
      return pill;
    }

    let finishingClassEl = null;

    function finishEditingClass(
      activeClass,
      { applyToCurrentIfNoSelection = false, cancel = false, discardIfInvalid = false } = {}
    ) {
      if (!activeClass || finishingClassEl === activeClass) return false;
      if (activeClass.classList.contains('marginclass')) {
        return finishEditingMarginClass(activeClass, { cancel });
      }
      if (activeClass.classList.contains('thresholdclass')) {
        return finishEditingThresholdClass(activeClass, { cancel, discardIfInvalid });
      }
      const isNew = activeClass.classList.contains('newclass');
      const isCurrentlyEditable =
        activeClass === getWritableEl() ||
        activeClass.classList.contains('writeable') ||
        activeClass.isContentEditable ||
        Boolean(activeClass.querySelector('.class-kv-list'));
      if (!isNew && !isCurrentlyEditable) return false;
      finishingClassEl = activeClass;
      try {
        let shouldCancel = cancel;
        let validation = null;
        if (!shouldCancel) {
          validation = syncClassEditorValidation(activeClass);
          if (!validation.isEmpty && !validation.isValid) {
            if (discardIfInvalid) {
              shouldCancel = true;
            } else {
              focusFirstInvalidKvInput(activeClass, validation);
              return false;
            }
          }
        }
        if (shouldCancel) {
          if (userClassOverrideState && userClassOverrideState.pill === activeClass) {
            clearUserClassOverridePreview();
          }
          const originalCss =
            typeof activeClass.dataset.editOriginalCss === 'string'
              ? activeClass.dataset.editOriginalCss
              : typeof activeClass.dataset.cssText === 'string'
                ? activeClass.dataset.cssText.trim()
                : '';
          const originalDisplayName =
            typeof activeClass.dataset.editOriginalDisplayName === 'string'
              ? activeClass.dataset.editOriginalDisplayName
              : '';
          activeClass.classList.remove('css-invalid');
          delete activeClass.dataset.invalidEscapeKey;
          delete activeClass.dataset.editMode;
          delete activeClass.dataset.editOriginalDisplayName;
          setWritable(null);
          if (isNew) {
            delete activeClass.dataset.cssText;
            delete activeClass.dataset.editSelector;
            delete activeClass.dataset.editOriginalCss;
            delete activeClass.dataset.displayName;
            activeClass.replaceChildren();
            activeClass.contentEditable = 'false';
          } else {
            activeClass.dataset.cssText = originalCss;
            if (originalDisplayName) activeClass.dataset.displayName = originalDisplayName;
            else delete activeClass.dataset.displayName;
            delete activeClass.dataset.editOriginalCss;
            activeClass.contentEditable = 'false';
            collapseUserClassEl(activeClass);
            syncUserClassStyles();
          }
          if (document.activeElement && activeClass.contains(document.activeElement)) {
            document.activeElement.blur();
          }
          activeClass.blur();
          const sel = window.getSelection();
          if (sel) sel.removeAllRanges();
          return false;
        }
        const overrideState =
          userClassOverrideState && userClassOverrideState.pill === activeClass
            ? {
                origCls: userClassOverrideState.origCls,
                origCss: userClassOverrideState.origCss,
                targets: userClassOverrideState.targets.filter(
                  (t) => t && booksContainer.contains(t)
                ),
              }
            : null;
        if (overrideState) {
          clearUserClassOverridePreview();
        }
        const originalCss =
          typeof activeClass.dataset.editOriginalCss === 'string'
            ? activeClass.dataset.editOriginalCss.trim()
            : '';
        const originalDisplayName =
          typeof activeClass.dataset.editOriginalDisplayName === 'string'
            ? activeClass.dataset.editOriginalDisplayName.trim()
            : '';
        const editedDisplayNameRaw = readUserClassEditorName(activeClass);
        let fullCss = validation ? validation.fullCss : readUserClassEditorCss(activeClass);
        const empty = validation ? validation.isEmpty || !fullCss : !fullCss;
        const defaultLabel = shortenClassCss(fullCss) || '';
        const nextDisplayName =
          editedDisplayNameRaw && editedDisplayNameRaw !== defaultLabel ? editedDisplayNameRaw : '';
        activeClass.classList.remove('css-invalid');
        delete activeClass.dataset.invalidEscapeKey;
        delete activeClass.dataset.editMode;
        delete activeClass.dataset.editOriginalCss;
        delete activeClass.dataset.editOriginalDisplayName;
        setWritable(null);
        if (isNew) {
          if (!empty && fullCss) {
            const targetInfo = getClassTargetInfo(fullCss);
            let classTargets = getSelectedClassTargets(targetInfo);
            if (
              classTargets.length === 0 &&
              applyToCurrentIfNoSelection &&
              typeof getEffectiveToggleTargets === 'function'
            ) {
              classTargets = getEffectiveToggleTargets();
            }
            let createdName = null;
            recordChange(() => {
              const newKey = getCanonicalClassCssKey(fullCss);
              const existingMatch = newKey
                ? getUserClassElements().find(
                    (p) =>
                      p !== activeClass &&
                      p.dataset.className &&
                      getCanonicalClassCssKey(getUserClassFullCss(p)) === newKey
                  )
                : null;
              const className = existingMatch
                ? existingMatch.dataset.className
                : generateUserClassName();
              createdName = className;
              if (existingMatch) {
                if (nextDisplayName) {
                  existingMatch.dataset.displayName = nextDisplayName;
                  existingMatch.textContent = getUserClassDisplayName(existingMatch);
                }
                delete activeClass.dataset.cssText;
                delete activeClass.dataset.editSelector;
                delete activeClass.dataset.displayName;
                activeClass.replaceChildren();
              } else {
                activeClass.classList.remove('newclass');
                activeClass.classList.add('userclass');
                activeClass.dataset.className = className;
                activeClass.dataset.cssText = fullCss;
                if (nextDisplayName) activeClass.dataset.displayName = nextDisplayName;
                else delete activeClass.dataset.displayName;
                collapseUserClassEl(activeClass);
              }
              const validTargets = expandClassTargets(classTargets, targetInfo);
              const affectedBooks = new Set();
              for (const ct of validTargets) {
                clearDescendantClassMarks(ct, className);
                setDirectClassState(ct, className, true);
                const b = ct.classList.contains('book') ? ct : ct.closest('.book');
                if (b) affectedBooks.add(b);
              }
              for (const b of affectedBooks) {
                hoistClassInBook(b, className, targetInfo);
              }
              ensureNewClass();
              syncUserClassStyles();
            });
            activeClass.contentEditable = 'false';
          } else {
            delete activeClass.dataset.cssText;
            delete activeClass.dataset.editSelector;
            delete activeClass.dataset.displayName;
            activeClass.replaceChildren();
            activeClass.contentEditable = 'false';
          }
        } else if (overrideState && overrideState.targets.length > 0) {
          const editedCls = overrideState.origCls;
          const oldKey = getCanonicalClassCssKey(originalCss);
          const newKey = empty ? '' : getCanonicalClassCssKey(fullCss);
          const cssChanged = empty
            ? true
            : oldKey || newKey
              ? oldKey !== newKey
              : fullCss !== originalCss;

          if (!cssChanged) {
            activeClass.dataset.cssText = originalCss;
            if (nextDisplayName !== originalDisplayName) {
              recordChange(() => {
                if (nextDisplayName) activeClass.dataset.displayName = nextDisplayName;
                else delete activeClass.dataset.displayName;
                activeClass.contentEditable = 'false';
                collapseUserClassEl(activeClass);
                syncUserClassStyles();
              });
            } else {
              if (originalDisplayName) activeClass.dataset.displayName = originalDisplayName;
              else delete activeClass.dataset.displayName;
              activeClass.contentEditable = 'false';
              collapseUserClassEl(activeClass);
              syncUserClassStyles();
            }
          } else {
            recordChange(() => {
              // Keep the parent's original class pill completely intact for neighbors
              activeClass.dataset.cssText = originalCss;
              if (originalDisplayName) activeClass.dataset.displayName = originalDisplayName;
              else delete activeClass.dataset.displayName;
              activeClass.contentEditable = 'false';
              collapseUserClassEl(activeClass);

              const affectedBooks = new Set();
              const oldTargetInfo = getClassTargetInfo(originalCss);
              for (const t of overrideState.targets) {
                clearDescendantClassMarks(t, editedCls);
                setDirectClassState(t, editedCls, false);
                const b = t.classList.contains('book') ? t : t.closest('.book');
                if (b) affectedBooks.add(b);
              }
              for (const b of affectedBooks) {
                hoistClassInBook(b, editedCls, oldTargetInfo);
              }

              if (!empty && fullCss) {
                const existingMatch = newKey
                  ? getUserClassElements().find(
                      (p) =>
                        p !== activeClass &&
                        p.dataset.className &&
                        getCanonicalClassCssKey(getUserClassFullCss(p)) === newKey
                    )
                  : null;
                let forkedCls;
                if (existingMatch) {
                  forkedCls = existingMatch.dataset.className;
                } else {
                  forkedCls = generateUserClassName();
                  const forkedPill = document.createElement('div');
                  forkedPill.className = 'userclass';
                  forkedPill.dataset.className = forkedCls;
                  forkedPill.contentEditable = 'false';
                  forkedPill.dataset.cssText = fullCss;
                  if (nextDisplayName && nextDisplayName !== originalDisplayName) {
                    forkedPill.dataset.displayName = nextDisplayName;
                  }
                  forkedPill.textContent = getUserClassDisplayName(forkedPill, fullCss);
                  activeClass.after(forkedPill);
                }
                const newTargetInfo = getClassTargetInfo(fullCss);
                const validTargets = expandClassTargets(overrideState.targets, newTargetInfo);
                for (const t of validTargets) {
                  clearDescendantClassMarks(t, forkedCls);
                  setDirectClassState(t, forkedCls, true);
                  const b = t.classList.contains('book') ? t : t.closest('.book');
                  if (b) affectedBooks.add(b);
                }
                for (const b of affectedBooks) {
                  hoistClassInBook(b, forkedCls, newTargetInfo);
                }
              }

              const allBooks =
                typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
              collapseDuplicateClasses(allBooks);
              pruneUnusedUserClasses();
              syncUserClassStyles();
              syncClassSelectionUI();
            });
          }
        } else if (!empty && fullCss) {
          const editedCls = activeClass.dataset.className;
          const isProtectedClass = Boolean(editedCls && isClassUsedByProtectedBook(editedCls));
          const oldKey = getCanonicalClassCssKey(originalCss);
          const newKey = getCanonicalClassCssKey(fullCss);
          const cssChanged = oldKey || newKey ? oldKey !== newKey : fullCss !== originalCss;

          if (isProtectedClass && cssChanged) {
            // Copy-on-write: keep original class intact for published/private books,
            // and fork (or reuse) a separate class for non-published books.
            let forkedCls = null;
            recordChange(() => {
              activeClass.dataset.cssText = originalCss;
              if (originalDisplayName) activeClass.dataset.displayName = originalDisplayName;
              else delete activeClass.dataset.displayName;
              activeClass.contentEditable = 'false';
              collapseUserClassEl(activeClass);

              const existingMatch = newKey
                ? getUserClassElements().find(
                    (p) =>
                      p !== activeClass &&
                      p.dataset.className &&
                      getCanonicalClassCssKey(getUserClassFullCss(p)) === newKey
                  )
                : null;

              if (existingMatch) {
                forkedCls = existingMatch.dataset.className;
              } else {
                forkedCls = generateUserClassName();
                const forkedPill = document.createElement('div');
                forkedPill.className = 'userclass';
                forkedPill.dataset.className = forkedCls;
                forkedPill.contentEditable = 'false';
                forkedPill.dataset.cssText = fullCss;
                if (nextDisplayName) forkedPill.dataset.displayName = nextDisplayName;
                forkedPill.textContent = getUserClassDisplayName(forkedPill, fullCss);
                activeClass.after(forkedPill);
              }

              const oldTargetInfo = getClassTargetInfo(originalCss);
              const newTargetInfo = getClassTargetInfo(fullCss);
              const notEditedCls = getNotClassName(editedCls);
              const notForkedCls = getNotClassName(forkedCls);
              const editedSel = `.${CSS.escape(editedCls)}, .${CSS.escape(notEditedCls)}`;
              const allBooks =
                typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();

              for (const b of allBooks) {
                if (isProtectedBook(b) || !isClassUsedInBook(b, editedCls)) continue;
                // Canonicalize to positive-only before swapping so no conflicting not- marks remain
                hoistClassInBook(b, editedCls, oldTargetInfo);
                if (b.classList.contains(editedCls)) {
                  b.classList.remove(editedCls, notEditedCls, notForkedCls);
                  b.classList.add(forkedCls);
                } else if (b.classList.contains(notEditedCls)) {
                  b.classList.remove(notEditedCls);
                }
                b.querySelectorAll(editedSel).forEach((node) => {
                  const hadOn = node.classList.contains(editedCls);
                  node.classList.remove(editedCls, notEditedCls);
                  if (hadOn) {
                    node.classList.remove(notForkedCls);
                    node.classList.add(forkedCls);
                  }
                });
                hoistClassInBook(b, forkedCls, newTargetInfo);
              }

              collapseDuplicateClasses(allBooks);
              syncUserClassStyles();
            });
          } else {
            recordChange(() => {
              activeClass.dataset.cssText = isProtectedClass ? originalCss || fullCss : fullCss;
              if (nextDisplayName) activeClass.dataset.displayName = nextDisplayName;
              else delete activeClass.dataset.displayName;
              activeClass.contentEditable = 'false';
              collapseUserClassEl(activeClass);
              if (editedCls) {
                const editedTargetInfo = getClassTargetInfo(activeClass.dataset.cssText);
                const allBooks =
                  typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
                for (const b of allBooks) {
                  if (isProtectedBook(b)) continue;
                  hoistClassInBook(b, editedCls, editedTargetInfo);
                }
                collapseDuplicateClasses(allBooks);
              }
              syncUserClassStyles();
            });
          }
        } else {
          const clsName = activeClass.dataset.className;
          if (clsName && isClassUsedByProtectedBook(clsName)) {
            recordChange(() => {
              activeClass.dataset.cssText = originalCss;
              activeClass.contentEditable = 'false';
              collapseUserClassEl(activeClass);
              removeUserClassEverywhere(clsName);
              syncUserClassStyles();
            });
          } else {
            recordChange(() => {
              removeUserClassEverywhere(clsName);
              activeClass.remove();
              syncUserClassStyles();
            });
          }
        }
        if (document.activeElement && activeClass.contains(document.activeElement)) {
          document.activeElement.blur();
        }
        activeClass.blur();
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
        return true;
      } finally {
        finishingClassEl = null;
      }
    }

    function findOrEnsurePageNumberClass() {
      for (const pill of getUserClassElements()) {
        const cls = pill.dataset.className;
        const css = getUserClassFullCss(pill);
        if (cls === PAGE_NUMBER_CLASS || /counter\(\s*book-page\s*\)/i.test(css)) {
          if (cls === PAGE_NUMBER_CLASS && (!css || !css.includes(':'))) {
            pill.dataset.cssText = PAGE_NUMBER_DEFAULT_CSS;
            collapseUserClassEl(pill);
          } else if (css && !css.includes('{')) {
            pill.dataset.cssText = `page::after {\n${css}\n}`;
            collapseUserClassEl(pill);
          }
          return cls;
        }
      }
      ensureClassPillExists(PAGE_NUMBER_CLASS, PAGE_NUMBER_DEFAULT_CSS);
      return PAGE_NUMBER_CLASS;
    }

    function findOrEnsureThresholdClass() {
      for (const pill of getUserClassElements()) {
        const cls = pill.dataset.className;
        const css = getUserClassFullCss(pill);
        if (cls === THRESHOLD_CLASS || isThresholdCss(css)) {
          if (cls === THRESHOLD_CLASS && !isThresholdCss(css)) {
            pill.dataset.cssText = THRESHOLD_DEFAULT_CSS;
            collapseUserClassEl(pill);
          }
          return cls;
        }
      }
      ensureClassPillExists(THRESHOLD_CLASS, THRESHOLD_DEFAULT_CSS);
      return THRESHOLD_CLASS;
    }

    function getPageEditableChildren(page) {
      if (!page || page.classList.contains('ghost')) return [];
      return Array.from(page.children).filter(
        (c) => c.tagName === 'IMG' || Boolean(c.matches && c.matches(INPUT_SELECTOR))
      );
    }

    function hoistClassInBook(bookEl, cls, targetInfo) {
      if (!bookEl || !cls) return false;
      const notCls = getNotClassName(cls);
      const maxLevel = targetInfo ? targetInfo.maxLevel : 3;

      const beforeSnapshot = new Set();
      let beforeHadNot = false;
      const captureMarked = (node) => {
        if (node.classList.contains(cls)) beforeSnapshot.add(node);
        if (node.classList.contains(notCls)) beforeHadNot = true;
      };
      captureMarked(bookEl);
      bookEl
        .querySelectorAll(`.${CSS.escape(cls)}, .${CSS.escape(notCls)}`)
        .forEach((n) => captureMarked(n));

      const clearAllMarksInBook = () => {
        bookEl.classList.remove(cls, notCls);
        bookEl
          .querySelectorAll(`.${CSS.escape(cls)}, .${CSS.escape(notCls)}`)
          .forEach((n) => n.classList.remove(cls, notCls));
      };

      const afterMarked = new Set();
      const markNode = (node) => {
        node.classList.add(cls);
        afterMarked.add(node);
      };

      const diffChanged = () => {
        if (beforeHadNot || beforeSnapshot.size !== afterMarked.size) return true;
        for (const item of afterMarked) {
          if (!beforeSnapshot.has(item)) return true;
        }
        return false;
      };

      if (maxLevel === 0) {
        const bookOn = getEffectiveClassState(bookEl, cls);
        clearAllMarksInBook();
        if (bookOn) markNode(bookEl);
        return diffChanged();
      }

      const sigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));

      if (maxLevel === 1) {
        const groupedSigs = sigs.filter((s) => isGroupedSignature(s));
        if (groupedSigs.length === 0) {
          const bookOn = getEffectiveClassState(bookEl, cls);
          clearAllMarksInBook();
          if (bookOn) markNode(bookEl);
          return diffChanged();
        }
        const sigStates = groupedSigs.map((sig) => ({
          el: sig,
          on: getEffectiveClassState(sig, cls),
        }));
        const bookAllOn = sigStates.every((s) => s.on);
        clearAllMarksInBook();
        if (bookAllOn) {
          markNode(bookEl);
        } else {
          for (const s of sigStates) {
            if (s.on) markNode(s.el);
          }
        }
        return diffChanged();
      }

      if (maxLevel === 2) {
        const directUnits = [];
        for (const sig of sigs) {
          const pageInfos = getRealPages(sig).map((page) => ({
            el: page,
            on: getEffectiveClassState(page, cls),
          }));
          if (isGroupedSignature(sig)) {
            const sigAllOn =
              pageInfos.length > 0
                ? pageInfos.every((p) => p.on)
                : getEffectiveClassState(sig, cls);
            directUnits.push({
              kind: 'group',
              el: sig,
              pages: pageInfos,
              allOn: sigAllOn,
            });
          } else {
            for (const pInfo of pageInfos) {
              directUnits.push({
                kind: 'page',
                el: pInfo.el,
                page: pInfo,
                allOn: pInfo.on,
              });
            }
          }
        }

        const bookAllOn =
          directUnits.length > 0
            ? directUnits.every((u) => u.allOn)
            : getEffectiveClassState(bookEl, cls);

        clearAllMarksInBook();
        if (bookAllOn) {
          markNode(bookEl);
        } else {
          for (const unit of directUnits) {
            if (unit.kind === 'group') {
              if (unit.allOn) {
                markNode(unit.el);
              } else {
                for (const pInfo of unit.pages) {
                  if (pInfo.on) markNode(pInfo.el);
                }
              }
            } else if (unit.allOn) {
              markNode(unit.el);
            }
          }
        }
        return diffChanged();
      }

      // maxLevel === 3: canonical bottom-up positive-only placement across book/group/page/child
      const desired = new Map();
      const directUnits = [];

      const inspectPage = (page) => {
        const children = getDirectSubunits(page, targetInfo);
        if (children.length > 0) {
          let allOn = true;
          for (const child of children) {
            const on = getEffectiveClassState(child, cls);
            desired.set(child, on);
            if (!on) allOn = false;
          }
          return { el: page, children, hasChildren: true, allOn };
        }
        const pageOn = getEffectiveClassState(page, cls);
        desired.set(page, pageOn);
        return { el: page, children: [], hasChildren: false, allOn: pageOn };
      };

      for (const sig of sigs) {
        const pageInfos = getRealPages(sig).map(inspectPage);
        if (isGroupedSignature(sig)) {
          const sigAllOn =
            pageInfos.length > 0
              ? pageInfos.every((p) => p.allOn)
              : getEffectiveClassState(sig, cls);
          directUnits.push({
            kind: 'group',
            el: sig,
            pages: pageInfos,
            allOn: sigAllOn,
          });
        } else {
          for (const pInfo of pageInfos) {
            directUnits.push({
              kind: 'page',
              el: pInfo.el,
              page: pInfo,
              allOn: pInfo.allOn,
            });
          }
        }
      }

      const bookAllOn =
        directUnits.length > 0
          ? directUnits.every((u) => u.allOn)
          : getEffectiveClassState(bookEl, cls);

      clearAllMarksInBook();
      if (bookAllOn) {
        markNode(bookEl);
      } else {
        for (const unit of directUnits) {
          if (unit.kind === 'group') {
            if (unit.allOn) {
              markNode(unit.el);
            } else {
              for (const pInfo of unit.pages) {
                if (pInfo.allOn) {
                  markNode(pInfo.el);
                } else if (pInfo.hasChildren) {
                  for (const child of pInfo.children) {
                    if (desired.get(child) === true) markNode(child);
                  }
                }
              }
            }
          } else {
            const pInfo = unit.page;
            if (pInfo.allOn) {
              markNode(pInfo.el);
            } else if (pInfo.hasChildren) {
              for (const child of pInfo.children) {
                if (desired.get(child) === true) markNode(child);
              }
            }
          }
        }
      }
      return diffChanged();
    }

    function getLegacyElementWrapperInfo(rawCss) {
      const raw = String(rawCss || '').trim();
      if (!raw || !raw.includes('{')) return null;
      const { topDecls, blocks } = parseClassRuleBlocks(raw);
      if (blocks.length === 0) return null;
      const foundTokens = new Set();
      for (const block of blocks) {
        for (const sel of block.selectors) {
          const clean = String(sel || '').trim().toLowerCase();
          if (clean === 'img' || clean === 'p' || clean === 'child' || clean === '*' || clean === ':is(img, p)') {
            foundTokens.add(clean);
          } else {
            return null;
          }
        }
      }
      const bodies = [];
      if (topDecls.length > 0) bodies.push(...topDecls);
      for (const block of blocks) {
        if (block.body) bodies.push(block.body);
      }
      const bareCss = bodies.join('\n').trim();
      if (!bareCss) return null;
      const onlyImg = foundTokens.size === 1 && foundTokens.has('img');
      const onlyP = foundTokens.size === 1 && foundTokens.has('p');
      return { bareCss, onlyImg, onlyP };
    }

    function migrateLegacyClassesAndPageNumbers(specificBooks = null) {
      const books = Array.isArray(specificBooks)
        ? specificBooks.filter(Boolean)
        : typeof getAllBooks === 'function'
          ? getAllBooks()
          : getVisibleBooks();
      let didMigrate = false;

      // 1. Ensure existing page numbering and threshold control exist and migrate published/legacy page-number books
      const pageNumCls = findOrEnsurePageNumberClass();
      ensureThresholdClass();
      const notPageNumCls = getNotClassName(pageNumCls);
      for (const bookEl of books) {
        const alreadyMigrated =
          bookEl.classList.contains(pageNumCls) ||
          bookEl.classList.contains(notPageNumCls) ||
          Boolean(bookEl.querySelector(`.${CSS.escape(pageNumCls)}, .${CSS.escape(notPageNumCls)}`));
        const hasLegacyNoNum = Boolean(
          bookEl.querySelector('.page.no-page-number, .page[data-no-page-number="1"]')
        );
        if (!alreadyMigrated && hasLegacyNoNum) {
          const pages = getBookPages(bookEl);
          if (pages.length > 0) {
            bookEl.classList.add(pageNumCls);
            pages.forEach((p, idx) => {
              const isEdge = idx < 2 || idx >= pages.length - 2;
              const isExcluded =
                isEdge ||
                p.classList.contains('no-page-number') ||
                p.dataset.noPageNumber === '1';
              if (isExcluded) {
                p.classList.add(notPageNumCls);
              }
              p.classList.remove('no-page-number');
              delete p.dataset.noPageNumber;
              delete p.dataset.pageNumber;
            });
            didMigrate = true;
          }
        } else if (hasLegacyNoNum) {
          bookEl.querySelectorAll('.page.no-page-number, .page[data-no-page-number="1"]').forEach((p) => {
            p.classList.add(notPageNumCls);
            p.classList.remove('no-page-number');
            delete p.dataset.noPageNumber;
            delete p.dataset.pageNumber;
          });
          didMigrate = true;
        }
      }

      // 2. Unwrap element-typed legacy wrappers (img { ... }, p { ... }, img, p { ... }) into
      //    descendant-level bare declarations while preserving exact element membership,
      //    then normalize placement bottom-up across all books.
      const allBooks =
        typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();
      const normalizeCandidates = new Set();

      if (pageNumCls) {
        normalizeCandidates.add(pageNumCls);
      }

      for (const pill of getUserClassElements()) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        normalizeCandidates.add(cls);
        if (cls === pageNumCls) continue;
        if (isClassUsedByProtectedBook(cls)) continue;
        const fullCss = getUserClassFullCss(pill);
        if (!fullCss) continue;

        const legacyWrap = getLegacyElementWrapperInfo(fullCss);
        if (legacyWrap) {
          const notCls = getNotClassName(cls);
          if (legacyWrap.onlyImg || legacyWrap.onlyP) {
            // Preserve exact per-element membership before removing element-type filter
            for (const bookEl of allBooks) {
              if (isProtectedBook(bookEl)) continue;
              const matchedLeaves = [];
              for (const page of getBookPages(bookEl)) {
                for (const child of getPageEditableChildren(page)) {
                  const matchesOldType = legacyWrap.onlyImg
                    ? child.tagName === 'IMG'
                    : Boolean(child.matches && child.matches(INPUT_SELECTOR));
                  if (matchesOldType && getEffectiveClassState(child, cls)) {
                    matchedLeaves.push(child);
                  }
                }
              }
              bookEl.classList.remove(cls, notCls);
              bookEl
                .querySelectorAll(`.${CSS.escape(cls)}, .${CSS.escape(notCls)}`)
                .forEach((n) => n.classList.remove(cls, notCls));
              for (const leaf of matchedLeaves) {
                leaf.classList.add(cls);
              }
            }
          }
          pill.dataset.cssText = legacyWrap.bareCss;
          collapseUserClassEl(pill);
          didMigrate = true;
        }
      }

      for (const cls of normalizeCandidates) {
        const targetInfo = getClassTargetInfoForName(cls);
        const targetBooks = specificBooks && !didMigrate ? books : allBooks;
        for (const bookEl of targetBooks) {
          if (isProtectedBook(bookEl)) continue;
          if (hoistClassInBook(bookEl, cls, targetInfo)) {
            didMigrate = true;
          }
        }
      }

      if (collapseDuplicateClasses(allBooks).merged) {
        didMigrate = true;
      }

      if (pruneUnusedUserClasses()) {
        didMigrate = true;
      }

      if (didMigrate) {
        syncUserClassStyles();
      }
      return didMigrate;
    }

    function getCanonicalClassCssKey(rawCss) {
      const compiled = compileUserClassCss('__dedup__', rawCss);
      if (!compiled) return '';
      const ruleRe = /([^{}]+)\{([^}]*)\}/g;
      const rules = [];
      let match;
      while ((match = ruleRe.exec(compiled))) {
        const sel = match[1].replace(/\s+/g, ' ').trim();
        const decls = match[2]
          .split(';')
          .map((d) => {
            const idx = d.indexOf(':');
            if (idx === -1) return d.replace(/\s+/g, ' ').trim().toLowerCase();
            const prop = d.slice(0, idx).replace(/\s+/g, ' ').trim().toLowerCase();
            const val = d.slice(idx + 1).replace(/\s+/g, ' ').trim();
            return prop && val ? `${prop}:${val}` : '';
          })
          .filter(Boolean)
          .sort();
        if (sel && decls.length > 0) {
          rules.push(`${sel}{${decls.join(';')}}`);
        }
      }
      return rules.sort().join('|');
    }

    function collapseDuplicateClasses(booksOverride = null) {
      const pills = getUserClassElements();
      const byKey = new Map();
      for (const pill of pills) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        const key = getCanonicalClassCssKey(getUserClassFullCss(pill));
        if (!key) continue;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(pill);
      }

      const allBooks = Array.isArray(booksOverride)
        ? booksOverride.filter(Boolean)
        : typeof getAllBooks === 'function'
          ? getAllBooks()
          : getVisibleBooks();

      let merged = false;
      const mergedMap = new Map();

      for (const group of byKey.values()) {
        if (group.length < 2) continue;
        const keepPill =
          group.find((p) => p.dataset.className === PAGE_NUMBER_CLASS) ||
          group.find((p) => p.dataset.className === THRESHOLD_CLASS) ||
          group.find((p) => isClassUsedByProtectedBook(p.dataset.className)) ||
          group[0];
        const keepCls = keepPill.dataset.className;
        const keepTargetInfo = getClassTargetInfo(getUserClassFullCss(keepPill));

        for (const dupPill of group) {
          if (dupPill === keepPill) continue;
          const dupCls = dupPill.dataset.className;
          if (!dupCls || dupCls === keepCls) {
            dupPill.remove();
            merged = true;
            continue;
          }
          // Never remove or alter a class pill referenced by a published/private book
          if (isClassUsedByProtectedBook(dupCls)) continue;
          const notDupCls = getNotClassName(dupCls);
          const dupSel = `.${CSS.escape(dupCls)}, .${CSS.escape(notDupCls)}`;
          const dupTargetInfo = getClassTargetInfo(getUserClassFullCss(dupPill));

          for (const bookEl of allBooks) {
            if (isProtectedBook(bookEl)) continue;
            // Ensure dupCls is positive-only before transferring its marks
            if (
              bookEl.classList.contains(notDupCls) ||
              bookEl.querySelector(`.${CSS.escape(notDupCls)}`)
            ) {
              hoistClassInBook(bookEl, dupCls, dupTargetInfo);
            }
            if (bookEl.classList.contains(dupCls)) {
              bookEl.classList.add(keepCls);
              bookEl.classList.remove(dupCls, notDupCls);
            }
            bookEl.querySelectorAll(dupSel).forEach((node) => {
              if (node.classList.contains(dupCls)) {
                node.classList.add(keepCls);
              }
              node.classList.remove(dupCls, notDupCls);
            });
          }

          dupPill.remove();
          mergedMap.set(dupCls, keepCls);
          merged = true;
        }

        for (const bookEl of allBooks) {
          if (isProtectedBook(bookEl)) continue;
          hoistClassInBook(bookEl, keepCls, keepTargetInfo);
        }
      }

      return { merged, mergedMap };
    }

    return {
      createNewClassDiv,
      getUserClassElements,
      getClassPillByName,
      getMarginClassElement,
      ensureMarginClass,
      getThresholdClassElement,
      ensureThresholdClass,
      isShowAllClasses,
      setShowAllClasses,
      toggleShowAllClasses,
      generateUserClassName,
      ensureNewClass,
      readUserClassEditorCss,
      getUserClassFullCss,
      getUserClassDisplayName,
      expandUserClassEl,
      collapseUserClassEl,
      isUserClassOverrideEditing,
      expandMarginClassEl,
      collapseMarginClassEl,
      expandThresholdClassEl,
      collapseThresholdClassEl,
      getClassTargetInfoForName,
      getNodeLevel,
      getEffectiveClassState,
      getClassScopeElements,
      isClassAppliedToScope,
      getVisibleUserClassElements,
      syncClassGroupsUI,
      syncUserClassUnusedState,
      syncUserClassStyles,
      resolveClassTarget,
      getPairedSpreadImg,
      expandClassTargets,
      getSelectedClassTargets,
      applyClassToElements,
      toggleClassOnElements,
      toggleMarginOnElements,
      toggleThresholdOnElements,
      syncClassSelectionUI,
      isProtectedBook,
      isClassUsedByProtectedBook,
      getPublishedClassesCss,
      removeUserClassEverywhere,
      ensureClassPillExists,
      finishEditingClass,
      handleClassEditorEscape,
      validateClassEditor,
      finishEditingMarginClass,
      finishEditingThresholdClass,
      findOrEnsurePageNumberClass,
      hoistClassInBook,
      collapseDuplicateClasses,
      migrateLegacyClassesAndPageNumbers,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorClasses = createEditorClasses;
})();
