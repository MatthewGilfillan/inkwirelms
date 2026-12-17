import { cleanLiveBoardReference } from './live-board-reference.mjs';

// Older embedded boards may have the editor's empty trailing paragraph. Only
// treat the page as dedicated when doing so cannot hide notes, ink or files.
export function isBlankNotebookDocument(document) {
  return (
    document?.type === 'doc' &&
    Array.isArray(document.content) &&
    document.content.every(emptyParagraph)
  );
}
function emptyParagraph(node) {
  return (
    node.type === 'paragraph' && !node.content?.length && !node.attrs?.inkFrame
  );
}
export function notebookBoardReference(document) {
  if (document?.type !== 'doc' || !Array.isArray(document.content)) return null;
  const content = document.content.filter((node) => !emptyParagraph(node));
  if (content.length !== 1 || content[0].type !== 'liveBoard') return null;
  try {
    return cleanLiveBoardReference(content[0].attrs);
  } catch {
    return null;
  }
}
export function notebookBoardDocument({
  classId,
  boardId,
  snapshotId = '',
  title,
}) {
  return {
    type: 'doc',
    content: [
      {
        type: 'liveBoard',
        attrs: cleanLiveBoardReference({
          classId,
          boardId,
          snapshotId,
          title,
          x: 24,
          y: 24,
          width: 880,
          height: 720,
        }),
      },
    ],
  };
}
