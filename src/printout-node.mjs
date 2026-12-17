import {
  resizePrintout,
  scalePrintoutDocument,
  restorePrintoutDocument,
} from './printout-geometry.mjs';
import { Node } from '@tiptap/core';
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function cleanPrintout(a = {}) {
  const keys = [
    'assetId',
    'page',
    'x',
    'y',
    'width',
    'height',
    'originalWidth',
    'originalHeight',
    'background',
  ];
  if (
    !a ||
    typeof a !== 'object' ||
    Object.keys(a).some((k) => !keys.includes(k)) ||
    !ID.test(a.assetId || '') ||
    !Number.isInteger(a.page) ||
    a.page < 0 ||
    a.page >= 60 ||
    typeof a.background !== 'boolean'
  )
    throw Error('Invalid PDF printout.');
  for (const [key, min, max] of [
    ['x', 0, 10000],
    ['y', 0, 200000],
    ['width', 50, 2000],
    ['height', 50, 4000],
    ['originalWidth', 50, 2000],
    ['originalHeight', 50, 2000],
  ])
    if (!Number.isFinite(a[key]) || a[key] < min || a[key] > max)
      throw Error('Invalid PDF printout dimensions.');
  return Object.fromEntries(keys.map((k) => [k, a[k]]));
}
export function printoutNodes(assetId, pages, { x = 24, y = 24 } = {}) {
  return pages.map((page, index) => {
    const attrs = cleanPrintout({
      assetId,
      page: index,
      x,
      y,
      width: page.width,
      height: page.height,
      originalWidth: page.width,
      originalHeight: page.height,
      background: true,
    });
    y += page.height + 24;
    return { type: 'pdfPrintout', attrs };
  });
}
export const PdfPrintout = Node.create({
  name: 'pdfPrintout',
  group: 'block',
  atom: true,
  selectable: false,
  addOptions() {
    return { loadPdf: null };
  },
  addAttributes() {
    return Object.fromEntries(
      Object.entries({
        assetId: '',
        page: 0,
        x: 24,
        y: 24,
        width: 612,
        height: 792,
        originalWidth: 612,
        originalHeight: 792,
        background: true,
      }).map(([key, value]) => [key, { default: value }]),
    );
  },
  parseHTML() {
    return [];
  },
  renderHTML() {
    return ['div', { 'data-pdf-printout': '' }];
  },
  addNodeView() {
    const load = this.options.loadPdf;
    return ({ node, editor, getPos }) => {
      let current = node,
        dead = false;
      const dom = document.createElement('div');
      dom.className = 'ink-printout';
      dom.contentEditable = 'false';
      const canvas = document.createElement('canvas');
      canvas.setAttribute(
        'aria-label',
        'PDF printout page ' + (node.attrs.page + 1),
      );
      canvas.setAttribute('role', 'img');
      const message = document.createElement('span');
      message.className = 'printout-loading';
      message.textContent = 'Loading PDF page…';
      const tools = document.createElement('div');
      tools.className = 'printout-controls';
      tools.setAttribute('role', 'group');
      tools.setAttribute('aria-label', 'PDF page controls');
      const documentTools = document.createElement('div');
      documentTools.className = 'printout-document-controls';
      documentTools.setAttribute('role', 'group');
      documentTools.setAttribute('aria-label', 'Whole PDF document controls');
      const button = (host, text, label, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.setAttribute('aria-label', label);
        b.title = label;
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = (e) => {
          e.stopPropagation();
          fn();
        };
        host.append(b);
        return b;
      };
      const pages = () => {
        const found = [];
        editor.state.doc.descendants((n, pos) => {
          if (
            n.type.name === 'pdfPrintout' &&
            n.attrs.assetId === current.attrs.assetId
          )
            found.push({ node: n, pos });
        });
        return found.sort((a, b) => a.node.attrs.page - b.node.attrs.page);
      };
      const change = (attrs) => {
        const pos = getPos();
        if (editor.isEditable && typeof pos === 'number')
          editor.view.dispatch(
            editor.state.tr
              .setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs })
              .setStoredMarks(editor.state.storedMarks),
          );
      };
      const changeDocument = (transform) => {
        if (!editor.isEditable) return;
        const all = pages(),
          next = transform(all.map((p) => p.node.attrs));
        let tr = editor.state.tr;
        all.forEach((p, i) => {
          tr = tr.setNodeMarkup(p.pos, undefined, next[i]);
        });
        editor.view.dispatch(tr.setStoredMarks(editor.state.storedMarks));
      };
      const move = button(tools, '⠿', 'Move PDF page', () => {});
      button(
        tools,
        'Original page size',
        'Restore this page to original size',
        () =>
          change({
            width: current.attrs.originalWidth,
            height: current.attrs.originalHeight,
          }),
      );
      const documentMove = button(
        documentTools,
        '⠿',
        'Move whole PDF document',
        () => {},
      );
      const smaller = button(documentTools, '−', 'Make whole PDF smaller', () =>
        changeDocument((a) => scalePrintoutDocument(a, 0.9)),
      );
      const scaleLabel = document.createElement('span');
      scaleLabel.className = 'printout-scale';
      documentTools.append(scaleLabel);
      const larger = button(documentTools, '+', 'Make whole PDF larger', () =>
        changeDocument((a) => scalePrintoutDocument(a, 1.1)),
      );
      const restore = button(
        documentTools,
        'Restore original size',
        'Restore whole PDF to original size',
        () => changeDocument(restorePrintoutDocument),
      );
      const background = button(
        documentTools,
        'Unlock PDF',
        'Unlock PDF to move or resize',
        () => {
          const locked = pages().every((p) => p.node.attrs.background);
          changeDocument((a) => a.map((p) => ({ ...p, background: !locked })));
        },
      );
      const handles = new Map();
      for (const edge of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
        const label = {
          nw: 'top left corner',
          n: 'top edge',
          ne: 'top right corner',
          e: 'right edge',
          se: 'bottom right corner',
          s: 'bottom edge',
          sw: 'bottom left corner',
          w: 'left edge',
        }[edge];
        const b = button(dom, '', 'Resize PDF page ' + label, () => {});
        b.className = 'printout-size-handle printout-size-' + edge;
        b.dataset.edge = edge;
        handles.set(b, edge);
      }
      dom.append(canvas, message, tools, documentTools);
      const paint = () => {
        const a = current.attrs,
          all = pages(),
          last = all.at(-1)?.node.attrs.page === a.page,
          locked = all.every((p) => p.node.attrs.background);
        Object.assign(dom.style, {
          left: a.x + 'px',
          top: a.y + 'px',
          width: a.width + 'px',
          height: a.height + 'px',
        });
        dom.classList.toggle('printout-background', a.background);
        tools.hidden = !editor.isEditable || a.background;
        for (const b of handles.keys())
          b.hidden = !editor.isEditable || a.background;
        documentTools.hidden = !editor.isEditable || !last;
        documentTools.classList.toggle('document-locked', locked);
        for (const b of [documentMove, smaller, scaleLabel, larger, restore])
          b.hidden = locked;
        scaleLabel.textContent =
          Math.round((a.width / a.originalWidth) * 100) + '%';
        background.textContent = locked ? 'Unlock PDF' : 'Set as background';
        background.setAttribute(
          'aria-label',
          locked
            ? 'Unlock PDF to move or resize'
            : 'Set whole PDF as background',
        );
        background.title = locked
          ? 'Unlock PDF to move or resize'
          : 'Set whole PDF as background';
        background.setAttribute('aria-pressed', String(locked));
        const root = editor.view.dom;
        root.style.minHeight =
          Math.max(
            1200,
            parseFloat(root.style.minHeight) || 0,
            ...all.map((p) => p.node.attrs.y + p.node.attrs.height + 90),
          ) + 'px';
        root.style.minWidth =
          Math.max(
            root.clientWidth,
            ...all.map((p) => p.node.attrs.x + p.node.attrs.width + 40),
          ) + 'px';
        if (last) {
          const bottom = Math.max(
              ...all.map((p) => p.node.attrs.y + p.node.attrs.height),
            ),
            right = Math.max(
              ...all.map((p) => p.node.attrs.x + p.node.attrs.width),
            );
          documentTools.style.top = bottom - a.y + 10 + 'px';
          documentTools.style.right =
            a.x +
            a.width -
            Math.max(right, documentTools.offsetWidth + 8) +
            'px';
        }
      };
      const drag = (event) => {
        if (
          !editor.isEditable ||
          current.attrs.background ||
          event.button !== 0
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        const before = { ...current.attrs },
          allBefore = pages().map((p) => p.node.attrs),
          sx = event.clientX,
          sy = event.clientY,
          handle = event.currentTarget,
          edge = handles.get(handle);
        let next = before,
          documentNext;
        handle.setPointerCapture(event.pointerId);
        dom.classList.add('printout-dragging');
        const motion = (e) => {
          const dx = e.clientX - sx,
            dy = e.clientY - sy;
          if (edge) next = resizePrintout(before, edge, dx, dy);
          else {
            const minX =
                handle === documentMove
                  ? Math.min(...allBefore.map((p) => p.x))
                  : before.x,
              minY =
                handle === documentMove
                  ? Math.min(...allBefore.map((p) => p.y))
                  : before.y;
            const shiftX = Math.max(
                -minX,
                Math.min(10000 - Math.max(...allBefore.map((p) => p.x)), dx),
              ),
              shiftY = Math.max(
                -minY,
                Math.min(200000 - Math.max(...allBefore.map((p) => p.y)), dy),
              );
            next = { ...before, x: before.x + shiftX, y: before.y + shiftY };
            if (handle === documentMove) {
              documentNext = allBefore.map((p) => ({
                ...p,
                x: p.x + shiftX,
                y: p.y + shiftY,
              }));
              const roots = [
                ...editor.view.dom.querySelectorAll('.ink-printout'),
              ];
              for (const el of roots) {
                const found = documentNext.find(
                  (p) =>
                    el.dataset.asset === p.assetId &&
                    Number(el.dataset.page) === p.page,
                );
                if (found)
                  Object.assign(el.style, {
                    left: found.x + 'px',
                    top: found.y + 'px',
                  });
              }
            }
          }
          Object.assign(dom.style, {
            left: next.x + 'px',
            top: next.y + 'px',
            width: next.width + 'px',
            height: next.height + 'px',
          });
        };
        const finish = (e) => {
          handle.removeEventListener('pointermove', motion);
          handle.removeEventListener('pointerup', finish);
          handle.removeEventListener('pointercancel', cancel);
          dom.classList.remove('printout-dragging');
          if (documentNext) changeDocument(() => documentNext);
          else change(next);
          if (handle.hasPointerCapture(e.pointerId))
            handle.releasePointerCapture(e.pointerId);
        };
        const cancel = (e) => {
          next = before;
          if (documentNext) documentNext = allBefore;
          finish(e);
          paint();
        };
        handle.addEventListener('pointermove', motion);
        handle.addEventListener('pointerup', finish);
        handle.addEventListener('pointercancel', cancel);
      };
      move.onpointerdown = documentMove.onpointerdown = drag;
      for (const b of handles.keys()) b.onpointerdown = drag;
      const arrows = (event, edge) => {
        if (
          !editor.isEditable ||
          current.attrs.background ||
          !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
            event.key,
          )
        )
          return;
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1,
          dx =
            event.key === 'ArrowLeft'
              ? -step
              : event.key === 'ArrowRight'
                ? step
                : 0,
          dy =
            event.key === 'ArrowUp'
              ? -step
              : event.key === 'ArrowDown'
                ? step
                : 0;
        if (edge) change(resizePrintout(current.attrs, edge, dx, dy));
        else
          change({
            x: Math.max(0, Math.min(10000, current.attrs.x + dx)),
            y: Math.max(0, Math.min(200000, current.attrs.y + dy)),
          });
      };
      move.onkeydown = (e) => arrows(e);
      for (const [b, edge] of handles) b.onkeydown = (e) => arrows(e, edge);
      dom.dataset.asset = node.attrs.assetId;
      dom.dataset.page = String(node.attrs.page);
      // The printout itself never intercepts a writing click. Only its explicit controls do.
      const updateTools = () => {
        if (!dead) paint();
      };
      editor.on('transaction', updateTools);
      let renderTask;
      const render = () =>
        Promise.resolve()
          .then(() => load?.(current.attrs.assetId))
          .then(async (pdf) => {
            if (!pdf || dead) return;
            const page = await pdf.getPage(current.attrs.page + 1);
            if (dead) return;
            const view = page.getViewport({
              scale: Math.min(2, 1600 / current.attrs.originalWidth),
            });
            canvas.width = Math.ceil(view.width);
            canvas.height = Math.ceil(view.height);
            renderTask = page.render({
              canvasContext: canvas.getContext('2d'),
              viewport: view,
            });
            await renderTask.promise;
            if (!dead) message.hidden = true;
          })
          .catch((error) => {
            if (!dead) {
              message.textContent =
                'PDF unavailable. Reopen this page to retry.';
              console.error(error);
            }
          });
      const observer =
        typeof IntersectionObserver === 'function'
          ? new IntersectionObserver(
              (entries) => {
                if (entries.some((e) => e.isIntersecting)) {
                  observer.disconnect();
                  render();
                }
              },
              { rootMargin: '900px' },
            )
          : null;
      if (observer) observer.observe(dom);
      else render();
      queueMicrotask(() => {
        if (!dead) paint();
      });
      return {
        dom,
        update(next) {
          if (
            next.type.name !== 'pdfPrintout' ||
            next.attrs.assetId !== current.attrs.assetId ||
            next.attrs.page !== current.attrs.page
          )
            return false;
          current = next;
          paint();
          return true;
        },
        stopEvent: (e) => !!e.target.closest('button'),
        ignoreMutation: () => true,
        destroy() {
          dead = true;
          editor.off('transaction', updateTools);
          observer?.disconnect();
          renderTask?.cancel();
        },
      };
    };
  },
});
