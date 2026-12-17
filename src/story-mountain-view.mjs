import { readingResponse, readingEvidence } from './reading-responses.mjs';
import { vennCanvas, pairedCanvas, mountainWall } from './organizer-canvas.mjs';
import { templateById } from '../dist/live-board-templates.mjs';
import {
  plotStages,
  mountainCriteria,
  mountainLevels,
  mountainStandards,
  criteriaFor,
  pypThemes,
} from './story-mountain-model.mjs';
import { authorColors } from './board-author-styles.mjs';
import { standardsPacks } from '../dist/standards-registry.mjs';
import { escape as e, requestId } from '../dist/workspace-shared.js';

const stageName = (id, template = 'story-mountain', labels = {}) =>
  labels?.[id] ||
  templateById(template)?.sections.find((s) => s.id === id)?.label ||
  'Section';
const options = (rows, value) =>
  rows
    .map(
      (r) =>
        `<option value="${e(r.id)}" ${r.id === value ? 'selected' : ''}>${e(r.label)}</option>`,
    )
    .join('');
export function storyEventDetails(p, template = 'story-mountain') {
  if (template === 'reading-wall')
    p = {
      ...p,
      evidence: readingEvidence(p.evidence || '', p.reference || ''),
      reference: '',
    };
  const f = {
    ...(templateById(template)?.fields || {}),
    ...(template === 'reading-wall'
      ? {
          evidence: readingResponse(p.stage).evidence,
          reasoning: readingResponse(p.stage).reasoning,
        }
      : {}),
  };
  return `<div class="story-event-details">${[
    ['evidence', p.evidence],
    ['reference', p.reference],
    ['reasoning', p.reasoning],
    ['character', p.character],
  ]
    .filter(([key, value]) => value && f[key])
    .map(
      ([key, value]) =>
        `<div><strong>${e(f[key])}</strong><p>${e(value)}</p></div>`,
    )
    .join('')}</div>`;
}
export function storyEventControls(
  p,
  editable,
  template = 'story-mountain',
  labels = {},
  inMenu = false,
) {
  const plotStages = (templateById(template)?.sections || []).map((s) => ({
    ...s,
    label: labels?.[s.id] || s.label,
  }));
  if (['venn-diagram', 'story-mountain'].includes(template)) {
    const items = `<button type="button" data-expand-response="${e(p.id)}" aria-label="Expand response ${e(p.title || 'Response')}">Expand response</button>${editable ? `<label>Move to<select data-move-stage="${e(p.id)}" aria-label="${template === 'story-mountain' ? 'Plot stage' : 'Venn region'} for ${e(p.title || 'Response')}">${options(plotStages, p.stage || 's1')}</select></label><button type="button" data-move-order="up" data-event="${e(p.id)}" aria-label="Move ${e(p.title || 'response')} earlier">↑ Move earlier</button><button type="button" data-move-order="down" data-event="${e(p.id)}" aria-label="Move ${e(p.title || 'response')} later">↓ Move later</button>` : ''}`;
    return inMenu
      ? items
      : `<details class="board-post-menu venn-snapshot-menu"><summary aria-label="Response options for ${e(p.title || 'Response')}">⋯</summary><div>${items}</div></details>`;
  }
  return `<div class="story-event-tools"><span class="story-stage-label">${e(stageName(p.stage, template, labels))}</span><button type="button" data-expand-response="${e(p.id)}" aria-label="Expand response ${e(p.title || 'Event')}">Expand</button>${editable ? `<label>Move to<select data-move-stage="${e(p.id)}" aria-label="Plot stage for ${e(p.title || 'Event')}">${options(plotStages, p.stage || 'exposition')}</select></label><button type="button" data-move-order="up" data-event="${e(p.id)}" aria-label="Move ${e(p.title || 'event')} earlier">↑</button><button type="button" data-move-order="down" data-event="${e(p.id)}" aria-label="Move ${e(p.title || 'event')} later">↓</button>` : ''}</div>`;
}
function mountainLine() {
  return '<svg class="story-plot-line" viewBox="0 0 1000 400" preserveAspectRatio="none" aria-hidden="true"><defs><filter id="plot-glow"><feGaussianBlur stdDeviation="4"/></filter></defs><path d="M45 328H100L650 72 920 328H970" fill="none" stroke="#fff" stroke-width="9" opacity=".55" filter="url(#plot-glow)"/><path d="M45 328H100L650 72 920 328H970" fill="none" stroke="#edf7ff" stroke-width="3" stroke-linejoin="round"/></svg>';
}
export function mountMountain({
  root,
  getBoard,
  teacher,
  participant = !teacher,
  userId,
  classId,
  boardId,
  commit,
  action,
  status,
  rerender,
  openComposer,
  cache,
  cached,
  key,
  canEdit,
}) {
  const definition = templateById(getBoard().template),
    mountainCriteria = criteriaFor(definition.id);
  let plotStages = definition.sections;
  let stage = 'all',
    team = 'all',
    student = 'all',
    list = false,
    snapshot = null,
    context = null,
    dragged = '',
    panel = '',
    disposed = false;
  const $ = (s) => root.querySelector(s),
    route = '/api/class-boards/classes/' + classId + '/' + boardId;
  const tools = document.createElement('section');
  tools.className = 'story-workspace';
  tools.innerHTML = `<div class="story-standard-chips" data-story-standards></div><div class="story-map-scroll"><div class="story-mountain-map" aria-label="Story Mountain plot diagram, with the climax two-thirds across">${mountainLine()}${plotStages.map((s) => `<button type="button" class="story-stage-marker" data-plot-stage="${s.id}" style="--stage-x:${s.x}%;--stage-y:${s.y}%"><span class="story-stage-dot" aria-hidden="true"></span><strong>${s.label}</strong><small data-stage-count="${s.id}">0 events</small></button>`).join('')}</div></div><div class="story-view-tools">${['venn', 'pairs', 'mountain'].includes(definition.layout) ? '' : `<label>Show stage<select data-story-stage><option value="all">All sections</option>${options(plotStages, 'all')}</select></label>`}<label>Team<select data-story-team><option value="all">All teams</option></select></label>${teacher ? '<label>Student<select data-story-student><option value="all">All students</option></select></label>' : ''}<button type="button" data-story-list>List view</button><button type="button" data-story-live hidden>Return to live activity</button></div><div class="story-teacher-tools">${teacher ? '<button type="button" data-story-panel="setup">Activity & standards</button><button type="button" data-story-panel="teams">Teams</button><button type="button" data-story-panel="assess">Assess students</button><button type="button" class="class-board-primary" data-story-end>End activity & save snapshot</button>' : ''}<label>Saved activity<select data-story-snapshot><option value="">Live activity</option></select></label><button type="button" data-story-html hidden>Download HTML</button><button type="button" data-story-png hidden>Download overview PNG</button></div><div data-story-panel-host></div>`;
  $('.class-board-post-tools').before(tools);
  root.classList.add('is-story-mountain');
  root.dataset.activityLayout = definition.layout;
  if (teacher && getBoard().audience === 'teachers') {
    tools.querySelector('[data-story-panel=teams]').hidden = true;
    tools.querySelector('[data-story-panel=assess]').hidden = true;
    tools
      .querySelector('[data-story-student]')
      ?.closest('label')
      .setAttribute('hidden', '');
  }
  root.querySelector('.class-board-eyebrow').textContent =
    'LIVE BOARDS · ' + definition.name.toUpperCase();
  if (definition.layout !== 'mountain') {
    const map = tools.querySelector('.story-mountain-map');
    map.className = 'story-organizer-map organizer-' + definition.layout;
    map.setAttribute('aria-label', definition.name + ' organizer');
    map.innerHTML = plotStages
      .map(
        (section) =>
          `<button type="button" data-plot-stage="${section.id}"><strong>${e(section.label)}</strong><span>${e(section.hint)}</span><small data-stage-count="${section.id}">0 responses</small></button>`,
      )
      .join('');
    const option = tools.querySelector('[data-story-stage] option');
    if (option)
      option.textContent =
        definition.id === 'reading-wall' ? 'All responses' : 'All sections';
  }

  const form = $('[data-board-composer]'),
    fields = document.createElement('div');
  fields.className = 'story-composer-fields';
  fields.innerHTML = `<label>Plot stage<select name="stage">${options(plotStages, 'exposition')}</select></label><label>Textual evidence<textarea name="evidence" rows="2" maxlength="1600" placeholder="A quotation or detail from the text"></textarea></label><label>Page / chapter reference<input name="reference" maxlength="160" placeholder="e.g. Chapter 4, page 32"></label><label>Why does this event belong in this stage?<textarea name="reasoning" rows="2" maxlength="1600"></textarea></label><label>How does a character respond or change?<textarea name="character" rows="2" maxlength="1600"></textarea></label>`;
  if (['venn', 'pairs', 'wall'].includes(definition.layout))
    form.elements.text.closest('label').after(fields);
  else form.querySelector('label').after(fields);
  for (const name of ['evidence', 'reference', 'reasoning', 'character']) {
    const field = form.elements[name],
      label = field.closest('label');
    label.hidden = !definition.fields[name];
    if (definition.fields[name])
      label.firstChild.textContent = definition.fields[name];
  }
  form.querySelector('[name=stage]').closest('label').firstChild.textContent =
    definition.layout === 'mountain' ? 'Plot stage' : 'Organizer section';
  form.elements.text.closest('label').firstChild.textContent =
    definition.fields.textLabel || 'Your idea';
  if (definition.id === 'reading-wall')
    form.elements.stage.closest('label').firstChild.textContent =
      'Response type';
  if (definition.id === 'reading-wall' || definition.layout === 'pairs')
    form.elements.stage.closest('label').hidden = true;
  if (definition.layout === 'pairs') {
    fields.prepend(form.elements.character.closest('label'));
    form.elements.text.required = true;
    form.elements.character.required = true;
  }
  if (definition.layout === 'ranking') {
    form.hidden = true;
    $('.class-board-post-tools').hidden = true;
  }
  let composerExtras = null;
  if (definition.id === 'story-mountain') {
    const bodyLabel = form.elements.text.closest('label');
    bodyLabel.firstChild.textContent = 'Body';
    form.elements.text.placeholder = 'What happens in this part of the story?';
    composerExtras = document.createElement('details');
    composerExtras.className = 'mountain-composer-extras';
    composerExtras.innerHTML =
      '<summary>Extension questions &amp; extras <small>Optional</small></summary>';
    bodyLabel.after(composerExtras);
    composerExtras.append(
      fields,
      form.elements.url.closest('label'),
      form.elements.image.closest('label'),
      form.querySelector('[data-board-preview]'),
      form.querySelector('[data-remove-image]'),
    );
    for (const name of [
      'title',
      'text',
      'evidence',
      'reference',
      'reasoning',
      'character',
      'url',
      'image',
    ])
      form.elements[name].required = false;
  }
  const reflection = document.createElement('section');
  reflection.className = 'story-reflection';
  reflection.hidden = !participant;
  reflection.innerHTML =
    '<h3>My individual exit response</h3><p data-exit-question></p><form data-story-reflection><label>My explanation<textarea name="answer" rows="3" maxlength="2400"></textarea></label><button type="submit">Save my response</button></form><div data-my-review></div>';
  $('[data-board-posts]').after(reflection);
  const modal = document.createElement('dialog');
  modal.className = 'story-response-dialog';
  modal.setAttribute('aria-label', 'Expanded response');
  modal.innerHTML =
    '<button type="button" class="story-dialog-close" aria-label="Close expanded response">×</button><div data-response-detail></div>';
  root.append(modal);
  modal.querySelector('button').onclick = () => modal.close();
  modal.onclick = (event) => {
    if (event.target === modal) modal.close();
  };
  async function loadContext() {
    if (!teacher || context) return;
    const response = await fetch(
      '/api/class-boards/classes/' + classId + '/context',
      { credentials: 'same-origin', cache: 'no-store' },
    );
    const value = await response.json();
    if (!response.ok)
      throw Error(value.message || 'Could not load class details.');
    context = value;
  }
  function draftKey(kind) {
    return key + ':story:' + kind;
  }
  function readStandards(f) {
    return [...f.querySelectorAll('[data-standard-row]')].map((row) =>
      Object.fromEntries(
        [
          ['framework', 'standardFramework'],
          ['scope', 'standardScope'],
          ['code', 'standardCode'],
          ['description', 'standardDescription'],
        ].map(([key, name]) => [
          key,
          row.querySelector('[name=' + name + ']').value,
        ]),
      ),
    );
  }
  function readTeams(f) {
    return [...f.querySelectorAll('[data-team-row]')].map((row) => ({
      id: row.dataset.teamRow,
      name: row.querySelector('[name=teamName]').value,
      color: row.querySelector('[name=teamColor]').value,
      members: [...row.querySelectorAll('input[type=checkbox]:checked')].map(
        (c) => c.value,
      ),
    }));
  }
  function savePanelDraft() {
    if (!panel) return;
    const f = $('[data-story-form]');
    if (!f) return;
    const values = Object.fromEntries(new FormData(f));
    values.kind = panel;
    values.baseVersion = Number(f.dataset.baseVersion);
    if (panel === 'setup') {
      values.standards = readStandards(f);
      values.revealRankings = !!f.elements.revealRankings?.checked;
    }
    if (panel === 'teams') values.teams = readTeams(f);
    cache(draftKey(panel), values);
  }

  function getView() {
    return snapshot || getBoard();
  }
  function filtered(posts) {
    return posts.filter(
      (p) =>
        (stage === 'all' || (p.stage || 'exposition') === stage) &&
        (team === 'all' || p.teamId === team) &&
        (student === 'all' ||
          p.learnerId === student ||
          p.contributorIds?.includes(student)),
    );
  }
  function update() {
    const b = getBoard(),
      view = getView(),
      posts = filtered(view.posts.filter((p) => !p.deleted));
    plotStages = definition.sections.map((s) => ({
      ...s,
      label: view.sectionLabels?.[s.id] || s.label,
    }));
    root.dataset.storySnapshot = String(!!snapshot);
    $('[data-story-standards]').innerHTML =
      (view.pypTheme ? `<span>${e(view.pypTheme)}</span>` : '') +
      (view.bookTitle ? `<strong>${e(view.bookTitle)}</strong>` : '') +
      (view.standards || [])
        .map(
          (s) =>
            `<span title="${e(s.description)}">${e(s.code)} · ${e(s.description)}</span>`,
        )
        .join('');
    const stageFilter = $('[data-story-stage]');
    if (stageFilter) {
      stageFilter.closest('label').firstChild.textContent =
        definition.id === 'reading-wall' ? 'Response type' : 'Show stage';
      stageFilter.innerHTML =
        '<option value="all">' +
        (definition.id === 'reading-wall' ? 'All responses' : 'All sections') +
        '</option>' +
        options(plotStages, stage);
      stageFilter.value = stage;
    }
    $('[data-story-team]').closest('label').hidden = !(view.teams || []).length;
    if (!form.elements.stage.matches(':focus'))
      form.elements.stage.innerHTML = options(
        plotStages,
        form.elements.stage.value,
      );
    for (const s of plotStages) {
      const n = posts.filter((p) => (p.stage || 'exposition') === s.id).length;
      $(`[data-plot-stage="${s.id}"] strong`).textContent = s.label;
      $(`[data-stage-count="${s.id}"]`).textContent =
        n + (n === 1 ? ' event' : ' events');
      $(`[data-plot-stage="${s.id}"]`).setAttribute(
        'aria-pressed',
        String(stage === s.id),
      );
    }
    $('[data-story-team]').innerHTML =
      '<option value="all">All teams</option>' +
      options(
        (view.teams || []).map((t) => ({ id: t.id, label: t.name })),
        team,
      );
    $('[data-story-team]').value = team;
    if (teacher) {
      $('[data-story-student]').innerHTML =
        '<option value="all">All students</option>' +
        options(
          (b.roster || []).map((s) => ({ id: s.id, label: s.name })),
          student,
        );
      $('[data-story-student]').value = student;
      $('[data-story-student]').disabled = !!snapshot;
      $('[data-story-end]').disabled = !b.published || b.archived || !!snapshot;
    }
    $('[data-story-snapshot]').innerHTML =
      '<option value="">Live activity</option>' +
      (b.snapshots || [])
        .map(
          (s) =>
            `<option value="${e(s.id)}" ${snapshot?.id === s.id ? 'selected' : ''}>${e(new Date(s.createdAt).toLocaleString())} · ${s.count} events</option>`,
        )
        .join('');
    $('[data-story-snapshot]').value = snapshot?.id || '';
    for (const selector of ['[data-story-html]', '[data-story-png]'])
      $(selector).hidden = !snapshot;
    $('[data-story-live]').hidden = !snapshot || !b.open;
    root
      .querySelectorAll('[data-story-panel]')
      .forEach((button) => (button.disabled = !!snapshot));
    if (teacher) $('[data-toggle-board]').hidden = !!snapshot;
    root.querySelector('.story-map-scroll').hidden =
      ['mountain', 'venn', 'pairs', 'wall'].includes(definition.layout) ||
      list ||
      (b.layout && b.layout !== 'activity');
    $('[data-story-list]').hidden =
      definition.layout === 'wall' || (!!b.layout && b.layout !== 'activity');
    $('[data-story-list]').textContent = list
      ? definition.layout === 'mountain'
        ? 'Five-column view'
        : 'Organizer view'
      : 'List view';
    if (participant) {
      const f = $('[data-story-reflection]'),
        r = b.reflections?.[0];
      $('[data-exit-question]').textContent = b.exitQuestion || '';
      reflection.hidden =
        !!snapshot || !b.exitQuestion || definition.layout === 'ranking';
      if (!f.contains(document.activeElement))
        f.elements.answer.value =
          cached(draftKey('reflection'))?.answer ?? r?.answer ?? '';
      f.elements.answer.disabled = f.querySelector('button').disabled =
        !canEdit();
      const review = b.reviews?.[0]?.published;
      $('[data-my-review]').innerHTML = review
        ? `<h4>Teacher feedback</h4><p>${e(review.feedback || 'Feedback recorded.')}</p>${mountainCriteria.map((c) => `<span>${e(c.label)}: ${e(mountainLevels.find((l) => l.id === review.ratings[c.id])?.label || 'Not enough evidence')}</span>`).join('')}`
        : '';
    }
  }
  function renderPosts(host, posts, postCard) {
    update();
    if (definition.layout === 'ranking') {
      renderRankings(host);
      return;
    }
    const view = getView(),
      rows = filtered(
        (snapshot ? view.posts : posts).filter((p) => !p.deleted),
      );
    host.classList.remove(
      'venn-events',
      'paired-events',
      'mountain-wall-events',
    );
    host.classList.add('story-events');
    host.classList.toggle('story-events-list', list || stage !== 'all');
    const layout = view.layout || getBoard().layout || 'activity';
    const mountainColumns =
      definition.id === 'story-mountain' &&
      !list &&
      ['activity', 'columns'].includes(layout);
    if (definition.id === 'story-mountain')
      $('[data-add-board-post]').hidden = mountainColumns;
    if (mountainColumns) {
      host.classList.remove('story-events', 'story-events-list');
      host.classList.add('mountain-wall-events');
      host.innerHTML = mountainWall(
        plotStages,
        rows,
        (p) => (snapshot ? snapshotCard(p) : postCard(p)),
        canEdit(),
      );
      for (const article of host.querySelectorAll('[data-post-card]')) {
        article.tabIndex = 0;
        article.draggable =
          canEdit() &&
          !!posts.find((p) => p.id === article.dataset.postCard)?.editable;
      }
      return;
    }
    if (
      !list &&
      layout === 'activity' &&
      ['venn', 'pairs'].includes(definition.layout)
    ) {
      host.classList.remove('story-events', 'story-events-list');
      host.classList.add(
        definition.layout === 'venn' ? 'venn-events' : 'paired-events',
      );
      host.innerHTML =
        definition.layout === 'venn'
          ? vennCanvas(
              plotStages,
              rows,
              (p) => (snapshot ? snapshotCard(p) : postCard(p)),
              canEdit(),
            )
          : pairedCanvas(
              definition,
              rows,
              (p) => (snapshot ? snapshotCard(p) : postCard(p)),
              canEdit(),
              view.title,
            );
      for (const article of host.querySelectorAll('[data-post-card]')) {
        article.tabIndex = 0;
        article.draggable =
          definition.layout === 'venn' &&
          canEdit() &&
          !!posts.find((p) => p.id === article.dataset.postCard)?.editable;
      }
      return;
    }
    if (
      (definition.id === 'reading-wall' && layout !== 'columns') ||
      !['activity', 'columns'].includes(layout)
    ) {
      host.classList.remove('story-events', 'story-events-list');
      host.innerHTML =
        rows.map((p) => (snapshot ? snapshotCard(p) : postCard(p))).join('') ||
        '<p class="class-board-empty">No responses yet. Add the first idea.</p>';
      return;
    }
    host.innerHTML = plotStages
      .filter((s) => stage === 'all' || s.id === stage)
      .map((s) => {
        const events = rows
          .filter((p) => (p.stage || 'exposition') === s.id)
          .sort(
            (a, b) => (a.position ?? a.createdAt) - (b.position ?? b.createdAt),
          );
        return `<section class="story-stage-column" data-stage-drop="${s.id}" aria-label="${e(s.label)} events"><header><h3>${e(s.label)}</h3><small>${e(s.hint)}</small>${canEdit() ? `<button type="button" data-add-stage="${s.id}">+ Add event</button>` : ''}</header>${events.map((p) => (snapshot ? snapshotCard(p) : postCard(p))).join('') || '<p class="story-empty-stage">No events yet.</p>'}</section>`;
      })
      .join('');
    for (const article of host.querySelectorAll('[data-post-card]')) {
      const p = posts.find((p) => p.id === article.dataset.postCard);
      article.tabIndex = 0;
      article.draggable = canEdit() && !!p?.editable;
    }
  }
  function snapshotCard(p) {
    return `<article class="class-board-post" data-snapshot-card="${e(p.id)}" data-reading-type="${e(p.stage || 'question')}" data-author-colour="${e(p.appearance?.color || 'mint')}" data-author-note="${e(p.appearance?.note || 'card')}" tabindex="0"><header><strong>${e(p.authorName)}</strong><small>Saved event</small></header>${p.imageId ? `<img class="class-board-image" src="${route + '/images/' + e(p.imageId)}" alt="Image attached to ${e(p.title || 'response')}">` : ''}<h3>${e(p.title || 'Plot event')}</h3><p class="class-board-text">${e(p.text)}</p>${storyEventDetails(p, definition.id)}${storyEventControls(p, false, definition.id, getView().sectionLabels)}${p.comments?.length ? `<p>${p.comments.length} saved replies</p>` : ''}</article>`;
  }
  function expand(id) {
    const p = getView().posts.find((p) => p.id === id);
    if (!p) return;
    modal.querySelector('[data-response-detail]').innerHTML =
      `<p class="class-board-eyebrow">${e(p.authorName)} · ${e(stageName(p.stage, definition.id, getView().sectionLabels))}</p><h2>${e(p.title || 'Plot event')}</h2>${p.imageId ? `<img class="class-board-image" src="${route + '/images/' + e(p.imageId)}" alt="Image attached to ${e(p.title || 'response')}">` : ''}<p>${e(p.text)}</p>${p.url ? `<p><a href="${e(p.url)}">${e(p.url)}</a></p>` : ''}${storyEventDetails(p, definition.id)}${
        p.comments
          ?.filter((c) => !c.deleted)
          .map(
            (c) =>
              `<blockquote><strong>${e(c.authorName)}</strong><p>${e(c.text)}</p></blockquote>`,
          )
          .join('') || ''
      }`;
    modal.showModal();
  }
  function move(id, target, beforeId = '') {
    const p = getBoard().posts.find((p) => p.id === id);
    if (!p) return;
    action(async () => {
      await commit({
        action: 'move-event',
        postId: id,
        version: p.version,
        stage: target,
        beforeId,
      });
      status('Event moved.');
    });
  }
  async function showPanel(kind) {
    if (!teacher || snapshot) return;
    savePanelDraft();
    panel = kind;
    await loadContext();
    if (disposed) return;
    const b = getBoard(),
      host = $('[data-story-panel-host]');
    if (kind === 'setup') {
      host.innerHTML = `<section class="story-control-panel"><h3>Activity and standards</h3><form data-story-form="setup" data-base-version="${b.settingsVersion}">${definition.id === 'ib-pyp-unit-planner' ? `<label>Transdisciplinary theme<select name="pypTheme"><option value="">Choose a theme</option>${pypThemes.map((t) => `<option ${b.pypTheme === t ? 'selected' : ''}>${e(t)}</option>`).join('')}</select></label>` : ''}<label>Book, text, or unit title<input name="bookTitle" maxlength="160" value="${e(b.bookTitle || '')}"></label><label>Link to a lesson<select name="lessonId"><option value="">No lesson link</option>${context.lessons.map((l) => `<option value="${e(l.id)}" ${l.id === b.lessonId ? 'selected' : ''}>${e(l.title)}</option>`).join('')}</select></label>${definition.layout === 'venn' ? `<fieldset><legend>Diagram headings</legend>${definition.sections.map((s) => `<label>${e(s.label)}<input name="heading-${s.id}" value="${e(b.sectionLabels?.[s.id] || s.label)}" maxlength="60"></label>`).join('')}</fieldset>` : ''}${definition.layout === 'ranking' ? `<label>Items to rank · one per line<textarea name="rankingText" maxlength="2600" rows="6" ${b.rankings?.length ? 'readonly' : ''}>${e((b.rankingItems || []).map((item) => item.text).join('\n'))}</textarea></label><label class="story-reveal-choice"><input type="checkbox" name="revealRankings" ${b.revealRankings ? 'checked' : ''}>Reveal submitted rankings to the class</label><small>Before reveal, students see only their own ranking. Items are fixed once a student submits.</small>` : ''}<label>Individual exit question<textarea name="exitQuestion" maxlength="500">${e(b.exitQuestion || '')}</textarea></label><p>Optional standards. Choose a framework and grade/stage, then enter the exact objective your class is working toward.</p><div data-standards-list>${(b.standards || []).map((s, i) => standardRow(s, i)).join('')}</div><div class="class-board-heading-actions"><button type="button" data-add-standard>Add standard</button>${definition.id === 'story-mountain' ? '<button type="button" data-ccss-suggestions>Use Grade 6 CCSS examples</button>' : ''}</div><small>Grade 6 examples are optional. Check your class’s grade and curriculum. This activity supplies evidence toward a standard; it does not establish mastery by itself.</small><button type="submit">Save activity settings</button><button type="button" data-discard-panel>Discard unpublished changes</button><button type="button" data-close-story-panel>Close settings</button></form></section>`;
      restoreForm('setup');
    } else if (kind === 'teams') {
      host.innerHTML = `<section class="story-control-panel"><h3>Class teams</h3><form data-story-form="teams" data-base-version="${b.teamsVersion}"><label>Response mode<select name="teamMode"><option value="individual">Individual posts grouped by team</option><option value="shared" ${b.teamMode === 'shared' ? 'selected' : ''}>Shared team posts · members may edit together</option></select></label><div class="story-random-teams"><label>Number of teams<input name="teamCount" type="number" min="1" max="20" value="${Math.max(1, Math.ceil(context.roster.length / 4))}"></label><button type="button" data-random-teams>Generate random teams</button></div><div data-team-rows>${teamRows(b.teams || [])}</div><button type="button" data-add-team>Add team</button><button type="submit">Save teams</button><button type="button" data-discard-panel>Discard unpublished changes</button><button type="button" data-close-story-panel>Close teams</button></form></section>`;
      restoreForm('teams');
    } else if (kind === 'assess') {
      renderAssessment(context.roster[0]?.id || '');
    }
  }
  function standardRow(s = {}, i = 0) {
    const pack = standardsPacks.find((p) => p.id === s.framework);
    return `<fieldset data-standard-row><legend>Standard ${i + 1}</legend><label>Framework<select name="standardFramework"><option value="custom">School / custom</option>${standardsPacks.map((p) => `<option value="${e(p.id)}" ${p.id === s.framework ? 'selected' : ''}>${e(p.name)}</option>`).join('')}</select></label><label>Grade / stage<select name="standardScope"><option value="">Not specified</option>${(pack?.scopes || []).map((v) => `<option value="${e(v.id)}" ${v.id === s.scope ? 'selected' : ''}>${e(v.label)}</option>`).join('')}</select></label><label>Code<input name="standardCode" value="${e(s.code || '')}" maxlength="100" required></label><label>Learning target<textarea name="standardDescription" maxlength="1200" required>${e(s.description || '')}</textarea></label><button type="button" data-remove-standard>Remove standard</button></fieldset>`;
  }
  function teamRows(teams) {
    return teams
      .map(
        (t) =>
          `<fieldset data-team-row="${e(t.id)}"><legend>Team</legend><label>Name<input name="teamName" maxlength="60" value="${e(t.name)}" required></label><label>Colour<select name="teamColor">${options(authorColors, t.color)}</select></label><div class="story-team-members">${context.roster.map((s) => `<label><input type="checkbox" value="${e(s.id)}" ${t.members.includes(s.id) ? 'checked' : ''}>${e(s.name)}</label>`).join('')}</div><button type="button" data-remove-team>Remove team</button></fieldset>`,
      )
      .join('');
  }
  function restoreForm(kind) {
    const saved = cached(draftKey(kind)),
      f = $('[data-story-form]');
    if (!saved || !f) return;
    for (const [name, value] of Object.entries(saved)) {
      const el = f.elements.namedItem(name);
      if (el && 'value' in el && !name.startsWith('standard')) {
        if (el.type === 'checkbox') el.checked = value === true;
        else el.value = value;
      }
    }
    if (Number.isInteger(saved.baseVersion))
      f.dataset.baseVersion = saved.baseVersion;
    if (kind === 'setup' && Array.isArray(saved.standards))
      $('[data-standards-list]').innerHTML = saved.standards
        .map(standardRow)
        .join('');
    if (kind === 'teams' && Array.isArray(saved.teams))
      $('[data-team-rows]').innerHTML = teamRows(saved.teams);
  }

  function assessmentHTML(id) {
    const b = getBoard(),
      person = b.roster.find((s) => s.id === id),
      row = b.reviews?.find((r) => r.learnerId === id),
      review =
        cached(draftKey('review:' + id)) || row?.draft || row?.published || {},
      posts = b.posts.filter(
        (p) =>
          !p.deleted && (p.learnerId === id || p.contributorIds?.includes(id)),
      ),
      reflection = b.reflections?.find((r) => r.learnerId === id);
    return `<h3>Assess ${e(person?.name || 'student')}</h3><form data-story-review="${e(id)}" data-review-version="${row?.version || 0}"><p>Judge the evidence and reasoning. Posting frequency and reactions do not determine attainment.</p>${mountainCriteria.map((c) => `<label>${c.label}<select name="${c.id}">${options(mountainLevels, review.ratings?.[c.id] || 'unobserved')}</select></label>`).join('')}<label>Support<select name="support">${options(
      [
        { id: 'not-recorded', label: 'Not recorded' },
        { id: 'independent', label: 'Independent' },
        { id: 'supported', label: 'Supported' },
      ],
      review.support || 'not-recorded',
    )}</select></label><fieldset><legend>Attach evidence cards</legend>${posts.length ? posts.map((p) => `<label><input type="checkbox" name="evidence" value="${e(p.id)}" ${(review.evidenceIds || []).includes(p.id) ? 'checked' : ''}>${e(p.title || p.text.slice(0, 60))} · ${e(stageName(p.stage, definition.id, getView().sectionLabels))}</label>`).join('') : '<p>No individual contributions yet. Record “Not enough evidence” or use an individual exit response.</p>'}</fieldset>${reflection ? `<div class="story-exit-evidence"><strong>Individual exit response</strong><p>${e(reflection.answer)}</p></div>` : ''}<label>Feedback<textarea name="feedback" maxlength="2400" rows="3">${e(review.feedback || '')}</textarea></label><div class="class-board-heading-actions"><button type="submit" name="decision" value="save-review">Save private draft</button><button type="submit" name="decision" value="publish-review" class="class-board-primary">Publish assessment</button></div><small>Published judgments keep a copy of their evidence and appear in the assessment profile. Shared-team contributions are context, not automatic individual attainment.</small></form>`;
  }
  function renderAssessment(id) {
    const b = getBoard(),
      host = $('[data-story-panel-host]');
    student = id || 'all';
    host.innerHTML = `<section class="story-control-panel story-assessment-panel"><aside><h3>Student queue</h3>${context.roster.map((s) => `<button type="button" data-assess-student="${e(s.id)}" aria-pressed="${s.id === id}">${e(s.name)}${b.reviews?.find((r) => r.learnerId === s.id)?.published ? ' · Reviewed' : ''}</button>`).join('')}<button type="button" data-close-story-panel>Close assessment</button></aside><div>${id ? assessmentHTML(id) : '<p>Add students to the class to assess their progress.</p>'}</div></section>`;
    rerender();
  }
  function reviewDraft(f) {
    const ratings = Object.fromEntries(
      mountainCriteria.map((c) => [
        c.id,
        f.querySelector('select[name=' + c.id + ']').value,
      ]),
    );
    return {
      ratings,
      support: f.elements.support.value,
      feedback: f.elements.feedback.value,
      evidenceIds: [...f.querySelectorAll('[name=evidence]:checked')].map(
        (c) => c.value,
      ),
    };
  }
  function cacheRankingForm(f) {
    const row = getBoard().rankings?.find((r) => r.own),
      before = cached(draftKey('ranking'));
    cache(draftKey('ranking'), {
      version: before?.version ?? row?.version ?? 0,
      order: [...f.querySelectorAll('[data-ranking-item]')].map(
        (li) => li.dataset.rankingItem,
      ),
      reasoning: f.elements.reasoning.value,
      reflection: f.elements.reflection.value,
    });
  }
  function moveRanking(id, direction) {
    const f = $('[data-ranking-form]');
    if (!f) return;
    cacheRankingForm(f);
    const d = cached(draftKey('ranking')),
      i = d.order.indexOf(id),
      next = Math.max(
        0,
        Math.min(d.order.length - 1, i + (direction === 'up' ? -1 : 1)),
      );
    if (i < 0 || next === i) return;
    [d.order[i], d.order[next]] = [d.order[next], d.order[i]];
    cache(draftKey('ranking'), d);
    rerender();
    root
      .querySelector(
        `[data-rank-item="${CSS.escape(id)}"][data-rank-step="${direction}"]`,
      )
      ?.focus();
  }
  function renderRankings(host) {
    const b = getBoard();
    host.classList.add('ranking-columns');
    host.classList.remove('story-events');
    const saved = cached(draftKey('ranking')),
      own = b.rankings?.find((r) => r.own);
    const people = snapshot
      ? snapshot.posts.map((p) => ({
          id: p.id,
          name: p.authorName,
          snapshotPost: p,
        }))
      : teacher
        ? b.roster
        : [
            { id: b.ownLearnerId, name: b.ownName || 'You' },
            ...(b.revealRankings
              ? b.rankings
                  .filter((r) => !r.own)
                  .map((r) => ({ id: r.learnerId, name: r.name }))
              : []),
          ];
    host.innerHTML =
      people
        .filter((person) => student === 'all' || student === person.id)
        .map((person) => {
          const r = b.rankings?.find((r) => r.learnerId === person.id),
            mine = !teacher && !snapshot && person.id === b.ownLearnerId,
            editable = mine && canEdit(),
            draft = mine ? saved : null,
            order =
              draft?.order?.length === b.rankingItems.length
                ? draft.order
                : r?.order || b.rankingItems.map((i) => i.id),
            appearance = r?.appearance ||
              person.appearance ||
              b.ownAppearance || { color: 'mint', note: 'card' };
          if (person.snapshotPost)
            return `<section class="ranking-column"><h3>${e(person.name)}</h3><p class="ranking-saved-order">${e(person.snapshotPost.text)}</p>${storyEventDetails(person.snapshotPost, definition.id)}</section>`;
          return `<section class="ranking-column" data-author-colour="${e(appearance.color)}"><header><h3>${e(person.name)}${mine ? ' · You' : ''}</h3><span>${r ? 'Submitted · version ' + r.version : 'Not submitted'}</span></header>${!r && !mine ? '<p class="class-board-hint">Items shown in their original order.</p>' : ''}<form ${mine ? 'data-ranking-form' : ''}><ol class="${definition.id === 'diamond-priorities' ? 'ranking-diamond' : ''}">${order.map((id, i) => `<li data-ranking-item="${e(id)}" draggable="${editable}" tabindex="0"><strong><small>${i + 1}</small> ${e(b.rankingItems.find((item) => item.id === id)?.text || 'Item')}</strong>${editable ? `<div><button type="button" data-rank-item="${e(id)}" data-rank-step="up" aria-label="Move ${e(b.rankingItems.find((item) => item.id === id)?.text || 'item')} up">↑</button><button type="button" data-rank-item="${e(id)}" data-rank-step="down" aria-label="Move ${e(b.rankingItems.find((item) => item.id === id)?.text || 'item')} down">↓</button></div>` : ''}</li>`).join('')}</ol>${mine ? `<label>Justify your most important choices<textarea name="reasoning" rows="4" maxlength="2400" required ${!editable ? 'disabled' : ''}>${e(draft?.reasoning ?? r?.reasoning ?? '')}</textarea></label><label>After discussion: what would you keep or change?<textarea name="reflection" rows="3" maxlength="1600" ${!editable ? 'disabled' : ''}>${e(draft?.reflection ?? r?.reflection ?? '')}</textarea></label><button type="submit" class="class-board-primary" ${!editable ? 'disabled' : ''}>${r ? 'Update my ranking' : 'Submit my ranking'}</button>` : r ? `<h4>Justification</h4><p>${e(r.reasoning)}</p>${r.reflection ? `<h4>Reconsideration</h4><p>${e(r.reflection)}</p>` : ''}` : ''}</form></section>`;
        })
        .join('') || '<p>No submissions yet.</p>';
  }
  function download(name, blob) {
    const url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function exportHTML() {
    const s = snapshot;
    if (!s) return;
    const pictures = new Map();
    for (const p of s.posts.filter((p) => p.imageId)) {
      const response = await fetch(route + '/images/' + p.imageId, {
        credentials: 'same-origin',
      });
      if (!response.ok)
        throw Error('An attached image could not be exported. Try again.');
      const blob = await response.blob(),
        url = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      pictures.set(p.imageId, url);
    }
    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(s.title)}</title><style>body{font:16px/1.6 system-ui;max-width:1200px;margin:32px auto;padding:20px;color:#17334f;background:#f0f5fa}header,article{background:white;border:1px solid #bbcddd;border-radius:12px;padding:20px;margin:16px 0}h1,h2,h3,p{overflow-wrap:anywhere}p{white-space:pre-wrap}strong{display:block}article div{margin:10px 0}</style><header><h1>${e(s.title)}</h1><p>${e(s.bookTitle || '')} · Saved ${e(new Date(s.createdAt).toLocaleString())}</p><p>${e(s.prompt)}</p>${s.standards.map((t) => `<p>${e(t.code)}: ${e(t.description)}</p>`).join('')}</header>${plotStages
      .map(
        (stage) =>
          `<section><h2>${stage.label}</h2>${s.posts
            .filter((p) => p.stage === stage.id)
            .sort((a, b) => a.position - b.position)
            .map(
              (p) =>
                `<article><strong>${e(p.authorName)}</strong><h3>${e(p.title || 'Event')}</h3><p>${e(p.text)}</p>${pictures.has(p.imageId) ? `<img src="${pictures.get(p.imageId)}" alt="Attached contribution" style="max-width:100%">` : ''}${p.url ? `<p><a href="${e(p.url)}">${e(p.url)}</a></p>` : ''}${storyEventDetails(p, definition.id)}${p.comments.map((c) => `<blockquote><strong>${e(c.authorName)}</strong><p>${e(c.text)}</p></blockquote>`).join('')}</article>`,
            )
            .join('')}</section>`,
      )
      .join('')}</html>`;
    download(
      definition.id + '-snapshot.html',
      new Blob([html], { type: 'text/html' }),
    );
  }
  async function exportPNG() {
    if (!snapshot) return;
    const s = snapshot,
      canvas = document.createElement('canvas'),
      mountain = definition.layout === 'mountain',
      cols = Math.min(4, plotStages.length),
      rows = Math.ceil(plotStages.length / cols),
      top = mountain ? 620 : 110;
    canvas.width = 1600;
    canvas.height = top + rows * 245 + 60;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0c192d';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (mountain) {
      try {
        const image = new Image();
        image.src = '/assets/board-backgrounds/story-mountain.png';
        await image.decode();
        ctx.globalAlpha = 0.65;
        ctx.drawImage(image, 0, 80, 1600, 520);
        ctx.globalAlpha = 1;
      } catch {}
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(70, 570);
      ctx.lineTo(160, 570);
      ctx.lineTo(1040, 185);
      ctx.lineTo(1472, 570);
      ctx.lineTo(1550, 570);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 34px system-ui';
    ctx.fillText(s.title.slice(0, 65), 40, 55);
    const width = 1560 / cols;
    for (const [i, stage] of plotStages.entries()) {
      const x = 20 + (i % cols) * width,
        y = top + Math.floor(i / cols) * 245,
        entries = s.posts.filter((p) => p.stage === stage.id);
      ctx.fillStyle = '#18344e';
      ctx.fillRect(x, y, width - 16, 229);
      ctx.fillStyle = '#e8f4ff';
      ctx.font = 'bold 20px system-ui';
      ctx.fillText(stage.label.slice(0, 30), x + 15, y + 34);
      ctx.font = '18px system-ui';
      ctx.fillText(entries.length + ' responses', x + 15, y + 66);
      entries
        .slice(0, 4)
        .forEach((p, j) =>
          ctx.fillText(
            (p.title || p.text).slice(0, Math.floor(width / 11)),
            x + 15,
            y + 104 + j * 28,
          ),
        );
    }
    ctx.fillStyle = '#dce8f6';
    ctx.font = '17px system-ui';
    ctx.fillText(
      'Overview · Full responses and replies are preserved in the saved activity and HTML export.',
      40,
      canvas.height - 20,
    );
    canvas.toBlob((blob) => blob && download('live-board-overview.png', blob));
  }
  function click(event) {
    const rankButton = event.target.closest('[data-rank-step]');
    if (rankButton) {
      moveRanking(rankButton.dataset.rankItem, rankButton.dataset.rankStep);
      return;
    }
    const button = event.target.closest('button');
    if (button?.dataset.plotStage) {
      stage =
        stage === button.dataset.plotStage ? 'all' : button.dataset.plotStage;
      rerender();
      return;
    }
    if (button?.hasAttribute('data-add-pair')) {
      openComposer();
      return;
    }
    if (button?.dataset.addStage) {
      const targetStage = button.dataset.addStage;
      openComposer();
      form.elements.stage.value = targetStage;
      form.elements.stage.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (button?.hasAttribute('data-story-list')) {
      list = !list;
      rerender();
      return;
    }
    if (button?.hasAttribute('data-story-live')) {
      snapshot = null;
      stage = team = student = 'all';
      rerender();
      return;
    }
    if (button?.dataset.storyPanel) {
      action(() => showPanel(button.dataset.storyPanel));
      return;
    }
    if (button?.hasAttribute('data-discard-panel')) {
      cache(draftKey(panel), null);
      const kind = panel;
      panel = '';
      action(() => showPanel(kind));
      return;
    }
    if (button?.hasAttribute('data-close-story-panel')) {
      savePanelDraft();
      panel = '';
      $('[data-story-panel-host]').replaceChildren();
      student = 'all';
      rerender();
      return;
    }
    if (button?.dataset.assessStudent) {
      const f = $('[data-story-review]');
      if (f) cache(draftKey('review:' + f.dataset.storyReview), reviewDraft(f));
      renderAssessment(button.dataset.assessStudent);
      return;
    }
    if (button?.hasAttribute('data-story-end')) {
      action(async () => {
        await commit({ action: 'snapshot' });
        status(
          'Activity ended. A dated, read-only snapshot is saved; reopening the activity will not change it.',
        );
      });
      return;
    }
    if (button?.hasAttribute('data-add-standard')) {
      $('[data-standards-list]').insertAdjacentHTML(
        'beforeend',
        standardRow({}, $('[data-standards-list]').children.length),
      );
      savePanelDraft();
      return;
    }
    if (button?.hasAttribute('data-ccss-suggestions')) {
      $('[data-standards-list]').innerHTML = mountainStandards
        .map(standardRow)
        .join('');
      savePanelDraft();
      return;
    }
    if (button?.hasAttribute('data-remove-standard')) {
      button.closest('fieldset').remove();
      savePanelDraft();
      return;
    }
    if (button?.hasAttribute('data-add-team')) {
      $('[data-team-rows]').insertAdjacentHTML(
        'beforeend',
        teamRows([
          {
            id: requestId(),
            name: 'Team ' + ($('[data-team-rows]').children.length + 1),
            color:
              authorColors[
                $('[data-team-rows]').children.length % authorColors.length
              ].id,
            members: [],
          },
        ]),
      );
      savePanelDraft();
      return;
    }
    if (button?.hasAttribute('data-remove-team')) {
      button.closest('fieldset').remove();
      savePanelDraft();
      return;
    }
    if (button?.hasAttribute('data-random-teams')) {
      const f = button.closest('form'),
        count = Math.max(
          1,
          Math.min(20, parseInt(f.elements.teamCount.value) || 1),
        ),
        rows = [...context.roster];
      for (let i = rows.length - 1; i > 0; i--) {
        const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
        [rows[i], rows[j]] = [rows[j], rows[i]];
      }
      const teams = Array.from({ length: count }, (_, i) => ({
        id: requestId(),
        name: 'Team ' + (i + 1),
        color: authorColors[i % authorColors.length].id,
        members: rows.filter((_, j) => j % count === i).map((s) => s.id),
      }));
      $('[data-team-rows]').innerHTML = teamRows(teams);
      savePanelDraft();
      return;
    }
    if (button?.hasAttribute('data-story-html')) {
      action(exportHTML);
      return;
    }
    if (button?.hasAttribute('data-story-png')) {
      action(exportPNG);
      return;
    }
    if (button?.dataset.expandResponse) {
      expand(button.dataset.expandResponse);
      return;
    }
    if (button?.dataset.moveOrder) {
      const p = getBoard().posts.find((p) => p.id === button.dataset.event),
        rows = getBoard()
          .posts.filter((q) => !q.deleted && q.stage === p.stage)
          .sort((a, b) => a.position - b.position),
        i = rows.findIndex((q) => q.id === p.id);
      if (button.dataset.moveOrder === 'up' && i > 0)
        move(p.id, p.stage, rows[i - 1].id);
      else if (button.dataset.moveOrder === 'down' && i < rows.length - 1)
        move(p.id, p.stage, rows[i + 2]?.id || '');
      return;
    }
    const card = event.target.closest('[data-post-card],[data-snapshot-card]');
    if (
      card &&
      !event.target.closest(
        'button,a,input,select,textarea,form,summary,details',
      ) &&
      !window.getSelection()?.toString()
    )
      expand(card.dataset.postCard || card.dataset.snapshotCard);
  }
  async function showSnapshot(id) {
    if (!id) {
      snapshot = null;
      rerender();
      return;
    }
    const response = await fetch(route + '/snapshots/' + id, {
        credentials: 'same-origin',
        cache: 'no-store',
      }),
      value = await response.json();
    if (!response.ok || value.userId !== userId)
      throw Error(value.message || 'Snapshot could not load.');
    if (disposed) return;
    snapshot = value.snapshot;
    panel = '';
    $('[data-story-panel-host]').replaceChildren();
    stage = team = student = 'all';
    rerender();
    status('Viewing a saved snapshot. The live activity remains separate.');
  }
  function change(event) {
    const target = event.target;
    if (target.matches('[data-story-stage]')) {
      stage = target.value;
      rerender();
    }
    if (target.matches('[data-story-team]')) {
      team = target.value;
      rerender();
    }
    if (target.matches('[data-story-student]')) {
      student = target.value;
      rerender();
    }
    if (target.matches('[data-move-stage]'))
      move(target.dataset.moveStage, target.value);
    if (target.name === 'standardFramework') {
      const row = target.closest('[data-standard-row]'),
        pack = standardsPacks.find((p) => p.id === target.value);
      row.querySelector('[name=standardScope]').innerHTML =
        '<option value="">Not specified</option>' +
        (pack?.scopes || [])
          .map((v) => `<option value="${e(v.id)}">${e(v.label)}</option>`)
          .join('');
    }
    if (target.matches('[data-story-snapshot]'))
      action(() => showSnapshot(target.value));
  }
  function input(event) {
    if (event.target.closest('[data-ranking-form]'))
      cacheRankingForm(event.target.closest('[data-ranking-form]'));
    if (event.target.closest('[data-story-reflection]'))
      cache(draftKey('reflection'), {
        answer: $('[data-story-reflection]').elements.answer.value,
      });
    const f = event.target.closest('[data-story-review]');
    if (f) cache(draftKey('review:' + f.dataset.storyReview), reviewDraft(f));
    if (event.target.closest('[data-story-form]')) savePanelDraft();
  }
  function submit(event) {
    const f = event.target;
    if (f.matches('[data-ranking-form]')) {
      event.preventDefault();
      cacheRankingForm(f);
      action(async () => {
        const value = cached(draftKey('ranking'));
        await commit({
          action: 'save-ranking',
          itemsVersion: getBoard().rankingItemsVersion,
          version: value.version,
          order: value.order,
          reasoning: value.reasoning,
          reflection: value.reflection,
        });
        cache(draftKey('ranking'), null);
        rerender();
        status('Ranking and justification submitted.');
      });
      return;
    }
    if (f.matches('[data-story-reflection]')) {
      event.preventDefault();
      action(async () => {
        await commit({
          action: 'reflection',
          version: getBoard().reflections?.[0]?.version || 0,
          answer: f.elements.answer.value,
        });
        cache(draftKey('reflection'), null);
        status('Individual exit response saved.');
      });
    }
    if (f.matches('[data-story-form]')) {
      event.preventDefault();
      action(async () => {
        const b = getBoard();
        if (f.dataset.storyForm === 'setup') {
          const standards = [...f.querySelectorAll('[data-standard-row]')].map(
            (row) =>
              Object.fromEntries(
                [
                  ['framework', 'standardFramework'],
                  ['scope', 'standardScope'],
                  ['code', 'standardCode'],
                  ['description', 'standardDescription'],
                ].map(([key, name]) => [
                  key,
                  row.querySelector('[name=' + name + ']').value,
                ]),
              ),
          );
          await commit({
            action: 'settings',
            title: b.title,
            prompt: b.prompt,
            published: b.published,
            open: b.open,
            archived: b.archived,
            replies: b.replies,
            reactions: b.reactions,
            background: b.background || 'plain',
            settingsVersion: Number(f.dataset.baseVersion),
            bookTitle: f.elements.bookTitle.value,
            pypTheme: f.elements.pypTheme?.value || '',
            ...(definition.layout === 'venn'
              ? {
                  sectionLabels: Object.fromEntries(
                    definition.sections.map((s) => [
                      s.id,
                      f.elements['heading-' + s.id].value,
                    ]),
                  ),
                }
              : {}),
            lessonId: f.elements.lessonId.value,
            exitQuestion: f.elements.exitQuestion.value,
            standards,
            ...(definition.layout === 'ranking'
              ? {
                  rankingText: f.elements.rankingText.value,
                  revealRankings: f.elements.revealRankings.checked,
                }
              : {}),
          });
        } else {
          const teams = [...f.querySelectorAll('[data-team-row]')].map(
            (row) => ({
              id: row.dataset.teamRow,
              name: row.querySelector('[name=teamName]').value,
              color: row.querySelector('[name=teamColor]').value,
              members: [
                ...row.querySelectorAll('input[type=checkbox]:checked'),
              ].map((c) => c.value),
            }),
          );
          await commit({
            action: 'teams',
            teamsVersion: Number(f.dataset.baseVersion),
            teamMode: f.elements.teamMode.value,
            teams,
          });
        }
        f.dataset.baseVersion =
          panel === 'setup'
            ? getBoard().settingsVersion
            : getBoard().teamsVersion;
        cache(draftKey(panel), null);
        status('Activity settings saved.');
      });
    }
    if (f.matches('[data-story-review]')) {
      event.preventDefault();
      action(async () => {
        const id = f.dataset.storyReview;
        await commit({
          action: event.submitter?.value || 'save-review',
          learnerId: id,
          reviewVersion: Number(f.dataset.reviewVersion),
          ...reviewDraft(f),
        });
        cache(draftKey('review:' + id), null);
        if (event.submitter?.value === 'publish-review')
          document.dispatchEvent(
            new CustomEvent('inkwire:board-assessment-published', {
              detail: { classId },
            }),
          );
        renderAssessment(id);
        status(
          event.submitter?.value === 'publish-review'
            ? 'Assessment published with its evidence.'
            : 'Assessment draft saved privately.',
        );
      });
    }
  }
  let rankDragged = '';
  const dragend = () => {
    dragged = '';
    rankDragged = '';
  };
  function dragstart(event) {
    const rankItem = event.target.closest(
      '[data-ranking-item][draggable=true]',
    );
    if (rankItem) {
      rankDragged = rankItem.dataset.rankingItem;
      event.dataTransfer.setData(
        'application/x-live-ranking-item',
        rankDragged,
      );
      return;
    }
    const card = event.target.closest('[data-post-card]');
    if (!card?.draggable) return;
    dragged = card.dataset.postCard;
    event.dataTransfer.setData('application/x-story-event', dragged);
    event.dataTransfer.effectAllowed = 'move';
  }
  function dragover(event) {
    if (rankDragged && event.target.closest('[data-ranking-form]')) {
      event.preventDefault();
      return;
    }
    if (dragged && event.target.closest('[data-stage-drop]')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    }
  }
  function drop(event) {
    if (rankDragged) {
      const f = event.target.closest('[data-ranking-form]');
      if (!f) {
        rankDragged = '';
        return;
      }
      event.preventDefault();
      cacheRankingForm(f);
      const d = cached(draftKey('ranking')),
        target = event.target.closest('[data-ranking-item]');
      d.order = d.order.filter((id) => id !== rankDragged);
      let index = target
        ? d.order.indexOf(target.dataset.rankingItem)
        : d.order.length;
      if (target) {
        const rect = target.getBoundingClientRect();
        if (event.clientY > rect.top + rect.height / 2) index++;
      }
      d.order.splice(Math.max(0, index), 0, rankDragged);
      cache(draftKey('ranking'), d);
      rankDragged = '';
      rerender();
      return;
    }
    if (!dragged) return;
    const column = event.target.closest('[data-stage-drop]');
    if (!column) return;
    event.preventDefault();
    const target = event.target.closest('[data-post-card]');
    if (target?.dataset.postCard !== dragged)
      move(dragged, column.dataset.stageDrop, target?.dataset.postCard || '');
    dragged = '';
  }
  const keydown = (event) => {
    if (
      ['Enter', ' '].includes(event.key) &&
      event.target.matches('[data-post-card],[data-snapshot-card]')
    ) {
      event.preventDefault();
      expand(
        event.target.dataset.postCard || event.target.dataset.snapshotCard,
      );
    }
  };
  for (const [type, handler] of Object.entries({
    click,
    change,
    input,
    submit,
    dragstart,
    dragover,
    drop,
    dragend,
    keydown,
  }))
    root.addEventListener(type, handler);
  return {
    showSnapshot,
    renderPosts,
    update,
    hasDraft: () =>
      [
        'setup',
        'teams',
        'ranking',
        'reflection',
        ...(getBoard().roster || []).map((s) => 'review:' + s.id),
      ].some((name) => !!cached(draftKey(name))),
    readDraft: () =>
      Object.fromEntries(
        ['stage', 'evidence', 'reference', 'reasoning', 'character'].map(
          (k) => [k, form.elements[k].value],
        ),
      ),
    fillDraft(value) {
      if (composerExtras) composerExtras.open = false;
      for (const k of [
        'stage',
        'evidence',
        'reference',
        'reasoning',
        'character',
      ])
        form.elements[k].value =
          value[k] ||
          (k === 'stage' ? (stage === 'all' ? plotStages[0].id : stage) : '');
    },
    get snapshotView() {
      return snapshot;
    },
    get snapshotLayout() {
      return snapshot?.layout || null;
    },
    get snapshotBackground() {
      return snapshot
        ? {
            background: snapshot.background || getBoard().background,
            backgroundImageId: snapshot.backgroundImageId || '',
          }
        : null;
    },
    get snapshotId() {
      return snapshot?.id || '';
    },
    get snapshotActive() {
      return !!snapshot;
    },
    destroy() {
      disposed = true;
      modal.close();
      modal.remove();
      for (const [type, handler] of Object.entries({
        click,
        change,
        input,
        submit,
        dragstart,
        dragover,
        drop,
        dragend,
        keydown,
      }))
        root.removeEventListener(type, handler);
      root.classList.remove('is-story-mountain');
      delete root.dataset.activityLayout;
    },
  };
}
