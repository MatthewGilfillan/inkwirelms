import { SmallWhiteboard } from './small-whiteboard-node.mjs';
import {
  LiveBoardReference,
  cleanLiveBoardReference,
} from './live-board-node.mjs';
import {
  canvasSelectionKey,
  mountCanvasSelection,
} from './canvas-selection.mjs';
import { shapeTools } from './annotation-shapes.mjs';
import { eraserSizes } from './ink-geometry.mjs';
import { mountNotebookInk } from './notebook-ink.mjs';
import { mountInkPresets } from './ink-tools.mjs';
import { NotebookFile, cleanNotebookFile } from './notebook-file-node.mjs';
import { mountNotebookRibbon } from './notebook-ribbon.mjs';
import { PdfPrintout, printoutNodes } from './printout-node.mjs';
import { InkStroke } from './ink-stroke.mjs';
import {
  addColorPalette,
  addSizePresets,
  addFontPicker,
} from './text-tools.mjs';
import {
  TextFrame,
  placeCanvasCaret,
  ensureCanvasCaret,
  wrapPositionedParagraph,
} from './text-frame.mjs';
import {
  TextFormat,
  fontChoices,
  fontName,
  textSize,
  textColor,
} from './text-format.mjs';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { createClient } from '@liveblocks/client';
import { getYjsProviderForRoom } from '@liveblocks/yjs';
import { notebookContent, textDocument } from './notebook-content.mjs';
import {
  publicApiKey,
  demoDocument,
  sharedStatus,
} from './liveblocks-config.mjs';

let activeEditor;
let cleanup = () => {};
let activeProvider;
let client;

function hasPendingChanges() {
  return activeProvider?.getStatus() === 'synchronizing';
}

function destroy() {
  if (activeEditor && !activeEditor.isDestroyed) activeEditor.destroy();
  activeEditor = undefined;
  cleanup();
  cleanup = () => {};
  activeProvider = undefined;
}

function mount({
  element,
  toolbar,
  document,
  text,
  label,
  onChange,
  onRecovery,
  shared,
  onStatus,
  onPeople,
  ydoc,
  loadPdf,
  loadAsset,
  onInsertPdf,
  onInsertLiveBoard,
  readOnly = false,
}) {
  destroy();
  let connection;
  const sharedDocument = shared && demoDocument(shared.key);
  if (shared && !sharedDocument)
    throw new Error('Only the fictional demo notebook can be shared.');
  if (sharedDocument) {
    client ||= createClient({ publicApiKey, preventUnsavedChanges: true });
    connection = client.enterRoom(sharedDocument.roomId, {
      initialPresence: { role: shared.role },
    });
    activeProvider = getYjsProviderForRoom(connection.room);
    cleanup = connection.leave;
  }
  const buttons = [],
    formatControls = [],
    toolWidgets = [];
  const currentEditor = () => activeEditor;
  const showCaret = (attrs = { x: 24, y: 24, width: 180, height: 30 }) => {
    if (activeEditor?.isEditable) placeCanvasCaret(activeEditor.view, attrs);
  };
  const placeCaret = (view, event) => {
    if (
      !view.editable ||
      (view.dom.dataset.tool && view.dom.dataset.tool !== 'text') ||
      event.button !== 0 ||
      event.target.closest('.folio-text-frame,button,input,select,textarea')
    )
      return false;
    const empty =
      view.state.doc.childCount === 1 &&
      view.state.doc.firstChild.type.name === 'paragraph' &&
      !view.state.doc.firstChild.content.size;
    const paragraph = event.target.closest('.ink-paragraph');
    const blank =
      paragraph &&
      !paragraph.classList.contains('folio-text-frame') &&
      !paragraph.querySelector('.ink-paragraph-content')?.textContent;
    if (event.target !== view.dom && !empty && !blank) return false;
    event.preventDefault();
    const r = view.dom.getBoundingClientRect(),
      width = Math.min(180, Math.max(140, r.width - 20));
    const style = getComputedStyle(
        view.dom.querySelector('.ink-paragraph-content') || view.dom,
      ),
      fontSize =
        parseFloat(activeEditor.getAttributes('textStyle').fontSize) ||
        parseFloat(style.fontSize) * 0.75,
      lineRatio =
        parseFloat(style.lineHeight) / parseFloat(style.fontSize) || 1.45,
      lineHeight = ((fontSize * 4) / 3) * lineRatio;
    showCaret({
      x: Math.max(0, Math.min(r.width - width, event.clientX - r.left)),
      y: Math.max(0, event.clientY - r.top - lineHeight / 2 - 4),
      width,
      height: Math.max(30, lineHeight + 6),
    });
    return true;
  };

  function updateToolbar(editor) {
    const attrs = editor.getAttributes('textStyle');
    for (const c of formatControls) {
      c.input.disabled = !editor.isEditable;
      if (window.document.activeElement !== c.input)
        c.input.value =
          c.key === 'fontSize'
            ? parseFloat(attrs.fontSize) || 16
            : attrs[c.key] || c.fallback;
      c.widget?.sync?.();
    }
    for (const { button, active, available } of buttons) {
      if (active) button.setAttribute('aria-pressed', String(active(editor)));
      button.disabled =
        !editor.isEditable || (available ? !available(editor) : false);
    }
  }
  const options = {
    element,
    extensions: [
      SmallWhiteboard,
      LiveBoardReference,
      NotebookFile.configure({ loadAsset }),
      PdfPrintout.configure({ loadPdf }),
      InkStroke,
      TextFrame.configure({
        canvas: !!ydoc,
        onEmpty: (attrs) => {
          if (activeEditor?.view.hasFocus()) showCaret(attrs);
        },
      }),
      TextFormat,
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: false,
        ...(shared || ydoc ? { undoRedo: false } : {}),
      }),
      ...(ydoc
        ? [Collaboration.configure({ document: ydoc, field: 'document' })]
        : shared
          ? [
              Collaboration.configure({
                document: activeProvider.getYDoc(),
                field: sharedDocument.field,
              }),
              CollaborationCaret.configure({
                provider: activeProvider,
                user: {
                  name:
                    shared.role === 'teacher'
                      ? 'Teacher · demo'
                      : 'Alex · student demo',
                  color: shared.role === 'teacher' ? '#8b76b3' : '#29958d',
                },
              }),
            ]
          : []),
    ],
    // Never seed a shared document from existing browser-local work.
    ...(shared
      ? { editable: false }
      : ydoc
        ? { editable: !readOnly }
        : { editable: !readOnly, content: notebookContent(document, text) }),
    enableContentCheck: true,
    editorProps: {
      handleDOMEvents: ydoc
        ? {
            mousedown: placeCaret,
            keydown: (view, event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                view.dom.blur();
                return true;
              }
              return false;
            },
          }
        : {},
      attributes: {
        class: 'inkwire-editor' + (ydoc ? ' folio-canvas' : ''),
        role: 'textbox',
        'aria-label': label,
        'aria-multiline': 'true',
        spellcheck: 'true',
      },
    },
    onContentError: ({ error }) => {
      throw error;
    },
    onUpdate: ({ editor }) =>
      onChange({ document: editor.getJSON(), text: editor.getText() }),
    onTransaction: ({ editor }) => updateToolbar(editor),
  };
  try {
    activeEditor = new Editor(options);
  } catch (error) {
    if (shared) {
      destroy();
      throw error;
    }
    element.replaceChildren();
    activeEditor = new Editor({
      ...options,
      content: textDocument(text),
      onContentError: undefined,
    });
    onRecovery?.();
  }
  const items = [
    { label: 'Bold', display: 'B', mark: 'bold', run: (c) => c.toggleBold() },
    {
      label: 'Italic',
      display: 'I',
      mark: 'italic',
      run: (c) => c.toggleItalic(),
    },
    {
      label: 'Underline',
      display: 'U',
      mark: 'underline',
      run: (c) => c.toggleUnderline(),
    },
    {
      label: 'Strikethrough',
      display: 'S̶',
      mark: 'strike',
      run: (c) => c.toggleStrike(),
    },
    {
      label: 'Heading',
      display: 'Heading',
      active: (e) => e.isActive('heading', { level: 2 }),
      run: (c) => c.toggleHeading({ level: 2 }),
    },
    {
      label: 'Bullet list',
      display: '• List',
      mark: 'bulletList',
      run: (c) => c.toggleBulletList(),
    },
    {
      label: 'Numbered list',
      display: '1. List',
      mark: 'orderedList',
      run: (c) => c.toggleOrderedList(),
    },
    {
      label: 'Quotation',
      display: '“ Quote',
      mark: 'blockquote',
      run: (c) => c.toggleBlockquote(),
    },
    {
      label: 'Undo',
      display: '↶',
      available: (e) => e.can().undo(),
      run: (c) => c.undo(),
    },
    {
      label: 'Redo',
      display: '↷',
      available: (e) => e.can().redo(),
      run: (c) => c.redo(),
    },
  ];
  toolbar.replaceChildren();
  const formatBody = window.document.createElement('div');
  formatBody.className = 'note-format-content';
  formatBody.setAttribute('role', 'group');
  formatBody.setAttribute('aria-label', 'Text formatting');
  toolbar.append(formatBody);
  const more = window.document.createElement('details');
  more.className = 'note-more-format';
  const moreLabel = window.document.createElement('summary');
  moreLabel.textContent = '⋯';
  moreLabel.title = 'More text formatting';
  moreLabel.setAttribute('aria-label', 'More text formatting');
  const advanced = window.document.createElement('div');
  advanced.className = 'note-more-content';
  more.append(moreLabel, advanced);
  const fonts = window.document.createElement('datalist');
  fonts.id = 'folio-font-families';
  for (const name of fontChoices) {
    const option = window.document.createElement('option');
    option.value = name;
    fonts.append(option);
  }
  formatBody.append(fonts);
  for (const spec of [
    {
      key: 'fontFamily',
      label: 'Font family',
      type: 'text',
      fallback: 'Calibri',
      clean: fontName,
    },
    {
      key: 'fontSize',
      label: 'Font size',
      type: 'number',
      fallback: '16',
      clean: textSize,
    },
    {
      key: 'color',
      label: 'Text color',
      type: 'color',
      fallback: '#243556',
      clean: textColor,
    },
    {
      key: 'backgroundColor',
      label: 'Text highlight color',
      type: 'color',
      fallback: '#fff176',
      clean: textColor,
    },
  ]) {
    const label = window.document.createElement('label');
    label.className = 'format-control';
    label.dataset.style = spec.key;
    label.textContent = {
      fontFamily: 'Font',
      fontSize: 'Size',
      color: 'Color',
      backgroundColor: 'Highlight',
    }[spec.key];
    const input = window.document.createElement('input');
    input.type = spec.type;
    input.setAttribute('aria-label', spec.label);
    input.value = spec.fallback;
    if (spec.key === 'fontFamily') {
      input.setAttribute('list', fonts.id);
      input.placeholder = 'Font name';
    }
    if (spec.type === 'number') {
      input.min = '8';
      input.max = '96';
      input.step = '0.5';
    }
    input.addEventListener('change', () => {
      try {
        const value = spec.clean(input.value);
        input.setCustomValidity('');
        currentEditor()
          .chain()
          .focus()
          .setMark('textStyle', { [spec.key]: value })
          .run();
      } catch (error) {
        input.setCustomValidity(error.message);
        input.reportValidity();
      }
    });
    label.append(input);
    formatBody.append(label);
    let widget;
    if (spec.type === 'color') {
      widget = addColorPalette(input, {
        label: spec.label,
        highlight: spec.key === 'backgroundColor',
      });
      input.addEventListener('clear-text-color', () =>
        currentEditor()
          .chain()
          .focus()
          .setMark('textStyle', { [spec.key]: null })
          .run(),
      );
    } else if (spec.key === 'fontSize') widget = addSizePresets(input);
    else if (spec.key === 'fontFamily')
      widget = addFontPicker(input, fonts, fontChoices);
    if (widget) toolWidgets.push(widget);
    formatControls.push({ ...spec, input, widget });
  }
  const clear = window.document.createElement('button');
  clear.type = 'button';
  clear.textContent = 'A×';
  clear.title = 'Clear highlight';
  clear.setAttribute('aria-label', 'Clear highlight');
  clear.addEventListener('mousedown', (e) => e.preventDefault());
  clear.onclick = () =>
    currentEditor()
      .chain()
      .focus()
      .setMark('textStyle', { backgroundColor: null })
      .run();
  advanced.append(clear);
  buttons.push({ button: clear });

  const emphasis = window.document.createElement('div');
  emphasis.className = 'note-emphasis-group';
  emphasis.setAttribute('role', 'group');
  emphasis.setAttribute('aria-label', 'Text emphasis');
  const history = window.document.createElement('div');
  history.className = 'note-history-group';
  history.setAttribute('role', 'group');
  history.setAttribute('aria-label', 'Undo and redo');
  toolbar.append(emphasis);
  for (const item of items) {
    const button = window.document.createElement('button');
    button.type = 'button';
    button.textContent = item.display;
    button.title = item.label;
    button.setAttribute('aria-label', item.label);
    button.dataset.format = item.mark || item.label.toLowerCase();
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      if (
        ['Heading', 'Bullet list', 'Numbered list', 'Quotation'].includes(
          item.label,
        )
      )
        wrapPositionedParagraph(activeEditor);
      item.run(currentEditor().chain().focus()).run();
    });
    buttons.push({
      button,
      active: item.active || (item.mark ? (e) => e.isActive(item.mark) : null),
      available: item.available,
    });
    (['Bold', 'Italic', 'Underline'].includes(item.label)
      ? emphasis
      : ['Undo', 'Redo'].includes(item.label)
        ? history
        : advanced
    ).append(button);
  }
  history.append(more);
  let ribbonDrawing = null;
  if (ydoc && !readOnly) {
    const editor = activeEditor,
      root = editor.view.dom;
    let tool = 'text',
      color = '#18395d',
      eraserSize = 24;
    const drawing = window.document.createElement('div');
    drawing.className = 'note-drawing-group';
    drawing.setAttribute('role', 'group');
    drawing.setAttribute('aria-label', 'Writing and drawing tools');
    toolbar.append(drawing);
    const options = window.document.createElement('div');
    options.className = 'note-ink-options';
    const inkLabel = window.document.createElement('label');
    inkLabel.textContent = 'Colour';
    const ink = window.document.createElement('input');
    ink.type = 'color';
    ink.value = color;
    ink.setAttribute('aria-label', 'Ink colour');
    inkLabel.append(ink);
    options.append(inkLabel);
    const presetHost = window.document.createElement('div');
    presetHost.className = 'ink-presets';
    options.prepend(presetHost);
    const memories = {
      pen: { color: '#243556', size: 1.89 },
      highlight: { color: '#ffe45c', size: 15.12 },
    };
    const palette = addColorPalette(ink, { label: 'Ink colour', ink: true });
    toolWidgets.push(palette);
    const presets = mountInkPresets(presetHost, {
      onColor(value) {
        ink.value = color = value;
        (memories[tool] || memories.pen).color = value;
        palette.sync?.();
        presets.render(
          tool === 'highlight' ? 'highlight' : 'pen',
          memories[tool] || memories.pen,
        );
      },
      onWidth(value) {
        (memories[tool] || memories.pen).size = value;
        presets.render(
          tool === 'highlight' ? 'highlight' : 'pen',
          memories[tool] || memories.pen,
        );
      },
    });
    presetHost.insertBefore(inkLabel, presets.widths);
    inkLabel.firstChild.textContent = '';
    ink.onchange = () => {
      (memories[tool] || memories.pen).color = ink.value;
      color = ink.value;
      presets.render(
        tool === 'highlight' ? 'highlight' : 'pen',
        memories[tool] || memories.pen,
      );
    };
    const eraseOptions = window.document.createElement('div');
    eraseOptions.className = 'note-eraser-options';
    eraseOptions.textContent = 'Drag over ink to erase strokes.';
    const sizes = window.document.createElement('div');
    sizes.className = 'eraser-sizes';
    sizes.setAttribute('role', 'group');
    sizes.setAttribute('aria-label', 'Eraser sizes');
    for (const { name, size } of eraserSizes) {
      const button = window.document.createElement('button');
      button.type = 'button';
      button.className = 'eraser-size';
      button.setAttribute('aria-label', name + ' eraser');
      button.setAttribute('aria-pressed', String(size === eraserSize));
      const square = window.document.createElement('span');
      square.className = 'eraser-size-square';
      square.style.width = square.style.height = size * 0.6 + 'px';
      square.setAttribute('aria-hidden', 'true');
      button.append(square, window.document.createTextNode(name));
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => {
        eraserSize = size;
        for (const b of sizes.children)
          b.setAttribute('aria-pressed', String(b === button));
      };
      sizes.append(button);
    }
    eraseOptions.append(sizes);
    const eraseAll = window.document.createElement('button');
    eraseAll.type = 'button';
    eraseAll.textContent = 'Erase all ink';
    eraseAll.onclick = () => {
      const positions = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'inkStroke')
          positions.push([pos, node.nodeSize]);
      });
      let tr = editor.state.tr;
      for (const [pos, size] of positions.reverse())
        tr = tr.delete(pos, pos + size);
      if (positions.length) editor.view.dispatch(tr);
    };
    eraseOptions.append(eraseAll);
    const penPanel = window.document.createElement('div'),
      highlightPanel = window.document.createElement('div'),
      shapePanel = window.document.createElement('div');
    const shapePicker = window.document.createElement('select');
    shapePicker.setAttribute('aria-label', 'Drawing shape');
    for (const [value, label] of [
      ['rectangle', 'Rectangle / square'],
      ['ellipse', 'Ellipse / circle'],
      ['line', 'Line'],
      ['arrow', 'Arrow'],
    ]) {
      const option = window.document.createElement('option');
      option.value = value;
      option.textContent = label;
      shapePicker.append(option);
    }
    const shapeHint = window.document.createElement('span');
    shapeHint.textContent = 'Drag to draw. Hold Shift for a square or circle.';
    shapePanel.append(shapePicker, shapeHint);
    shapePicker.onchange = () => ribbonDrawing.select('shapes');
    ribbonDrawing = {
      penPanel,
      highlightPanel,
      shapePanel,
      eraseOptions,
      select(value) {
        tool =
          value === 'shapes'
            ? shapePicker.value
            : ['pen', 'highlight', 'eraser'].includes(value)
              ? value
              : 'text';
        root.dataset.tool = tool;
        editor.storage.inkStroke.tool = tool;
        inkInteraction.hideCursor();
        if ((canvasSelectionKey.getState(editor.state) || []).length)
          editor.view.dispatch(editor.state.tr.setMeta(canvasSelectionKey, []));
        if (memories[tool] || shapeTools.includes(tool)) {
          presets.render(
            tool === 'highlight' ? 'highlight' : 'pen',
            memories[tool] || memories.pen,
          );
          ink.value = color = (memories[tool] || memories.pen).color;
          (shapeTools.includes(tool)
            ? shapePanel
            : tool === 'pen'
              ? penPanel
              : highlightPanel
          ).append(options);
          palette.sync?.();
        }
        if (tool !== 'text') root.blur();
      },
    };
    const selectionCleanup = mountCanvasSelection(editor, {
      onBlankClick: (event) => placeCaret(editor.view, event),
    });
    const inkInteraction = mountNotebookInk(editor, element, {
      getTool: () => tool,
      getInk: () => memories[tool] || memories.pen,
      getEraserSize: () => eraserSize,
    });
    const previous = cleanup;
    cleanup = () => {
      selectionCleanup();
      inkInteraction.destroy();
      previous();
    };
  }
  toolbar.append(history);
  const typography = window.document.createElement('div');
  typography.className = 'note-type-group';
  typography.setAttribute('role', 'group');
  typography.setAttribute('aria-label', 'Font and character formatting');
  const fontRow = window.document.createElement('div');
  fontRow.className = 'note-font-row';
  const characterRow = window.document.createElement('div');
  characterRow.className = 'note-character-row';
  typography.append(fontRow, characterRow);
  for (const label of formatBody.querySelectorAll('.format-control'))
    (['fontFamily', 'fontSize'].includes(label.dataset.style)
      ? fontRow
      : characterRow
    ).append(label);
  characterRow.prepend(emphasis);
  characterRow.append(clear);
  const strike = advanced.querySelector('[data-format="strike"]');
  if (strike) emphasis.append(strike);
  fontRow.append(fonts);
  formatBody.remove();
  toolbar.prepend(typography);
  advanced.className = 'note-paragraph-group';
  advanced.setAttribute('role', 'group');
  advanced.setAttribute('aria-label', 'Paragraph formatting');
  toolbar.insertBefore(
    advanced,
    toolbar.querySelector('.note-drawing-group') || history,
  );
  more.remove();
  if (ribbonDrawing) {
    const insertPanel = window.document.createElement('div');
    insertPanel.className = 'note-insert-options';
    const add = (label, run) => {
      const button = window.document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = run;
      insertPanel.append(button);
    };
    add('Text box', () => showCaret());
    if (onInsertPdf) add('File or printout', onInsertPdf);
    if (onInsertLiveBoard) add('Live Board', onInsertLiveBoard);
    add('Divider', () =>
      currentEditor().chain().focus().setHorizontalRule().run(),
    );
    add('Date', () =>
      currentEditor()
        .chain()
        .focus()
        .insertContent(
          new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(
            new Date(),
          ),
        )
        .run(),
    );
    mountNotebookRibbon({
      toolbar,
      history,
      panels: [
        { id: 'text', label: 'Text', content: [typography, advanced] },
        { id: 'pen', label: 'Pen', content: [ribbonDrawing.penPanel] },
        {
          id: 'highlight',
          label: 'Highlighter',
          content: [ribbonDrawing.highlightPanel],
        },
        { id: 'shapes', label: 'Shapes', content: [ribbonDrawing.shapePanel] },
        {
          id: 'eraser',
          label: 'Eraser',
          content: [ribbonDrawing.eraseOptions],
        },
        { id: 'insert', label: 'Insert', content: [insertPanel] },
      ],
      onSelect: ribbonDrawing.select,
    });
  }
  updateToolbar(activeEditor);
  if (ydoc && !readOnly) ensureCanvasCaret(activeEditor.view);
  activeEditor.focusPage = () => showCaret();
  if (shared) {
    const editor = activeEditor,
      provider = activeProvider,
      { room, leave } = connection;
    let failed = false;
    const refresh = () => {
      const status = room.getStatus(),
        sync = provider.getStatus();
      editor.setEditable(
        !failed && status === 'connected' && sync !== 'loading',
        false,
      );
      updateToolbar(editor);
      onStatus?.(sharedStatus(status, sync, failed));
    };
    const people = () =>
      onPeople?.(
        room.getStatus() === 'connected' ? 1 + room.getOthers().length : 0,
      );
    const unsubs = [
      room.subscribe('status', () => {
        if (room.getStatus() === 'connected') failed = false;
        refresh();
        people();
      }),
      room.subscribe('others', people),
      room.subscribe('error', () => {
        failed = true;
        refresh();
      }),
    ];
    provider.on('status', refresh);
    cleanup = () => {
      provider.off('status', refresh);
      unsubs.forEach((fn) => fn());
      leave();
    };
    refresh();
    people();
  }
  const previousCleanup = cleanup;
  cleanup = () => {
    toolWidgets.forEach((w) => w.destroy());
    previousCleanup();
  };
}

function insertPrintout(assetId, pages, point) {
  const editor = activeEditor;
  if (!editor?.isEditable) return false;
  let bottom = 24;
  editor.state.doc.descendants((node) => {
    const a = ['pdfPrintout', 'notebookFile', 'liveBoard'].includes(
      node.type.name,
    )
      ? node.attrs
      : node.attrs?.inkFrame;
    if (a) bottom = Math.max(bottom, a.y + (a.height || 40) + 24);
  });
  const nodes = printoutNodes(assetId, pages, point || { x: 24, y: bottom });
  const pos = editor.state.doc.content.size;
  editor.view.dispatch(
    editor.state.tr.insert(
      pos,
      nodes.map((n) => editor.schema.nodeFromJSON(n)),
    ),
  );
  ensureCanvasCaret(editor.view);
  return true;
}
function insertFile(attrs) {
  const e = activeEditor;
  if (!e?.isEditable) return false;
  let bottom = 24;
  e.state.doc.descendants((n) => {
    const a = ['pdfPrintout', 'notebookFile', 'liveBoard'].includes(n.type.name)
      ? n.attrs
      : n.attrs?.inkFrame;
    if (a) bottom = Math.max(bottom, a.y + (a.height || 40) + 24);
  });
  const value = cleanNotebookFile({
    x: 24,
    y: bottom,
    width: 320,
    height: 100,
    ...attrs,
  });
  e.view.dispatch(
    e.state.tr.insert(
      e.state.doc.content.size,
      e.schema.nodes.notebookFile.create(value),
    ),
  );
  ensureCanvasCaret(e.view);
  return true;
}
function insertLiveBoard(attrs) {
  const e = activeEditor;
  if (!e?.isEditable) return false;
  let bottom = 24;
  e.state.doc.descendants((n) => {
    const a = ['pdfPrintout', 'notebookFile', 'liveBoard'].includes(n.type.name)
      ? n.attrs
      : n.attrs?.inkFrame;
    if (a) bottom = Math.max(bottom, a.y + (a.height || 40) + 24);
  });
  const value = cleanLiveBoardReference({
    x: 24,
    y: bottom,
    width: 880,
    height: 680,
    snapshotId: '',
    ...attrs,
  });
  e.view.dispatch(
    e.state.tr.insert(
      e.state.doc.content.size,
      e.schema.nodes.liveBoard.create(value),
    ),
  );
  ensureCanvasCaret(e.view);
  return true;
}
window.InkWireEditor = {
  mount,
  insertFile,
  insertPrintout,
  insertLiveBoard,
  destroy,
  hasPendingChanges,
  focusPage: () => activeEditor?.focusPage?.(),
  getText: () => activeEditor?.getText() || '',
  setEditable: (value) => activeEditor?.setEditable(value),
};
