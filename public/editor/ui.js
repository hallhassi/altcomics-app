(() => {
  function createEditorUI(isSharePreview, isDevHost) {
    const { createDivButton } = window.BookApp.editorUtils;

    let colorSchemeMeta = document.head.querySelector('meta[name="color-scheme"]');
    if (!colorSchemeMeta) {
      colorSchemeMeta = document.createElement('meta');
      colorSchemeMeta.name = 'color-scheme';
      colorSchemeMeta.content = 'light';
      document.head.appendChild(colorSchemeMeta);
    }

    let userClassesStyle = document.getElementById('user-classes-style');
    if (!userClassesStyle) {
      userClassesStyle = document.createElement('style');
      userClassesStyle.id = 'user-classes-style';
      document.head.appendChild(userClassesStyle);
    }

    const topLevel = document.createElement('div');
    topLevel.className = 'toplevel';
    topLevel.tabIndex = -1;

    const menuToggleBtn = createDivButton('menu-toggle', '☰', {
      'aria-label': 'Menu',
      'aria-expanded': 'false',
    });

    const topLevelButtons = document.createElement('div');
    topLevelButtons.className = 'toplevelbuttons';

    const indexLink = document.createElement('a');
    indexLink.className = 'indexlink';
    indexLink.href = isDevHost ? './?home' : './';
    indexLink.textContent = 'index';

    const pdfBtn = createDivButton('pdf', 'save as pdf');
    const installAppBtn = createDivButton('installapp', 'install app');
    installAppBtn.style.display = 'none';
    if (window.BookApp && window.BookApp.pwa && typeof window.BookApp.pwa.wireButton === 'function') {
      window.BookApp.pwa.wireButton(installAppBtn);
    }
    const darkModeBtn = createDivButton('darkmode');

    const shareBtn = createDivButton('share', 'share');
    shareBtn.style.display = 'none';

    const authBtn = createDivButton('authbtn', '...');
    authBtn.disabled = true;

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const LUCIDE_SHAPES = {
      undo: [
        ['path', { d: 'M3 7v6h6' }],
        ['path', { d: 'M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13' }],
      ],
      redo: [
        ['path', { d: 'M21 7v6h-6' }],
        ['path', { d: 'M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7' }],
      ],
      clipboard: [
        ['rect', { width: '8', height: '4', x: '8', y: '2', rx: '1', ry: '1' }],
        ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' }],
      ],
      'clipboard-minus': [
        ['rect', { width: '8', height: '4', x: '8', y: '2', rx: '1', ry: '1' }],
        ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' }],
        ['path', { d: 'M9 14h6' }],
      ],
      'clipboard-plus': [
        ['rect', { width: '8', height: '4', x: '8', y: '2', rx: '1', ry: '1' }],
        ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' }],
        ['path', { d: 'M9 14h6' }],
        ['path', { d: 'M12 17v-6' }],
      ],
      trash: [
        ['path', { d: 'M3 6h18' }],
        ['path', { d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }],
        ['path', { d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' }],
      ],
    };

    function createLucideIcon(name) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'lucide-icon');
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.8');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      const shapes = LUCIDE_SHAPES[name] || [];
      for (const [tag, attrs] of shapes) {
        const node = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs)) {
          node.setAttribute(k, v);
        }
        svg.appendChild(node);
      }
      return svg;
    }

    function createIconButton(className, iconName, attrs = {}) {
      const btn = createDivButton(className, '', attrs);
      btn.appendChild(createLucideIcon(iconName));
      return btn;
    }

    const undoBtn = createIconButton('tool-btn icon-square-btn undobtn', 'undo', {
      'aria-label': 'Undo',
    });
    undoBtn.disabled = true;

    const redoBtn = createIconButton('tool-btn icon-square-btn redobtn', 'redo', {
      'aria-label': 'Redo',
    });
    redoBtn.disabled = true;

    const pasteBeforeBtn = createIconButton('tool-btn icon-square-btn pastebeforebtn', 'clipboard-plus', {
      'aria-label': 'Paste before (Ctrl+Shift+V)',
    });
    pasteBeforeBtn.disabled = true;

    const pasteBtn = createIconButton('tool-btn icon-square-btn pastebtn', 'clipboard-plus', {
      'aria-label': 'Paste after (Ctrl+V)',
    });
    pasteBtn.disabled = true;

    const selectionActions = document.createElement('div');
    selectionActions.className = 'selection-actions';

    const cutBtn = createIconButton('tool-btn icon-square-btn cutbtn', 'clipboard-minus', {
      'aria-label': 'Cut (Ctrl+X)',
    });
    const copyBtn = createIconButton('tool-btn icon-square-btn copybtn', 'clipboard', {
      'aria-label': 'Copy (Ctrl+C)',
    });
    const deleteBtn = createIconButton('tool-btn icon-square-btn deletebtn', 'trash', {
      'aria-label': 'Delete',
    });
    const seeAllClassBtn = createDivButton('tool-btn seeallbtn', 'see all');

    selectionActions.append(seeAllClassBtn);

    const bottomDock = document.createElement('div');
    bottomDock.className = 'bottom-dock';

    const bottomDeleteRow = document.createElement('div');
    bottomDeleteRow.className = 'bottom-delete-row';
    bottomDeleteRow.append(deleteBtn);

    const bottomActionRow = document.createElement('div');
    bottomActionRow.className = 'bottom-action-row';
    bottomActionRow.append(cutBtn, copyBtn, pasteBeforeBtn, pasteBtn);

    bottomDock.append(
      bottomDeleteRow,
      bottomActionRow
    );

    const menuWrap = document.createElement('div');
    menuWrap.className = 'menu-wrap';

    const locationSwitcher = document.createElement('div');
    locationSwitcher.className = 'location-switcher';

    const locationCol = document.createElement('div');
    locationCol.className = 'location-col';

    const storageBtn = createDivButton('location-option storagebutton', 'storage', { 'aria-pressed': 'false' });
    const trashBtn = createDivButton('location-option trashbutton', 'trash', { 'aria-pressed': 'false' });
    const emptyTrashBtn = createDivButton('location-option emptytrash', 'empty trash');
    emptyTrashBtn.disabled = true;
    locationCol.append(storageBtn, trashBtn, emptyTrashBtn);
    locationSwitcher.append(locationCol);

    const backupsBtn = createDivButton('backupsbutton', 'backups', { 'aria-pressed': 'false' });
    backupsBtn.style.display = 'none';

    const sharesBtn = createDivButton('sharesbutton', 'shares', { 'aria-pressed': 'false' });
    sharesBtn.style.display = 'none';

    const imageFileInput = document.createElement('input');
    imageFileInput.type = 'file';
    imageFileInput.accept = 'image/*';
    imageFileInput.multiple = true;
    imageFileInput.style.display = 'none';

    const classesBtn = createDivButton('classestoggle', '', {
      'aria-label': 'Toggle classes drawer',
      'aria-expanded': 'false',
      'aria-pressed': 'false',
    });
    const classesTabLabel = document.createElement('span');
    classesTabLabel.className = 'classes-tab-label';
    classesTabLabel.textContent = 'classes';
    classesBtn.appendChild(classesTabLabel);

    const spreadBtn = createDivButton('spreadtoggle', 'spread');
    spreadBtn.disabled = true;

    const pageNumbersBtn = createDivButton('pagenumbers', 'numbers');
    pageNumbersBtn.disabled = true;

    const classesContainer = document.createElement('div');
    classesContainer.className = 'classes';
    classesContainer.append(spreadBtn);

    const classesDrawer = document.createElement('div');
    classesDrawer.className = 'classes-drawer';
    classesDrawer.tabIndex = -1;

    const classesBody = document.createElement('div');
    classesBody.className = 'classes-body';
    classesBody.append(classesContainer);
    classesDrawer.append(classesBtn, classesBody);

    const r2Stats = createDivButton('r2', 'stats');
    r2Stats.style.display = 'none';

    const r2Tooltip = document.createElement('div');
    r2Tooltip.className = 'r2-tooltip';
    r2Tooltip.setAttribute('role', 'tooltip');

    const topLeftBar = document.createElement('div');
    topLeftBar.className = 'top-left-bar';

    const topLeftCol = document.createElement('div');
    topLeftCol.className = 'top-left-col';

    const topLeftRow = document.createElement('div');
    topLeftRow.className = 'top-left-row';

    const toolsContainer = document.createElement('div');
    toolsContainer.className = 'tools';

    if (isSharePreview) {
      document.body.classList.add('share-preview');
    } else {
      document.body.classList.add('mode-book');
      topLevelButtons.append(
        indexLink,
        darkModeBtn,
        shareBtn,
        sharesBtn,
        backupsBtn,
        pdfBtn,
        installAppBtn,
        r2Stats,
        authBtn
      );
      menuWrap.append(menuToggleBtn, topLevelButtons);
      topLevel.append(menuWrap);
      topLeftRow.append(topLevel, locationSwitcher);
      topLeftCol.append(topLeftRow);
      topLeftBar.append(topLeftCol);
      toolsContainer.append(
        undoBtn,
        redoBtn,
        classesDrawer,
        selectionActions
      );
    }

    const booksContainer = document.createElement('div');
    booksContainer.className = 'books';

    const storageContainer = document.createElement('div');
    storageContainer.className = 'storage';

    const storageClassView = document.createElement('div');
    storageClassView.className = 'storage-class-view';

    const trashContainer = document.createElement('div');
    trashContainer.className = 'trash';

    const backupsContainer = document.createElement('div');
    backupsContainer.className = 'backups';

    const backupsHeader = document.createElement('div');
    backupsHeader.className = 'backups-header';

    const saveBackupNowBtn = createDivButton('', 'save backup');
    const closeBackupsBtn = createDivButton('', 'close');

    backupsHeader.append(saveBackupNowBtn, closeBackupsBtn);

    const backupsList = document.createElement('div');
    backupsList.className = 'backups-list';
    backupsContainer.append(backupsHeader, backupsList);

    const sharesContainer = document.createElement('div');
    sharesContainer.className = 'shares';

    const sharesHeader = document.createElement('div');
    sharesHeader.className = 'shares-header';

    const importAllSharesGroupsBtn = createDivButton('', 'import all as groups');
    importAllSharesGroupsBtn.disabled = true;
    const importAllSharesBooksBtn = createDivButton('', 'import all as books');
    importAllSharesBooksBtn.disabled = true;
    const closeSharesBtn = createDivButton('', 'close');
    sharesHeader.append(importAllSharesGroupsBtn, importAllSharesBooksBtn, closeSharesBtn);

    const sharesUrlForm = document.createElement('form');
    sharesUrlForm.className = 'shares-url-form';

    const sharesUrlInput = document.createElement('input');
    sharesUrlInput.type = 'text';
    sharesUrlInput.className = 'shares-url-input';
    sharesUrlInput.placeholder = 'paste share url or id';
    sharesUrlInput.spellcheck = false;
    sharesUrlInput.autocomplete = 'off';
    sharesUrlInput.setAttribute('aria-label', 'Share link or ID');

    const importUrlAsGroupBtn = createDivButton('', 'import as group');
    const importUrlAsBookBtn = createDivButton('', 'import as book');
    sharesUrlForm.append(sharesUrlInput, importUrlAsGroupBtn, importUrlAsBookBtn);

    const sharesStatus = document.createElement('div');
    sharesStatus.className = 'shares-status';

    const sharesList = document.createElement('div');
    sharesList.className = 'shares-list';
    sharesContainer.append(sharesHeader, sharesUrlForm, sharesStatus, sharesList);

    if (isSharePreview) {
      document.body.prepend(
        toolsContainer,
        booksContainer,
        storageContainer,
        storageClassView,
        trashContainer
      );
    } else {
      document.body.prepend(
        topLeftBar,
        toolsContainer,
        bottomDock,
        booksContainer,
        storageContainer,
        storageClassView,
        trashContainer,
        backupsContainer,
        sharesContainer
      );
      document.body.appendChild(r2Tooltip);
      document.body.appendChild(imageFileInput);
    }

    return {
      colorSchemeMeta,
      userClassesStyle,
      topLevel,
      menuToggleBtn,
      topLevelButtons,
      indexLink,
      pdfBtn,
      darkModeBtn,
      shareBtn,
      authBtn,
      undoBtn,
      redoBtn,
      pasteBeforeBtn,
      pasteBtn,
      selectionActions,
      cutBtn,
      copyBtn,
      deleteBtn,
      seeAllClassBtn,
      bottomDock,
      bottomDeleteRow,
      bottomActionRow,
      menuWrap,
      locationSwitcher,
      locationCol,
      storageBtn,
      trashBtn,
      backupsBtn,
      sharesBtn,
      imageFileInput,
      classesBtn,
      spreadBtn,
      pageNumbersBtn,
      classesContainer,
      classesDrawer,
      classesBody,
      r2Stats,
      r2Tooltip,
      topLeftBar,
      topLeftRow,
      toolsContainer,
      booksContainer,
      storageContainer,
      storageClassView,
      trashContainer,
      emptyTrashBtn,
      backupsContainer,
      backupsHeader,
      saveBackupNowBtn,
      closeBackupsBtn,
      backupsList,
      sharesContainer,
      sharesHeader,
      importAllSharesGroupsBtn,
      importAllSharesBooksBtn,
      closeSharesBtn,
      sharesUrlForm,
      sharesUrlInput,
      importUrlAsGroupBtn,
      importUrlAsBookBtn,
      sharesStatus,
      sharesList,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorUI = createEditorUI;
})();
