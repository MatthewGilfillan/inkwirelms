import {
  fixedBoardLayout,
  mountBoardSetupPreview,
} from './board-setup-preview.mjs';
import { layoutCards, cleanBoardLayout } from './board-layouts.mjs';
import { boardBackgrounds } from './board-reactions.mjs';
import { templateById } from '../dist/live-board-templates.mjs';
import { liveBoardTemplates } from '../dist/live-board-templates.mjs';
import { escape as e } from '../dist/workspace-shared.js';
const featuredTemplates = [
  'venn-diagram',
  'reading-wall',
  'cause-effect',
  'problem-solution-board',
  'story-mountain',
];
function templatePreview(t) {
  if (t.id === 'venn-diagram')
    return '<span class="template-mini template-art art-venn" aria-hidden="true"><svg viewBox="0 0 300 160"><circle cx="112" cy="83" r="65"/><circle cx="191" cy="83" r="65"/></svg><i>Category A</i><i>Both</i><i>Category B</i></span>';
  if (t.id === 'reading-wall')
    return '<span class="template-mini template-art art-reading" aria-hidden="true"><i>My question</i><i>My prediction</i><i>Reading between the lines</i></span>';
  if (['cause-effect', 'problem-solution-board'].includes(t.id)) {
    const labels =
      t.id === 'cause-effect' ? ['Cause', 'Effect'] : ['Problem', 'Solution'];
    return `<span class="template-mini template-art art-pair" aria-hidden="true"><i>${labels[0]}</i><img src="/assets/board-stationery/curved-arrow.png" alt=""><i>${labels[1]}</i></span>`;
  }
  if (t.id === 'story-mountain')
    return '<span class="template-mini template-art art-mountain" aria-hidden="true"><i>Exposition</i><i>Rising action</i><i>Climax</i><i>Falling action</i><i>Resolution</i></span>';
  return `<span class="template-mini mini-${e(t.layout)}" aria-hidden="true">${t.sections
    .slice(0, 4)
    .map((s) => `<i>${e(s.label)}</i>`)
    .join('')}</span>`;
}
export function chooseLiveBoardTemplate({
  allowExisting = false,
  location = '',
} = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'live-board-template-picker';
    dialog.setAttribute('aria-labelledby', 'live-template-title');
    dialog.innerHTML = `<header><div><p>LIVE BOARDS</p><h2 id="live-template-title">Choose an activity</h2><span>${liveBoardTemplates.length} ready-to-use templates · editable prompts · class collaboration</span></div><button type="button" data-template-cancel aria-label="Close template library">×</button></header>${location ? `<p class="template-insert-location">Insert into ${e(location)}</p>` : ''}${allowExisting ? '<button type="button" data-template="existing" class="template-existing-button">Insert existing board</button>' : ''}<div class="template-library-filters"><label>Find a template<input type="search" data-template-search placeholder="e.g. reflection, character, ranking"></label><label>Category<select data-template-category><option value="all">All categories</option>${[...new Set(liveBoardTemplates.map((t) => t.category))].map((c) => `<option>${e(c)}</option>`).join('')}</select></label></div><p data-template-count role="status"></p><div class="live-template-grid"></div>`;
    let choice = null,
      selectedTemplate = null,
      selectedLayout = 'wall';
    const search = dialog.querySelector('[data-template-search]'),
      category = dialog.querySelector('[data-template-category]');
    function render() {
      const query = search.value.trim().toLocaleLowerCase(),
        rows = liveBoardTemplates
          .filter(
            (t) =>
              (category.value === 'all' || category.value === t.category) &&
              (!query ||
                [
                  t.name,
                  t.description,
                  t.category,
                  ...t.sections.map((s) => s.label),
                ]
                  .join(' ')
                  .toLocaleLowerCase()
                  .includes(query)),
          )
          .sort((a, b) => {
            const priority = featuredTemplates;
            return (
              (priority.includes(a.id) ? priority.indexOf(a.id) : 100) -
              (priority.includes(b.id) ? priority.indexOf(b.id) : 100)
            );
          });
      dialog.querySelector('[data-template-count]').textContent =
        rows.length + ' templates';
      dialog.querySelector('.live-template-grid').innerHTML =
        rows
          .map(
            (t) =>
              `<button type="button" data-template="${e(t.id)}" class="live-template-card ${featuredTemplates.includes(t.id) ? 'is-featured' : ''}">${templatePreview(t)}<span class="template-card-category">${e(t.category)}${t.audience === 'teachers' ? ' · Staff only' : ''}${featuredTemplates.includes(t.id) ? ' · Featured' : ''}</span><strong>${e(t.name)}</strong><span>${e(t.description)}</span></button>`,
          )
          .join('') +
        (!query && category.value === 'all'
          ? '<button type="button" data-template="pinboard" class="live-template-card"><span class="template-mini mini-columns" aria-hidden="true"><i>Ideas</i><i>Images</i><i>Discussion</i></span><strong>Blank pinboard</strong><span>Start with an open space for ideas, images, replies, and reactions.</span></button>'
          : '');
    }
    function setup(template) {
      selectedTemplate = template;
      const t = templateById(template);
      selectedLayout =
        fixedBoardLayout(template) || cleanBoardLayout(undefined, template);
      dialog.querySelector('#live-template-title').textContent =
        t?.layout === 'venn'
          ? 'Set up your Venn diagram'
          : 'Set up your Live Board';
      dialog.querySelector('header span').textContent =
        t?.layout === 'venn'
          ? 'Name the categories and choose a background.'
          : 'Choose your board details.';
      dialog.querySelector('.template-library-filters').hidden = true;
      dialog.querySelector('[data-template-count]').hidden = true;
      dialog
        .querySelector('[data-template=existing]')
        ?.setAttribute('hidden', '');
      dialog.querySelector('.live-template-grid').hidden = true;
      const form = document.createElement('form');
      form.className = 'board-create-settings';
      form.innerHTML = `<button type="button" data-template-back>← Back to activities</button><label>Board title<input name="title" value="${e(t?.name || 'Untitled board')}" maxlength="120" required></label><label>Instructions<textarea name="prompt" rows="3" maxlength="4000">${e(t?.prompt || '')}</textarea></label>${t?.layout === 'venn' ? `<fieldset class="diagram-category-fields"><legend>Categories</legend>${t.sections.map((s) => `<label>${e(s.id === 's1' ? 'Category A' : s.id === 's3' ? 'Category B' : 'Overlap')}<input name="heading-${s.id}" maxlength="60" value="${e(s.label)}"></label>`).join('')}</fieldset>` : ''}${!fixedBoardLayout(template) ? `<fieldset><legend>Choose a layout</legend><div class="board-layout-grid">${layoutCards(template, selectedLayout)}</div></fieldset>` : ''}<label>Background<select name="background">${boardBackgrounds.map((b) => `<option value="${b.id}">${e(b.label)}</option>`).join('')}</select></label><div class="class-board-checks"><label><input name="replies" type="checkbox" checked> Allow replies</label><label><input name="reactions" type="checkbox" checked> Allow reactions</label></div><p class="template-insert-location">Creates a new page named after your board. Share with class when you are ready.</p><button type="submit" class="board-create-submit">Create board page</button>`;
      if (fixedBoardLayout(template)) {
        const extras = document.createElement('details');
        extras.className = 'board-setup-extras';
        extras.innerHTML =
          '<summary>Instructions &amp; posting options</summary>';
        extras.append(
          form.elements.prompt.closest('label'),
          form.querySelector('.class-board-checks'),
        );
        form.elements.background.closest('label').after(extras);
      }
      form.onsubmit = (event) => {
        event.preventDefault();
        choice = {
          template: selectedTemplate,
          title: form.elements.title.value.trim(),
          prompt: form.elements.prompt.value.trim(),
          layout: selectedLayout,
          background: form.elements.background.value,
          replies: form.elements.replies.checked,
          reactions: form.elements.reactions.checked,
          ...(t?.layout === 'venn'
            ? {
                sectionLabels: Object.fromEntries(
                  t.sections.map((s) => [
                    s.id,
                    form.elements['heading-' + s.id].value,
                  ]),
                ),
              }
            : {}),
        };
        dialog.close();
      };
      dialog.append(form);
      form.elements.background.value =
        t?.id === 'reading-wall'
          ? 'linen'
          : t?.layout === 'venn'
            ? 'marble'
            : t?.layout === 'pairs'
              ? 'linen'
              : 'plain';
      mountBoardSetupPreview(form, template);
      form.elements.title.focus();
      form.elements.title.select();
    }
    search.oninput = render;
    category.onchange = render;
    dialog.onclick = (event) => {
      const layout = event.target.closest('[data-board-layout]');
      if (layout) {
        selectedLayout = layout.dataset.boardLayout;
        dialog
          .querySelectorAll('[data-board-layout]')
          .forEach((b) => b.setAttribute('aria-pressed', String(b === layout)));
        return;
      }
      if (event.target.closest('[data-template-back]')) {
        dialog.querySelector('.board-create-settings').remove();
        dialog.querySelector('#live-template-title').textContent =
          'Choose an activity';
        dialog.querySelector('header span').textContent =
          liveBoardTemplates.length +
          ' ready-to-use templates · editable prompts · class collaboration';
        for (const selector of [
          '.template-library-filters',
          '[data-template-count]',
          '.live-template-grid',
          '[data-template=existing]',
        ]) {
          const el = dialog.querySelector(selector);
          if (el) el.hidden = false;
        }
        search.focus();
        return;
      }
      const button = event.target.closest(
        '[data-template],[data-template-cancel]',
      );
      if (!button) return;
      if (button.dataset.template && button.dataset.template !== 'existing') {
        setup(button.dataset.template);
        return;
      }
      choice = button.dataset.template || null;
      dialog.close();
    };
    dialog.addEventListener(
      'close',
      () => {
        dialog.remove();
        resolve(choice);
      },
      { once: true },
    );
    document.body.append(dialog);
    render();
    dialog.showModal();
    search.focus();
  });
}
