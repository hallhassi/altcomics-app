(() => {
  function createEditorClasses({
    ui,
    getSelectedEls,
    getWritableEl,
    isOverlayOpen,
    isBookMode,
    isGroupMode,
    isElementsMode,
    getVisibleBooks,
    getCurrentBook,
    getGroupViewItems,
    isUngroupedPage,
    getBookPages,
    getRealPages,
    isGroupedSignature,
    getVisualSpreads,
    setSelected,
    setWritable,
    recordChange,
  }) {
    const {
      INPUT_SELECTOR,
      compileUserClassCss,
      shortenClassCss,
      imagesMatch,
      isContentEmpty,
    } = window.BookApp.editorUtils;
    const { booksContainer, classesContainer, userClassesStyle } = ui;

    function createNewClassDiv() {
      const div = document.createElement('div');
      div.className = 'newclass';
      div.contentEditable = 'false';
      return div;
    }

    function getUserClassElements() {
      return Array.from(classesContainer.querySelectorAll(':scope > .userclass'));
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

    function getUserClassFullCss(el) {
      if (!el) return '';
      const writableEl = getWritableEl();
      if (el === writableEl || el.classList.contains('writeable')) {
        return (el.textContent || '').trim();
      }
      if (typeof el.dataset.cssText === 'string') {
        return el.dataset.cssText.trim();
      }
      return (el.textContent || '').trim();
    }

    function expandUserClassEl(el) {
      if (!el || !el.classList.contains('userclass')) return;
      const full = getUserClassFullCss(el);
      el.dataset.cssText = full;
      el.textContent = full;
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
      el.textContent = shortenClassCss(full);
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
      const sel = '.' + CSS.escape(cls);
      return roots.some((root) => root && (root.classList.contains(cls) || Boolean(root.querySelector(sel))));
    }

    function getVisibleUserClassElements() {
      return getUserClassElements().filter((el) => !el.classList.contains('class-out-of-scope'));
    }

    function syncUserClassUnusedState() {
      const scopeRoots = getClassScopeRoots();
      const selectedSet = new Set(getSelectedEls());
      const writableEl = getWritableEl();
      for (const el of getUserClassElements()) {
        const cls = el.dataset.className;
        const isUsedAnywhere = Boolean(cls && booksContainer.querySelector('.' + CSS.escape(cls)));
        el.classList.toggle('unused', !isUsedAnywhere);
        const isEditing = el === writableEl || el.classList.contains('writeable');
        const isSelected = selectedSet.has(el);
        const inScope = !isUsedAnywhere || isEditing || isSelected || isClassUsedInRoots(cls, scopeRoots);
        el.classList.toggle('class-out-of-scope', !inScope);
      }
    }

    function syncClassMatchHighlights() {
      booksContainer.querySelectorAll('.class-match-highlight').forEach((el) => {
        el.classList.remove('class-match-highlight');
      });
      if (isOverlayOpen()) return;
      const selectedEls = getSelectedEls();
      const writableEl = getWritableEl();
      const activeClassNames = [];
      const seen = new Set();
      for (const el of selectedEls) {
        if (el && el.classList.contains('userclass') && classesContainer.contains(el) && el.dataset.className) {
          if (!seen.has(el.dataset.className)) {
            seen.add(el.dataset.className);
            activeClassNames.push(el.dataset.className);
          }
        }
      }
      if (
        writableEl &&
        writableEl.classList.contains('userclass') &&
        classesContainer.contains(writableEl) &&
        writableEl.dataset.className &&
        !seen.has(writableEl.dataset.className)
      ) {
        activeClassNames.push(writableEl.dataset.className);
      }
      if (activeClassNames.length === 0) return;

      const selectors = activeClassNames.map((cls) => '.' + CSS.escape(cls));
      const matchesAnyClass = (node) =>
        Boolean(node && activeClassNames.some((cls) => node.classList && node.classList.contains(cls)));
      const containsAnyClass = (node) =>
        Boolean(node && (matchesAnyClass(node) || selectors.some((sel) => Boolean(node.querySelector(sel)))));

      if (isBookMode()) {
        for (const book of getVisibleBooks()) {
          if (containsAnyClass(book)) book.classList.add('class-match-highlight');
        }
        return;
      }

      const curBook = getCurrentBook();
      if (!curBook) return;

      if (isGroupMode()) {
        for (const item of getGroupViewItems(curBook)) {
          const ownerSig = isUngroupedPage(item) ? item.closest('.signature:not(.newsignature)') : null;
          if (containsAnyClass(item) || (ownerSig && matchesAnyClass(ownerSig))) {
            item.classList.add('class-match-highlight');
          }
        }
        return;
      }

      if (isElementsMode()) {
        if (matchesAnyClass(curBook)) {
          getBookPages(curBook).forEach((p) => p.classList.add('class-match-highlight'));
        }
        for (const sel of selectors) {
          curBook.querySelectorAll(sel).forEach((node) => {
            if (node.classList.contains('signature') && !node.classList.contains('newsignature')) {
              getRealPages(node).forEach((p) => p.classList.add('class-match-highlight'));
            } else if (
              (node.classList.contains('page') && !node.classList.contains('ghost')) ||
              node.tagName === 'IMG' ||
              (node.matches && node.matches(INPUT_SELECTOR))
            ) {
              node.classList.add('class-match-highlight');
            }
          });
        }
      }
    }

    function syncUserClassStyles() {
      const writableEl = getWritableEl();
      const rules = [];
      for (const el of getUserClassElements()) {
        const cls = el.dataset.className;
        if (el === writableEl || el.classList.contains('writeable')) {
          el.dataset.cssText = (el.textContent || '').trim();
        } else if (typeof el.dataset.cssText !== 'string') {
          el.dataset.cssText = (el.textContent || '').trim();
          el.textContent = shortenClassCss(el.dataset.cssText);
        }
        const css = getUserClassFullCss(el);
        if (cls && css) {
          const compiled = compileUserClassCss(cls, css);
          if (compiled) rules.push(compiled);
        }
      }
      userClassesStyle.textContent = rules.join('\n\n');
      syncUserClassUnusedState();
      syncClassMatchHighlights();
    }

    function resolveClassTarget(el) {
      if (!el || isOverlayOpen() || !booksContainer.contains(el)) return null;
      if (isBookMode()) {
        if (el.classList.contains('book')) return el;
        if (isGroupedSignature(el)) return el;
        if (el.classList.contains('page') && !el.classList.contains('ghost')) return el;
        return null;
      }
      if (isGroupMode()) {
        if (isGroupedSignature(el)) return el;
        if (el.classList.contains('page') && !el.classList.contains('ghost')) return el;
        return null;
      }
      if (
        (el.classList.contains('page') && !el.classList.contains('ghost')) ||
        el.tagName === 'IMG' ||
        (el.matches && el.matches(INPUT_SELECTOR))
      ) {
        return el;
      }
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

    function expandClassTargets(list) {
      const seen = new Set();
      const targets = [];
      for (const el of list) {
        const t = resolveClassTarget(el);
        if (!t) continue;
        if (!seen.has(t)) {
          seen.add(t);
          targets.push(t);
        }
        const paired = getPairedSpreadImg(t);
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

    function syncClassSelectionUI() {
      const pills = getUserClassElements();
      const targets = getSelectedClassTargets();
      const selectedEls = getSelectedEls();

      for (const pill of pills) {
        const cls = pill.dataset.className;
        if (targets.length > 0 && cls) {
          pill.classList.toggle('selected', targets.some((t) => t.classList.contains(cls)));
        } else {
          pill.classList.toggle('selected', selectedEls.includes(pill));
        }
      }
      syncUserClassUnusedState();
      syncClassMatchHighlights();
    }

    function removeUserClassEverywhere(className) {
      if (!className) return;
      const sel = '.' + CSS.escape(className);
      booksContainer.querySelectorAll(sel).forEach((el) => el.classList.remove(className));
    }

    function ensureClassPillExists(className, css) {
      let pill = classesContainer.querySelector(
        `.userclass[data-class-name="${CSS.escape(className)}"]`
      );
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

    function finishEditingClass(activeClass) {
      if (!activeClass) return;
      const isNew = activeClass.classList.contains('newclass');
      const empty = isContentEmpty(activeClass);
      setWritable(null);
      if (isNew) {
        const classTargets = getSelectedClassTargets();
        if (!empty) {
          const fullCss = (activeClass.textContent || '').trim();
          recordChange(() => {
            const className = generateUserClassName();
            activeClass.classList.remove('newclass');
            activeClass.classList.add('userclass');
            activeClass.dataset.className = className;
            activeClass.dataset.cssText = fullCss;
            collapseUserClassEl(activeClass);
            for (const ct of classTargets) ct.classList.add(className);
            ensureNewClass();
            syncUserClassStyles();
            if (classTargets.length === 0) {
              setSelected(activeClass);
            }
          });
          activeClass.contentEditable = classTargets.length === 0 ? 'true' : 'false';
        } else {
          activeClass.textContent = '';
          activeClass.contentEditable = 'false';
          if (classTargets.length === 0) {
            setSelected(null);
          }
        }
      } else if (!empty) {
        if (getSelectedClassTargets().length > 0) {
          activeClass.contentEditable = 'false';
        } else {
          setSelected(activeClass);
          activeClass.contentEditable = 'true';
        }
      } else {
        if (getSelectedClassTargets().length === 0) {
          setSelected(null);
        }
      }
      activeClass.blur();
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
    }

    return {
      createNewClassDiv,
      getUserClassElements,
      generateUserClassName,
      ensureNewClass,
      getUserClassFullCss,
      expandUserClassEl,
      collapseUserClassEl,
      getClassScopeRoots,
      isClassUsedInRoots,
      getVisibleUserClassElements,
      syncUserClassUnusedState,
      syncClassMatchHighlights,
      syncUserClassStyles,
      resolveClassTarget,
      getPairedSpreadImg,
      expandClassTargets,
      getSelectedClassTargets,
      syncClassSelectionUI,
      removeUserClassEverywhere,
      ensureClassPillExists,
      finishEditingClass,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorClasses = createEditorClasses;
})();
