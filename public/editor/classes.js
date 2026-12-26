(() => {
  function createEditorClasses({
    ui,
    getSelectedEls,
    getWritableEl,
    isOverlayOpen,
    isBookMode,
    isGroupMode,
    isSpreadMode,
    isPageMode,
    isElementsMode,
    getVisibleBooks,
    getAllBooks,
    getCurrentBook,
    getGroupViewItems,
    isUngroupedPage,
    getBookPages,
    getRealPages,
    getRealSignatures,
    isGroupedSignature,
    getVisualSpreads,
    getEffectiveToggleTargets,
    getCurrentScopeElements,
    setSelected,
    setWritable,
    recordChange,
    onClassModeChange,
    canToggleSpread,
    toggleSpread,
  }) {
    const {
      INPUT_SELECTOR,
      PAGE_NUMBER_CLASS,
      PAGE_NUMBER_DEFAULT_CSS,
      getNotClassName,
      readEditableCssText,
      parseClassRuleBlocks,
      getClassTargetInfo,
      compileUserClassCss,
      parseClassEditableParts,
      buildClassCssFromEditableParts,
      shortenClassCss,
      imagesMatch,
      isContentEmpty,
    } = window.BookApp.editorUtils;
    const { booksContainer, classesContainer, userClassesStyle, classesBtn, spreadBtn } = ui;

    const ALL_CLASSES_MODE = '__all__';
    const SPREAD_CLASS_MODE = '__spread__';
    const NEW_CLASS_MODE = '__new__';
    const CLASS_COLOR_PALETTE = [
      '#ff0000', // red
      '#00ff00', // green
      '#0000ff', // blue
      '#ffff00', // yellow
      '#00ffff', // cyan
      '#ff00ff', // magenta
      '#ff8000', // orange
      '#8000ff', // violet
      '#00ff80', // spring green
      '#ff0080', // rose
      '#0080ff', // azure
      '#80ff00', // chartreuse
    ];

    let activeClassName = null;

    function getClassColorForIndex(idx) {
      if (idx < CLASS_COLOR_PALETTE.length) {
        return CLASS_COLOR_PALETTE[idx];
      }
      const hue = Math.round(((idx - CLASS_COLOR_PALETTE.length + 1) * 137.508) % 360);
      return `hsl(${hue}, 100%, 50%)`;
    }

    function getSpreadClassColor() {
      return getClassColorForIndex(0);
    }

    function getClassColorByName(cls) {
      if (cls === SPREAD_CLASS_MODE) return getSpreadClassColor();
      const pill = getClassPillByName(cls);
      if (pill && pill.dataset && pill.dataset.classColor) {
        return pill.dataset.classColor;
      }
      const pills = getUserClassElements();
      const idx = pills.findIndex((p) => p.dataset && p.dataset.className === cls);
      return getClassColorForIndex(idx >= 0 ? idx + 1 : 1);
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

    function getUserClassElements() {
      return Array.from(classesContainer.querySelectorAll(':scope > .userclass'));
    }

    function getClassPillByName(className) {
      if (!className) return null;
      return classesContainer.querySelector(
        `:scope > .userclass[data-class-name="${CSS.escape(className)}"]`
      );
    }

    function isAllClassesMode() {
      return activeClassName === ALL_CLASSES_MODE;
    }

    function isSpreadClassMode() {
      return activeClassName === SPREAD_CLASS_MODE;
    }

    function isNewClassMode() {
      return activeClassName === NEW_CLASS_MODE;
    }

    function isClassMode() {
      return (
        activeClassName === ALL_CLASSES_MODE ||
        activeClassName === SPREAD_CLASS_MODE ||
        activeClassName === NEW_CLASS_MODE ||
        Boolean(activeClassName && getClassPillByName(activeClassName))
      );
    }

    function getActiveClassName() {
      return isClassMode() ? activeClassName : null;
    }

    function getActiveClassEl() {
      if (activeClassName === ALL_CLASSES_MODE) return classesBtn || null;
      if (activeClassName === SPREAD_CLASS_MODE) return spreadBtn || null;
      if (activeClassName === NEW_CLASS_MODE) return getNewClassElement();
      return activeClassName ? getClassPillByName(activeClassName) : null;
    }

    function setActiveClassMode(classNameOrEl) {
      let nextCls = null;
      if (classNameOrEl === ALL_CLASSES_MODE || (classesBtn && classNameOrEl === classesBtn)) {
        nextCls = ALL_CLASSES_MODE;
      } else if (
        classNameOrEl === SPREAD_CLASS_MODE ||
        (spreadBtn && classNameOrEl === spreadBtn)
      ) {
        nextCls = SPREAD_CLASS_MODE;
      } else if (
        classNameOrEl === NEW_CLASS_MODE ||
        (classNameOrEl &&
          classNameOrEl.classList &&
          classNameOrEl.classList.contains('newclass'))
      ) {
        nextCls = NEW_CLASS_MODE;
      } else if (typeof classNameOrEl === 'string') {
        nextCls = classNameOrEl;
      } else if (classNameOrEl && classNameOrEl.dataset) {
        nextCls = classNameOrEl.dataset.className || null;
      }
      const resolved =
        nextCls === ALL_CLASSES_MODE ||
        nextCls === SPREAD_CLASS_MODE ||
        nextCls === NEW_CLASS_MODE
          ? nextCls
          : nextCls && getClassPillByName(nextCls)
            ? nextCls
            : null;
      const changed = activeClassName !== resolved;
      activeClassName = resolved;
      document.body.classList.toggle('class-mode', Boolean(activeClassName));
      syncClassSelectionUI();
      if (changed && typeof onClassModeChange === 'function') {
        onClassModeChange(activeClassName);
      }
      return activeClassName;
    }

    function exitClassMode() {
      return setActiveClassMode(null);
    }

    function getCycleableClasses() {
      if (isOverlayOpen()) return [];
      const list = [];
      if (classesBtn) {
        list.push(ALL_CLASSES_MODE);
      }
      if (spreadBtn) {
        list.push(SPREAD_CLASS_MODE);
      }
      for (const el of getUserClassElements()) {
        if (el.dataset && el.dataset.className) {
          list.push(el.dataset.className);
        }
      }
      ensureNewClass();
      if (getNewClassElement()) {
        list.push(NEW_CLASS_MODE);
      }
      return list;
    }

    function cycleClassMode(delta = 1) {
      const list = getCycleableClasses();
      if (list.length === 0) return null;
      const cur = getActiveClassName();
      let nextCls = null;
      if (!cur) {
        nextCls = delta < 0 ? list[list.length - 1] : list[0];
      } else {
        const idx = list.indexOf(cur);
        if (idx === -1) {
          nextCls = list[0];
        } else {
          nextCls = list[(idx + delta + list.length) % list.length];
        }
      }
      const resolved = setActiveClassMode(nextCls);
      const activeEl = getActiveClassEl();
      if (activeEl && typeof activeEl.scrollIntoView === 'function') {
        try {
          activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch (_) {}
      }
      return resolved;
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

    function sizeKvInput(inp) {
      if (!inp) return;
      const len = (inp.value || inp.placeholder || '').length;
      inp.style.width = `${Math.max(4, Math.min(24, len + 1))}ch`;
    }

    function readUserClassEditorPairs(el) {
      if (!el) return null;
      const rows = el.querySelectorAll('.class-kv-row');
      if (rows.length === 0) return null;
      const pairs = [];
      for (const row of rows) {
        const keyEl = row.querySelector('.class-kv-key');
        const valEl = row.querySelector('.class-kv-val');
        pairs.push({
          key: keyEl ? keyEl.value.trim() : '',
          value: valEl ? valEl.value.trim() : '',
        });
      }
      return pairs;
    }

    function readUserClassEditorCss(el) {
      if (!el) return '';
      const pairs = readUserClassEditorPairs(el);
      if (!pairs) return readEditableCssText(el);
      const sel = (el.dataset.editSelector || '').trim();
      const nonEmptyValPairs = pairs.filter((p) => p.value);
      if (nonEmptyValPairs.length === 0) return '';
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

      const syncLiveEditorCss = () => {
        const liveCss = readUserClassEditorCss(el);
        el.dataset.cssText = liveCss;
        if (el.classList.contains('userclass')) {
          syncUserClassStyles();
        }
      };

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
            anchorRow = createClassKvRow(el, parsed.key, parsed.val);
            if (lastTargetRow) lastTargetRow.after(anchorRow);
            else row.after(anchorRow);
            lastTargetRow = anchorRow;
            lastHadColon = parsed.hadColon;
          }
          syncLiveEditorCss();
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
          syncLiveEditorCss();
          valInput.focus();
          const len = after.length;
          try {
            valInput.setSelectionRange(len, len);
          } catch (_) {}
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
          finishEditingClass(el, { cancel: true });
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
          if (list && list.children.length > 1) {
            e.preventDefault();
            e.stopPropagation();
            const prevRow = row.previousElementSibling;
            row.remove();
            const focusEl = prevRow && prevRow.querySelector('.class-kv-val');
            if (focusEl) focusEl.focus();
            syncLiveEditorCss();
          }
        }
      };
      keyInput.addEventListener('keydown', handleKeyDown);
      valInput.addEventListener('keydown', handleKeyDown);

      row.append(keyInput, sep, valInput);
      return row;
    }

    function expandUserClassEl(el) {
      if (!el || (!el.classList.contains('userclass') && !el.classList.contains('newclass'))) return;
      const isNew = el.classList.contains('newclass');
      const full = isNew
        ? ''
        : typeof el.dataset.cssText === 'string' && el.dataset.cssText.trim()
          ? el.dataset.cssText.trim()
          : readEditableCssText(el);
      el.dataset.cssText = full;
      el.dataset.editOriginalCss = full;
      const { selectorPrefix, pairs } = parseClassEditableParts(full);
      el.dataset.editSelector = selectorPrefix;
      el.contentEditable = 'false';

      const list = document.createElement('div');
      list.className = 'class-kv-list';
      for (const pair of pairs) {
        list.appendChild(createClassKvRow(el, pair.key, pair.value));
      }
      el.replaceChildren(list);
    }

    function collapseUserClassEl(el) {
      if (!el) return;
      const writableEl = getWritableEl();
      if (el === writableEl || el.classList.contains('writeable')) return;
      if (el.classList.contains('newclass')) {
        delete el.dataset.cssText;
        delete el.dataset.editSelector;
        delete el.dataset.editOriginalCss;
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
      el.textContent = shortenClassCss(full);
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

    function getCurrentViewLevel() {
      if (isBookMode()) return 0;
      if (isGroupMode()) return 1;
      if (typeof isSpreadMode === 'function' && isSpreadMode()) return 2;
      if (typeof isPageMode === 'function' && isPageMode()) return 2;
      return 2;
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
      return getUserClassElements().filter((el) => !el.classList.contains('class-out-of-scope'));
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

    function syncClassGroupsUI() {
      const writableEl = getWritableEl();
      const isEditingInDrawer = Boolean(writableEl && classesContainer.contains(writableEl));

      classesContainer.querySelectorAll(':scope > .class-group-header').forEach((h) => h.remove());
      if (spreadBtn) {
        const spreadColor = getSpreadClassColor();
        spreadBtn.dataset.classColor = spreadColor;
        if (spreadBtn.style && typeof spreadBtn.style.setProperty === 'function') {
          spreadBtn.style.setProperty('--class-color', spreadColor);
        }
      }

      const pills = getUserClassElements();
      if (pills.length === 0) {
        ensureNewClass();
        return;
      }

      const allBooks =
        typeof getAllBooks === 'function' ? getAllBooks() : getVisibleBooks();

      if (!isEditingInDrawer) {
        const pillMeta = pills.map((pill, idx) => {
          const cls = pill.dataset.className;
          const fullCss = getUserClassFullCss(pill);
          const targetInfo = getClassTargetInfo(fullCss);
          const displayLabel = shortenClassCss(fullCss) || fullCss;
          const popularity = countClassPopularity(cls, targetInfo, allBooks);
          return {
            pill,
            idx,
            popularity,
            displayLabel: String(displayLabel || '').trim(),
            fullCss: String(fullCss || '').trim(),
          };
        });
        pillMeta.sort((a, b) => {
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
        for (const item of pillMeta) {
          if (newCls) newCls.before(item.pill);
          else classesContainer.appendChild(item.pill);
        }
      }

      const orderedPills = getUserClassElements();
      orderedPills.forEach((pill, i) => {
        const color = getClassColorForIndex(i + 1);
        pill.dataset.classColor = color;
        if (pill.style && typeof pill.style.setProperty === 'function') {
          pill.style.setProperty('--class-color', color);
        }
      });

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

    function syncUserClassUnusedState() {
      syncClassGroupsUI();

      const scopeEls = getClassScopeElements();
      const siblingScopeEls = getClassScopeWithSiblings(scopeEls);
      const selectedSet = new Set(getSelectedEls());
      const writableEl = getWritableEl();
      const inClassMode = isClassMode();

      if (spreadBtn) {
        const spreadApplies = isSpreadAppliedToScope(scopeEls);
        const spreadAppliesToSiblings = spreadApplies || isSpreadAppliedToScope(siblingScopeEls);
        spreadBtn.classList.toggle('class-unapplied', !spreadApplies);
        const showSpread = inClassMode || spreadAppliesToSiblings;
        spreadBtn.classList.toggle('class-out-of-scope', !showSpread);
      }

      for (const el of getUserClassElements()) {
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
        const isSelected = selectedSet.has(el);
        const isActive = Boolean(activeClassName && cls === activeClassName);
        const appliesToCurrent = isClassAppliedToScope(cls, targetInfo, scopeEls);
        const appliesToSiblings =
          appliesToCurrent || isClassAppliedToScope(cls, targetInfo, siblingScopeEls);
        el.classList.toggle('class-unapplied', !appliesToCurrent);
        const inScope = inClassMode || isEditing || isSelected || isActive || appliesToSiblings;
        el.classList.toggle('class-out-of-scope', !inScope);
      }
    }

    function addRingColor(colorMap, el, color) {
      if (!el || !color) return;
      let list = colorMap.get(el);
      if (!list) {
        list = [];
        colorMap.set(el, list);
      }
      if (!list.includes(color)) {
        list.push(color);
      }
    }

    function markAppliedCascadeInBook(bookEl, cls, targetInfo, color, colorMap) {
      if (!bookEl || !cls) return;
      const notCls = getNotClassName(cls);
      const maxLevel = targetInfo ? targetInfo.maxLevel : 3;
      const viewLevel = getCurrentViewLevel();

      const bookOn = bookEl.classList.contains(cls);
      if (bookOn && viewLevel <= 0) {
        addRingColor(colorMap, bookEl, color);
        return;
      }
      if (maxLevel < 1) return;

      const sigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));
      for (const sig of sigs) {
        const isGrouped = isGroupedSignature(sig);
        let sigOn = bookOn;
        if (sig.classList.contains(cls)) sigOn = true;
        else if (sig.classList.contains(notCls)) sigOn = false;

        if (isGrouped && sigOn && viewLevel <= 1) {
          addRingColor(colorMap, sig, color);
          continue;
        }
        if (maxLevel < 2) continue;

        const pages = getRealPages(sig);
        for (const page of pages) {
          let pageOn = sigOn;
          if (page.classList.contains(cls)) pageOn = true;
          else if (page.classList.contains(notCls)) pageOn = false;

          if (pageOn && viewLevel <= 2) {
            addRingColor(colorMap, page, color);
            continue;
          }
          if (maxLevel < 3) continue;

          for (const child of Array.from(page.children)) {
            const isSub = child.tagName === 'IMG' || (child.matches && child.matches(INPUT_SELECTOR));
            if (!isSub) continue;
            if (!nodeMatchesClassTarget(child, targetInfo)) continue;
            let childOn = pageOn;
            if (child.classList.contains(cls)) childOn = true;
            else if (child.classList.contains(notCls)) childOn = false;
            if (childOn) {
              addRingColor(colorMap, child, color);
            }
          }
        }
      }
    }

    function isPageSpreadApplied(page) {
      return Boolean(page && page.querySelector(':scope > img.spread-left, :scope > img.spread-right'));
    }

    function markAppliedSpreadInBook(bookEl, color, colorMap) {
      if (!bookEl) return;
      const viewLevel = getCurrentViewLevel();
      const allPages = getBookPages(bookEl);
      if (allPages.length > 0 && allPages.every(isPageSpreadApplied) && viewLevel <= 0) {
        addRingColor(colorMap, bookEl, color);
        return;
      }

      const sigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));
      for (const sig of sigs) {
        const pages = getRealPages(sig);
        if (
          isGroupedSignature(sig) &&
          viewLevel <= 1 &&
          pages.length > 0 &&
          pages.every(isPageSpreadApplied)
        ) {
          addRingColor(colorMap, sig, color);
          continue;
        }
        for (const page of pages) {
          if (isPageSpreadApplied(page)) {
            addRingColor(colorMap, page, color);
          }
        }
      }
    }

    function buildRingShadow(colors, stepPx) {
      if (!colors || colors.length === 0) return 'none';
      return colors
        .map((c, idx) => `0 0 0 ${(idx + 1) * stepPx}px ${c}`)
        .join(', ');
    }

    function clearAppliedClassHighlights() {
      booksContainer
        .querySelectorAll('.class-match-highlight, .class-mode-applied, [data-class-spread-join]')
        .forEach((el) => {
          el.classList.remove('class-match-highlight', 'class-mode-applied');
          if (el.dataset && el.dataset.classSpreadJoin) {
            delete el.dataset.classSpreadJoin;
          }
          if (el.style && typeof el.style.removeProperty === 'function') {
            el.style.removeProperty('--class-ring-outer');
            el.style.removeProperty('--class-ring-inner');
            el.style.removeProperty('--class-ring-compact');
          }
        });
    }

    function applyColorMapHighlights(colorMap, roots) {
      for (const [el, colors] of colorMap.entries()) {
        if (!el || !colors || colors.length === 0) continue;
        el.classList.add('class-mode-applied');
        if (el.style && typeof el.style.setProperty === 'function') {
          el.style.setProperty('--class-ring-outer', buildRingShadow(colors, 2));
          el.style.setProperty('--class-ring-inner', buildRingShadow(colors, 1.5));
          el.style.setProperty('--class-ring-compact', buildRingShadow(colors, 1));
        }
      }

      if (typeof isSpreadMode === 'function' && isSpreadMode()) {
        for (const bookEl of roots) {
          const spreads = getVisualSpreads(bookEl);
          for (const pair of spreads) {
            if (pair.length < 2) continue;
            const [left, right] = pair;
            const leftColors = colorMap.get(left);
            const rightColors = colorMap.get(right);
            if (
              leftColors &&
              rightColors &&
              leftColors.length === rightColors.length &&
              leftColors.every((c, idx) => c === rightColors[idx])
            ) {
              if (left.dataset) left.dataset.classSpreadJoin = 'left';
              if (right.dataset) right.dataset.classSpreadJoin = 'right';
            }
          }
        }
      }
    }

    function syncClassMatchHighlights() {
      clearAppliedClassHighlights();
      if (isOverlayOpen()) return;

      const roots = isBookMode() ? getVisibleBooks() : [getCurrentBook()].filter(Boolean);
      const colorMap = new Map();
      const activeCls = getActiveClassName();

      if (activeCls === ALL_CLASSES_MODE) {
        const spreadColor = getSpreadClassColor();
        for (const bookEl of roots) {
          markAppliedSpreadInBook(bookEl, spreadColor, colorMap);
        }
        for (const pill of getUserClassElements()) {
          const cls = pill.dataset && pill.dataset.className;
          if (!cls) continue;
          const targetInfo = getClassTargetInfo(getUserClassFullCss(pill));
          const color = getClassColorByName(cls);
          for (const bookEl of roots) {
            markAppliedCascadeInBook(bookEl, cls, targetInfo, color, colorMap);
          }
        }
        applyColorMapHighlights(colorMap, roots);
        return;
      }

      if (activeCls === SPREAD_CLASS_MODE) {
        const spreadColor = getSpreadClassColor();
        for (const bookEl of roots) {
          markAppliedSpreadInBook(bookEl, spreadColor, colorMap);
        }
        applyColorMapHighlights(colorMap, roots);
        return;
      }

      if (activeCls === NEW_CLASS_MODE) {
        return;
      }

      if (activeCls) {
        const targetInfo = getClassTargetInfoForName(activeCls);
        const color = getClassColorByName(activeCls);
        for (const bookEl of roots) {
          markAppliedCascadeInBook(bookEl, activeCls, targetInfo, color, colorMap);
        }
        applyColorMapHighlights(colorMap, roots);
        return;
      }

      // If editing a class outside explicit class mode, still preview its cascade
      const writableEl = getWritableEl();
      if (
        writableEl &&
        writableEl.classList.contains('userclass') &&
        classesContainer.contains(writableEl) &&
        writableEl.dataset.className
      ) {
        const cls = writableEl.dataset.className;
        const targetInfo = getClassTargetInfoForName(cls);
        const color = getClassColorByName(cls);
        for (const bookEl of roots) {
          markAppliedCascadeInBook(bookEl, cls, targetInfo, color, colorMap);
        }
        applyColorMapHighlights(colorMap, roots);
      }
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
        const rawCss =
          isEditing && hasOrig && isClassUsedByProtectedBook(cls)
            ? el.dataset.editOriginalCss.trim()
            : getUserClassFullCss(el);
        if (rawCss) {
          const compiled = compileUserClassCss(cls, rawCss);
          if (compiled) rules.push(compiled);
        }
      }
      return rules.join('\n\n');
    }

    function syncUserClassStyles() {
      const writableEl = getWritableEl();
      const rules = [];
      for (const el of getUserClassElements()) {
        const cls = el.dataset.className;
        const isEditing = el === writableEl || el.classList.contains('writeable');
        if (isEditing) {
          el.dataset.cssText = readUserClassEditorCss(el);
        } else if (typeof el.dataset.cssText !== 'string') {
          el.dataset.cssText = readEditableCssText(el);
          el.textContent = shortenClassCss(el.dataset.cssText);
        } else {
          el.textContent = shortenClassCss(el.dataset.cssText);
        }
        const css = getUserClassFullCss(el);
        if (cls) {
          const hasOrig = typeof el.dataset.editOriginalCss === 'string';
          if (isEditing && hasOrig && isClassUsedByProtectedBook(cls)) {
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
      userClassesStyle.textContent = rules.join('\n\n');
      if (
        activeClassName &&
        activeClassName !== ALL_CLASSES_MODE &&
        activeClassName !== SPREAD_CLASS_MODE &&
        activeClassName !== NEW_CLASS_MODE &&
        !getClassPillByName(activeClassName)
      ) {
        activeClassName = null;
        document.body.classList.remove('class-mode');
      }
      syncUserClassUnusedState();
      syncClassMatchHighlights();
    }

    function resolveClassTarget(el) {
      if (!el || isOverlayOpen() || !booksContainer.contains(el)) return null;
      if (el.classList.contains('book')) return el;
      if (isGroupedSignature(el)) return el;
      if (el.classList.contains('page') && !el.classList.contains('ghost')) return el;
      if (el.tagName === 'IMG' || (el.matches && el.matches(INPUT_SELECTOR))) return el;
      return null;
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
          if (right && imagesMatch(imgEl, right)) return right;
        } else if (isRight && pair[1] === page) {
          const left = pair[0].querySelector(':scope > img.spread-left');
          if (left && imagesMatch(imgEl, left)) return left;
        }
      }
      return null;
    }

    function expandClassTargets(list, targetInfo = null) {
      const seen = new Set();
      const targets = [];
      for (const el of list) {
        const resolved = targetInfo
          ? resolveToggleTargetForClass(el, targetInfo)
          : resolveClassTarget(el);
        if (!resolved) continue;
        if (!seen.has(resolved)) {
          seen.add(resolved);
          targets.push(resolved);
        }
        const paired = getPairedSpreadImg(resolved);
        if (paired && !seen.has(paired)) {
          seen.add(paired);
          targets.push(paired);
        }
      }
      return targets;
    }

    function getSelectedClassTargets() {
      const selectedEls = getSelectedEls();
      if (isOverlayOpen() || selectedEls.length === 0) return [];
      if (selectedEls.some((el) => classesContainer.contains(el))) return [];
      return expandClassTargets(selectedEls);
    }

    function getToggleTargetsForActiveClass() {
      const cls = getActiveClassName();
      if (!cls || isOverlayOpen()) return [];
      const targetInfo = getClassTargetInfoForName(cls);
      const raw = typeof getEffectiveToggleTargets === 'function' ? getEffectiveToggleTargets() : [];
      if (!raw || raw.length === 0) return [];
      return expandClassTargets(raw, targetInfo);
    }

    function canToggleActiveClass() {
      if (activeClassName === ALL_CLASSES_MODE) return false;
      if (activeClassName === NEW_CLASS_MODE) {
        ensureNewClass();
        return Boolean(getNewClassElement());
      }
      if (activeClassName === SPREAD_CLASS_MODE) {
        return typeof canToggleSpread === 'function' ? Boolean(canToggleSpread()) : false;
      }
      return getToggleTargetsForActiveClass().length > 0;
    }

    function toggleActiveClassOnElements(rawTargets = null, overrideClassName = null) {
      const cls = overrideClassName || getActiveClassName();
      if (!cls || isOverlayOpen()) return false;
      if (cls === ALL_CLASSES_MODE) return false;
      if (cls === NEW_CLASS_MODE) {
        ensureNewClass();
        const newEl = getNewClassElement();
        if (!newEl) return false;
        setWritable(newEl, 'end');
        return true;
      }
      if (cls === SPREAD_CLASS_MODE) {
        if (typeof canToggleSpread === 'function' && !canToggleSpread()) return false;
        if (typeof toggleSpread === 'function') {
          toggleSpread();
          syncClassSelectionUI();
          return true;
        }
        return false;
      }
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
        syncClassMatchHighlights();
      });

      return true;
    }

    function syncClassSelectionUI() {
      const pills = getUserClassElements();
      const selectedEls = getSelectedEls();
      const newClsEl = getNewClassElement();

      if (classesBtn) {
        classesBtn.classList.toggle('class-mode-open', isClassMode());
        classesBtn.classList.toggle('class-mode-active', activeClassName === ALL_CLASSES_MODE);
        if (typeof classesBtn.setAttribute === 'function') {
          classesBtn.setAttribute('aria-pressed', isClassMode() ? 'true' : 'false');
        }
      }

      if (spreadBtn) {
        spreadBtn.classList.toggle('class-mode-active', activeClassName === SPREAD_CLASS_MODE);
      }

      if (newClsEl) {
        newClsEl.classList.toggle('class-mode-active', activeClassName === NEW_CLASS_MODE);
      }

      for (const pill of pills) {
        const cls = pill.dataset.className;
        const isActive = Boolean(activeClassName && cls === activeClassName);
        pill.classList.toggle('class-mode-active', isActive);
        pill.classList.toggle('selected', isActive || selectedEls.includes(pill));
      }
      syncUserClassUnusedState();
      syncClassMatchHighlights();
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
      if (activeClassName === className && canRemovePill) {
        exitClassMode();
      }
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
        pill.textContent = shortenClassCss(pill.dataset.cssText);
        const newCls = classesContainer.querySelector(':scope > .newclass');
        if (newCls) newCls.before(pill);
        else classesContainer.appendChild(pill);
      }
      return pill;
    }

    let finishingClassEl = null;

    function finishEditingClass(
      activeClass,
      { applyToCurrentIfNoSelection = false, cancel = false } = {}
    ) {
      if (!activeClass || finishingClassEl === activeClass) return false;
      const isNew = activeClass.classList.contains('newclass');
      const isCurrentlyEditable =
        activeClass === getWritableEl() ||
        activeClass.classList.contains('writeable') ||
        activeClass.isContentEditable ||
        Boolean(activeClass.querySelector('.class-kv-list'));
      if (!isNew && !isCurrentlyEditable) return false;
      finishingClassEl = activeClass;
      try {
        if (cancel) {
          const originalCss =
            typeof activeClass.dataset.editOriginalCss === 'string'
              ? activeClass.dataset.editOriginalCss
              : typeof activeClass.dataset.cssText === 'string'
                ? activeClass.dataset.cssText.trim()
                : '';
          setWritable(null);
          if (isNew) {
            delete activeClass.dataset.cssText;
            delete activeClass.dataset.editSelector;
            delete activeClass.dataset.editOriginalCss;
            activeClass.replaceChildren();
            activeClass.contentEditable = 'false';
          } else {
            activeClass.dataset.cssText = originalCss;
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
        const originalCss =
          typeof activeClass.dataset.editOriginalCss === 'string'
            ? activeClass.dataset.editOriginalCss.trim()
            : '';
        let fullCss = readUserClassEditorCss(activeClass);
        const empty = !fullCss;
        delete activeClass.dataset.editOriginalCss;
        setWritable(null);
        if (isNew) {
          let classTargets = getSelectedClassTargets();
          if (
            classTargets.length === 0 &&
            applyToCurrentIfNoSelection &&
            typeof getEffectiveToggleTargets === 'function'
          ) {
            classTargets = getEffectiveToggleTargets();
          }
          if (!empty && fullCss) {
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
                delete activeClass.dataset.cssText;
                delete activeClass.dataset.editSelector;
                activeClass.replaceChildren();
              } else {
                activeClass.classList.remove('newclass');
                activeClass.classList.add('userclass');
                activeClass.dataset.className = className;
                activeClass.dataset.cssText = fullCss;
                collapseUserClassEl(activeClass);
              }
              const targetInfo = getClassTargetInfo(fullCss);
              const validTargets = expandClassTargets(classTargets, targetInfo);
              const affectedBooks = new Set();
              for (const ct of validTargets) {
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
            if (createdName) {
              setActiveClassMode(createdName);
            }
          } else {
            delete activeClass.dataset.cssText;
            delete activeClass.dataset.editSelector;
            activeClass.replaceChildren();
            activeClass.contentEditable = 'false';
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
                forkedPill.textContent = shortenClassCss(fullCss);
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
            if (forkedCls && activeClassName === editedCls) {
              setActiveClassMode(forkedCls);
            }
          } else {
            recordChange(() => {
              activeClass.dataset.cssText = isProtectedClass ? originalCss || fullCss : fullCss;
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

      // 1. Ensure existing page numbering class exists and migrate published/legacy page-number books
      const pageNumCls = findOrEnsurePageNumberClass();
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

          if (activeClassName === dupCls) {
            activeClassName = keepCls;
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
      ALL_CLASSES_MODE,
      SPREAD_CLASS_MODE,
      NEW_CLASS_MODE,
      getClassColorForIndex,
      getClassColorByName,
      createNewClassDiv,
      getUserClassElements,
      getClassPillByName,
      isAllClassesMode,
      isSpreadClassMode,
      isNewClassMode,
      isClassMode,
      getActiveClassName,
      getActiveClassEl,
      setActiveClassMode,
      exitClassMode,
      getCycleableClasses,
      cycleClassMode,
      generateUserClassName,
      ensureNewClass,
      readUserClassEditorCss,
      getUserClassFullCss,
      expandUserClassEl,
      collapseUserClassEl,
      getClassTargetInfoForName,
      getNodeLevel,
      getEffectiveClassState,
      getClassScopeElements,
      isClassAppliedToScope,
      getVisibleUserClassElements,
      syncClassGroupsUI,
      syncUserClassUnusedState,
      syncClassMatchHighlights,
      syncUserClassStyles,
      resolveClassTarget,
      getPairedSpreadImg,
      expandClassTargets,
      getSelectedClassTargets,
      getToggleTargetsForActiveClass,
      canToggleActiveClass,
      toggleActiveClassOnElements,
      syncClassSelectionUI,
      isProtectedBook,
      isClassUsedByProtectedBook,
      getPublishedClassesCss,
      removeUserClassEverywhere,
      ensureClassPillExists,
      finishEditingClass,
      findOrEnsurePageNumberClass,
      hoistClassInBook,
      collapseDuplicateClasses,
      migrateLegacyClassesAndPageNumbers,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorClasses = createEditorClasses;
})();
