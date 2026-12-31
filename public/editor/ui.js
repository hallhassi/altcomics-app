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

    const sharedIcons = window.BookApp && window.BookApp.icons;
    const createLucideIcon =
      sharedIcons && typeof sharedIcons.createLucideIcon === 'function'
        ? sharedIcons.createLucideIcon
        : () => document.createElementNS('http://www.w3.org/2000/svg', 'svg');

    function createIconButton(className, iconName, attrs = {}) {
      const btn = createDivButton(className, '', attrs);
      btn.appendChild(createLucideIcon(iconName));
      return btn;
    }

    function setButtonIcon(btn, iconName) {
      if (!btn) return;
      btn.replaceChildren(createLucideIcon(iconName));
    }

    const breadcrumbNav = document.createElement('nav');
    breadcrumbNav.className = 'owner-breadcrumb';
    breadcrumbNav.setAttribute('aria-label', 'Location');

    const breadcrumbHomeLink = document.createElement('a');
    breadcrumbHomeLink.className = 'owner-breadcrumb-home';
    breadcrumbHomeLink.href = './';
    breadcrumbHomeLink.setAttribute('aria-label', 'Index');
    breadcrumbHomeLink.title = 'Index';
    breadcrumbHomeLink.appendChild(createLucideIcon('house'));

    const breadcrumbSep1 = document.createElement('span');
    breadcrumbSep1.className = 'owner-breadcrumb-sep';
    breadcrumbSep1.textContent = '/';
    breadcrumbSep1.setAttribute('aria-hidden', 'true');

    const breadcrumbSectionBtn = createDivButton('owner-breadcrumb-item owner-breadcrumb-section', 'edit');

    const breadcrumbSep2 = document.createElement('span');
    breadcrumbSep2.className = 'owner-breadcrumb-sep owner-breadcrumb-sep-book';
    breadcrumbSep2.textContent = '/';
    breadcrumbSep2.setAttribute('aria-hidden', 'true');
    breadcrumbSep2.hidden = true;

    const breadcrumbBookLabel = document.createElement('span');
    breadcrumbBookLabel.className = 'owner-breadcrumb-item owner-breadcrumb-book is-current';
    breadcrumbBookLabel.hidden = true;

    breadcrumbNav.append(
      breadcrumbHomeLink,
      breadcrumbSep1,
      breadcrumbSectionBtn,
      breadcrumbSep2,
      breadcrumbBookLabel
    );

    // Unmounted compatibility refs (kept so auth sync wiring stays intact)
    const menuToggleBtn = createDivButton('menu-toggle', '☰', {
      'aria-label': 'Menu',
      'aria-expanded': 'false',
    });
    const topLevelButtons = document.createElement('div');
    topLevelButtons.className = 'toplevelbuttons';
    const indexLink = document.createElement('a');
    indexLink.className = 'indexlink';
    indexLink.href = './';
    indexLink.textContent = 'index';
    const archivesBtn = createDivButton('archivesbutton', 'archive', { 'aria-pressed': 'false' });
    const editorBtn = createDivButton('editorbutton', 'editor', { 'aria-pressed': 'true' });

    const pdfBtn = createIconButton('top-right-btn icon-square-btn pdf', 'download', {
      'aria-label': 'Save as PDF',
      title: 'Save as PDF',
    });
    const darkModeBtn = createIconButton('top-right-btn icon-square-btn darkmode', 'moon', {
      'aria-label': 'Switch to dark mode',
      title: 'Dark mode',
    });

    const hasSignedInUser = Boolean(
      window.BookApp &&
        window.BookApp.cloud &&
        typeof window.BookApp.cloud.getCurrentUser === 'function' &&
        window.BookApp.cloud.getCurrentUser()
    );

    const shareBtn = createIconButton('top-right-btn icon-square-btn share', 'share', {
      'aria-label': 'Share',
      title: 'Share',
    });
    if (!hasSignedInUser) {
      shareBtn.style.display = 'none';
    }

    const authBtn = createDivButton('authbtn', '...');
    authBtn.disabled = true;

    const topRightRow = document.createElement('div');
    topRightRow.className = 'top-right-row';
    topRightRow.append(darkModeBtn, shareBtn, pdfBtn);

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
    bottomDeleteRow.append(deleteBtn, undoBtn, redoBtn);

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

    const systemBtn = createDivButton('systembutton', 'system', { 'aria-pressed': 'false' });
    if (!hasSignedInUser) {
      systemBtn.style.display = 'none';
    }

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

    const r2Stats = createDivButton('r2', 'refresh');
    const systemStatsBody = document.createElement('div');
    systemStatsBody.className = 'system-stats-body';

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
      topLevel.append(breadcrumbNav);
      topLeftRow.append(topLevel, locationSwitcher);
      topLeftCol.append(topLeftRow);
      topLeftBar.append(topLeftCol);
      toolsContainer.append(
        topRightRow,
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

    const systemContainer = document.createElement('div');
    systemContainer.className = 'system';

    const systemHeader = document.createElement('div');
    systemHeader.className = 'system-header';

    const systemTitle = document.createElement('div');
    systemTitle.className = 'system-title';
    systemTitle.textContent = 'system';

    const closeSystemBtn = createDivButton('system-close', 'close');
    systemHeader.append(systemTitle, closeSystemBtn);

    const statsSection = document.createElement('section');
    statsSection.className = 'system-section system-stats';

    const statsSectionHeader = document.createElement('div');
    statsSectionHeader.className = 'system-section-header';

    const statsSectionTitle = document.createElement('div');
    statsSectionTitle.className = 'system-section-title';
    statsSectionTitle.textContent = 'stats';

    statsSectionHeader.append(statsSectionTitle, r2Stats);
    statsSection.append(statsSectionHeader, systemStatsBody);

    const trafficSection = document.createElement('section');
    trafficSection.className = 'system-section system-traffic';

    const trafficSectionHeader = document.createElement('div');
    trafficSectionHeader.className = 'system-section-header system-traffic-header';

    const trafficSectionTitle = document.createElement('div');
    trafficSectionTitle.className = 'system-section-title';
    trafficSectionTitle.textContent = 'traffic';

    const trafficRefreshBtn = createDivButton('traffic-refresh', 'refresh');
    const systemTrafficBody = document.createElement('div');
    systemTrafficBody.className = 'system-traffic-body';

    trafficSectionHeader.append(trafficSectionTitle, trafficRefreshBtn);
    trafficSection.append(trafficSectionHeader, systemTrafficBody);

    const sharesSection = document.createElement('section');
    sharesSection.className = 'system-section system-shares';

    const sharesSectionHeader = document.createElement('div');
    sharesSectionHeader.className = 'system-section-header';

    const sharesSectionTitle = document.createElement('div');
    sharesSectionTitle.className = 'system-section-title';
    sharesSectionTitle.textContent = 'shares';

    sharesSectionHeader.append(sharesSectionTitle);

    const sharesStatus = document.createElement('div');
    sharesStatus.className = 'shares-status';

    const sharesList = document.createElement('div');
    sharesList.className = 'shares-list';
    sharesSection.append(sharesSectionHeader, sharesStatus, sharesList);

    const backupsSection = document.createElement('section');
    backupsSection.className = 'system-section system-backups';

    const backupsSectionHeader = document.createElement('div');
    backupsSectionHeader.className = 'system-section-header';

    const backupsSectionTitle = document.createElement('div');
    backupsSectionTitle.className = 'system-section-title';
    backupsSectionTitle.textContent = 'backups';

    const backupsHeader = document.createElement('div');
    backupsHeader.className = 'backups-header';

    const saveBackupNowBtn = createDivButton('', 'save backup');
    backupsHeader.append(saveBackupNowBtn);
    backupsSectionHeader.append(backupsSectionTitle, backupsHeader);

    const backupsList = document.createElement('div');
    backupsList.className = 'backups-list';
    backupsSection.append(backupsSectionHeader, backupsList);

    systemContainer.append(systemHeader, statsSection, trafficSection, sharesSection, backupsSection);

    const archiveReaderContainer = document.createElement('div');
    archiveReaderContainer.className = 'archive-reader';

    const archiveReaderTimer = document.createElement('div');
    archiveReaderTimer.className = 'archive-reader-timer timed-countdown';
    archiveReaderTimer.setAttribute('aria-live', 'polite');
    archiveReaderTimer.hidden = true;

    const archiveReaderMeta = document.createElement('header');
    archiveReaderMeta.className = 'archive-reader-meta';
    archiveReaderMeta.hidden = true;

    const archiveReaderBooks = document.createElement('div');
    archiveReaderBooks.className = 'books archive-reader-books';

    const archiveReaderDescription = document.createElement('section');
    archiveReaderDescription.className = 'archive-reader-description';
    archiveReaderDescription.setAttribute('aria-label', 'Description');
    archiveReaderDescription.hidden = true;

    archiveReaderContainer.append(
      archiveReaderTimer,
      archiveReaderMeta,
      archiveReaderBooks,
      archiveReaderDescription
    );

    const archivesEmptyEl = document.createElement('div');
    archivesEmptyEl.className = 'archives-empty';
    archivesEmptyEl.textContent = 'no archived books';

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
        archivesEmptyEl,
        archiveReaderContainer,
        storageContainer,
        storageClassView,
        trashContainer,
        systemContainer
      );
      document.body.appendChild(imageFileInput);
    }

    return {
      colorSchemeMeta,
      userClassesStyle,
      topLevel,
      breadcrumbNav,
      breadcrumbHomeLink,
      breadcrumbSectionBtn,
      breadcrumbSep2,
      breadcrumbBookLabel,
      menuToggleBtn,
      topLevelButtons,
      indexLink,
      archivesBtn,
      editorBtn,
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
      systemBtn,
      imageFileInput,
      classesBtn,
      spreadBtn,
      pageNumbersBtn,
      classesContainer,
      classesDrawer,
      classesBody,
      r2Stats,
      systemStatsBody,
      trafficRefreshBtn,
      systemTrafficBody,
      topLeftBar,
      topLeftRow,
      topRightRow,
      toolsContainer,
      setButtonIcon,
      booksContainer,
      archivesEmptyEl,
      archiveReaderContainer,
      archiveReaderTimer,
      archiveReaderMeta,
      archiveReaderBooks,
      archiveReaderDescription,
      storageContainer,
      storageClassView,
      trashContainer,
      emptyTrashBtn,
      systemContainer,
      closeSystemBtn,
      backupsHeader,
      saveBackupNowBtn,
      backupsList,
      sharesStatus,
      sharesList,
    };
  }

  window.BookApp = window.BookApp || {};
  window.BookApp.createEditorUI = createEditorUI;
})();
