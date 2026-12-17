import { SmallWhiteboard } from './small-whiteboard-node.mjs';
import { LiveBoardReference } from './live-board-node.mjs';
import * as Y from 'yjs';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from '@tiptap/y-tiptap';
import { NotebookFile } from './notebook-file-node.mjs';
import { PdfPrintout } from './printout-node.mjs';
import { InkStroke } from './ink-stroke.mjs';
import { TextFrame } from './text-frame.mjs';
import { TextFormat } from './text-format.mjs';
import { cleanDocument } from './notebook-model.mjs';
import {
  notebookBoardReference,
  isBlankNotebookDocument,
} from './notebook-board-page.mjs';
const schema = getSchema([
  StarterKit.configure({ link: false, heading: { levels: [2, 3] } }),
  TextFormat,
  TextFrame,
  PdfPrintout,
  NotebookFile,
  InkStroke,
  LiveBoardReference,
  SmallWhiteboard,
]);
export function encodeState(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
export function decodeState(text) {
  if (
    typeof text !== 'string' ||
    text.length > 1200000 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(text)
  )
    throw Error('Invalid notebook update.');
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
export function seedState(document) {
  const d = prosemirrorJSONToYDoc(schema, cleanDocument(document), 'document');
  try {
    return Y.encodeStateAsUpdate(d);
  } finally {
    d.destroy();
  }
}
// Append to the existing CRDT rather than reseeding the page: offline student
// edits must still merge with the exact same Yjs text and drawing identities.
export function appendState(previous, nodes) {
  const d = new Y.Doc(),
    addition = prosemirrorJSONToYDoc(
      schema,
      cleanDocument({ type: 'doc', content: nodes }),
      'document',
    );
  try {
    if (previous) Y.applyUpdate(d, new Uint8Array(previous));
    // Y.XmlElement.clone() drops non-string attributes; ProseMirror uses numbers
    // for canvas positions and sizes, so copy all schema-validated attributes.
    const clone = (node) => {
      if (!(node instanceof Y.XmlElement)) return node.clone();
      const copy = new Y.XmlElement(node.nodeName);
      for (const [key, value] of Object.entries(node.getAttributes()))
        copy.setAttribute(key, structuredClone(value));
      copy.insert(0, node.toArray().map(clone));
      return copy;
    };
    d.getXmlFragment('document').push(
      addition.getXmlFragment('document').toArray().map(clone),
    );
    const original = yDocToProsemirrorJSON(d, 'document');
    schema.nodeFromJSON(original).check();
    const state = Y.encodeStateAsUpdate(d);
    if (state.length > 800000)
      throw Error('This notebook page is full. Start a new page.');
    return { state, document: cleanDocument(original) };
  } finally {
    d.destroy();
    addition.destroy();
  }
}
export function mergeState(previous, update) {
  const d = new Y.Doc();
  try {
    if (previous) Y.applyUpdate(d, new Uint8Array(previous));
    Y.applyUpdate(d, decodeState(update));
    const original = yDocToProsemirrorJSON(d, 'document');
    schema.nodeFromJSON(original).check();
    const document = cleanDocument(original);
    const state = Y.encodeStateAsUpdate(d);
    if (state.length > 800000)
      throw Error('This notebook page is full. Start a new page.');
    return { state, document };
  } finally {
    d.destroy();
  }
}

// Compatibility for notebook windows opened before boards got dedicated pages.
// Delete only the moved reference nodes from the existing CRDT. Reseeding the
// source would duplicate text or resurrect old embeds when an offline edit syncs.
export function separateBoardReferences(previous, merged) {
  const before = new Y.Doc(),
    after = new Y.Doc();
  try {
    Y.applyUpdate(before, new Uint8Array(previous));
    Y.applyUpdate(after, merged.state);
    const old = before.getXmlFragment('document'),
      root = after.getXmlFragment('document');
    const key = (fragment, index) => {
      const id = Y.createRelativePositionFromTypeIndex(fragment, index).item;
      return id ? `${id.client}:${id.clock}` : '';
    };
    const oldIds = new Set(
      old
        .toArray()
        .map((node, index) =>
          node.nodeName === 'liveBoard' ? key(old, index) : '',
        )
        .filter(Boolean),
    );
    const oldDocument = yDocToProsemirrorJSON(before, 'document');
    const onlyBoards =
      oldIds.size > 0 &&
      isBlankNotebookDocument({
        ...oldDocument,
        content: oldDocument.content.filter(
          (node) => node.type !== 'liveBoard',
        ),
      });
    const primary = onlyBoards ? [...oldIds][0] : null,
      boards = [];
    root.toArray().forEach((node, index) => {
      if (node.nodeName !== 'liveBoard') return;
      const nodeId = key(root, index);
      if (onlyBoards ? nodeId !== primary : !oldIds.has(nodeId))
        boards.push({
          nodeId,
          index,
          reference: merged.document.content[index].attrs,
        });
    });
    for (const board of [...boards].reverse()) root.delete(board.index, 1);
    if (!root.length) root.push([new Y.XmlElement('paragraph')]);
    const document = cleanDocument(yDocToProsemirrorJSON(after, 'document'));
    // Dedicated pages still cannot be replaced by arbitrary notebook content.
    const wasBoard = notebookBoardReference(oldDocument),
      nowBoard = notebookBoardReference(document);
    if (
      wasBoard &&
      (!nowBoard ||
        ['classId', 'boardId', 'snapshotId'].some(
          (k) => wasBoard[k] !== nowBoard[k],
        ))
    )
      throw Object.assign(
        Error(
          'Live Boards have their own page. Add notes or files on a separate notebook page.',
        ),
        { status: 409, code: 'BOARD_PAGE' },
      );
    return { document, state: Y.encodeStateAsUpdate(after), boards };
  } finally {
    before.destroy();
    after.destroy();
  }
}
