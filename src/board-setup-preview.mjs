import { templateById } from '../dist/live-board-templates.mjs';
import { escape as e } from '../dist/workspace-shared.js';
import { boardBackgrounds } from './board-reactions.mjs';

export function fixedBoardLayout(template) {
  const definition = templateById(template);
  return template === 'reading-wall'
    ? 'wall'
    : ['venn', 'pairs', 'mountain'].includes(definition?.layout)
      ? 'activity'
      : null;
}

export function mountBoardSetupPreview(
  form,
  template,
  { imageUrl = () => '' } = {},
) {
  const definition = templateById(template),
    preview = document.createElement('figure');
  preview.className = 'board-setup-preview';
  preview.setAttribute('aria-label', 'Board preview');
  preview.innerHTML =
    '<figcaption>Board preview <span>Example responses</span></figcaption><div class="board-preview-canvas"><header><h3></h3><span>＋ Add post</span></header><div class="board-preview-content"></div></div>';
  form.elements.background.closest('label').after(preview);
  const paper = (kind, title, text) =>
    `<article class="board-preview-note preview-note-${kind}"><strong>${e(title)}</strong><p>${e(text)}</p></article>`;
  function update() {
    const background =
      boardBackgrounds.find((b) => b.id === form.elements.background.value)
        ?.id || 'plain';
    const canvas = preview.querySelector('.board-preview-canvas'),
      custom = form.elements.backgroundImageId?.value;
    canvas.style.backgroundImage = custom
      ? `url("${imageUrl(custom)}")`
      : background === 'plain'
        ? 'none'
        : `url("/assets/board-backgrounds/${background}.png")`;
    canvas.dataset.previewBackground = background;
    canvas.querySelector('h3').textContent =
      form.elements.title.value.trim() || definition?.name || 'Untitled board';
    const content = preview.querySelector('.board-preview-content');
    content.className =
      'board-preview-content preview-format-' +
      (template === 'reading-wall' ? 'reading' : definition?.layout || 'wall');
    if (template === 'reading-wall') {
      content.innerHTML =
        paper(
          'torn',
          'My question',
          'Why does the character change their mind?',
        ) +
        paper(
          'clipped',
          'My prediction',
          'I think the friends will work together.',
        ) +
        paper(
          'mint',
          'Connection to our lives',
          'This reminds me of helping someone new.',
        );
    } else if (definition?.layout === 'venn') {
      const labels = definition.sections.map(
        (s) =>
          form.elements['heading-' + s.id]?.value ||
          form.elements['diagram-' + s.id]?.value ||
          s.label,
      );
      content.innerHTML =
        '<svg viewBox="0 0 600 210" preserveAspectRatio="none" aria-hidden="true"><ellipse cx="230" cy="115" rx="210" ry="90"/><ellipse cx="370" cy="115" rx="210" ry="90"/></svg>' +
        labels
          .map(
            (label, i) =>
              `<section><h4>${e(label)}</h4>${paper(['mint', 'torn', 'clipped'][i], i === 1 ? 'What they share' : 'What is different', i === 1 ? 'An idea they have in common.' : 'A detail that makes this unique.')}</section>`,
          )
          .join('');
    } else if (definition?.layout === 'pairs') {
      const labels =
        template === 'problem-solution-board'
          ? ['Problem', 'Solution']
          : ['Cause', 'Effect'];
      content.innerHTML =
        paper('clipped', labels[0], 'An event or situation from the text.') +
        '<img src="/assets/board-stationery/curved-arrow.png" alt="Leads to">' +
        paper('torn', labels[1], 'What happens as a result.');
    } else {
      content.innerHTML = (
        definition?.sections || [
          { label: 'Ideas' },
          { label: 'Connections' },
          { label: 'Questions' },
        ]
      )
        .slice(0, 5)
        .map(
          (s) =>
            `<section><h4>${e(s.label)}</h4>${paper('torn', 'A response', 'Share an idea from the lesson.')}</section>`,
        )
        .join('');
    }
  }
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
  return { update };
}
