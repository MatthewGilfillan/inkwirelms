import {
  fixedBoardLayout,
  mountBoardSetupPreview,
} from './board-setup-preview.mjs';
import { mountBoardBackgroundSettings } from './board-background-settings.mjs';
import { mountBoardViewControls } from './board-view-controls.mjs';
import { mountReadingWallComposer } from './reading-wall-view.mjs';
import { cleanBoardLayout, layoutCards } from './board-layouts.mjs';
import { templateById } from '../dist/live-board-templates.mjs';
import {
  mountMountain,
  storyEventDetails,
  storyEventControls,
} from './story-mountain-view.mjs';
import { authorColors, authorNotes } from './board-author-styles.mjs';
import {
  boardReactions,
  replyEmoji,
  boardBackgrounds,
} from './board-reactions.mjs';
import { escape as e, requestId } from '../dist/workspace-shared.js';
export async function mountClassBoard({
  root,
  classId,
  boardId,
  userId,
  onMeta = () => {},
  onStatus = () => {},
  isCurrent = () => true,
  followFinal = true,
  sourcePageId = '',
  onMove = null,
  studentView = false,
}) {
  const route = '/api/class-boards/classes/' + classId + '/' + boardId,
    key = 'inkwire-board-draft:' + JSON.stringify([userId, classId, boardId]),
    settingsKey = key + ':settings';
  let setupPreview = null,
    genericSnapshot = null,
    autoSnapshot = '',
    viewControls = null,
    reading = null,
    composerDialog = null,
    mountain = null,
    board,
    teacher = false,
    accountTeacher = false,
    etag = '',
    busy = false,
    disposed = false,
    polling = false,
    lastPoll = 0,
    file = null,
    objectUrl = '',
    draft = {},
    settingsDirty = false,
    settingsBase = 0,
    localError = false,
    replyDirty = false,
    placementPending = false;
  const threads = new Set(),
    reactionPickers = new Set(),
    emojiPickers = new Set(),
    appearancePanels = new Set();
  function receive(value) {
    accountTeacher = !!value.teacher;
    teacher = accountTeacher && !studentView;
    board =
      studentView && accountTeacher
        ? {
            ...value.board,
            canWrite:
              value.board.canWrite && value.board.published && value.board.open,
            posts: value.board.posts.map((p) => ({
              ...p,
              editable: p.editable && p.own,
            })),
          }
        : value.board;
  }
  function cache(k, value) {
    try {
      value
        ? localStorage.setItem(k, JSON.stringify(value))
        : localStorage.removeItem(k);
      localError = false;
    } catch {
      localError = true;
    }
  }
  function cached(k) {
    try {
      return JSON.parse(localStorage.getItem(k) || 'null');
    } catch {
      return null;
    }
  }
  async function api(body) {
    const response = await fetch(route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          ...body,
          ...(teacher && sourcePageId && body.action === 'settings'
            ? { sourcePageId }
            : {}),
          expectedUserId: userId,
          requestId: body.requestId || requestId(),
        }),
        signal: AbortSignal.timeout(25000),
      }),
      value = await response.json();
    if (!response.ok)
      throw Object.assign(
        Error(value.message || 'This change could not be saved.'),
        { status: response.status },
      );
    if (value.userId !== userId)
      throw Error('Your account changed. Reload this notebook.');
    return value;
  }
  function status(text, error = false) {
    if (disposed) return;
    const el = root.querySelector('[data-board-status]');
    if (el) {
      el.textContent = text;
      el.setAttribute('role', error ? 'alert' : 'status');
    }
    const composeStatus = composerDialog?.querySelector(
      '[data-compose-status]',
    );
    if (composeStatus && composerDialog.open) {
      composeStatus.textContent = text;
      composeStatus.setAttribute('role', error ? 'alert' : 'status');
    }
    onStatus(text, error);
  }
  async function action(run) {
    if (busy || disposed) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    try {
      await run();
    } catch (error) {
      status(error.message, true);
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
    }
  }
  async function commit(body) {
    const result = await api(body);
    if (disposed) return;
    receive(result);
    etag = '';
    render(true);
    if (result.placement) {
      const p = result.placement;
      placementPending = !!p.pending;
      $('[data-board-placement]').textContent = p.pending
        ? `${p.ready} of ${p.total} student notebooks ready · ${p.pending} pending. Use Sync student notebooks to retry.`
        : `Available in all ${p.total} student notebooks.`;
      if (p.pending)
        status(
          'The board is open, but some notebooks still need syncing. Retry from Board settings.',
          true,
        );
    }
  }
  function canEdit() {
    return (
      board.canWrite &&
      !board.archived &&
      !mountain?.snapshotActive &&
      !genericSnapshot
    );
  }
  function draftContent() {
    return !!(
      draft.title?.trim() ||
      draft.text?.trim() ||
      draft.url?.trim() ||
      draft.imageId ||
      draft.postId ||
      file ||
      ['evidence', 'reference', 'reasoning', 'character'].some((k) =>
        draft[k]?.trim(),
      )
    );
  }
  const $ = (selector) => root.querySelector(selector),
    imageUrl = (id) => route + '/images/' + id;
  const when = (n) =>
    new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(n);
  function keepDraft() {
    const form = $('[data-board-composer]');
    draft = {
      ...draft,
      title: form.elements.title.value,
      text: form.elements.text.value,
      url: form.elements.url.value,
      ...(mountain?.readDraft() || {}),
      requestId: draft.requestId || requestId(),
    };
    cache(key, draftContent() ? draft : null);
  }
  function imagePreview() {
    const image = $('[data-board-preview]');
    if (objectUrl || draft.imageId) {
      image.src = objectUrl || imageUrl(draft.imageId);
      image.hidden = false;
      $('[data-remove-image]').hidden = false;
    } else {
      image.removeAttribute('src');
      image.hidden = true;
      $('[data-remove-image]').hidden = true;
    }
  }
  function openComposer(value = null) {
    const chooseResponse = !value && !draftContent();
    if (!canEdit()) {
      status('Posting is closed.', true);
      return;
    }
    if (value && draftContent()) {
      status(
        'Finish or cancel your current post before editing another.',
        true,
      );
      return;
    }
    if (value)
      draft = {
        postId: value.id,
        version: value.version,
        title: value.title,
        text: value.text,
        url: value.url,
        imageId: value.imageId,
        stage: value.stage,
        evidence: value.evidence,
        reference: value.reference,
        reasoning: value.reasoning,
        character: value.character,
        requestId: requestId(),
      };
    draft.requestId ||= requestId();
    const form = $('[data-board-composer]');
    mountain?.fillDraft(draft);
    form.hidden = false;
    form.elements.title.value = draft.title || '';
    form.elements.text.value = draft.text || '';
    form.elements.url.value = draft.url || '';
    $('[data-post-submit]').textContent = draft.postId
      ? 'Save changes'
      : 'Post to class';
    imagePreview();
    if (composerDialog) {
      composerDialog.querySelector('[data-compose-status]').textContent = '';
      if (!composerDialog.open) composerDialog.showModal();
    }
    reading?.open(chooseResponse, { hasTitle: Object.hasOwn(draft, 'title') });
    if (!reading || !chooseResponse) form.elements.text.focus();
  }
  function clearDraft() {
    composerDialog?.close();
    draft = {};
    file = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = '';
    cache(key, null);
    $('[data-board-composer]').reset();
    $('[data-board-composer]').hidden = true;
    imagePreview();
  }
  function settingsPayload(extra = {}) {
    return {
      action: 'settings',
      title: board.title,
      prompt: board.prompt,
      replies: board.replies,
      reactions: board.reactions,
      background: board.background || 'plain',
      backgroundImageId: board.backgroundImageId || '',
      layout: cleanBoardLayout(board.layout, board.template),
      published: board.published,
      open: board.open,
      archived: board.archived,
      settingsVersion: board.settingsVersion,
      ...extra,
    };
  }
  function setBackground(value, imageId = '') {
    const allowed =
      boardBackgrounds.find((item) => item.id === value)?.id || 'plain';
    root.style.setProperty(
      '--board-pattern',
      imageId
        ? `url("${imageUrl(imageId)}")`
        : allowed === 'plain'
          ? 'none'
          : `url("/assets/board-backgrounds/${allowed}.png")`,
    );
    root.dataset.pattern = imageId ? 'custom' : allowed;
  }
  function settingsValues() {
    const form = $('[data-board-settings]');
    return {
      title: form.elements.title.value,
      prompt: form.elements.prompt.value,
      replies: form.elements.replies.checked,
      reactions: form.elements.reactions.checked,
      background: form.elements.background.value,
      backgroundImageId: form.elements.backgroundImageId.value,
      layout: form.dataset.layout,
      ...(definition?.layout === 'venn'
        ? {
            sectionLabels: Object.fromEntries(
              definition.sections.map((s) => [
                s.id,
                form.elements['diagram-' + s.id].value,
              ]),
            ),
          }
        : {}),
    };
  }
  async function saveSettings() {
    if (!settingsDirty) return;
    await commit(
      settingsPayload({ ...settingsValues(), settingsVersion: settingsBase }),
    );
    settingsDirty = false;
    cache(settingsKey, null);
    render();
    status('Board details saved.');
    if (board.published && !placementPending)
      $('[data-board-settings-drawer]').close();
  }
  function authorStylePanel(p) {
    if (!teacher || !canEdit()) return '';
    const a = p.appearance || {
      colorChoice: 'auto',
      noteChoice: 'auto',
      version: 0,
    };
    return `<div class="class-board-author-style" data-author-style-panel="${e(p.id)}" ${appearancePanels.has(p.id) ? '' : 'hidden'}><p>Applies to all of ${e(p.authorName)}’s posts and replies on this board.${board.template === 'reading-wall' ? ' Paper is assigned by response type.' : ''}</p><label>Note colour<select data-author-colour aria-label="Note colour for ${e(p.authorName)}"><option value="auto" ${a.colorChoice === 'auto' ? 'selected' : ''}>Automatic</option>${authorColors.map((c) => `<option value="${c.id}" ${a.colorChoice === c.id ? 'selected' : ''}>${c.label}</option>`).join('')}</select></label><label ${board.template === 'reading-wall' ? 'hidden' : ''}>Note style<select data-author-note aria-label="Note style for ${e(p.authorName)}"><option value="auto" ${a.noteChoice === 'auto' ? 'selected' : ''}>Automatic</option>${authorNotes.map((n) => `<option value="${n.id}" ${a.noteChoice === n.id ? 'selected' : ''}>${n.label}</option>`).join('')}</select></label></div>`;
  }
  function postCard(p) {
    const myReaction = p.reaction || (p.liked ? 'like' : null),
      reaction = boardReactions.find((r) => r.id === myReaction),
      counts = p.reactionCounts || { like: p.likes || 0 };
    const compactControls = ['venn-diagram', 'story-mountain'].includes(
        board.template,
      ),
      owner = teacher || p.own,
      title = p.title || 'Post',
      comments = p.comments.filter((c) => !c.deleted),
      canRestore = teacher || (p.own && !p.moderated);
    if (p.deleted)
      return `<article class="class-board-removed"><span>${e(title)} · ${p.moderated ? 'Removed by teacher' : 'Removed'}</span>${owner && canRestore ? `<button type="button" data-board-action="restore" data-post="${e(p.id)}">Restore post</button>` : ''}</article>`;
    return `<article class="class-board-post ${p.pinned ? 'is-pinned' : ''}" data-post-card="${e(p.id)}" data-reading-type="${e(p.stage || 'question')}" data-author-colour="${e(p.appearance?.color || 'mint')}" data-author-note="${e(p.appearance?.note || 'card')}"><header><span class="class-board-avatar" aria-hidden="true">${e(
      p.authorName
        .split(/\s+/)
        .filter(Boolean)
        .filter((_, i, a) => i === 0 || i === a.length - 1)
        .map((n) => Array.from(n)[0])
        .join('')
        .toUpperCase() || '•',
    )}</span><div><strong>${e(p.authorName)}${p.own ? ' · You' : ''}</strong><small>${p.teacher ? 'Teacher · ' : ''}${e(when(p.createdAt))}${p.teacherEdited ? ' · Edited by teacher' : ''}</small></div>${p.pinned ? '<span class="class-board-pin">Pinned</span>' : ''}</header>${p.imageId ? `<a href="${e(imageUrl(p.imageId))}" target="_blank" rel="noopener noreferrer"><img class="class-board-image" src="${e(imageUrl(p.imageId))}" alt="Image attached to ${e(title)}" loading="lazy"></a>` : ''}${board.template === 'reading-wall' ? `<span class="reading-response-badge">${e(templateById(board.template).sections.find((s) => s.id === p.stage)?.label || 'Reading response')}</span>` : ''}${p.title ? `<h3>${e(p.title)}</h3>` : ''}${p.text ? `<p class="class-board-text">${e(p.text)}</p>` : ''}${mountain ? storyEventDetails(p, board.template) : ''}${p.url ? `<a class="class-board-link" href="${e(p.url)}" target="_blank" rel="noopener noreferrer">${e(new URL(p.url).hostname)} ↗</a>` : ''}${mountain && !compactControls ? storyEventControls(p, canEdit() && p.editable, board.template, board.sectionLabels) : ''}<footer>${
      board.reactions
        ? `<button type="button" data-reaction-picker="${e(p.id)}" aria-expanded="${reactionPickers.has(p.id)}" ${!canEdit() ? 'disabled' : ''} aria-label="Choose reaction for ${e(title)}">${reaction ? reaction.emoji + ' ' + reaction.label : 'React'}</button><span class="class-board-reaction-counts" aria-label="Reaction totals">${boardReactions
            .filter((r) => counts[r.id] > 0)
            .map(
              (r) =>
                `<span aria-label="${e(r.label)}: ${counts[r.id]}" title="${e(r.label)}: ${counts[r.id]}">${r.emoji} ${counts[r.id]}</span>`,
            )
            .join('')}</span>`
        : ''
    }<button type="button" data-thread="${e(p.id)}" aria-expanded="${threads.has(p.id)}">${comments.length} ${comments.length === 1 ? 'reply' : 'replies'}</button>${compactControls || ((owner || p.editable || teacher) && canEdit()) ? `<details class="board-post-menu"><summary aria-label="Post options for ${e(title)}">⋯</summary><div>${compactControls ? storyEventControls(p, canEdit() && p.editable, board.template, board.sectionLabels, true) : ''}${(owner || p.editable) && canEdit() ? `<button type="button" data-edit-post="${e(p.id)}">Edit</button>${owner ? `<button type="button" data-board-action="delete" data-post="${e(p.id)}">Remove</button>` : ''}` : ''}${teacher && canEdit() ? `<button type="button" data-board-action="pin" data-post="${e(p.id)}">${p.pinned ? 'Unpin' : 'Pin'}</button><button type="button" data-author-style="${e(p.id)}" aria-expanded="${appearancePanels.has(p.id)}" aria-label="Appearance for ${e(p.authorName)}">Appearance</button>` : ''}</div></details>` : ''}</footer>${authorStylePanel(p)}${board.reactions ? `<div class="class-board-reaction-picker" data-reaction-panel="${e(p.id)}" role="group" aria-label="Choose reaction" ${reactionPickers.has(p.id) ? '' : 'hidden'}>${boardReactions.map((r) => `<button type="button" data-reaction="${r.id}" data-post="${e(p.id)}" aria-pressed="${myReaction === r.id}"><span aria-hidden="true">${r.emoji}</span>${r.label}</button>`).join('')}${myReaction ? `<button type="button" data-reaction="remove" data-post="${e(p.id)}">Remove reaction</button>` : ''}</div>` : ''}<section class="class-board-thread" data-thread-panel="${e(p.id)}" ${threads.has(p.id) ? '' : 'hidden'} aria-label="Replies to ${e(title)}">${p.comments.map((c) => (c.deleted ? `<div class="class-board-comment is-removed"><span>Reply removed${c.moderated ? ' by teacher' : ''}.</span>${canEdit() && (teacher || (c.own && !c.moderated)) ? `<button type="button" data-comment-action="restore-comment" data-comment="${e(c.id)}" data-post="${e(p.id)}">Restore reply</button>` : ''}</div>` : `<div class="class-board-comment" data-author-colour="${e(c.appearance?.color || 'mint')}"><strong>${e(c.authorName)}${c.teacher ? ' · Teacher' : ''}</strong><p>${e(c.text)}</p>${canEdit() && (teacher || c.own) ? `<button type="button" data-comment-action="delete-comment" data-comment="${e(c.id)}" data-post="${e(p.id)}">Remove reply</button>` : ''}</div>`)).join('')}${board.replies && canEdit() ? `<form data-reply-post="${e(p.id)}"><label>Reply<textarea name="text" rows="2" maxlength="1200" required aria-label="Reply to ${e(title)}">${e(cached(key + ':reply:' + p.id)?.text || '')}</textarea></label><div class="class-board-reply-actions"><button type="button" data-emoji-toggle="${e(p.id)}" aria-expanded="${emojiPickers.has(p.id)}" aria-label="Add emoji to reply">😀 Emoji</button><button type="submit">Send reply</button></div><div class="class-board-emoji-picker" data-emoji-panel="${e(p.id)}" role="group" aria-label="Emoji library" ${emojiPickers.has(p.id) ? '' : 'hidden'}>${replyEmoji.map(([emoji, label], index) => `<button type="button" data-insert-emoji="${index}" data-post="${e(p.id)}" aria-label="${e(label)}" title="${e(label)}">${emoji}</button>`).join('')}</div></form>` : '<p class="class-board-hint">Replies are closed.</p>'}</section></article>`;
  }
  function render(forcePosts = false) {
    if (disposed || !isCurrent()) return;
    root.dataset.boardLayout = cleanBoardLayout(
      genericSnapshot?.layout || mountain?.snapshotLayout || board.layout,
      board.template,
    );
    const backgroundView = genericSnapshot || mountain?.snapshotBackground;
    setBackground(
      settingsDirty
        ? $('[data-board-settings]').elements.background.value
        : backgroundView?.background || board.background || 'plain',
      settingsDirty
        ? $('[data-board-settings]').elements.backgroundImageId.value
        : (backgroundView?.backgroundImageId ?? board.backgroundImageId ?? ''),
    );
    const posting = canEdit(),
      view = genericSnapshot || mountain?.snapshotView || board,
      state =
        genericSnapshot || mountain?.snapshotActive
          ? 'ended'
          : board.archived
            ? 'archived'
            : !board.published
              ? 'draft'
              : board.open
                ? 'active'
                : 'ended';
    $('[data-board-title]').textContent = view.title;
    $('[data-board-prompt]').textContent = view.prompt;
    const indicator = $('[data-board-state]');
    indicator.dataset.state = state;
    indicator.textContent = {
      active: 'Active',
      ended: 'Ended',
      draft: 'Teacher draft',
      archived: 'Archived',
    }[state];
    indicator.title =
      state === 'ended'
        ? 'This activity is read-only.'
        : state === 'active'
          ? 'Class responses are open.'
          : indicator.textContent;
    $('[data-board-audience]').textContent = !board.published
      ? 'Only teachers can see this draft.'
      : board.audience === 'teachers'
        ? 'Shared only with this class’s teaching team.'
        : 'Shared with the teachers and enrolled students in this class.';
    const count = view.posts.filter((p) => !p.deleted).length;
    $('[data-board-count]').textContent =
      count + (count === 1 ? ' post' : ' posts');
    $('[data-add-board-post]').disabled = !posting;
    if (teacher) {
      const launch = $('[data-board-launch]');
      launch.hidden =
        board.archived || !!mountain?.snapshotActive || !!genericSnapshot;
      launch.textContent = !board.published
        ? 'Share with class'
        : board.open
          ? 'End live board'
          : 'Redeploy live board';
      $('[data-sync-notebooks]').hidden =
        !board.published || board.archived || board.audience === 'teachers';
      $('[data-archive-board]').hidden = board.archived;
      const toggle = $('[data-toggle-board]');
      toggle.textContent = board.archived
        ? 'Restore board'
        : !board.published
          ? board.audience === 'teachers'
            ? 'Share with teaching team'
            : 'Share with class'
          : board.open
            ? 'End live board'
            : 'Redeploy live board';
      if (!settingsDirty) {
        const form = $('[data-board-settings]');
        form.elements.title.value = board.title;
        form.elements.prompt.value = board.prompt;
        for (const input of form.querySelectorAll('[data-diagram-heading]'))
          input.value =
            board.sectionLabels?.[input.dataset.diagramHeading] ||
            definition.sections.find(
              (s) => s.id === input.dataset.diagramHeading,
            ).label;
        form.elements.replies.checked = board.replies;
        form.elements.reactions.checked = board.reactions;
        form.elements.background.value = board.background || 'plain';
        form.elements.backgroundImageId.value = board.backgroundImageId || '';
        form.dataset.layout =
          fixedBoardLayout(board.template) ||
          cleanBoardLayout(board.layout, board.template);
        form.querySelector('[data-layout-options]').innerHTML = layoutCards(
          board.template,
          form.dataset.layout,
        );
        settingsBase = board.settingsVersion;
      }
    }
    const host = $('[data-board-posts]');
    if (genericSnapshot) {
      $('[data-add-board-post]').hidden = true;
      $('[data-board-count]').textContent =
        genericSnapshot.posts.length + ' posts';
      host.innerHTML = genericSnapshot.posts
        .map(
          (p) =>
            `<article class="class-board-post"><header><strong>${e(p.authorName)}</strong></header>${p.imageId ? `<img class="class-board-image" src="${imageUrl(p.imageId)}" alt="Attached image">` : ''}<h3>${e(p.title || 'Post')}</h3><p class="class-board-text">${e(p.text)}</p>${p.url ? `<a href="${e(p.url)}" target="_blank" rel="noopener">${e(p.url)}</a>` : ''}${(p.comments || []).map((c) => `<blockquote><strong>${e(c.authorName)}</strong><p>${e(c.text)}</p></blockquote>`).join('')}</article>`,
        )
        .join('');
      viewControls?.update();
      return;
    }
    if (forcePosts || !host.contains(document.activeElement)) {
      const visible = board.posts
          .filter((p) => !p.deleted)
          .sort(
            (a, b) =>
              Number(b.pinned) - Number(a.pinned) || a.createdAt - b.createdAt,
          ),
        removed = board.posts.filter((p) => p.deleted);
      const positions = [
        ...host.querySelectorAll(
          '.venn-notes,.paired-canvas,.mountain-wall-notes,.mountain-wall-scroll',
        ),
      ].map((el) => ({ top: el.scrollTop, left: el.scrollLeft }));
      if (mountain) mountain.renderPosts(host, visible, postCard);
      else
        host.innerHTML =
          visible.map(postCard).join('') ||
          `<p class="class-board-empty">${posting ? 'Add the first idea, question, link, or image.' : 'No posts yet.'}</p>`;
      [
        ...host.querySelectorAll(
          '.venn-notes,.paired-canvas,.mountain-wall-notes,.mountain-wall-scroll',
        ),
      ].forEach((el, i) => {
        if (positions[i]) {
          el.scrollTop = positions[i].top;
          el.scrollLeft = positions[i].left;
        }
      });
      $('[data-removed-posts]').innerHTML = removed.map(postCard).join('');
      $('[data-removed-heading]').textContent =
        `Removed posts · ${removed.length}`;
      $('[data-removed]').hidden = !removed.length;
    }
    setupPreview?.update();
    viewControls?.update();
    onMeta({ title: board.title, state });
  }
  async function viewSavedSnapshot(id) {
    if (mountain) return mountain.showSnapshot(id);
    if (!id) {
      genericSnapshot = null;
      render(true);
      return;
    }
    const response = await fetch(route + '/snapshots/' + id, {
        credentials: 'same-origin',
        cache: 'no-store',
      }),
      value = await response.json();
    if (!response.ok || value.userId !== userId)
      throw Error(value.message || 'Snapshot is unavailable.');
    genericSnapshot = value.snapshot;
    render(true);
  }
  async function followSavedResult() {
    if (teacher || !followFinal) return;
    if (
      !board.open &&
      board.closedSnapshotId &&
      autoSnapshot !== board.closedSnapshotId
    ) {
      autoSnapshot = board.closedSnapshotId;
      await viewSavedSnapshot(autoSnapshot);
    } else if (board.open && autoSnapshot) {
      autoSnapshot = '';
      await viewSavedSnapshot('');
    }
  }
  async function refresh({ force = false } = {}) {
    if (
      disposed ||
      busy ||
      polling ||
      (!force && (document.hidden || Date.now() - lastPoll < 4500))
    )
      return;
    polling = true;
    lastPoll = Date.now();
    try {
      const response = await fetch(route, {
        headers: etag ? { 'If-None-Match': etag } : {},
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
      });
      if (response.status === 304) return;
      const value = await response.json();
      if (!response.ok)
        throw Object.assign(Error(value.message || 'Board could not load.'), {
          status: response.status,
        });
      if (value.userId !== userId)
        throw Error('Your account changed. Reload this notebook.');
      if (disposed) return;
      receive(value);
      etag = response.headers.get('ETag') || '';
      render();
      await followSavedResult();
    } catch (error) {
      status(error.message, true);
    } finally {
      polling = false;
    }
  }
  const response = await fetch(route, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    }),
    value = await response.json();
  if (!response.ok) throw Error(value.message || 'Board could not load.');
  if (value.userId !== userId)
    throw Error('Your account changed. Reload this notebook.');
  if (!isCurrent()) return { destroy() {} };
  receive(value);
  etag = response.headers.get('ETag') || '';
  root.innerHTML = `<div class="class-board-heading"><div><span class="class-board-eyebrow">LIVE BOARDS · SHARED PINBOARD</span><h2 data-board-title></h2></div><div class="class-board-heading-actions">${teacher ? '<button type="button" class="class-board-primary" data-board-launch>Share with class</button><button type="button" class="class-board-cog" data-board-cog aria-label="Board settings" title="Board settings">⚙</button>' : ''}<button type="button" class="class-board-refresh" data-board-refresh aria-label="Refresh board" title="Refresh board">↻</button></div></div><p class="class-board-prompt" data-board-prompt></p><div class="class-board-meta"><span data-board-state role="status" aria-live="polite"></span><span data-board-audience></span><span data-board-count></span></div>${teacher ? `<dialog class="class-board-settings-drawer" data-board-settings-drawer aria-labelledby="board-settings-heading"><header><div><small>TEACHER CONTROLS</small><h2 id="board-settings-heading">Board settings</h2></div><button type="button" data-close-board-settings aria-label="Close board settings">×</button></header><div class="class-board-sharing-controls"><button type="button" class="class-board-primary" data-toggle-board></button><button type="button" data-sync-notebooks>Sync student notebooks</button><p data-board-placement role="status"></p></div><form data-board-settings><label>Board title<input name="title" maxlength="120" required></label><label>Question or instructions<textarea name="prompt" rows="3" maxlength="4000"></textarea></label><fieldset><legend>Layout</legend><div class="board-layout-grid" data-layout-options></div></fieldset><label>Background<select name="background">${boardBackgrounds.map((item) => `<option value="${item.id}">${item.label}</option>`).join('')}</select></label><div class="class-board-checks"><label><input name="replies" type="checkbox"> Allow replies</label><label><input name="reactions" type="checkbox"> Allow reactions</label></div><div class="class-board-heading-actions"><button type="submit" class="class-board-primary">Save board details</button><button type="button" data-cancel-settings>Discard detail changes</button><button type="button" data-archive-board ${board.archived ? 'hidden' : ''}>Archive board</button></div></form><section class="class-board-extra-controls" data-board-extra-controls></section><div data-teacher-panel-host></div></dialog>` : ''}<div class="class-board-post-tools"><button class="class-board-primary" type="button" data-add-board-post>+ Add post</button><p class="class-board-hint">Posts update automatically. Write your own ideas; your teacher can moderate this board.</p></div><form class="class-board-composer" data-board-composer hidden><h3 data-composer-heading>Your post</h3><label>Title<input name="title" maxlength="160" autocomplete="off"></label><label>Your idea<textarea name="text" rows="4" maxlength="4000"></textarea></label><label>Link (optional)<input name="url" type="url" placeholder="https://" maxlength="1800"></label><label>Image (optional, up to 5 MB)<input name="image" type="file" accept="image/png,image/jpeg,image/gif,image/webp"></label><img data-board-preview alt="Selected image" hidden><button type="button" data-remove-image hidden>Remove image</button><div class="class-board-heading-actions"><button type="submit" class="class-board-primary" data-post-submit>Post to class</button><button type="button" data-cancel-post>Cancel post</button></div></form><p data-board-status role="status" class="class-board-status"></p><div class="class-board-posts" data-board-posts></div><details class="class-board-removed-list" data-removed hidden><summary data-removed-heading>Removed posts</summary><div data-removed-posts></div></details>`;
  const definition = templateById(board.template);
  if (teacher && definition?.layout === 'venn') {
    const headings = document.createElement('fieldset');
    headings.innerHTML = `<legend>Diagram headings</legend>${definition.sections.map((s) => `<label>${e(s.id === 's1' ? 'Category A' : s.id === 's3' ? 'Category B' : 'Overlap')}<input name="diagram-${s.id}" data-diagram-heading="${s.id}" maxlength="60" value="${e(board.sectionLabels?.[s.id] || s.label)}"></label>`).join('')}`;
    $('[data-board-settings]').elements.prompt.closest('label').after(headings);
  }
  root.classList.toggle('is-reading-wall', board.template === 'reading-wall');
  root.classList.toggle('is-venn-board', definition?.layout === 'venn');
  root.classList.toggle('is-paired-board', definition?.layout === 'pairs');
  root.classList.toggle(
    'is-mountain-wall',
    board.template === 'story-mountain',
  );
  if (
    board.template === 'reading-wall' ||
    ['mountain', 'venn', 'pairs'].includes(definition?.layout)
  ) {
    const form = $('[data-board-composer]');
    composerDialog = document.createElement('dialog');
    composerDialog.className = 'board-compose-dialog';
    composerDialog.setAttribute('aria-label', 'Write a board response');
    form.before(composerDialog);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'board-compose-close';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close response and keep draft');
    const composeStatus = document.createElement('p');
    composeStatus.dataset.composeStatus = '';
    composeStatus.setAttribute('role', 'status');
    composerDialog.append(close, composeStatus, form);
    close.onclick = () => {
      keepDraft();
      composerDialog.close();
    };
    composerDialog.addEventListener('cancel', () => keepDraft());
  }
  if (templateById(board.template))
    mountain = mountMountain({
      root,
      getBoard: () => board,
      teacher,
      participant: !accountTeacher,
      userId,
      classId,
      boardId,
      commit,
      action,
      status,
      rerender: () => render(true),
      openComposer,
      cache,
      cached,
      key,
      canEdit,
    });
  if (teacher) {
    const drawer = $('[data-board-settings-drawer]');
    for (const el of root.querySelectorAll(
      '.story-teacher-tools [data-story-panel],.story-teacher-tools [data-story-end],.story-view-tools [data-story-student]',
    ))
      $('[data-board-extra-controls]').append(
        el.matches('select') ? el.closest('label') : el,
      );
    const host = $('[data-story-panel-host]');
    if (host) $('[data-teacher-panel-host]').append(host);
    $('[data-board-cog]').onclick = () => drawer.showModal();
    $('[data-close-board-settings]').onclick = () => drawer.close();
    drawer.onclick = (event) => {
      if (event.target === drawer) {
        const r = drawer.getBoundingClientRect();
        if (
          event.clientX < r.left ||
          event.clientX > r.right ||
          event.clientY < r.top ||
          event.clientY > r.bottom
        )
          drawer.close();
      }
    };
  }
  viewControls = mountBoardViewControls({
    root,
    classId,
    boardId,
    sourcePageId,
    studentView,
    getSnapshotId: () => {
      const id = genericSnapshot?.id || mountain?.snapshotId || '';
      return id === autoSnapshot ? '' : id;
    },
    status,
  });
  if (teacher) {
    mountBoardBackgroundSettings({ root, route, userId, action, status });
    const form = $('[data-board-settings]');
    if (fixedBoardLayout(board.template))
      form.querySelector('[data-layout-options]').closest('fieldset').hidden =
        true;
    setupPreview = mountBoardSetupPreview(form, board.template, { imageUrl });
    if (onMove) {
      const move = document.createElement('button');
      move.type = 'button';
      move.className = 'board-view-button';
      move.dataset.boardMove = '';
      move.setAttribute('aria-label', 'Move board page');
      move.title = 'Move board page to another section';
      move.innerHTML =
        '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><circle cx="8" cy="5" r="1.8"/><circle cx="16" cy="5" r="1.8"/><circle cx="8" cy="12" r="1.8"/><circle cx="16" cy="12" r="1.8"/><circle cx="8" cy="19" r="1.8"/><circle cx="16" cy="19" r="1.8"/></svg>';
      move.onclick = onMove;
      $('[data-board-cog]').before(move);
    }
  }
  if (board.template === 'reading-wall')
    reading = mountReadingWallComposer(root);
  draft = cached(key) || {};
  render();
  const detailDraft = teacher ? cached(settingsKey) : null;
  if (detailDraft) {
    const form = $('[data-board-settings]');
    for (const k of ['title', 'prompt'])
      form.elements[k].value = detailDraft[k] || '';
    for (const input of form.querySelectorAll('[data-diagram-heading]'))
      input.value =
        detailDraft.sectionLabels?.[input.dataset.diagramHeading] ??
        input.value;
    for (const k of ['replies', 'reactions'])
      form.elements[k].checked = detailDraft[k] === true;
    form.elements.background.value = detailDraft.background || 'plain';
    form.elements.backgroundImageId.value = detailDraft.backgroundImageId || '';
    setBackground(
      form.elements.background.value,
      form.elements.backgroundImageId.value,
    );
    settingsDirty = true;
    settingsBase = detailDraft.settingsVersion;
    form.dataset.layout =
      fixedBoardLayout(board.template) ||
      cleanBoardLayout(detailDraft.layout, board.template);
    form.querySelector('[data-layout-options]').innerHTML = layoutCards(
      board.template,
      form.dataset.layout,
    );
    $('[data-board-settings-drawer]').showModal();
    setupPreview?.update();
    status('Unpublished board detail changes restored on this device.');
  }
  if (draftContent() && canEdit()) openComposer();
  $('[data-add-board-post]').onclick = () => openComposer();
  $('[data-cancel-post]').onclick = () => {
    clearDraft();
    status('Post draft cancelled.');
  };
  $('[data-board-refresh]').onclick = () => refresh({ force: true });
  $('[data-remove-image]').onclick = () => {
    file = null;
    draft.imageId = '';
    delete draft.uploadId;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = '';
    $('[data-board-composer]').elements.image.value = '';
    keepDraft();
    imagePreview();
  };
  $('[data-board-composer]').oninput = (event) => {
    if (event.target.name !== 'image') keepDraft();
  };
  $('[data-board-composer]').elements.image.onchange = (event) => {
    const chosen = event.target.files?.[0];
    if (
      chosen &&
      (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(
        chosen.type,
      ) ||
        chosen.size > 5 * 1024 * 1024)
    ) {
      event.target.value = '';
      status('Choose a PNG, JPEG, GIF, or WebP image up to 5 MB.', true);
      return;
    }
    file = chosen || null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = file ? URL.createObjectURL(file) : '';
    draft.imageId = '';
    delete draft.uploadId;
    keepDraft();
    imagePreview();
  };
  $('[data-board-composer]').onsubmit = (event) => {
    event.preventDefault();
    keepDraft();
    action(async () => {
      if (!canEdit())
        throw Error(
          'Your teacher has closed posting. Your draft is saved on this device.',
        );
      if (file) {
        const id = draft.uploadId || requestId();
        draft.uploadId = id;
        cache(key, draft);
        status('Uploading image…');
        const response = await fetch(route + '/images/' + id, {
            method: 'POST',
            headers: { 'Content-Type': file.type, 'X-Expected-User': userId },
            credentials: 'same-origin',
            body: file,
            signal: AbortSignal.timeout(60000),
          }),
          value = await response.json();
        if (!response.ok) throw Error(value.message || 'Image upload failed.');
        if (value.userId !== userId)
          throw Error('Your account changed. Reload the notebook.');
        draft.imageId = id;
        file = null;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = '';
        cache(key, draft);
        imagePreview();
      }
      await commit({ action: draft.postId ? 'edit' : 'post', ...draft });
      clearDraft();
      render();
      status('Post saved to the class board.');
    });
  };
  if (teacher) {
    const form = $('[data-board-settings]');
    form.onclick = (event) => {
      const button = event.target.closest('button[data-board-layout]');
      if (!button) return;
      form.dataset.layout = button.dataset.boardLayout;
      form
        .querySelectorAll('[data-board-layout]')
        .forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      form.dispatchEvent(new Event('input', { bubbles: true }));
    };
    $('[data-board-launch]').onclick = () => $('[data-toggle-board]').click();
    $('[data-sync-notebooks]').onclick = () =>
      action(async () => {
        await commit({ action: 'sync-notebooks' });
      });
    form.oninput = () => {
      settingsDirty = true;
      setBackground(
        form.elements.background.value,
        form.elements.backgroundImageId.value,
      );
      cache(settingsKey, {
        ...settingsValues(),
        settingsVersion: settingsBase,
      });
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      action(saveSettings);
    };
    $('[data-cancel-settings]').onclick = () => {
      settingsDirty = false;
      cache(settingsKey, null);
      render();
      status('Detail changes discarded.');
    };
    $('[data-toggle-board]').onclick = () =>
      action(async () => {
        await saveSettings();
        if (board.published && board.open && !board.archived)
          await commit({ action: 'snapshot' });
        else
          await commit(
            settingsPayload({
              published: board.archived ? board.published : true,
              archived: false,
              open: board.archived ? false : !board.open,
            }),
          );
        status(
          board.open
            ? board.audience === 'teachers'
              ? 'Board shared with the teaching team.'
              : 'Board shared with your class. Students can now contribute from their notebooks.'
            : 'Live board ended. The final result is frozen in student notebooks. Redeploy to continue.',
        );
        if (board.open && !placementPending)
          $('[data-board-settings-drawer]').close();
        if (placementPending) {
          if (!$('[data-board-settings-drawer]').open)
            $('[data-board-settings-drawer]').showModal();
          status(
            'The board is open, but some notebooks need syncing. Use Sync student notebooks to retry.',
            true,
          );
        }
      });
    $('[data-archive-board]').onclick = () =>
      action(async () => {
        await saveSettings();
        await commit(settingsPayload({ archived: true, open: false }));
        $('[data-archive-board]').hidden = true;
        status('Board archived. Only teachers can see it until restored.');
      });
    if (board.title === 'Untitled board') {
      form.elements.title.focus();
      form.elements.title.select();
    }
  }
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onReply);
  root.addEventListener('input', replyDraft);
  root.addEventListener('change', onAuthorStyle);
  function replyDraft(event) {
    const form = event.target.closest('[data-reply-post]');
    if (form) {
      replyDirty = true;
      delete form.dataset.requestId;
      cache(key + ':reply:' + form.dataset.replyPost, {
        text: form.elements.text.value,
      });
    }
  }
  function onAuthorStyle(event) {
    const panel = event.target.closest('[data-author-style-panel]');
    if (!panel || !event.target.matches('select')) return;
    if (busy) {
      render(true);
      return;
    }
    const p = board.posts.find(
        (post) => post.id === panel.dataset.authorStylePanel,
      ),
      color = panel.querySelector('[data-author-colour]').value,
      note = panel.querySelector('[data-author-note]').value;
    panel
      .querySelectorAll('select')
      .forEach((select) => (select.disabled = true));
    action(async () => {
      try {
        await commit({
          action: 'author-style',
          postId: p.id,
          styleVersion: p.appearance?.version || 0,
          color,
          note,
        });
        status('Author appearance saved for this board.');
      } catch (error) {
        render(true);
        throw error;
      } finally {
        panel
          .querySelectorAll('select')
          .forEach((select) => (select.disabled = false));
      }
    });
  }
  function onClick(event) {
    const appearance = event.target.closest('[data-author-style]');
    if (appearance) {
      const id = appearance.dataset.authorStyle;
      appearancePanels.has(id)
        ? appearancePanels.delete(id)
        : appearancePanels.add(id);
      appearance.setAttribute(
        'aria-expanded',
        String(appearancePanels.has(id)),
      );
      root.querySelector(
        `[data-author-style-panel="${CSS.escape(id)}"]`,
      ).hidden = !appearancePanels.has(id);
      return;
    }

    const reactionToggle = event.target.closest('[data-reaction-picker]');
    if (reactionToggle) {
      const id = reactionToggle.dataset.reactionPicker;
      reactionPickers.has(id)
        ? reactionPickers.delete(id)
        : reactionPickers.add(id);
      reactionToggle.setAttribute(
        'aria-expanded',
        String(reactionPickers.has(id)),
      );
      root.querySelector(`[data-reaction-panel="${CSS.escape(id)}"]`).hidden =
        !reactionPickers.has(id);
      return;
    }
    const choice = event.target.closest('[data-reaction]');
    if (choice) {
      action(async () => {
        const p = board.posts.find((p) => p.id === choice.dataset.post),
          type =
            choice.dataset.reaction === p.reaction ||
            choice.dataset.reaction === 'remove'
              ? null
              : choice.dataset.reaction;
        reactionPickers.delete(p.id);
        await commit({
          action: 'react',
          postId: p.id,
          reaction: type,
          liked: type !== null,
        });
        status(type ? 'Reaction saved.' : 'Reaction removed.');
      });
      return;
    }
    const emojiToggle = event.target.closest('[data-emoji-toggle]');
    if (emojiToggle) {
      const id = emojiToggle.dataset.emojiToggle;
      emojiPickers.has(id) ? emojiPickers.delete(id) : emojiPickers.add(id);
      root.querySelector(`[data-emoji-panel="${CSS.escape(id)}"]`).hidden =
        !emojiPickers.has(id);
      emojiToggle.setAttribute('aria-expanded', String(emojiPickers.has(id)));
      return;
    }
    const emoji = event.target.closest('[data-insert-emoji]');
    if (emoji) {
      const form = emoji.closest('form'),
        field = form.elements.text,
        value = replyEmoji[Number(emoji.dataset.insertEmoji)]?.[0];
      if (!value) return;
      const start = field.selectionStart ?? field.value.length,
        end = field.selectionEnd ?? start;
      if (field.value.length - (end - start) + value.length > 1200) {
        status('This reply is full.', true);
        return;
      }
      field.setRangeText(value, start, end, 'end');
      field.focus();
      replyDirty = true;
      delete form.dataset.requestId;
      cache(key + ':reply:' + emoji.dataset.post, { text: field.value });
      return;
    }
    const thread = event.target.closest('[data-thread]');
    if (thread) {
      const id = thread.dataset.thread,
        panel = root.querySelector(`[data-thread-panel="${CSS.escape(id)}"]`);
      threads.has(id) ? threads.delete(id) : threads.add(id);
      panel.hidden = !threads.has(id);
      thread.setAttribute('aria-expanded', String(threads.has(id)));
      const form = panel.querySelector('form'),
        reply = cached(key + ':reply:' + id);
      if (form && reply) form.elements.text.value = reply.text || '';
      return;
    }
    const edit = event.target.closest('[data-edit-post]');
    if (edit) {
      openComposer(board.posts.find((p) => p.id === edit.dataset.editPost));
      return;
    }
    const control = event.target.closest(
      '[data-board-action],[data-comment-action]',
    );
    if (!control) return;
    action(async () => {
      const p = board.posts.find((p) => p.id === control.dataset.post),
        c = p?.comments.find((c) => c.id === control.dataset.comment);
      await commit({
        action: control.dataset.boardAction || control.dataset.commentAction,
        postId: p.id,
        ...(c
          ? { commentId: c.id, version: c.version }
          : { version: p.version }),
        liked: !p.liked,
        pinned: !p.pinned,
      });
      render();
      status('Board updated.');
    });
  }
  function onReply(event) {
    const form = event.target.closest('[data-reply-post]');
    if (!form) return;
    event.preventDefault();
    action(async () => {
      form.dataset.requestId ||= requestId();
      const postId = form.dataset.replyPost;
      await commit({
        action: 'comment',
        postId,
        text: form.elements.text.value,
        requestId: form.dataset.requestId,
      });
      cache(key + ':reply:' + postId, null);
      replyDirty = false;
      form.reset();
      delete form.dataset.requestId;
      render(true);
      status('Reply posted.');
    });
  }
  await followSavedResult();
  const timer = setInterval(refresh, 5000);
  return {
    refresh,
    viewSnapshot: viewSavedSnapshot,
    pending: () =>
      busy ||
      settingsDirty ||
      draftContent() ||
      replyDirty ||
      localError ||
      mountain?.hasDraft(),
    locallySaved: () => !busy && !file && !localError,
    destroy() {
      disposed = true;
      viewControls?.destroy();
      reading?.destroy();
      composerDialog?.close();
      mountain?.destroy();
      clearInterval(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      root.removeEventListener('click', onClick);
      root.removeEventListener('submit', onReply);
      root.removeEventListener('input', replyDraft);
      root.removeEventListener('change', onAuthorStyle);
      root.replaceChildren();
    },
    get busy() {
      return busy;
    },
  };
}
