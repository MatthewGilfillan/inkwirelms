const icons = {
  shapes:
    '<rect x="3" y="4" width="11" height="11" rx="1"/><circle cx="15" cy="15" r="6"/>',
  text: '<path d="M4 5h16M12 5v15M8 20h8"/>',
  pen: '<path d="m4 20 4-1L20 7l-3-3L5 16zM14 7l3 3"/>',
  highlight: '<path d="m5 14 8-10 7 6-8 9zM5 14l7 5M4 20h7"/>',
  eraser: '<path d="m3 14 10-11 8 7-10 11H9zM7 10l9 8M11 21h10"/>',
  insert:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m4 17 5-5 4 4 3-3 5 5M16 8h.01"/>',
};
export function mountNotebookRibbon({
  toolbar,
  panels,
  history,
  onSelect = () => {},
}) {
  const doc = toolbar.ownerDocument,
    top = doc.createElement('div'),
    tabs = doc.createElement('div'),
    strip = doc.createElement('div');
  toolbar.classList.add('notebook-ribbon');
  top.className = 'notebook-ribbon-top';
  tabs.className = 'notebook-ribbon-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Notebook tools');
  strip.className = 'notebook-ribbon-options';
  const records = panels.map(({ id, label, content }) => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.id = 'notebook-tool-' + id;
    button.setAttribute('aria-controls', 'notebook-options-' + id);
    button.dataset.notebookTool = id;
    button.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      icons[id] +
      '</svg><span>' +
      label +
      '</span>';
    button.onmousedown = (e) => e.preventDefault();
    tabs.append(button);
    const panel = doc.createElement('div');
    panel.className = 'notebook-ribbon-panel';
    panel.id = 'notebook-options-' + id;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    for (const node of content) panel.append(node);
    strip.append(panel);
    return { id, button, panel };
  });
  function select(id) {
    for (const record of records) {
      const selected = record.id === id;
      record.button.setAttribute('aria-selected', String(selected));
      record.button.tabIndex = selected ? 0 : -1;
      record.panel.hidden = !selected;
    }
    toolbar.dataset.ribbonTab = id;
    onSelect(id);
  }
  for (const record of records) record.button.onclick = () => select(record.id);
  tabs.onkeydown = (event) => {
    const i = records.findIndex((record) => record.button === event.target);
    if (
      i < 0 ||
      !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
    )
      return;
    event.preventDefault();
    const index =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? records.length - 1
          : (i + (event.key === 'ArrowRight' ? 1 : -1) + records.length) %
            records.length;
    select(records[index].id);
    records[index].button.focus();
  };
  const fold = doc.createElement('button');
  fold.type = 'button';
  fold.className = 'notebook-ribbon-fold';
  fold.setAttribute('aria-expanded', 'true');
  function collapse(value) {
    strip.hidden = value;
    fold.setAttribute('aria-expanded', String(!value));
    fold.setAttribute(
      'aria-label',
      value ? 'Show formatting options' : 'Hide formatting options',
    );
    fold.title = value ? 'Show formatting options' : 'Hide formatting options';
    fold.innerHTML =
      '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="' +
      (value ? 'm5 7 5 5 5-5' : 'm5 12 5-5 5 5') +
      '"/></svg>';
  }
  fold.onmousedown = (e) => e.preventDefault();
  fold.onclick = () => collapse(!strip.hidden);
  tabs.addEventListener('click', () => collapse(false));
  tabs.addEventListener('keydown', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
      collapse(false);
  });
  top.append(tabs);
  if (history) top.append(history);
  top.append(fold);
  toolbar.replaceChildren(top, strip);
  select('text');
  collapse(false);
  return { select };
}
