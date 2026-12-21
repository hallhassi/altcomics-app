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
      TARGET_TYPE_ORDER,
      getNotClassName,
      readEditableCssText,
      getClassTargetInfo,
      compileUserClassCss,
      parseClassEditableParts,
      buildClassCssFromEditableParts,
      shortenClassCss,
      imagesMatch,
      isContentEmpty,
    } = window.BookApp.editorUtils;
    const { booksContainer, classesContainer, userClassesStyle, spreadBtn } = ui;

    const SPREAD_CLASS_MODE = '__spread__';
    let activeClassName = null;
    let toggleCycle = { cls: null, key: '', step: 0 };

    function resetToggleCycle() {
      toggleCycle = { cls: null, key: '', step: 0 };
    }

    function createNewClassDiv() {
      const div = document.createElement('div');
      div.className = 'newclass';
      div.contentEditable = 'false';
      return div;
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

    function isSpreadClassMode() {
      return activeClassName === SPREAD_CLASS_MODE;
    }

    function isClassMode() {
      return (
        activeClassName === SPREAD_CLASS_MODE ||
        Boolean(activeClassName && getClassPillByName(activeClassName))
      );
    }

    function getActiveClassName() {
      return isClassMode() ? activeClassName : null;
    }

    function getActiveClassEl() {
      if (activeClassName === SPREAD_CLASS_MODE) return spreadBtn || null;
      return activeClassName ? getClassPillByName(activeClassName) : null;
    }

    function setActiveClassMode(classNameOrEl) {
      let nextCls = null;
      if (classNameOrEl === SPREAD_CLASS_MODE || (spreadBtn && classNameOrEl === spreadBtn)) {
        nextCls = SPREAD_CLASS_MODE;
      } else if (typeof classNameOrEl === 'string') {
        nextCls = classNameOrEl;
      } else if (classNameOrEl && classNameOrEl.dataset) {
        nextCls = classNameOrEl.dataset.className || null;
      }
      const resolved =
        nextCls === SPREAD_CLASS_MODE
          ? SPREAD_CLASS_MODE
          : nextCls && getClassPillByName(nextCls)
            ? nextCls
            : null;
      const changed = activeClassName !== resolved;
      activeClassName = resolved;
      resetToggleCycle();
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
      if (spreadBtn) {
        list.push(SPREAD_CLASS_MODE);
      }
      for (const el of getVisibleUserClassElements()) {
        if (el.dataset && el.dataset.className) {
          list.push(el.dataset.className);
        }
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

      const handleInput = (e) => {
        sizeKvInput(e.target);
        const liveCss = readUserClassEditorCss(el);
        el.dataset.cssText = liveCss;
        syncUserClassStyles();
      };
      keyInput.addEventListener('input', handleInput);
      valInput.addEventListener('input', handleInput);

      const handleKeyDown = (e) => {
        if (e.key === 'Enter' && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          const list = el.querySelector('.class-kv-list');
          if (list) {
            const nextRow = createClassKvRow(el, '', '');
            row.after(nextRow);
            const nextKey = nextRow.querySelector('.class-kv-key');
            if (nextKey) nextKey.focus();
          }
          return;
        }
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finishEditingClass(el);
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
            el.dataset.cssText = readUserClassEditorCss(el);
            syncUserClassStyles();
          }
        }
      };
      keyInput.addEventListener('keydown', handleKeyDown);
      valInput.addEventListener('keydown', handleKeyDown);

      row.append(keyInput, sep, valInput);
      return row;
    }

    function expandUserClassEl(el) {
      if (!el || !el.classList.contains('userclass')) return;
      const full =
        typeof el.dataset.cssText === 'string' && el.dataset.cssText.trim()
          ? el.dataset.cssText.trim()
          : readEditableCssText(el);
      el.dataset.cssText = full;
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
      if (!el || !el.classList.contains('userclass')) return;
      const writableEl = getWritableEl();
      if (el === writableEl || el.classList.contains('writeable')) return;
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
        const wantAll = !targetInfo || targetInfo.targets.length === 0;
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

    function setDirectClassStateWithParent(el, cls, wantOn, parentEffectiveOn) {
      if (!el || !cls) return;
      const notCls = getNotClassName(cls);
      if (wantOn) {
        el.classList.remove(notCls);
        if (!parentEffectiveOn) el.classList.add(cls);
        else el.classList.remove(cls);
      } else {
        el.classList.remove(cls);
        if (parentEffectiveOn) el.classList.add(notCls);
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

    function isSubtreeCompletelyOff(el, cls, targetInfo) {
      if (getEffectiveClassState(el, cls)) return false;
      const subs = getDirectSubunits(el, targetInfo);
      for (const sub of subs) {
        if (!isSubtreeCompletelyOff(sub, cls, targetInfo)) return false;
      }
      return true;
    }

    function isSubtreeCompletelyOn(el, cls, targetInfo) {
      if (!getEffectiveClassState(el, cls)) return false;
      const subs = getDirectSubunits(el, targetInfo);
      for (const sub of subs) {
        if (!isSubtreeCompletelyOn(sub, cls, targetInfo)) return false;
      }
      return true;
    }

    function normalizeAfterToggleOff(el, cls, targetInfo) {
      const parent = getParentUnit(el);
      if (!parent) return;
      if (!getEffectiveClassState(parent, cls)) return;
      const subs = getDirectSubunits(parent, targetInfo);
      if (subs.length === 0) return;
      if (subs.every((sub) => isSubtreeCompletelyOff(sub, cls, targetInfo))) {
        clearDescendantClassMarks(parent, cls);
        setDirectClassState(parent, cls, false);
        normalizeAfterToggleOff(parent, cls, targetInfo);
      }
    }

    function normalizeAfterToggleOn(el, cls, targetInfo) {
      const parent = getParentUnit(el);
      if (!parent) return;
      const notCls = getNotClassName(cls);
      if (!parent.classList.contains(notCls)) return;
      const subs = getDirectSubunits(parent, targetInfo);
      if (subs.length === 0) return;
      if (subs.every((sub) => isSubtreeCompletelyOn(sub, cls, targetInfo))) {
        clearDescendantClassMarks(parent, cls);
        setDirectClassState(parent, cls, true);
        normalizeAfterToggleOn(parent, cls, targetInfo);
      }
    }

    function invertChildrenKeepingSelf(el, cls, targetInfo) {
      const selfEffective = getEffectiveClassState(el, cls);
      const invertSubtree = (node, parentEffectiveOn) => {
        const subs = getDirectSubunits(node, targetInfo);
        const childStates = subs.map((sub) => ({
          sub,
          cur: getEffectiveClassState(sub, cls),
          hasMarks: hasDescendantClassMarks(sub, cls, targetInfo),
        }));
        for (const item of childStates) {
          const want = !item.cur;
          setDirectClassStateWithParent(item.sub, cls, want, parentEffectiveOn);
          if (item.hasMarks) {
            invertSubtree(item.sub, want);
          }
        }
      };
      invertSubtree(el, selfEffective);
    }

    function invertNodeAndChildren(el, cls, targetInfo) {
      const parentEffectiveOn = getInheritedClassState(el, cls);
      const cur = getEffectiveClassState(el, cls);
      const hasMarks = hasDescendantClassMarks(el, cls, targetInfo);
      if (hasMarks) {
        invertChildrenKeepingSelf(el, cls, targetInfo);
      } else {
        setDirectClassStateWithParent(el, cls, !cur, parentEffectiveOn);
        if (cur) normalizeAfterToggleOff(el, cls, targetInfo);
      }
    }

    function getCurrentViewLevel() {
      if (isBookMode()) return 0;
      if (isGroupMode()) return 1;
      if (typeof isSpreadMode === 'function' && isSpreadMode()) return 2;
      if (typeof isPageMode === 'function' && isPageMode()) return 2;
      return 2;
    }

    function getClassScopeRoots() {
      if (isBookMode() || isOverlayOpen()) {
        return getVisibleBooks();
      }
      const curBook = getCurrentBook();
      return curBook ? [curBook] : [];
    }

    function isClassUsedInRoots(cls, roots) {
      if (!cls || !roots || roots.length === 0) return false;
      const notCls = getNotClassName(cls);
      const sel = `.${CSS.escape(cls)}, .${CSS.escape(notCls)}`;
      return roots.some(
        (root) =>
          root &&
          (root.classList.contains(cls) ||
            root.classList.contains(notCls) ||
            Boolean(root.querySelector(sel)))
      );
    }

    function getVisibleUserClassElements() {
      return getUserClassElements().filter((el) => !el.classList.contains('class-out-of-scope'));
    }

    function getGroupSortRank(groupLabel) {
      const parts = String(groupLabel || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 1) {
        const idx = TARGET_TYPE_ORDER.indexOf(parts[0]);
        if (idx !== -1) return idx;
      }
      if (parts.length > 1) {
        const firstIdx = TARGET_TYPE_ORDER.indexOf(parts[0]);
        return 100 + (firstIdx === -1 ? 50 : firstIdx) * 10 + parts.length;
      }
      return 999;
    }

    function syncClassGroupsUI() {
      const writableEl = getWritableEl();
      const isEditingInDrawer = Boolean(writableEl && classesContainer.contains(writableEl));

      classesContainer.querySelectorAll(':scope > .class-group-header').forEach((h) => h.remove());
      const pills = getUserClassElements();
      if (pills.length === 0) {
        ensureNewClass();
        return;
      }

      // Compute group labels
      const pillMeta = pills.map((pill, idx) => {
        const fullCss = getUserClassFullCss(pill);
        const info = getClassTargetInfo(fullCss);
        return {
          pill,
          idx,
          groupLabel: info.groupLabel,
          rank: getGroupSortRank(info.groupLabel),
          visible: !pill.classList.contains('class-out-of-scope'),
        };
      });

      if (!isEditingInDrawer) {
        pillMeta.sort((a, b) => {
          if (a.rank !== b.rank) return a.rank - b.rank;
          if (a.groupLabel !== b.groupLabel) return a.groupLabel.localeCompare(b.groupLabel);
          return a.idx - b.idx;
        });
        const newCls = classesContainer.querySelector(':scope > .newclass');
        for (const item of pillMeta) {
          if (newCls) newCls.before(item.pill);
          else classesContainer.appendChild(item.pill);
        }
      }

      const orderedPills = getUserClassElements();
      let lastGroup = null;
      for (const pill of orderedPills) {
        if (pill.classList.contains('class-out-of-scope')) continue;
        const info = getClassTargetInfo(getUserClassFullCss(pill));
        const label = info.groupLabel || 'other';
        if (label !== lastGroup) {
          const header = document.createElement('div');
          header.className = 'class-group-header';
          header.dataset.group = label;
          header.textContent = `${label}:`;
          pill.before(header);
          lastGroup = label;
        }
      }
      ensureNewClass();
    }

    function syncUserClassUnusedState() {
      const scopeRoots = getClassScopeRoots();
      const selectedSet = new Set(getSelectedEls());
      const writableEl = getWritableEl();
      const viewLevel = getCurrentViewLevel();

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
        const levelInScope = targetInfo.maxLevel >= viewLevel;
        const domInScope =
          cls === PAGE_NUMBER_CLASS || !isUsedAnywhere || isClassUsedInRoots(cls, scopeRoots);
        const inScope = isEditing || isSelected || isActive || (levelInScope && domInScope);
        el.classList.toggle('class-out-of-scope', !inScope);
      }

      syncClassGroupsUI();
    }

    function markAppliedCascadeInBook(bookEl, cls, targetInfo) {
      if (!bookEl || !cls) return;
      const notCls = getNotClassName(cls);
      const maxLevel = targetInfo ? targetInfo.maxLevel : 3;

      const bookOn = bookEl.classList.contains(cls);
      if (bookOn) {
        bookEl.classList.add('class-mode-applied');
      }
      if (maxLevel < 1) return;

      const sigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));
      for (const sig of sigs) {
        const isGrouped = isGroupedSignature(sig);
        let sigOn = bookOn;
        if (sig.classList.contains(cls)) sigOn = true;
        else if (sig.classList.contains(notCls)) sigOn = false;

        if (isGrouped && sigOn) {
          sig.classList.add('class-mode-applied');
        }
        if (maxLevel < 2) continue;

        const pages = getRealPages(sig);
        for (const page of pages) {
          let pageOn = sigOn;
          if (page.classList.contains(cls)) pageOn = true;
          else if (page.classList.contains(notCls)) pageOn = false;

          if (pageOn) {
            page.classList.add('class-mode-applied');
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
              child.classList.add('class-mode-applied');
            }
          }
        }
      }
    }

    function isPageSpreadApplied(page) {
      return Boolean(page && page.querySelector(':scope > img.spread-left, :scope > img.spread-right'));
    }

    function markAppliedSpreadInBook(bookEl) {
      if (!bookEl) return;
      const allPages = getBookPages(bookEl);
      const imgPages = allPages.filter((p) => Boolean(p.querySelector(':scope > img')));
      const bookCheckPages = imgPages.length > 0 ? imgPages : allPages;
      if (bookCheckPages.length > 0 && bookCheckPages.every(isPageSpreadApplied)) {
        bookEl.classList.add('class-mode-applied');
      }

      const sigs = getRealSignatures(bookEl).filter((s) => !s.classList.contains('pending-new-sig'));
      for (const sig of sigs) {
        const pages = getRealPages(sig);
        if (isGroupedSignature(sig)) {
          const sigImgPages = pages.filter((p) => Boolean(p.querySelector(':scope > img')));
          const sigCheckPages = sigImgPages.length > 0 ? sigImgPages : pages;
          if (sigCheckPages.length > 0 && sigCheckPages.every(isPageSpreadApplied)) {
            sig.classList.add('class-mode-applied');
          }
        }
        for (const page of pages) {
          if (isPageSpreadApplied(page)) {
            page.classList.add('class-mode-applied');
          }
        }
      }
    }

    function syncClassMatchHighlights() {
      booksContainer.querySelectorAll('.class-match-highlight, .class-mode-applied').forEach((el) => {
        el.classList.remove('class-match-highlight', 'class-mode-applied');
      });
      if (isOverlayOpen()) return;

      const activeCls = getActiveClassName();
      if (activeCls === SPREAD_CLASS_MODE) {
        const roots = isBookMode() ? getVisibleBooks() : [getCurrentBook()].filter(Boolean);
        for (const bookEl of roots) {
          markAppliedSpreadInBook(bookEl);
        }
        return;
      }
      if (activeCls) {
        const targetInfo = getClassTargetInfoForName(activeCls);
        const roots = isBookMode() ? getVisibleBooks() : [getCurrentBook()].filter(Boolean);
        for (const bookEl of roots) {
          markAppliedCascadeInBook(bookEl, activeCls, targetInfo);
        }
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
        const roots = isBookMode() ? getVisibleBooks() : [getCurrentBook()].filter(Boolean);
        for (const bookEl of roots) {
          markAppliedCascadeInBook(bookEl, cls, targetInfo);
        }
      }
    }

    function syncUserClassStyles() {
      const writableEl = getWritableEl();
      const rules = [];
      for (const el of getUserClassElements()) {
        const cls = el.dataset.className;
        if (el === writableEl || el.classList.contains('writeable')) {
          el.dataset.cssText = readUserClassEditorCss(el);
        } else if (typeof el.dataset.cssText !== 'string') {
          el.dataset.cssText = readEditableCssText(el);
          el.textContent = shortenClassCss(el.dataset.cssText);
        } else {
          el.textContent = shortenClassCss(el.dataset.cssText);
        }
        const css = getUserClassFullCss(el);
        if (cls && css) {
          const compiled = compileUserClassCss(cls, css);
          if (compiled) rules.push(compiled);
        }
      }
      userClassesStyle.textContent = rules.join('\n\n');
      if (
        activeClassName &&
        activeClassName !== SPREAD_CLASS_MODE &&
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
      if (activeClassName === SPREAD_CLASS_MODE) {
        return typeof canToggleSpread === 'function' ? Boolean(canToggleSpread()) : false;
      }
      return getToggleTargetsForActiveClass().length > 0;
    }

    function makeTargetListKey(cls, targets) {
      return cls + '::' + targets.map((t) => {
        const parts = [];
        let cur = t;
        while (cur && cur !== booksContainer) {
          const parent = cur.parentElement;
          const idx = parent ? Array.prototype.indexOf.call(parent.children, cur) : -1;
          parts.push(idx);
          cur = parent;
        }
        return `${getNodeLevel(t)}:${parts.join('.')}`;
      }).join('|');
    }

    function toggleActiveClassOnElements(rawTargets = null) {
      const cls = getActiveClassName();
      if (!cls || isOverlayOpen()) return false;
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

      const cycleKey = makeTargetListKey(cls, targets);
      const sameCycle = toggleCycle.cls === cls && toggleCycle.key === cycleKey;

      const states = targets.map((el) => ({
        el,
        effective: getEffectiveClassState(el, cls),
        hasMarks: hasDescendantClassMarks(el, cls, targetInfo),
      }));

      const anyHasMarks = states.some((s) => s.hasMarks);
      const allUniformOn = !anyHasMarks && states.every((s) => s.effective);
      const allUniformOff = !anyHasMarks && states.every((s) => !s.effective);
      const isPartial = !allUniformOn && !allUniformOff;

      let nextStep = 0;
      let action = 'on';

      if (isPartial) {
        if (targets.length > 1) {
          action = 'apply-all';
          nextStep = 0;
        } else if (sameCycle && toggleCycle.step === 1) {
          action = 'apply-all';
          nextStep = 2;
        } else if (sameCycle && toggleCycle.step === 2) {
          action = 'remove-all';
          nextStep = 0;
        } else {
          action = 'invert';
          nextStep = 1;
        }
      } else if (allUniformOn) {
        action = 'remove-all';
        nextStep = 0;
      } else {
        action = 'apply-all';
        nextStep = 0;
      }

      recordChange(() => {
        if (action === 'invert') {
          if (targets.length === 1 && states[0].hasMarks) {
            invertChildrenKeepingSelf(targets[0], cls, targetInfo);
          } else {
            for (const item of states) {
              invertNodeAndChildren(item.el, cls, targetInfo);
            }
          }
        } else if (action === 'apply-all') {
          for (const el of targets) {
            clearDescendantClassMarks(el, cls);
            setDirectClassState(el, cls, true);
          }
          for (const el of targets) {
            normalizeAfterToggleOn(el, cls, targetInfo);
          }
        } else {
          for (const el of targets) {
            clearDescendantClassMarks(el, cls);
            setDirectClassState(el, cls, false);
          }
          for (const el of targets) {
            normalizeAfterToggleOff(el, cls, targetInfo);
          }
        }
        syncUserClassUnusedState();
        syncClassMatchHighlights();
      });

      if (nextStep > 0) {
        toggleCycle = { cls, key: cycleKey, step: nextStep };
      } else {
        resetToggleCycle();
      }
      return true;
    }

    function syncClassSelectionUI() {
      const pills = getUserClassElements();
      const selectedEls = getSelectedEls();

      if (spreadBtn) {
        spreadBtn.classList.toggle('class-mode-active', activeClassName === SPREAD_CLASS_MODE);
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
      if (!className) return;
      const notCls = getNotClassName(className);
      const sel = `.${CSS.escape(className)}, .${CSS.escape(notCls)}`;
      booksContainer.querySelectorAll(sel).forEach((el) => el.classList.remove(className, notCls));
      if (activeClassName === className) {
        exitClassMode();
      }
    }

    function ensureClassPillExists(className, css) {
      let pill = getClassPillByName(className);
      if (!pill) {
        pill = document.createElement('div');
        pill.className = 'userclass';
        pill.dataset.className = className;
        pill.contentEditable = 'false';
        pill.dataset.cssText = (css || '').trim();
        const info = getClassTargetInfo(pill.dataset.cssText);
        pill.textContent = shortenClassCss(pill.dataset.cssText, info.groupLabel);
        const newCls = classesContainer.querySelector(':scope > .newclass');
        if (newCls) newCls.before(pill);
        else classesContainer.appendChild(pill);
      }
      return pill;
    }

    function inferDefaultTargetForNewClass(targets) {
      const found = new Set();
      for (const t of targets || []) {
        if (!t) continue;
        if (t.tagName === 'IMG') found.add('img');
        else if (t.matches && t.matches(INPUT_SELECTOR)) found.add('p');
        else if (t.classList.contains('page') && !t.classList.contains('ghost')) found.add('page');
        else if (isGroupedSignature(t)) found.add('group');
        else if (t.classList.contains('book')) found.add('book');
      }
      const ordered = TARGET_TYPE_ORDER.filter((k) => found.has(k));
      return ordered.length > 0 ? ordered.join(', ') : 'img';
    }

    let finishingClassEl = null;

    function finishEditingClass(activeClass, { applyToCurrentIfNoSelection = false } = {}) {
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
        let fullCss = isNew ? readEditableCssText(activeClass) : readUserClassEditorCss(activeClass);
        const empty = isNew ? isContentEmpty(activeClass) || !fullCss : !fullCss;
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
            if (!fullCss.includes('{')) {
              const targetSel = inferDefaultTargetForNewClass(classTargets);
              fullCss = `${targetSel} {\n${fullCss}\n}`;
            }
            let createdName = null;
            recordChange(() => {
              const className = generateUserClassName();
              createdName = className;
              activeClass.classList.remove('newclass');
              activeClass.classList.add('userclass');
              activeClass.dataset.className = className;
              activeClass.dataset.cssText = fullCss;
              collapseUserClassEl(activeClass);
              const targetInfo = getClassTargetInfo(fullCss);
              const validTargets = expandClassTargets(classTargets, targetInfo);
              for (const ct of validTargets) setDirectClassState(ct, className, true);
              ensureNewClass();
              syncUserClassStyles();
            });
            activeClass.contentEditable = 'false';
            if (createdName) {
              setActiveClassMode(createdName);
            }
          } else {
            activeClass.textContent = '';
            activeClass.contentEditable = 'false';
          }
        } else if (!empty && fullCss) {
          recordChange(() => {
            activeClass.dataset.cssText = fullCss;
            activeClass.contentEditable = 'false';
            collapseUserClassEl(activeClass);
            syncUserClassStyles();
          });
        } else {
          const clsName = activeClass.dataset.className;
          recordChange(() => {
            removeUserClassEverywhere(clsName);
            activeClass.remove();
            syncUserClassStyles();
          });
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

    function hoistClassInBook(bookEl, cls, targetInfo) {
      if (!bookEl || !cls || !targetInfo || targetInfo.targets.length === 0) return false;
      const notCls = getNotClassName(cls);
      const maxLevel = targetInfo.maxLevel;
      let changed = false;

      const getMatchingPageChildren = (page) => {
        const wantImg = targetInfo.targets.includes('img');
        const wantP = targetInfo.targets.includes('p');
        return Array.from(page.children).filter(
          (c) => (wantImg && c.tagName === 'IMG') || (wantP && c.matches && c.matches(INPUT_SELECTOR))
        );
      };

      const pageIsRelevant = (page) => {
        if (maxLevel === 2) return true;
        if (maxLevel === 3) return getMatchingPageChildren(page).length > 0;
        return false;
      };

      // Step 1: Hoist from img/p up to .page
      if (maxLevel === 3) {
        for (const page of getBookPages(bookEl)) {
          if (page.classList.contains(cls) || page.classList.contains(notCls)) continue;
          const children = getMatchingPageChildren(page);
          if (children.length === 0) continue;
          const onChildren = children.filter((c) => c.classList.contains(cls) && !c.classList.contains(notCls));
          const offChildren = children.filter((c) => !c.classList.contains(cls));
          if (onChildren.length > 0 && (offChildren.length === 0 || onChildren.length > offChildren.length)) {
            page.classList.add(cls);
            onChildren.forEach((c) => c.classList.remove(cls));
            offChildren.forEach((c) => c.classList.add(notCls));
            changed = true;
          }
        }
      }

      // Helper to flip a partial-off page to work under an ON parent
      const adaptPartialOffPageUnderOnParent = (page) => {
        if (maxLevel < 3) return;
        const children = getMatchingPageChildren(page);
        for (const c of children) {
          if (c.classList.contains(cls)) {
            c.classList.remove(cls);
          } else {
            c.classList.add(notCls);
          }
        }
      };

      const classifyPage = (page) => {
        if (page.classList.contains(cls)) {
          return 'on';
        }
        if (maxLevel === 3) {
          const children = getMatchingPageChildren(page);
          if (children.some((c) => c.classList.contains(cls))) return 'partial-off';
        }
        return 'off';
      };

      // Step 2: Hoist from .page up to grouped .signature
      if (maxLevel >= 2) {
        const sigs = getRealSignatures(bookEl).filter(
          (s) => isGroupedSignature(s) && !s.classList.contains('pending-new-sig')
        );
        for (const sig of sigs) {
          if (sig.classList.contains(cls) || sig.classList.contains(notCls)) continue;
          const pages = getRealPages(sig).filter(pageIsRelevant);
          if (pages.length === 0) continue;
          const onPages = [];
          const offPages = [];
          const partialOffPages = [];
          for (const p of pages) {
            const st = classifyPage(p);
            if (st === 'on') onPages.push(p);
            else if (st === 'partial-off') partialOffPages.push(p);
            else offPages.push(p);
          }
          const nonOnCount = offPages.length + partialOffPages.length;
          if (onPages.length > 0 && (nonOnCount === 0 || onPages.length > nonOnCount)) {
            sig.classList.add(cls);
            onPages.forEach((p) => p.classList.remove(cls));
            offPages.forEach((p) => {
              p.classList.remove(cls);
              p.classList.add(notCls);
            });
            partialOffPages.forEach((p) => adaptPartialOffPageUnderOnParent(p));
            changed = true;
          }
        }
      }

      // Step 3: Hoist from direct book subunits (grouped .signature or ungrouped .page) up to .book
      if (maxLevel >= 1 && !bookEl.classList.contains(cls) && !bookEl.classList.contains(notCls)) {
        const directSubs = getDirectSubunits(bookEl, targetInfo);
        const relevantSubs = directSubs.filter((sub) => {
          if (isGroupedSignature(sub)) {
            if (maxLevel === 1) return true;
            return getRealPages(sub).some(pageIsRelevant);
          }
          if (sub.classList.contains('page')) return pageIsRelevant(sub);
          return false;
        });

        if (relevantSubs.length > 0) {
          const onSubs = [];
          const offSubs = [];
          const partialOffSubs = [];
          for (const sub of relevantSubs) {
            if (sub.classList.contains(cls)) {
              onSubs.push(sub);
            } else if (isGroupedSignature(sub)) {
              const pages = getRealPages(sub).filter(pageIsRelevant);
              const anyMarked = pages.some((p) => classifyPage(p) !== 'off');
              if (anyMarked) partialOffSubs.push(sub);
              else offSubs.push(sub);
            } else if (sub.classList.contains('page')) {
              if (classifyPage(sub) === 'partial-off') partialOffSubs.push(sub);
              else offSubs.push(sub);
            }
          }
          const nonOnCount = offSubs.length + partialOffSubs.length;
          if (onSubs.length > 0 && (nonOnCount === 0 || onSubs.length > nonOnCount)) {
            bookEl.classList.add(cls);
            onSubs.forEach((sub) => sub.classList.remove(cls));
            offSubs.forEach((sub) => {
              sub.classList.remove(cls);
              sub.classList.add(notCls);
            });
            for (const sub of partialOffSubs) {
              if (isGroupedSignature(sub)) {
                const pages = getRealPages(sub).filter(pageIsRelevant);
                for (const p of pages) {
                  const st = classifyPage(p);
                  if (st === 'on') p.classList.remove(cls);
                  else if (st === 'partial-off') adaptPartialOffPageUnderOnParent(p);
                  else p.classList.add(notCls);
                }
              } else if (sub.classList.contains('page')) {
                adaptPartialOffPageUnderOnParent(sub);
              }
            }
            changed = true;
          }
        }
      }

      return changed;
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
        if (!alreadyMigrated && (bookEl.classList.contains('published') || hasLegacyNoNum)) {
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

      // 2. Retroactively wrap bare legacy classes (without { ... }) and hoist to highest level possible
      const hoistCandidates = new Set();
      for (const pill of getUserClassElements()) {
        const cls = pill.dataset.className;
        if (!cls) continue;
        const fullCss = getUserClassFullCss(pill);
        if (!fullCss) continue;

        if (!fullCss.includes('{')) {
          const matchedNodes = Array.from(booksContainer.querySelectorAll(`.${CSS.escape(cls)}`));
          const foundTargets = new Set();
          for (const node of matchedNodes) {
            if (node.tagName === 'IMG') foundTargets.add('img');
            else if (node.matches && node.matches(INPUT_SELECTOR)) foundTargets.add('p');
            else if (node.classList.contains('page') && !node.classList.contains('ghost')) foundTargets.add('page');
            else if (isGroupedSignature(node)) foundTargets.add('group');
            else if (node.classList.contains('book')) foundTargets.add('book');
          }
          const ordered = TARGET_TYPE_ORDER.filter((t) => foundTargets.has(t));
          const targetHeader = ordered.length > 0 ? ordered.join(', ') : 'img';
          const wrappedCss = `${targetHeader} {\n${fullCss}\n}`;
          pill.dataset.cssText = wrappedCss;
          collapseUserClassEl(pill);
          hoistCandidates.add(cls);
          didMigrate = true;
        } else if (specificBooks) {
          // Newly imported published books (e.g. 260918) may have classes on individual img/p nodes
          hoistCandidates.add(cls);
        }
      }

      for (const cls of hoistCandidates) {
        if (cls === pageNumCls) continue;
        const targetInfo = getClassTargetInfoForName(cls);
        for (const bookEl of books) {
          if (hoistClassInBook(bookEl, cls, targetInfo)) {
            didMigrate = true;
          }
        }
      }

      if (didMigrate) {
        syncUserClassStyles();
      }
      return didMigrate;
    }

    return {
      SPREAD_CLASS_MODE,
      createNewClassDiv,
      getUserClassElements,
      getClassPillByName,
      isSpreadClassMode,
      isClassMode,
      getActiveClassName,
      getActiveClassEl,
      setActiveClassMode,
      exitClassMode,
      getCycleableClasses,
      cycleClassMode,
      resetToggleCycle,
      generateUserClassName,
      ensureNewClass,
      readUserClassEditorCss,
      getUserClassFullCss,
      expandUserClassEl,
      collapseUserClassEl,
      getClassTargetInfoForName,
      getNodeLevel,
      getEffectiveClassState,
      getClassScopeRoots,
      isClassUsedInRoots,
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
      removeUserClassEverywhere,
      ensureClassPillExists,
      finishEditingClass,
      findOrEnsurePageNumberClass,
      hoistClassInBook,
      migrateLegacyClassesAndPageNumbers,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorClasses = createEditorClasses;
})();
