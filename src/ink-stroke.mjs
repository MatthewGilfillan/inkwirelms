import { inkStrokeColor } from './ink-geometry.mjs';
import { Node } from '@tiptap/core';
export function cleanStroke(a = {}) {
  if (
    !a ||
    Object.keys(a).some(
      (k) => !['points', 'color', 'size', 'highlight'].includes(k),
    ) ||
    !/^#[0-9a-f]{6}$/i.test(a.color || '') ||
    !Number.isFinite(a.size) ||
    a.size < 0.5 ||
    a.size > 30 ||
    typeof a.highlight !== 'boolean' ||
    !Array.isArray(a.points) ||
    a.points.length < 2 ||
    a.points.length > 1500 ||
    !a.points.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every(Number.isFinite) &&
        p[0] >= 0 &&
        p[0] <= 10000 &&
        p[1] >= 0 &&
        p[1] <= 200000,
    )
  )
    throw Error('Invalid notebook ink.');
  return {
    points: a.points.map((p) => [...p]),
    color: a.color,
    size: a.size,
    highlight: a.highlight,
  };
}
export const InkStroke = Node.create({
  name: 'inkStroke',
  group: 'block',
  atom: true,
  selectable: false,
  addStorage() {
    return { tool: 'text' };
  },
  addAttributes() {
    return {
      points: { default: [] },
      color: { default: '#18395d' },
      size: { default: 2 },
      highlight: { default: false },
    };
  },
  parseHTML() {
    return [];
  },
  renderHTML() {
    return ['span', { 'data-notebook-ink': '' }];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const ns = 'http://www.w3.org/2000/svg',
        dom = document.createElementNS(ns, 'svg'),
        line = document.createElementNS(ns, 'polyline');
      dom.classList.add('ink-stroke');
      dom.setAttribute(
        'aria-label',
        node.attrs.highlight ? 'Highlighter stroke' : 'Pen stroke',
      );
      dom.append(line);
      const paint = (a) => {
        line.setAttribute('points', a.points.map((p) => p.join(',')).join(' '));
        line.setAttribute('stroke', inkStrokeColor(a.color, a.highlight));
        line.setAttribute('stroke-width', a.size);
        line.setAttribute('fill', 'none');
        line.setAttribute('stroke-linecap', 'round');
        line.setAttribute('stroke-linejoin', 'round');
        line.setAttribute('opacity', a.highlight ? '.32' : '1');
      };
      paint(node.attrs);
      dom.onpointerdown = (e) => {
        if (editor.isEditable && editor.storage.inkStroke.tool === 'eraser') {
          e.preventDefault();
          e.stopPropagation();
          const pos = getPos();
          if (typeof pos === 'number')
            editor.view.dispatch(
              editor.state.tr.delete(pos, pos + node.nodeSize),
            );
        }
      };
      return {
        dom,
        update(next) {
          if (next.type.name !== 'inkStroke') return false;
          node = next;
          paint(next.attrs);
          return true;
        },
        stopEvent: () => true,
        ignoreMutation: () => true,
      };
    };
  },
});
