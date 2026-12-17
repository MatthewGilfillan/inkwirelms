import { Node } from '@tiptap/core';
import { cleanSmallWhiteboard } from './small-whiteboard-reference.mjs';
export const SmallWhiteboard = Node.create({
  name: 'smallWhiteboard',
  group: 'block',
  atom: true,
  selectable: false,
  addAttributes() {
    return {
      classId: { default: '' },
      sessionId: { default: '' },
      title: { default: 'Small whiteboard' },
      x: { default: 24 },
      y: { default: 24 },
      width: { default: 880 },
      height: { default: 600 },
    };
  },
  parseHTML() {
    return [];
  },
  renderHTML() {
    return ['span', { 'data-small-whiteboard': '' }];
  },
  addNodeView() {
    return ({ node }) => {
      const a = cleanSmallWhiteboard(node.attrs),
        dom = document.createElement('div'),
        frame = document.createElement('iframe');
      dom.className = 'notebook-live-board';
      Object.assign(dom.style, {
        position: 'absolute',
        left: a.x + 'px',
        top: a.y + 'px',
        width: a.width + 'px',
        height: a.height + 'px',
      });
      frame.title = a.title;
      frame.src =
        '/small-whiteboard.html?' +
        new URLSearchParams({
          classId: a.classId,
          sessionId: a.sessionId,
          embed: '1',
        });
      frame.style.width = frame.style.height = '100%';
      frame.style.border = '0';
      dom.append(frame);
      return { dom, stopEvent: () => true, ignoreMutation: () => true };
    };
  },
});
