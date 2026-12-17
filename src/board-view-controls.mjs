const svg = (paths) =>
  `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const expand = svg('<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>');
const collapse = svg('<path d="M3 8h5V3m8 0v5h5M8 21v-5H3m18 0h-5v5"/>');
const external = svg(
  '<rect x="3" y="7" width="14" height="14" rx="2"/><path d="M14 3h7v7m0-7L10 14"/>',
);

export function mountBoardViewControls({
  root,
  classId,
  boardId,
  sourcePageId = '',
  studentView = false,
  getSnapshotId = () => '',
  status,
}) {
  const heading = root.querySelector('.class-board-heading'),
    titleGroup = heading.firstElementChild,
    actions = heading.querySelector('.class-board-heading-actions');
  root.dataset.boardAppearance = 'paper';
  titleGroup.classList.add('class-board-title-group');
  const fullscreen = document.createElement('button');
  fullscreen.type = 'button';
  fullscreen.dataset.boardFullscreen = '';
  fullscreen.className = 'board-view-button';
  const newWindow = document.createElement('button');
  newWindow.type = 'button';
  newWindow.dataset.boardNewWindow = '';
  newWindow.className = 'board-view-button';
  newWindow.innerHTML = external;
  newWindow.setAttribute('aria-label', 'View in new window');
  newWindow.title = 'View in new window';
  actions.append(fullscreen, newWindow);
  function fullscreenState() {
    const active = document.fullscreenElement === root;
    fullscreen.innerHTML = active ? collapse : expand;
    fullscreen.setAttribute(
      'aria-label',
      active ? 'Exit fullscreen' : 'Enter fullscreen',
    );
    fullscreen.title = active ? 'Exit fullscreen · Esc' : 'Enter fullscreen';
    fullscreen.setAttribute('aria-pressed', String(active));
  }
  fullscreen.onclick = async () => {
    try {
      if (document.fullscreenElement === root) await document.exitFullscreen();
      else if (root.requestFullscreen && document.fullscreenEnabled !== false)
        await root.requestFullscreen();
      else
        status(
          'Fullscreen is unavailable in this browser. Use View in new window to open the board separately.',
          true,
        );
    } catch {
      status(
        'Fullscreen could not open here. Use View in new window to open the board separately.',
        true,
      );
    }
  };
  newWindow.onclick = () => {
    const url = new URL(
      location.pathname === '/board-embed.html'
        ? '/board-embed.html'
        : '/board-embed',
      location.origin,
    );
    url.searchParams.set('classId', classId);
    url.searchParams.set('boardId', boardId);
    if (studentView) url.searchParams.set('view', 'student');
    const snapshot = getSnapshotId();
    if (snapshot) url.searchParams.set('snapshotId', snapshot);
    const source =
      sourcePageId || new URLSearchParams(location.search).get('sourcePageId');
    if (source) url.searchParams.set('sourcePageId', source);
    // Preserve the fictional identity only when using the local review harness.
    const role = new URLSearchParams(location.search).get('reviewRole');
    if (
      ['teacher', 'student', 'otherStudent'].includes(role) &&
      ['localhost', '127.0.0.1'].includes(location.hostname)
    )
      url.searchParams.set('reviewRole', role);
    const popup = window.open(
      'about:blank',
      '_blank',
      'popup=no,toolbar=yes,menubar=yes,location=yes,status=yes,width=1280,height=900,resizable=yes,scrollbars=yes',
    );
    if (!popup) {
      status(
        'Your browser blocked the new window. Allow popups for this site and try again.',
        true,
      );
      return;
    }
    popup.opener = null;
    popup.location.replace(url.href);
  };
  // Shared ribbon for every board, including student notebook copies.
  root.classList.add('has-compact-board-header');
  titleGroup.append(root.querySelector('[data-board-state]'));
  const launch = root.querySelector('[data-board-launch]');
  if (launch) titleGroup.append(launch);
  const filters = document.createElement('div');
  filters.className = 'board-header-filters';
  for (const selector of ['[data-story-stage]', '[data-story-team]']) {
    const filter = root.querySelector(selector);
    if (filter) {
      filter.setAttribute(
        'aria-label',
        selector.includes('team')
          ? 'Filter by team'
          : root.classList.contains('is-reading-wall')
            ? 'Response type'
            : 'Filter by section',
      );
      filters.append(filter.closest('label'));
    }
  }
  heading.insertBefore(filters, actions);
  const count = root.querySelector('[data-board-count]'),
    list = root.querySelector('[data-story-list]');
  actions.prepend(count);
  if (list) count.after(list);
  root.querySelector('.class-board-meta').hidden = true;
  const information = document.createElement('details');
  information.className = 'board-header-menu';
  information.innerHTML =
    '<summary aria-label="Instructions" title="Instructions">' +
    svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>') +
    '</summary><div class="board-header-popover"></div>';
  const informationPanel = information.lastElementChild,
    prompt = root.querySelector('[data-board-prompt]'),
    standards = root.querySelector('[data-story-standards]');
  informationPanel.append(prompt);
  if (standards) informationPanel.append(standards);
  actions.prepend(information);
  const history = document.createElement('details');
  history.className = 'board-header-menu';
  history.innerHTML =
    '<summary aria-label="Saved work" title="Saved work">' +
    svg('<path d="M3 11a9 9 0 1 1 2.6 7.4M3 4v7h7m2-4v5l3 2"/>') +
    '</summary><div class="board-header-popover"></div>';
  for (const selector of [
    '[data-story-snapshot]',
    '[data-story-live]',
    '[data-story-html]',
    '[data-story-png]',
  ]) {
    const el = root.querySelector(selector);
    if (el)
      history.lastElementChild.append(
        el.matches('select') ? el.closest('label') : el,
      );
  }
  actions.prepend(history);
  function update() {
    prompt.hidden = !prompt.textContent.trim();
    information.hidden = prompt.hidden && !standards?.textContent.trim();
    filters.hidden = ![...filters.children].some((el) => !el.hidden);
    history.hidden =
      (root.querySelector('[data-story-snapshot]')?.options.length || 0) < 2;
    for (const selector of [
      '.story-view-tools',
      '.story-teacher-tools',
      '.story-workspace',
    ]) {
      const el = root.querySelector(selector);
      if (el)
        el.hidden = ![...el.children].some(
          (child) =>
            !child.hidden &&
            (child.matches('button,label') || child.children.length > 0),
        );
    }
  }
  document.addEventListener('fullscreenchange', fullscreenState);
  fullscreenState();
  return {
    update,
    destroy() {
      document.removeEventListener('fullscreenchange', fullscreenState);
      if (document.fullscreenElement === root)
        document.exitFullscreen().catch(() => {});
    },
  };
}
