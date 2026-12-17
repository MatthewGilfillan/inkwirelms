import { Node } from '@tiptap/core';
import { cleanLiveBoardReference } from './live-board-reference.mjs';
export { cleanLiveBoardReference };
export const LiveBoardReference = Node.create({
  name: 'liveBoard',
  group: 'block',
  atom: true,
  selectable: false,
  addAttributes() {
    return Object.fromEntries(
      Object.entries({
        classId: '',
        boardId: '',
        snapshotId: '',
        title: 'Live Board',
        x: 24,
        y: 24,
        width: 880,
        height: 680,
      }).map(([key, value]) => [key, { default: value }]),
    );
  },
  parseHTML() {
    return [];
  },
  renderHTML() {
    return ['div', { 'data-live-board': '' }];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'notebook-file notebook-live-board';
      dom.contentEditable = 'false';
      const tools = document.createElement('div');
      tools.className = 'live-board-node-tools';
      const move = document.createElement('button');
      move.type = 'button';
      move.textContent = '⠿';
      move.setAttribute('aria-label', 'Move Live Board');
      const title = document.createElement('strong');
      title.textContent = node.attrs.title;
      const open = document.createElement('a');
      open.textContent = 'Open board ↗';
      open.target = '_blank';
      open.rel = 'noopener';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove from page';
      remove.onclick = () => {
        const pos = getPos();
        if (editor.isEditable && typeof pos === 'number')
          editor.view.dispatch(
            editor.state.tr.delete(pos, pos + current.nodeSize),
          );
      };
      const resize = document.createElement('button');
      resize.type = 'button';
      resize.textContent = '↘';
      resize.className = 'live-board-node-resize';
      resize.setAttribute('aria-label', 'Resize Live Board');
      const frame = document.createElement('iframe');
      frame.title = node.attrs.title;
      frame.loading = 'lazy';
      frame.setAttribute(
        'sandbox',
        'allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox',
      );
      frame.setAttribute('referrerpolicy', 'same-origin');
      frame.setAttribute('allow', 'fullscreen');
      frame.setAttribute('allowfullscreen', '');
      const params = new URLSearchParams(location.search),
        sourcePageId = params.get('notebookId')?.endsWith('.teacher')
          ? params.get('pageId') || ''
          : '';
      const query = new URLSearchParams({
        classId: node.attrs.classId,
        boardId: node.attrs.boardId,
        ...(params.get('notebookId') &&
        !params.get('notebookId').endsWith('.teacher')
          ? { view: 'student' }
          : {}),
        ...(sourcePageId ? { sourcePageId } : {}),
        ...(node.attrs.snapshotId ? { snapshotId: node.attrs.snapshotId } : {}),
      });
      frame.src = '/board-embed?' + query;
      open.href = '/board-embed?' + query;
      tools.append(move, title, open, remove);
      dom.append(tools, frame, resize);
      const change = (attrs) => {
        const pos = getPos();
        if (editor.isEditable && typeof pos === 'number')
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, {
              ...current.attrs,
              ...attrs,
            }),
          );
      };
      const paint = () => {
        const a = current.attrs;
        Object.assign(dom.style, {
          left: a.x + 'px',
          top: a.y + 'px',
          width: a.width + 'px',
          height: a.height + 'px',
        });
        move.hidden = remove.hidden = resize.hidden = !editor.isEditable;
        editor.view.dom.style.minHeight =
          Math.max(
            1200,
            parseFloat(editor.view.dom.style.minHeight) || 0,
            a.y + a.height + 80,
          ) + 'px';
      };
      const drag = (event) => {
        if (!editor.isEditable || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const handle = event.currentTarget,
          before = { ...current.attrs },
          x = event.clientX,
          y = event.clientY;
        let after = before;
        handle.setPointerCapture(event.pointerId);
        frame.style.pointerEvents = 'none';
        const motion = (event) => {
          const dx = event.clientX - x,
            dy = event.clientY - y;
          after =
            handle === resize
              ? {
                  ...before,
                  width: Math.max(320, Math.min(1800, before.width + dx)),
                  height: Math.max(340, Math.min(1800, before.height + dy)),
                }
              : {
                  ...before,
                  x: Math.max(0, Math.min(10000, before.x + dx)),
                  y: Math.max(0, Math.min(200000, before.y + dy)),
                };
          Object.assign(dom.style, {
            left: after.x + 'px',
            top: after.y + 'px',
            width: after.width + 'px',
            height: after.height + 'px',
          });
        };
        const finish = (event) => {
          handle.removeEventListener('pointermove', motion);
          handle.removeEventListener('pointerup', finish);
          handle.removeEventListener('pointercancel', cancel);
          if (handle.hasPointerCapture(event.pointerId))
            handle.releasePointerCapture(event.pointerId);
          frame.style.pointerEvents = '';
          change(after);
          paint();
        };
        const cancel = (event) => {
          after = before;
          finish(event);
        };
        handle.addEventListener('pointermove', motion);
        handle.addEventListener('pointerup', finish);
        handle.addEventListener('pointercancel', cancel);
      };
      move.onpointerdown = resize.onpointerdown = drag;
      for (const handle of [move, resize])
        handle.onkeydown = (event) => {
          if (!editor.isEditable || !event.key.startsWith('Arrow')) return;
          event.preventDefault();
          const a = current.attrs,
            d = event.shiftKey ? 20 : 5,
            dx =
              event.key === 'ArrowRight'
                ? d
                : event.key === 'ArrowLeft'
                  ? -d
                  : 0,
            dy =
              event.key === 'ArrowDown' ? d : event.key === 'ArrowUp' ? -d : 0;
          change(
            handle === move
              ? {
                  x: Math.max(0, Math.min(10000, a.x + dx)),
                  y: Math.max(0, Math.min(200000, a.y + dy)),
                }
              : {
                  width: Math.max(320, Math.min(1800, a.width + dx)),
                  height: Math.max(340, Math.min(1800, a.height + dy)),
                },
          );
        };
      queueMicrotask(paint);
      return {
        dom,
        update(next) {
          if (
            next.type.name !== 'liveBoard' ||
            next.attrs.classId !== current.attrs.classId ||
            next.attrs.boardId !== current.attrs.boardId ||
            next.attrs.snapshotId !== current.attrs.snapshotId
          )
            return false;
          current = next;
          title.textContent = next.attrs.title;
          paint();
          return true;
        },
        stopEvent: () => true,
        ignoreMutation: () => true,
        destroy() {
          frame.src = 'about:blank';
        },
      };
    };
  },
});
