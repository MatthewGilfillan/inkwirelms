import { shapePoints, shapeTools, setInkPath } from './annotation-shapes.mjs';
import {
  cleanBoardMarks,
  BOARD_WIDTH as W,
  BOARD_HEIGHT as H,
} from './classroom-model.mjs';
const ns = 'http://www.w3.org/2000/svg';
export class AnnotationCanvas {
  constructor(
    host,
    { marks = [], readOnly = false, onChange = () => {}, background = '' } = {},
  ) {
    this.host = host;
    this.readOnly = readOnly;
    this.onChange = onChange;
    this.marks = cleanBoardMarks(marks);
    this.tool = 'pen';
    this.color = '#17314e';
    this.size = 3;
    this.undoStack = [];
    this.redoStack = [];
    this.background = background;
    host.classList.add('annotation-canvas');
    host.style.aspectRatio = W + '/' + H;
    this.image = document.createElement('img');
    this.image.alt = '';
    this.image.draggable = false;
    this.image.hidden = !background;
    if (background) this.image.src = background;
    this.svg = document.createElementNS(ns, 'svg');
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.svg.setAttribute('aria-label', 'Writing and drawing canvas');
    this.svg.setAttribute('tabindex', '0');
    host.replaceChildren(this.image, this.svg);
    this.abort = new AbortController();
    const listen = (type, fn) =>
      this.svg.addEventListener(type, fn, { signal: this.abort.signal });
    listen('pointerdown', (e) => this.down(e));
    listen('pointermove', (e) => this.move(e));
    listen('pointerup', (e) => this.up(e));
    listen('pointercancel', (e) => this.up(e, true));
    listen('keydown', (e) => {
      if (this.readOnly) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? this.redo() : this.undo();
      } else if (['Delete', 'Backspace'].includes(e.key) && this.selected) {
        e.preventDefault();
        this.commit(this.marks.filter((m) => m.id !== this.selected));
      }
    });
    this.render();
  }
  setReadOnly(value) {
    if (value && !this.readOnly) this.finishText?.(true);
    if (this.gesture) {
      this.gesture = null;
      this.render();
    }
    this.readOnly = value;
    this.host.dataset.readonly = String(value);
  }
  setBackground(value) {
    this.background = value || '';
    this.image.hidden = !value;
    if (value) this.image.src = value;
    else this.image.removeAttribute('src');
  }
  setMarks(value) {
    this.marks = cleanBoardMarks(value);
    this.undoStack = [];
    this.redoStack = [];
    this.render();
  }
  setTool(value) {
    this.finishText?.(true);
    this.tool = value;
    this.host.dataset.tool = value;
    this.selected = null;
    this.render();
  }
  point(e) {
    const r = this.svg.getBoundingClientRect();
    return [
      Math.max(0, Math.min(W, ((e.clientX - r.left) * W) / r.width)),
      Math.max(0, Math.min(H, ((e.clientY - r.top) * H) / r.height)),
    ];
  }
  render() {
    this.svg.replaceChildren();
    for (const m of [
      ...this.marks,
      ...(this.gesture?.mark ? [this.gesture.mark] : []),
    ]) {
      let node;
      if (m.kind === 'text') {
        node = document.createElementNS(ns, 'text');
        node.setAttribute('x', m.x);
        node.setAttribute('y', m.y);
        node.setAttribute('font-size', m.size);
        node.setAttribute('fill', m.color);
        node.setAttribute('font-family', 'Sofia Sans Condensed, sans-serif');
        for (const [i, line] of m.text.split('\n').entries()) {
          const span = document.createElementNS(ns, 'tspan');
          span.setAttribute('x', m.x);
          span.setAttribute('dy', i ? '1.2em' : '0');
          span.textContent = line;
          node.append(span);
        }
      } else {
        node = document.createElementNS(ns, 'polyline');
        setInkPath(node, m);
      }
      node.dataset.mark = m.id;
      if (m.id === this.selected) node.classList.add('annotation-selected');
      this.svg.append(node);
    }
  }
  down(e) {
    if (this.readOnly || e.button !== 0) return;
    e.preventDefault();
    this.svg.focus();
    const point = this.point(e),
      hit = e.target.closest('[data-mark]')?.dataset.mark;
    if (this.tool === 'erase') {
      if (hit) this.commit(this.marks.filter((m) => m.id !== hit));
      return;
    }
    if (this.tool === 'select') {
      this.selected = hit || null;
      this.render();
      return;
    }
    if (this.tool === 'text') {
      this.textEditor(point);
      return;
    }
    if (!['pen', 'highlight', ...shapeTools].includes(this.tool)) return;
    this.svg.setPointerCapture(e.pointerId);
    this.gesture = {
      id: e.pointerId,
      start: point,
      mark: {
        id: crypto.randomUUID(),
        kind: 'stroke',
        color: this.tool === 'highlight' ? '#f5cf50' : this.color,
        size: this.tool === 'highlight' ? 16 : this.size,
        highlight: this.tool === 'highlight',
        points: [
          point,
          [point[0] + 0.01 <= W ? point[0] + 0.01 : point[0], point[1]],
        ],
      },
    };
    this.render();
  }
  move(e) {
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) return;
    const p = this.point(e);
    if (shapeTools.includes(this.tool))
      g.mark.points = shapePoints(this.tool, g.start, p, e.shiftKey).map(
        ([x, y]) => [Math.min(W, Math.max(0, x)), Math.min(H, Math.max(0, y))],
      );
    else if (g.mark.points.length < 1500) g.mark.points.push(p);
    this.render();
  }
  up(e, cancel = false) {
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) return;
    if (!cancel) this.move(e);
    this.gesture = null;
    if (this.svg.hasPointerCapture(e.pointerId))
      this.svg.releasePointerCapture(e.pointerId);
    if (!cancel) this.commit([...this.marks, g.mark]);
    else this.render();
  }
  textEditor([x, y]) {
    this.finishText?.(true);
    const box = document.createElement('textarea');
    box.className = 'annotation-text-entry';
    box.setAttribute('aria-label', 'Annotation text');
    box.placeholder = 'Type here…';
    box.maxLength = 2000;
    box.style.left = Math.min(75, (x / W) * 100) + '%';
    box.style.top = Math.min(85, (y / H) * 100) + '%';
    box.style.color = this.color;
    this.host.append(box);
    box.focus();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      this.finishText = null;
      const text = box.value.trim();
      box.remove();
      if (save && text && !this.readOnly)
        this.commit([
          ...this.marks,
          {
            id: crypto.randomUUID(),
            kind: 'text',
            x,
            y: Math.max(30, y),
            size: 28,
            color: this.color,
            text,
          },
        ]);
    };
    this.finishText = finish;
    box.onblur = () => finish(true);
    box.onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        finish(true);
      }
    };
  }
  commit(next) {
    try {
      next = cleanBoardMarks(next);
    } catch (e) {
      this.host.dispatchEvent(
        new CustomEvent('annotation-error', {
          bubbles: true,
          detail: e.message,
        }),
      );
      this.render();
      return;
    }
    this.undoStack.push(structuredClone(this.marks));
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.redoStack = [];
    this.marks = next;
    this.render();
    this.onChange(structuredClone(next));
  }
  undo() {
    if (this.readOnly || !this.undoStack.length) return;
    this.redoStack.push(this.marks);
    this.marks = this.undoStack.pop();
    this.render();
    this.onChange(structuredClone(this.marks));
  }
  redo() {
    if (this.readOnly || !this.redoStack.length) return;
    this.undoStack.push(this.marks);
    this.marks = this.redoStack.pop();
    this.render();
    this.onChange(structuredClone(this.marks));
  }
  async imageData() {
    this.finishText?.(true);
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, W, H);
    if (this.background) {
      const image = new Image();
      image.src = this.background;
      await image.decode();
      ctx.drawImage(image, 0, 0, W, H);
    }
    const svg = this.svg.cloneNode(true);
    svg.setAttribute('xmlns', ns);
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    const url = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(svg)], {
        type: 'image/svg+xml',
      }),
    );
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      ctx.drawImage(image, 0, 0);
    } finally {
      URL.revokeObjectURL(url);
    }
    return c.toDataURL('image/png');
  }
  destroy() {
    this.finishText?.(false);
    this.abort.abort();
    this.host.replaceChildren();
  }
}
export function annotationToolbar(canvas, host) {
  const tools = [
    ['select', '↖', 'Select'],
    ['pen', '✎', 'Pen'],
    ['highlight', '▰', 'Highlighter'],
    ['text', 'T', 'Text'],
    ['rectangle', '□', 'Rectangle'],
    ['ellipse', '○', 'Circle'],
    ['line', '╱', 'Line'],
    ['arrow', '↗', 'Arrow'],
    ['erase', '⌫', 'Eraser'],
  ];
  host.classList.add('annotation-toolbar');
  host.setAttribute('role', 'toolbar');
  host.setAttribute('aria-label', 'Annotation tools');
  for (const [tool, icon, label] of tools) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = icon;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.dataset.tool = tool;
    b.setAttribute('aria-pressed', String(tool === 'pen'));
    b.onclick = () => {
      canvas.setTool(tool);
      host
        .querySelectorAll('[data-tool]')
        .forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    };
    host.append(b);
  }
  const color = document.createElement('input');
  color.type = 'color';
  color.value = canvas.color;
  color.setAttribute('aria-label', 'Annotation colour');
  color.oninput = () => (canvas.color = color.value);
  host.append(color);
  for (const [label, icon, run] of [
    ['Undo', '↶', () => canvas.undo()],
    ['Redo', '↷', () => canvas.redo()],
    [
      'Clear annotations',
      'Clear',
      () => {
        if (
          canvas.marks.length &&
          confirm('Clear these annotations? You can undo this.')
        )
          canvas.commit([]);
      },
    ],
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = icon;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.onclick = run;
    host.append(b);
  }
}
