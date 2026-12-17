import { escape as e } from '../dist/workspace-shared.js';

export function vennCanvas(sections, posts, card, editable) {
  return `<div class="venn-canvas" aria-label="Two overlapping circles: differences on the outside, shared ideas in the overlap"><div class="venn-category-headings">${sections.map((s, i) => `<header class="venn-category venn-category-${i}"><h3>${e(s.label)}</h3><p>${e(s.hint)}</p>${editable ? `<button type="button" data-add-stage="${e(s.id)}" aria-label="Add response to ${e(s.label)}"><span aria-hidden="true">＋</span> Add response</button>` : ''}</header>`).join('')}</div><div class="venn-diagram-surface"><svg class="venn-circles" viewBox="0 0 1200 900" aria-hidden="true"><circle cx="430" cy="450" r="400"/><circle cx="770" cy="450" r="400"/></svg>${sections
    .map(
      (s, i) =>
        `<section class="venn-region venn-region-${i}" data-stage-drop="${e(s.id)}" aria-label="${e(s.label)}"><div class="venn-notes" tabindex="0" aria-label="${e(s.label)} responses">${
          posts
            .filter((p) => p.stage === s.id)
            .sort(
              (a, b) =>
                (a.position ?? a.createdAt) - (b.position ?? b.createdAt),
            )
            .map(card)
            .join('') || '<p class="organizer-empty">Drop an idea here</p>'
        }</div></section>`,
    )
    .join(
      '',
    )}</div><p class="venn-scroll-hint">Shared ideas belong in the overlap. Drag responses between regions, or choose Move to in the three-dot menu. Scroll within a region to read more.</p></div>`;
}

export function pairedCanvas(definition, posts, card, editable, title) {
  const problem = ['problem-solution', 'problem-solution-board'].includes(
      definition.id,
    ),
    left = problem ? 'Problem' : 'Cause',
    right = problem ? 'Solution' : 'Effect';
  return `<div class="paired-canvas"><header class="paired-pinned"><h3>${e(title)}</h3><div><strong>${left}</strong><span aria-hidden="true">→</span><strong>${right}</strong></div></header><div class="paired-responses">${posts.map((p) => `<section class="paired-response"><div class="paired-main">${card(p)}</div><span class="paired-arrow" aria-hidden="true">⟶</span><div class="paired-result"><small>${right}</small><p>${e(p.character || 'Add the ' + right.toLowerCase() + ' when editing this response.')}</p>${p.reasoning ? `<small>${problem ? 'Why this could work' : 'How they connect'}</small><p>${e(p.reasoning)}</p>` : ''}</div></section>`).join('') || `<div class="paired-empty"><p>Add a ${left.toLowerCase()} and its ${right.toLowerCase()} together.</p></div>`}</div>${editable ? '<button class="class-board-primary paired-add" type="button" data-add-pair>+ Add ' + (problem ? 'problem & solution' : 'cause & effect') + '</button>' : ''}</div>`;
}

export function mountainWall(sections, posts, card, editable) {
  return `<div class="mountain-wall-scroll"><div class="mountain-wall" aria-label="Story Mountain: five plot-stage columns"><div class="mountain-wall-scene" aria-hidden="true"><img src="/assets/board-backgrounds/story-mountain-centered.png" alt=""><span class="mountain-summit" data-mountain-summit></span></div>${sections
    .map((s) => {
      const events = posts
        .filter((p) => p.stage === s.id)
        .sort(
          (a, b) => (a.position ?? a.createdAt) - (b.position ?? b.createdAt),
        );
      return `<section class="mountain-wall-stage" data-stage-drop="${e(s.id)}" aria-label="${e(s.label)}"><header><h3>${e(s.label)}</h3><p>${e(s.hint)}</p>${editable ? `<button type="button" data-add-stage="${e(s.id)}" aria-label="Add response to ${e(s.label)}">＋ Add response</button>` : ''}<small>${events.length} ${events.length === 1 ? 'response' : 'responses'}</small></header><div class="mountain-wall-notes" tabindex="0" aria-label="${e(s.label)} responses">${events.map(card).join('') || '<p class="organizer-empty">Drop a plot event here</p>'}</div></section>`;
    })
    .join('')}</div></div>`;
}
