import { escape, requestId } from '../dist/workspace-shared.js';
export function mountNotebookMenus({
  getState,
  adapter,
  refresh,
  openBook,
  openPage,
  createSection,
  createPage,
  problem,
  mayNavigate,
  rename,
}) {
  const doc = document,
    menu = doc.createElement('div'),
    dialog = doc.createElement('dialog');
  menu.className = 'notebook-context-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  dialog.className = 'notebook-action-dialog';
  doc.body.append(menu, dialog);
  let origin,
    clipboard = null;
  const get = () => getState(),
    api = (book, input) => {
      if (typeof adapter().organize !== 'function')
        throw Error(
          'Use a signed-in notebook to organize pages. This practice view supports editing sample notes.',
        );
      return adapter().organize(book, input);
    };
  function closeMenu() {
    menu.hidden = true;
    menu.replaceChildren();
  }
  function modal(title, body, submitLabel, run) {
    dialog.innerHTML = `<form><h2 id="notebook-action-title">${escape(title)}</h2>${body}<p role="alert" data-action-error></p><div class="dialog-actions"><button type="button" data-action-cancel>Cancel</button>${submitLabel ? `<button type="submit" class="primary">${escape(submitLabel)}</button>` : ''}</div></form>`;
    dialog.setAttribute('aria-labelledby', 'notebook-action-title');
    dialog.querySelector('[data-action-cancel]').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = async (event) => {
      event.preventDefault();
      const button = dialog.querySelector('[type=submit]');
      if (!button || button.disabled) return;
      button.disabled = true;
      dialog.querySelector('[data-action-error]').textContent = '';
      try {
        await run(new FormData(event.target));
        dialog.close();
      } catch (error) {
        dialog.querySelector('[data-action-error]').textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
    dialog.showModal();
    return dialog;
  }
  async function perform(kind, item, action, extra = {}) {
    if (!mayNavigate()) return;
    const { book } = get();
    const result = await api(book.id, {
      action,
      kind,
      id: item.id,
      revision: item.metaRevision,
      requestId: requestId(),
      ...extra,
    });
    await refresh();
    return result;
  }
  function link(kind, item) {
    const { book } = get(),
      url = new URL(location.href);
    url.searchParams.set('notebookId', book.id);
    url.searchParams.set(
      'sectionId',
      kind === 'section' ? item.id : item.sectionId,
    );
    if (kind === 'page') url.searchParams.set('pageId', item.id);
    else url.searchParams.delete('pageId');
    return url.href;
  }
  async function copyLink(kind, item) {
    const url = link(kind, item);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      modal(
        'Link to ' + kind,
        `<label>Copy this link<input readonly value="${escape(url)}"></label>`,
      );
      dialog.querySelector('input').select();
    }
  }
  function newWindow(kind, item) {
    const anchor = doc.createElement('a');
    anchor.href = link(kind, item);
    anchor.target = '_blank';
    anchor.rel = 'noopener';
    anchor.click();
  }
  function password(item, unlock = false) {
    modal(
      unlock ? 'Unlock section' : 'Section password',
      `<p>${unlock ? 'Enter the section password. It unlocks for 15 minutes on your account.' : 'Use at least 6 characters. Keep your password safe. Clear the field to remove existing protection after unlocking.'}</p><label>Password<input type="password" name="password" maxlength="200" ${unlock ? 'required' : ''} autocomplete="${unlock ? 'current-password' : 'new-password'}"></label>`,
      unlock ? 'Unlock' : 'Save password',
      async (data) => {
        if (unlock) {
          await api(get().book.id, {
            action: 'unlock',
            sectionId: item.id,
            password: data.get('password'),
          });
          await refresh();
        } else
          await perform('section', item, 'password', {
            password: data.get('password'),
          });
      },
    );
  }
  async function transfer(kind, item, mode) {
    const { library, book } = get(),
      operation = requestId();
    const d = modal(
      (mode === 'move' ? 'Move ' : 'Copy ') + kind + ' to…',
      `<p>${mode === 'move' ? 'The original can be recovered from Deleted items.' : 'Creates an independent copy.'}</p><label>Notebook<select name="bookId">${library.notebooks.map((b) => `<option value="${escape(b.id)}" ${b.id === book.id ? 'selected' : ''}>${escape(b.teacherBook ? 'Teacher notebook' : b.learnerName)} · ${escape(b.className)}</option>`).join('')}</select></label><label>${kind === 'section' ? 'Section group (optional)' : 'Section'}<select name="sectionId"></select></label>`,
      mode === 'move' ? 'Move' : 'Copy',
      async (data) => {
        const result = await api(book.id, {
          action: mode,
          kind,
          id: item.id,
          bookId: data.get('bookId'),
          sectionId: data.get('sectionId') || null,
          requestId: operation,
        });
        await refresh();
        const target = result.results?.[0];
        if (target?.bookId) {
          await openBook(target.bookId);
          if (target.pageId) await openPage(target.pageId);
        }
      },
    );
    const choose = d.querySelector('[name=bookId]'),
      sections = d.querySelector('[name=sectionId]'),
      submit = d.querySelector('[type=submit]');
    let epoch = 0;
    async function fill() {
      const token = ++epoch;
      submit.disabled = true;
      try {
        const data = await adapter().book(choose.value);
        if (token !== epoch) return;
        const list = data.sections.filter((s) =>
          kind === 'section' ? s.group : !s.group,
        );
        sections.innerHTML =
          (kind === 'section' ? '<option value="">Top level</option>' : '') +
          list
            .map(
              (s) =>
                `<option value="${escape(s.id)}" ${s.locked ? 'disabled' : ''}>${escape(s.title)}${s.locked ? ' · locked' : ''}</option>`,
            )
            .join('');
        if (
          list.some(
            (s) => s.id === (kind === 'page' ? item.sectionId : item.parentId),
          )
        )
          sections.value = kind === 'page' ? item.sectionId : item.parentId;
        submit.disabled = kind === 'page' && !list.some((s) => !s.locked);
      } catch (error) {
        d.querySelector('[data-action-error]').textContent = error.message;
      }
    }
    choose.onchange = fill;
    await fill();
  }
  async function distribute(item) {
    const { library, book, selection } = get(),
      students = library.notebooks.filter(
        (b) => b.classId === book.classId && !b.teacherBook,
      ),
      operation = requestId();
    if (!students.length) {
      modal('Distribute page', '<p>Add students to this class first.</p>');
      return;
    }
    const d = modal(
      'Distribute page',
      `<p>Send an independent copy to each selected student. Existing student work stays in place.</p><label>Lesson / section<select name="sectionId">${selection.sections
        .filter((s) => !s.group)
        .map(
          (s) =>
            `<option value="${escape(s.id)}" ${s.id === item.sectionId ? 'selected' : ''}>${escape(s.title)}</option>`,
        )
        .join(
          '',
        )}</select></label><label class="notebook-check"><input type="checkbox" data-select-all checked> Whole class</label><div class="notebook-recipient-list">${students.map((b) => `<label class="notebook-check"><input type="checkbox" name="learners" value="${escape(b.learnerId)}" checked> ${escape(b.learnerName)}</label>`).join('')}</div>`,
      'Distribute copies',
      async (data) => {
        const learners = data.getAll('learners');
        if (!learners.length) throw Error('Choose at least one student.');
        const result = await api(book.id, {
          action: 'distribute',
          kind: 'page',
          id: item.id,
          learners,
          sectionId: data.get('sectionId'),
          requestId: operation,
        });
        await refresh();
        const status = doc.querySelector('#page-status');
        if (status)
          status.textContent = `Page sent to ${result.copied} student${result.copied === 1 ? '' : 's'}.`;
      },
    );
    d.querySelector('[data-select-all]').onchange = (event) =>
      d
        .querySelectorAll('[name=learners]')
        .forEach((box) => (box.checked = event.target.checked));
  }
  async function versions(item) {
    const { book } = get();
    const result = await adapter().versions(book.id, item.id);
    const d = modal(
      'Page versions',
      `<p>Restore a saved version as a new page. The current page remains available.</p><button type="button" data-checkpoint>Save checkpoint now</button><div class="notebook-version-list">${result.versions.length ? result.versions.map((v) => `<div><span>Version ${v.revision} · ${escape(new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v.savedAt)))}</span><button type="button" data-restore-version="${v.revision}">Restore as new page</button></div>`).join('') : '<p>No previous versions yet. A checkpoint is saved before the first edit, then up to once per minute while editing.</p>'}</div>`,
    );
    d.querySelector('[data-checkpoint]').onclick = async (event) => {
      event.target.disabled = true;
      try {
        await api(book.id, { action: 'checkpoint', kind: 'page', id: item.id });
        dialog.close();
        await versions(item);
      } catch (error) {
        d.querySelector('[data-action-error]').textContent = error.message;
        event.target.disabled = false;
      }
    };
    for (const button of d.querySelectorAll('[data-restore-version]'))
      button.onclick = async () => {
        button.disabled = true;
        try {
          const result = await api(book.id, {
            action: 'restore-version',
            kind: 'page',
            id: item.id,
            revision: Number(button.dataset.restoreVersion),
            requestId: requestId(),
          });
          dialog.close();
          await refresh();
          await openPage(result.id);
        } catch (error) {
          d.querySelector('[data-action-error]').textContent = error.message;
          button.disabled = false;
        }
      };
  }
  function translate(item) {
    const operation = requestId(),
      languages = [
        'English',
        'Chinese (Simplified)',
        'Chinese (Traditional)',
        'Thai',
        'French',
        'Spanish',
        'German',
        'Japanese',
        'Korean',
        'Arabic',
        'Portuguese',
        'Hindi',
      ];
    modal(
      'Translate page',
      `<p>AI translates editable text into a new page. PDF backgrounds and the original page stay unchanged. Review the translation before sharing it.</p><label>Language<select name="language">${languages.map((language) => `<option>${language}</option>`).join('')}</select></label>`,
      'Create translated copy',
      async (data) => {
        const result = await perform('page', item, 'translate', {
          language: data.get('language'),
          requestId: operation,
        });
        await openPage(result.id);
      },
    );
  }
  async function trash() {
    const result = await adapter().trash(get().book.id);
    const d = modal(
      'Deleted items',
      `<p>Deleted pages and sections stay recoverable here.</p>${result.items.length ? result.items.map((item) => `<div class="notebook-trash-item"><span>${escape(item.title)}</span><button type="button" data-restore-item="${escape(item.id)}" data-kind="${item.kind}">Restore ${item.kind}</button></div>`).join('') : '<p>No deleted items.</p>'}`,
    );
    for (const button of d.querySelectorAll('[data-restore-item]'))
      button.onclick = async () => {
        button.disabled = true;
        try {
          await api(get().book.id, {
            action: 'restore',
            kind: button.dataset.kind,
            id: button.dataset.restoreItem,
          });
          await refresh();
          dialog.close();
          await trash();
        } catch (error) {
          d.querySelector('[data-action-error]').textContent = error.message;
          button.disabled = false;
        }
      };
  }
  async function paste(sectionId) {
    if (!clipboard) return;
    const { book } = get(),
      operation = requestId();
    const result = await api(clipboard.bookId, {
      action: clipboard.cut ? 'move' : 'copy',
      kind: clipboard.kind,
      id: clipboard.id,
      bookId: book.id,
      sectionId,
      requestId: operation,
    });
    if (clipboard.cut) clipboard = null;
    await refresh();
    if (result.results?.[0]?.pageId) await openPage(result.results[0].pageId);
  }
  function show(kind, itemId, anchor, event) {
    const { library, book, selection } = get();
    if (!book || !selection || book.classBoards) return;
    const items = kind === 'section' ? selection.sections : selection.pages,
      item = items.find((item) => item.id === itemId);
    if (!item) return;
    closeMenu();
    origin = anchor;
    const teacher = library.role === 'teacher',
      locked =
        kind === 'section'
          ? item.locked
          : selection.sections.find((s) => s.id === item.sectionId)?.locked;
    const commands = [];
    const add = (label, run, disabled = false) =>
      commands.push({ label, run, disabled });
    const divider = () => commands.push({ separator: true });
    if (teacher && !locked) {
      add('Rename', () => rename(kind, item));
      add(kind === 'section' ? 'Delete section' : 'Delete', () =>
        perform(kind, item, 'delete'),
      );
      divider();
    }
    if (kind === 'page' && teacher && !locked) {
      add('Cut', () => {
        clipboard = { bookId: book.id, kind, id: item.id, cut: true };
      });
      add('Copy', () => {
        clipboard = { bookId: book.id, kind, id: item.id, cut: false };
      });
      add('Paste', () => paste(item.sectionId), !clipboard);
    }
    add('Copy link to ' + kind, () => copyLink(kind, item));
    divider();
    if (teacher && !locked) {
      add('Move ' + kind + ' to…', () => transfer(kind, item, 'move'));
      add('Copy ' + kind + ' to…', () => transfer(kind, item, 'copy'));
      const siblings = items.filter(
          (row) =>
            (row.parentId || null) === (item.parentId || null) &&
            (kind === 'section' || row.sectionId === item.sectionId),
        ),
        index = siblings.findIndex((row) => row.id === item.id);
      add(
        'Move up',
        () => perform(kind, item, 'reorder', { direction: 'up' }),
        index === 0,
      );
      add(
        'Move down',
        () => perform(kind, item, 'reorder', { direction: 'down' }),
        index === siblings.length - 1,
      );
      divider();
      if (kind === 'section') {
        add('New section', () =>
          createSection({
            parentId: item.group ? item.id : item.parentId || null,
          }),
        );
        add('New section group', () =>
          createSection({
            group: true,
            parentId: item.group ? item.id : item.parentId || null,
          }),
        );
        add('Paste page', () => paste(item.id), !clipboard || item.group);
        add('Section colour', () => {
          modal(
            'Section colour',
            `<label>Colour<input type="color" name="color" value="${escape(item.color || '#67a7a3')}"></label>`,
            'Apply',
            (data) =>
              perform('section', item, 'color', { color: data.get('color') }),
          );
        });
      } else {
        add('New page', () => createPage(item.sectionId));
        const earlier =
          siblings[siblings.findIndex((p) => p.id === item.id) - 1];
        add(
          'Make subpage',
          () => perform('page', item, 'parent', { parentId: earlier?.id }),
          !earlier || item.depth >= 2,
        );
        add(
          'Promote subpage',
          () =>
            perform('page', item, 'parent', {
              parentId:
                items.find((p) => p.id === item.parentId)?.parentId || null,
            }),
          !item.parentId,
        );
        divider();
        add(
          selection.sections.find((s) => s.id === item.sectionId)
            ?.templatePageId === item.id
            ? 'Remove default template'
            : 'Set as default template',
          () => perform('page', item, 'template'),
          item.kind !== 'note',
        );
        add('Distribute to students…', () => distribute(item));
        add('Translate page…', () => translate(item), item.kind !== 'note');
        add('Show page versions', () => versions(item), item.kind !== 'note');
      }
    }
    if (kind === 'section' && item.protected) {
      divider();
      add(locked ? 'Unlock section…' : 'Lock section', () =>
        locked ? password(item, true) : perform('section', item, 'lock'),
      );
    }
    if (kind === 'section' && teacher && !locked)
      add(
        item.protected ? 'Change / remove password…' : 'Password protection…',
        () => password(item),
      );
    divider();
    add('Open in new window', () => newWindow(kind, item));
    for (const command of commands) {
      if (command.separator) {
        if (
          menu.lastElementChild &&
          menu.lastElementChild.getAttribute('role') !== 'separator'
        ) {
          const line = doc.createElement('div');
          line.className = 'notebook-menu-divider';
          line.setAttribute('role', 'separator');
          menu.append(line);
        }
        continue;
      }
      const button = doc.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.textContent = command.label;
      button.disabled = command.disabled;
      button.onclick = async () => {
        closeMenu();
        try {
          if (
            command.label !== 'Copy link to ' + kind &&
            !command.label.startsWith('Open in') &&
            !mayNavigate()
          )
            return;
          await command.run();
        } catch (error) {
          problem(error);
        }
      };
      menu.append(button);
    }
    menu.hidden = false;
    const bounds = anchor.getBoundingClientRect();
    menu.style.left =
      Math.max(
        8,
        Math.min(
          event?.clientX ?? bounds.right,
          innerWidth - menu.offsetWidth - 8,
        ),
      ) + 'px';
    menu.style.top =
      Math.max(
        8,
        Math.min(
          event?.clientY ?? bounds.top,
          innerHeight - menu.offsetHeight - 8,
        ),
      ) + 'px';
    menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }
  for (const [id, kind] of [
    ['section-list', 'section'],
    ['page-list', 'page'],
  ]) {
    const list = doc.getElementById(id);
    list.addEventListener('contextmenu', (event) => {
      const row = event.target.closest('[data-id]');
      if (!row) return;
      event.preventDefault();
      show(kind, row.dataset.id, row, event);
    });
    list.addEventListener(
      'click',
      (event) => {
        const button = event.target.closest('[data-item-menu]');
        if (!button) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        show(kind, button.dataset.id, button);
      },
      true,
    );
    list.addEventListener('keydown', (event) => {
      if (
        event.key === 'ContextMenu' ||
        (event.shiftKey && event.key === 'F10')
      ) {
        const row = event.target.closest('[data-id]');
        if (row) {
          event.preventDefault();
          show(kind, row.dataset.id, row);
        }
      }
    });
  }
  doc.addEventListener('pointerdown', (event) => {
    if (!menu.contains(event.target)) closeMenu();
  });
  menu.onkeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      origin?.focus();
      return;
    }
    if (event.key === 'Tab') {
      closeMenu();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll('button:not(:disabled)')],
      i = buttons.indexOf(doc.activeElement);
    buttons[
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (i + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
            buttons.length
    ]?.focus();
  };
  function moveBoardPage(item) {
    if (!item || !mayNavigate()) return;
    const { book, selection, library } = get();
    if (library.role !== 'teacher') return;
    modal(
      'Move board page',
      `<p>Choose a section in this notebook.</p><label>Section<select name="sectionId">${selection.sections
        .filter((s) => !s.group)
        .map(
          (s) =>
            `<option value="${escape(s.id)}" ${s.id === item.sectionId ? 'selected' : ''} ${s.locked ? 'disabled' : ''}>${escape(s.title)}</option>`,
        )
        .join('')}</select></label>`,
      'Move page',
      async (data) => {
        if (get().book?.id !== book.id)
          throw Error('The notebook changed. Reopen the move menu.');
        await adapter().move(book.id, item.id, data.get('sectionId'));
        await refresh();
      },
    );
  }
  return {
    unlock: (section) => password(section, true),
    distribute,
    trash,
    close: closeMenu,
    moveBoardPage,
  };
}
