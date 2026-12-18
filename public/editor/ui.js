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
    const darkModeBtn = createDivButton('darkmode');

    const shareBtn = createDivButton('share', 'share');
    shareBtn.style.display = 'none';

    const publishBtn = createDivButton('publish', 'publish');
    publishBtn.style.display = 'none';

    const publishForm = document.createElement('form');
    publishForm.className = 'publish-form';

    const publishSlugInput = document.createElement('input');
    publishSlugInput.type = 'text';
    publishSlugInput.className = 'publish-slug';
    publishSlugInput.placeholder = 'slug';
    publishSlugInput.spellcheck = false;
    publishSlugInput.autocomplete = 'off';
    publishSlugInput.setAttribute('aria-label', 'Publish URL slug');

    const publishSubmitBtn = createDivButton('publish-go', 'ok');
    publishSubmitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (publishSubmitBtn.disabled) return;
      if (typeof publishForm.requestSubmit === 'function') {
        publishForm.requestSubmit();
      } else {
        publishForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      }
    });

    publishForm.append(publishSlugInput, publishSubmitBtn);

    const authBtn = createDivButton('authbtn', '...');
    authBtn.disabled = true;

    const undoBtn = createDivButton('tool-btn undobtn', 'undo');
    undoBtn.disabled = true;

    const redoBtn = createDivButton('tool-btn redobtn', 'redo');
    redoBtn.disabled = true;

    const pasteBeforeBtn = createDivButton('tool-btn pastebeforebtn', 'v', {
      'aria-label': 'Paste before (Ctrl+Shift+V)',
    });
    pasteBeforeBtn.disabled = true;

    const pasteBtn = createDivButton('tool-btn pastebtn', 'v', {
      'aria-label': 'Paste after (Ctrl+V)',
    });
    pasteBtn.disabled = true;

    const selectionActions = document.createElement('div');
    selectionActions.className = 'selection-actions';

    const ctrlBtn = createDivButton('mod-btn ctrl-btn', 'ctrl', {
      'aria-pressed': 'false',
      'aria-label': 'Toggle Ctrl multi-select',
    });
    const shiftBtn = createDivButton('mod-btn shift-btn', 'shift', {
      'aria-pressed': 'false',
      'aria-label': 'Toggle Shift range-select',
    });

    const selectBtn = createDivButton('tool-btn select-btn', 'select all', {
      'aria-label': 'Select all (Ctrl+A)',
    });

    const cutBtn = createDivButton('tool-btn cutbtn', 'x', {
      'aria-label': 'Cut (Ctrl+X)',
    });
    const copyBtn = createDivButton('tool-btn copybtn', 'c', {
      'aria-label': 'Copy (Ctrl+C)',
    });
    const deleteBtn = createDivButton('tool-btn deletebtn', 'delete', {
      'aria-label': 'Delete',
    });
    const groupBtn = createDivButton('tool-btn groupbtn', 'group');
    const ungroupBtn = createDivButton('tool-btn ungroupbtn', 'ungroup');
    const seeAllClassBtn = createDivButton('tool-btn seeallbtn', 'see all');

    selectionActions.append(groupBtn, ungroupBtn, seeAllClassBtn);

    const bottomDock = document.createElement('div');
    bottomDock.className = 'bottom-dock';

    const bottomDeleteRow = document.createElement('div');
    bottomDeleteRow.className = 'bottom-delete-row';
    bottomDeleteRow.append(deleteBtn);

    const bottomNewRow = document.createElement('div');
    bottomNewRow.className = 'bottom-new-row';

    const bottomActionRow = document.createElement('div');
    bottomActionRow.className = 'bottom-action-row';
    bottomActionRow.append(cutBtn, copyBtn, pasteBeforeBtn, pasteBtn);

    const bottomModRow = document.createElement('div');
    bottomModRow.className = 'bottom-mod-row';
    bottomModRow.append(ctrlBtn, shiftBtn);

    bottomDock.append(bottomDeleteRow, bottomNewRow, bottomActionRow, bottomModRow);

    const menuWrap = document.createElement('div');
    menuWrap.className = 'menu-wrap';

    const locationSwitcher = document.createElement('div');
    locationSwitcher.className = 'location-switcher';

    const locationCol = document.createElement('div');
    locationCol.className = 'location-col';

    const locationLevelsCol = document.createElement('div');
    locationLevelsCol.className = 'location-levels-col';

    const homeBtn = createDivButton('location-option homebutton', 'books', { 'aria-pressed': 'true' });
    const storageBtn = createDivButton('location-option storagebutton', 'storage', { 'aria-pressed': 'false' });
    const trashBtn = createDivButton('location-option trashbutton', 'trash', { 'aria-pressed': 'false' });
    const publishedBtn = createDivButton('location-option publishedbutton', 'published', { 'aria-pressed': 'false' });
    locationCol.append(homeBtn, storageBtn, trashBtn, publishedBtn);
    locationSwitcher.append(locationCol, locationLevelsCol);

    const backupsBtn = createDivButton('backupsbutton', 'backups', { 'aria-pressed': 'false' });
    backupsBtn.style.display = 'none';

    const sharesBtn = createDivButton('sharesbutton', 'shares', { 'aria-pressed': 'false' });
    sharesBtn.style.display = 'none';

    const newDrawer = document.createElement('div');
    newDrawer.className = 'new-drawer';
    newDrawer.tabIndex = -1;

    const newToggle = createDivButton('new-toggle', 'new', {
      'aria-expanded': 'false',
      'aria-label': 'New item or upload',
    });

    const newBody = document.createElement('div');
    newBody.className = 'new-body';

    const newBookBtn = createDivButton('new-option new-book-btn', 'book');
    const newGroupBtn = createDivButton('new-option new-group-btn', 'group');
    const newSpreadBtn = createDivButton('new-option new-spread-btn', 'spread');
    const newPageBtn = createDivButton('new-option new-page-btn', 'page');
    const newUploadBtn = createDivButton('new-option new-upload-btn', 'upload');

    newBody.append(newBookBtn, newGroupBtn, newSpreadBtn, newPageBtn, newUploadBtn);
    newDrawer.append(newToggle, newBody);

    const imageFileInput = document.createElement('input');
    imageFileInput.type = 'file';
    imageFileInput.accept = 'image/*';
    imageFileInput.multiple = true;
    imageFileInput.style.display = 'none';

    const spreadBtn = createDivButton('spreadtoggle', 'spread');
    spreadBtn.disabled = true;

    const pageNumbersBtn = createDivButton('pagenumbers', 'numbers');
    pageNumbersBtn.disabled = true;

    const classesContainer = document.createElement('div');
    classesContainer.className = 'classes';

    const classesDrawer = document.createElement('div');
    classesDrawer.className = 'classes-drawer';
    classesDrawer.tabIndex = -1;

    const classesToggle = createDivButton('classes-toggle', 'classes', {
      'aria-expanded': 'false',
    });

    const classesBody = document.createElement('div');
    classesBody.className = 'classes-body';
    classesBody.append(spreadBtn, pageNumbersBtn, classesContainer);
    classesDrawer.append(classesToggle, classesBody);

    const r2Stats = createDivButton('r2', 'stats');
    r2Stats.style.display = 'none';

    const r2Tooltip = document.createElement('div');
    r2Tooltip.className = 'r2-tooltip';
    r2Tooltip.setAttribute('role', 'tooltip');

    const topLeftBar = document.createElement('div');
    topLeftBar.className = 'top-left-bar';

    const toolsContainer = document.createElement('div');
    toolsContainer.className = 'tools';

    if (isSharePreview) {
      document.body.classList.add('share-preview');
      topLevelButtons.append(indexLink, darkModeBtn);
      topLevel.append(topLevelButtons);
    } else {
      document.body.classList.add('mode-book');
      topLevelButtons.append(
        indexLink,
        darkModeBtn,
        shareBtn,
        publishBtn,
        publishForm,
        sharesBtn,
        backupsBtn,
        pdfBtn,
        r2Stats,
        authBtn
      );
      menuWrap.append(menuToggleBtn, topLevelButtons);
      topLevel.append(menuWrap);
      topLeftBar.append(locationSwitcher, newDrawer, classesDrawer);
      toolsContainer.append(
        topLevel,
        undoBtn,
        redoBtn,
        selectBtn,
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

    const emptyTrashBtn = createDivButton('emptytrash', 'empty trash');
    emptyTrashBtn.disabled = true;
    trashContainer.appendChild(emptyTrashBtn);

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
        topLevel,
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
      publishBtn,
      publishForm,
      publishSlugInput,
      publishSubmitBtn,
      authBtn,
      undoBtn,
      redoBtn,
      pasteBeforeBtn,
      pasteBtn,
      selectionActions,
      ctrlBtn,
      shiftBtn,
      selectBtn,
      cutBtn,
      copyBtn,
      deleteBtn,
      groupBtn,
      ungroupBtn,
      seeAllClassBtn,
      bottomDock,
      bottomDeleteRow,
      bottomNewRow,
      bottomActionRow,
      bottomModRow,
      menuWrap,
      locationSwitcher,
      locationCol,
      locationLevelsCol,
      homeBtn,
      storageBtn,
      trashBtn,
      publishedBtn,
      backupsBtn,
      sharesBtn,
      newDrawer,
      newToggle,
      newBody,
      newBookBtn,
      newGroupBtn,
      newSpreadBtn,
      newPageBtn,
      newUploadBtn,
      imageFileInput,
      spreadBtn,
      pageNumbersBtn,
      classesContainer,
      classesDrawer,
      classesToggle,
      classesBody,
      r2Stats,
      r2Tooltip,
      topLeftBar,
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
