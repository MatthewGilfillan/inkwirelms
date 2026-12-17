import { hasAccountAccess } from './account-access.mjs';
import {
  notebookBoardReference,
  notebookBoardDocument,
} from '../src/notebook-board-page.mjs';
import { reconcileNotebookBoards } from './live-board-placement.mjs';
import { handleClassBoards } from './class-boards.mjs';
import { handleNotebookFile } from './notebook-files.mjs';
import {
  notebookContext,
  notebookPrepare,
  handleNotebookOrganization,
  notebookVersion,
  notebookTemplate,
} from './notebook-organization.mjs';
import {
  cleanDocument,
  emptyDocument,
  PRINT_SECTION,
  catalogPages,
  notebookKey,
} from '../src/notebook-model.mjs';
import {
  seedState,
  mergeState,
  encodeState,
  separateBoardReferences,
} from '../src/notebook-sync.mjs';
import { limitClassAction } from './classes.mjs';
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};
const json = (body, status = 200) => Response.json(body, { status, headers });
const fail = (message, status = 400, code = 'INVALID_INPUT') =>
  json({ message, code }, status);
const title = (v) =>
  typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 120
    ? v.trim()
    : null;
const canTeach = (env, user, id) =>
  env.DB.prepare(
    `SELECT id FROM classes c WHERE id=? AND c.deleted_at IS NULL AND (owner_id=? OR EXISTS (SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?))`,
  )
    .bind(id, user.id, user.id)
    .first();

async function recoverBoardPages(context, source, boards) {
  const { env, user, classId, owner, prepare, scope } = context,
    created = [];
  for (const { reference, nodeId } of boards) {
    if (reference.classId !== classId)
      throw Object.assign(Error('Choose a Live Board from this class.'), {
        status: 400,
      });
    const response = await handleClassBoards(
      new Request(
        new URL(
          '/api/class-boards/classes/' + classId + '/' + reference.boardId,
          env.APP_ORIGIN,
        ),
      ),
      env,
      user,
    );
    if (!response.ok)
      throw Object.assign(
        Error(
          'The Live Board could not be recovered. Your page has been kept.',
        ),
        { status: response.status },
      );
    const { board } = await response.json();
    let boardTitle = board.title;
    if (reference.snapshotId) {
      const saved = await handleClassBoards(
        new Request(
          new URL(
            '/api/class-boards/classes/' +
              classId +
              '/' +
              reference.boardId +
              '/snapshots/' +
              reference.snapshotId,
            env.APP_ORIGIN,
          ),
        ),
        env,
        user,
      );
      if (!saved.ok)
        throw Object.assign(
          Error(
            'The saved Live Board could not be recovered. Your page has been kept.',
          ),
          { status: saved.status },
        );
      boardTitle = (await saved.json()).snapshot.title;
    }
    // A reference's Yjs identity is stable across retries and offline merges,
    // while two intentional insertions of the same board get distinct pages.
    const hash = [
      ...new Uint8Array(
        await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(
            `board-page:${classId}:${owner}:${source.id}:${nodeId}`,
          ),
        ),
      ),
    ]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
    const document = notebookBoardDocument({ ...reference, title: boardTitle }),
      state = seedState(document),
      now = Date.now();
    await prepare(
      "INSERT OR IGNORE INTO notebook_pages SELECT ?,?,?,?,?,'note',?,?,1,? WHERE (SELECT COUNT(*) FROM notebook_pages WHERE class_id=? AND learner_id=?)<500 AND (SELECT COALESCE(SUM(length(y_state)),0) FROM notebook_pages WHERE class_id=? AND learner_id=?)+?<=4000000",
    )
      .bind(
        ...scope,
        id,
        source.section_id,
        boardTitle,
        JSON.stringify(document),
        state,
        now,
        ...scope,
        ...scope,
        state.length,
      )
      .run();
    if (
      !(await prepare(
        'SELECT id FROM notebook_pages WHERE class_id=? AND learner_id=? AND id=?',
      )
        .bind(...scope, id)
        .first())
    )
      throw Object.assign(
        Error(
          'This notebook has reached its page or storage limit. Your original page has been kept.',
        ),
        { status: 413, code: 'NOTEBOOK_LIMIT' },
      );
    await env.DB.prepare(
      "INSERT INTO notebook_item_meta(class_id,book_owner,kind,item_id,metadata,updated_at) VALUES(?,?,'page',?,?,?) ON CONFLICT DO NOTHING",
    )
      .bind(
        ...scope,
        id,
        JSON.stringify({
          createdAt: now,
          position: now,
          recoveredFromPage: source.id,
        }),
        now,
      )
      .run();
    created.push({ id, title: boardTitle, sectionId: source.section_id });
  }
  return created;
}
async function readBody(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json'))
    throw Error('Expected JSON.');
  const reader = request.body?.getReader();
  if (!reader) throw Error('Missing request.');
  let size = 0;
  const chunks = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1200000) {
      await reader.cancel();
      throw Error('Page is too large.');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
export async function handleNotebooks(request, env, user) {
  if (!hasAccountAccess(user))
    return fail(
      'Please sign in to open your notebooks.',
      401,
      'UNAUTHENTICATED',
    );
  const teacher = user.requestedRole === 'teacher',
    student = user.requestedRole === 'student',
    parent = user.requestedRole === 'parent';
  if (!teacher && !student && !parent)
    return fail(
      'Notebooks are available to teachers and their assigned students.',
      403,
      'FORBIDDEN',
    );
  const url = new URL(request.url),
    parts = url.pathname
      .slice('/api/notebooks'.length)
      .split('/')
      .filter(Boolean);
  if (!parts.length && request.method === 'GET') {
    const classId = url.searchParams.get('classId');
    if (classId && !ID.test(classId)) return fail('Invalid class.');
    const rows = await env.DB.prepare(
      `SELECT c.id AS classId,c.name AS className,c.subject,l.id AS learnerId,l.display_name AS learnerName
      FROM classes c JOIN class_students s ON s.class_id=c.id JOIN learners l ON l.id=s.learner_id
      WHERE c.deleted_at IS NULL AND ${teacher ? '(c.owner_id=? OR EXISTS (SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?))' : parent ? 'EXISTS (SELECT 1 FROM learner_parents p WHERE p.learner_id=l.id AND p.parent_id=?)' : 'l.user_id=?'}
      ${classId ? 'AND c.id=?' : ''} ORDER BY c.name,l.display_name,l.id`,
    )
      .bind(
        ...(teacher ? [user.id, user.id] : [user.id]),
        ...(classId ? [classId] : []),
      )
      .all();
    const classes = teacher
      ? (
          await env.DB.prepare(
            `SELECT c.id,c.name FROM classes c WHERE c.deleted_at IS NULL AND (c.owner_id=? OR EXISTS (SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?)) ${classId ? 'AND c.id=?' : ''} ORDER BY c.name`,
          )
            .bind(user.id, user.id, ...(classId ? [classId] : []))
            .all()
        ).results
      : [];
    const teacherBooks = classes.map((c) => ({
      id: notebookKey(c.id, 'teacher'),
      classId: c.id,
      className: c.name,
      learnerId: 'teacher',
      learnerName: 'Teacher notebook',
      title: 'Teacher notebook',
      teacherBook: true,
      pinned: true,
    }));
    return json({
      userId: user.id,
      role: user.requestedRole,
      notebooks: [
        ...teacherBooks,
        ...rows.results.map((r) => ({
          ...r,
          id: notebookKey(r.classId, r.learnerId),
          title: r.learnerName,
        })),
      ],
      classes,
    });
  }
  const [classId, learnerId, kind, id] = parts;
  if (learnerId === 'boards' && parts.length === 2 && request.method === 'GET')
    return handleClassBoards(
      new Request(
        new URL('/api/class-boards/classes/' + classId, env.APP_ORIGIN),
        request,
      ),
      env,
      user,
    );
  const teacherBook = learnerId === 'teacher';
  if (
    !ID.test(classId || '') ||
    !(
      (teacherBook && teacher) ||
      ID.test(learnerId || '') ||
      /^[a-f0-9]{32}$/.test(learnerId || '')
    )
  )
    return fail('Notebook not found.', 404, 'NOT_FOUND');
  if (teacher && !(await canTeach(env, user, classId)))
    return fail('Notebook not found.', 404, 'NOT_FOUND');
  const learner = teacherBook
    ? { id: 'teacher', name: 'Teacher notebook' }
    : await env.DB.prepare(
        `SELECT l.id,l.display_name AS name FROM learners l JOIN class_students s ON s.learner_id=l.id WHERE s.class_id=? AND l.id=? ${student ? 'AND l.user_id=?' : parent ? 'AND EXISTS (SELECT 1 FROM learner_parents p WHERE p.learner_id=l.id AND p.parent_id=?)' : ''}`,
      )
        .bind(classId, learnerId, ...(!teacher ? [user.id] : []))
        .first();
  if (!learner) return fail('Notebook not found.', 404, 'NOT_FOUND');
  if (
    !(await env.DB.prepare(
      'SELECT id FROM classes WHERE id=? AND deleted_at IS NULL',
    )
      .bind(classId)
      .first())
  )
    return fail('Notebook not found.', 404, 'NOT_FOUND');
  const scope = [classId, learnerId],
    prepare = notebookPrepare(env, learnerId);
  let context;
  try {
    if (parts.length === 2 && request.method === 'GET' && !teacherBook) {
      try {
        await reconcileNotebookBoards(env, user, classId, learnerId);
      } catch {
        /* Notebook writing remains available if board storage is temporarily offline. */
      }
    }
    context = await notebookContext(env, user, classId, learnerId);
    if (kind === 'pages' && ID.test(id || '')) context.pageUnlocked(id);
  } catch (e) {
    return fail(e.message, e.status || 400, e.code);
  }
  const extra = await handleNotebookOrganization(context, request, kind, id);
  if (extra) return extra;
  if (
    kind === 'pages' &&
    ID.test(id || '') &&
    ['assets', 'pdfs'].includes(parts[4]) &&
    request.method === 'POST'
  ) {
    const stored = await prepare(
      'SELECT document_json FROM notebook_pages WHERE class_id=? AND learner_id=? AND id=?',
    )
      .bind(...scope, id)
      .first();
    if (
      stored?.document_json &&
      notebookBoardReference(JSON.parse(stored.document_json))
    )
      return fail(
        'Live Boards have their own page. Add notes or files on a separate notebook page.',
        409,
        'BOARD_PAGE',
      );
  }
  if (
    kind === 'pages' &&
    ID.test(id || '') &&
    parts[4] === 'assets' &&
    ID.test(parts[5] || '') &&
    parts.length === 6
  )
    return handleNotebookFile(request, env, user, context, id, parts[5]);
  // PDF assets belong to a particular notebook page, never to a separate class library.
  if (
    kind === 'pages' &&
    ID.test(id || '') &&
    parts[4] === 'pdfs' &&
    ID.test(parts[5] || '') &&
    parts.length === 6
  ) {
    const page = await prepare(
      "SELECT id FROM notebook_pages WHERE class_id=? AND learner_id=? AND id=? AND kind='note'",
    )
      .bind(...scope, id)
      .first();
    if (!page) return fail('Page not found.', 404, 'NOT_FOUND');
    if (!env.WORKSHEETS)
      return fail('PDF storage is unavailable. Try again shortly.', 503);
    const key =
      'notebook-pdfs/' +
      classId +
      '/' +
      learnerId +
      '/' +
      id +
      '/' +
      parts[5] +
      '.pdf';
    if (request.method === 'GET') {
      const object = await env.WORKSHEETS.get(key);
      if (!object) return fail('PDF not found.', 404, 'NOT_FOUND');
      return new Response(object.body, {
        headers: {
          ...headers,
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'inline; filename="printout.pdf"',
          'Content-Security-Policy': "sandbox; default-src 'none'",
        },
      });
    }
    if (request.method !== 'POST') return fail('Not found.', 404, 'NOT_FOUND');
    if (!teacher)
      return fail('Only teachers can insert PDFs.', 403, 'FORBIDDEN');
    if (
      request.headers.get('Origin') !== env.APP_ORIGIN ||
      request.headers.get('Sec-Fetch-Site') === 'cross-site'
    )
      return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
    if (request.headers.get('Content-Type') !== 'application/pdf')
      return fail('Choose a PDF.');
    if (!(await limitClassAction(env, user.id, 'notebook-pdf', 20)))
      return fail(
        'Please wait before inserting more PDFs.',
        429,
        'RATE_LIMITED',
      );
    const existing = await env.WORKSHEETS.get(key);
    if (existing) return json({ id: parts[5] }, 200);
    const reader = request.body?.getReader();
    if (!reader) return fail('Choose a PDF.');
    let length = 0;
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 10 * 1024 * 1024) {
        await reader.cancel();
        return fail('Choose a PDF of up to 10 MB.', 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-')
      return fail('Choose a valid PDF.');
    await env.WORKSHEETS.put(key, bytes, {
      httpMetadata: { contentType: 'application/pdf' },
    });
    return json({ id: parts[5] }, 201);
  }
  const sections = async () =>
    (await notebookContext(env, user, classId, learnerId)).publicSections;
  if (parts.length === 2 && request.method === 'GET') {
    const overview = await prepare(
      "SELECT json_extract(content,'$.classPalette') AS palette FROM course_overviews WHERE class_id=?",
    )
      .bind(classId)
      .first();
    return json({
      classPalette: overview?.palette ? JSON.parse(overview.palette) : null,
      userId: user.id,
      learnerName: learner.name,
      role: user.requestedRole,
      teacherBook,
      sections: context.publicSections,
      pages: context.publicPages,
    });
  }
  if (
    kind === 'pages' &&
    ID.test(id || '') &&
    request.method === 'GET' &&
    parts.length === 4
  ) {
    const page = await prepare(
      'SELECT id,title,kind,section_id AS sectionId,document_json AS document,y_state AS state,version,updated_at AS updatedAt FROM notebook_pages WHERE class_id=? AND learner_id=? AND id=?',
    )
      .bind(...scope, id)
      .first();
    if (!page) return fail('Page not found.', 404, 'NOT_FOUND');
    page.createdAt =
      context.pages.find((item) => item.id === id)?.createdAt || null;
    if (page.document) page.document = JSON.parse(page.document);
    if (page.state) {
      page.syncState = encodeState(new Uint8Array(page.state));
      delete page.state;
    }
    return json({ page, userId: user.id });
  }
  if (request.method !== 'POST') return fail('Not found.', 404, 'NOT_FOUND');
  if (
    request.headers.get('Origin') !== env.APP_ORIGIN ||
    request.headers.get('Sec-Fetch-Site') === 'cross-site'
  )
    return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
  if (!(await limitClassAction(env, user.id, 'notebooks', 6000)))
    return fail(
      'Please wait a moment before trying again.',
      429,
      'RATE_LIMITED',
    );
  let input;
  try {
    input = await readBody(request);
  } catch (e) {
    return fail(e.message);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return fail('Invalid request.');
  if (input.expectedUserId && input.expectedUserId !== user.id)
    return fail(
      'Your signed-in account changed. Reload to open its notebooks.',
      401,
      'ACCOUNT_CHANGED',
    );
  const organized = await handleNotebookOrganization(
    context,
    request,
    kind,
    id,
    input,
  );
  if (organized) return organized;
  if (parent) return fail('Parent notebooks are read-only.', 403, 'FORBIDDEN');
  if (kind === 'sections' && parts.length === 3 && teacher) {
    if (!ID.test(input.id || '') || !title(input.title))
      return fail('Enter a section name of up to 120 characters.');
    if (input.parentId) {
      try {
        const group = context.sectionUnlocked(input.parentId);
        if (!group.group || group.depth >= 2)
          return fail('Choose a section group with fewer than three levels.');
      } catch (e) {
        return fail(e.message, e.status || 400, e.code);
      }
    }
    await prepare(
      'INSERT OR IGNORE INTO notebook_sections SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM notebook_sections WHERE class_id=? AND learner_id=?)<50',
    )
      .bind(...scope, input.id, title(input.title), Date.now(), ...scope)
      .run();
    if (!(await sections()).some((s) => s.id === input.id))
      return fail(
        'This notebook has reached its 50-section limit.',
        413,
        'NOTEBOOK_LIMIT',
      );
    if (input.group || input.parentId) {
      if (
        input.parentId &&
        !context.sections.some((row) => row.id === input.parentId && row.group)
      )
        return fail('Choose a section group.');
      await context.setMeta('section', input.id, {
        group: input.group === true,
        parentId: input.parentId || null,
      });
    }
    return json({ sections: await sections() }, 201);
  }
  if (kind === 'pages' && parts.length === 3 && teacher) {
    if (
      !ID.test(input.id || '') ||
      !title(input.title) ||
      (input.kind && input.kind !== 'note')
    )
      return fail('Enter a page name of up to 120 characters.');
    if (!(await sections()).some((s) => s.id === input.sectionId))
      return fail('Section not found.', 404, 'NOT_FOUND');
    let initial;
    try {
      if (context.sectionUnlocked(input.sectionId).group)
        return fail('Choose a section, rather than a section group.');
      if (input.board) {
        if (
          !ID.test(input.board.boardId || '') ||
          (input.board.snapshotId && !ID.test(input.board.snapshotId))
        )
          return fail('Choose a Live Board from this class.');
        const boardResponse = await handleClassBoards(
          new Request(
            new URL(
              '/api/class-boards/classes/' +
                classId +
                '/' +
                input.board.boardId,
              env.APP_ORIGIN,
            ),
          ),
          env,
          user,
        );
        if (!boardResponse.ok) return boardResponse;
        const { board } = await boardResponse.json();
        let boardTitle = board.title;
        if (input.board.snapshotId) {
          const saved = await handleClassBoards(
            new Request(
              new URL(
                '/api/class-boards/classes/' +
                  classId +
                  '/' +
                  input.board.boardId +
                  '/snapshots/' +
                  input.board.snapshotId,
                env.APP_ORIGIN,
              ),
            ),
            env,
            user,
          );
          if (!saved.ok) return saved;
          boardTitle = (await saved.json()).snapshot.title;
        }
        initial = notebookBoardDocument({
          classId,
          boardId: board.id,
          snapshotId: input.board.snapshotId || '',
          title: boardTitle,
        });
        input.title = boardTitle;
      } else
        initial = await notebookTemplate(context, input.id, input.sectionId);
    } catch (e) {
      return fail(e.message, e.status || 400, e.code);
    }
    const auto = context.sections.find((s) => s.id === input.sectionId);
    if (auto?.automatic && !context.metadata.section[auto.id])
      await context.setMeta('section', auto.id, {
        automatic: true,
        archivedTitle: auto.title,
      });
    const state = seedState(initial);
    await prepare(
      `INSERT OR IGNORE INTO notebook_pages SELECT ?,?,?,?,?,'note',?,?,1,? WHERE (SELECT COUNT(*) FROM notebook_pages WHERE class_id=? AND learner_id=?)<500 AND (SELECT COALESCE(SUM(length(y_state)),0) FROM notebook_pages WHERE class_id=? AND learner_id=?)+?<=4000000`,
    )
      .bind(
        ...scope,
        input.id,
        input.sectionId,
        title(input.title),
        JSON.stringify(initial),
        state,
        Date.now(),
        ...scope,
        ...scope,
        state.length,
      )
      .run();
    if (
      !(await prepare(
        'SELECT id FROM notebook_pages WHERE class_id=? AND learner_id=? AND id=?',
      )
        .bind(...scope, input.id)
        .first())
    )
      return fail(
        'This notebook has reached its page or storage limit.',
        413,
        'NOTEBOOK_LIMIT',
      );
    if (!context.metadata.page[input.id])
      await context.setMeta('page', input.id, {
        position: Date.now(),
        createdAt: Date.now(),
      });
    return json({ id: input.id }, 201);
  }
  if (kind === 'pages' && parts.length === 4 && ID.test(id || '')) {
    const current = await prepare(
      'SELECT * FROM notebook_pages WHERE class_id=? AND learner_id=? AND id=?',
    )
      .bind(...scope, id)
      .first();
    if (input.action === 'rename') {
      if (!teacher)
        return fail('Only teachers can rename pages.', 403, 'FORBIDDEN');
      if (!current || current.kind !== 'note')
        return fail('Page not found.', 404, 'NOT_FOUND');
      if (!title(input.title) || typeof input.expectedTitle !== 'string')
        return fail('Enter a page name of up to 120 characters.');
      if (
        context.pages.find((page) => page.id === id)?.title !==
        input.expectedTitle
      )
        return fail(
          'This page title changed. Reload before renaming it.',
          409,
          'CONFLICT',
        );
      const changed = await prepare(
        'UPDATE notebook_pages SET title=?,updated_at=? WHERE class_id=? AND learner_id=? AND id=? AND title=?',
      )
        .bind(title(input.title), Date.now(), ...scope, id, current.title)
        .run();
      if (!changed.meta.changes)
        return fail(
          'This page title changed. Reload before renaming it.',
          409,
          'CONFLICT',
        );
      if (context.metadata.page[id]?.title)
        await context.setMeta('page', id, { title: title(input.title) });
      return json({ title: title(input.title) });
    }
    if (input.action === 'move' && teacher) {
      try {
        if (context.sectionUnlocked(input.sectionId).group)
          return fail('Choose a section, rather than a section group.');
      } catch (e) {
        return fail(e.message, e.status || 400, e.code);
      }
      if (current)
        await prepare(
          'UPDATE notebook_pages SET section_id=?,updated_at=? WHERE class_id=? AND learner_id=? AND id=?',
        )
          .bind(input.sectionId, Date.now(), ...scope, id)
          .run();
      else {
        if (
          (
            await prepare(
              'SELECT COUNT(*) AS count FROM notebook_pages WHERE class_id=? AND learner_id=?',
            )
              .bind(...scope)
              .first()
          ).count >= 500
        )
          return fail(
            'This notebook has reached its page limit.',
            413,
            'NOTEBOOK_LIMIT',
          );
        const w = await prepare(
          'SELECT title FROM worksheets WHERE class_id=? AND id=?',
        )
          .bind(classId, id)
          .first();
        if (!w) return fail('Page not found.', 404, 'NOT_FOUND');
        await prepare(
          `INSERT INTO notebook_pages VALUES(?,?,?,?,?,'worksheet',NULL,NULL,1,?) ON CONFLICT(class_id,learner_id,id) DO UPDATE SET section_id=excluded.section_id,updated_at=excluded.updated_at`,
        )
          .bind(...scope, id, input.sectionId, w.title, Date.now())
          .run();
      }
      return json({ ok: true });
    }
    if (!current || current.kind !== 'note')
      return fail('Page not found.', 404, 'NOT_FOUND');
    for (let attempt = 0; attempt < 4; attempt++) {
      const latest = attempt
        ? await prepare(
            'SELECT * FROM notebook_pages WHERE class_id=? AND learner_id=? AND id=?',
          )
            .bind(...scope, id)
            .first()
        : current;
      if (!teacher && notebookBoardReference(JSON.parse(latest.document_json)))
        return fail(
          'Live Boards have their own page. Add notes or files on a separate notebook page.',
          409,
          'BOARD_PAGE',
        );
      let merged,
        createdPages = [];
      try {
        merged = mergeState(latest.y_state, input.update);
        if (
          teacher &&
          (merged.document.content.some((n) => n.type === 'liveBoard') ||
            notebookBoardReference(JSON.parse(latest.document_json)))
        ) {
          merged = separateBoardReferences(latest.y_state, merged);
          // Save every destination before removing any source reference. A
          // failed save leaves the source and its local draft recoverable.
          createdPages = await recoverBoardPages(
            context,
            latest,
            merged.boards,
          );
        }
      } catch (e) {
        return fail(e.message, e.status || 400, e.code);
      }
      const usage = await prepare(
        'SELECT COALESCE(SUM(length(y_state)),0) AS bytes FROM notebook_pages WHERE class_id=? AND learner_id=?',
      )
        .bind(...scope)
        .first();
      if (
        usage.bytes - (latest.y_state?.byteLength || 0) + merged.state.length >
        4000000
      )
        return fail(
          'This notebook is full. Download your draft and start a new notebook.',
          413,
          'NOTEBOOK_LIMIT',
        );
      const updatedAt = Date.now();
      const changed = await prepare(
        'UPDATE notebook_pages SET document_json=?,y_state=?,version=version+1,updated_at=? WHERE class_id=? AND learner_id=? AND id=? AND version=? AND (SELECT COALESCE(SUM(length(y_state)),0) FROM notebook_pages WHERE class_id=? AND learner_id=?)-COALESCE(length(y_state),0)+?<=4000000',
      )
        .bind(
          JSON.stringify(merged.document),
          merged.state,
          updatedAt,
          ...scope,
          id,
          latest.version,
          ...scope,
          merged.state.length,
        )
        .run();
      if (changed.meta.changes) {
        await notebookVersion(context, latest);
        return json({
          version: latest.version + 1,
          updatedAt,
          syncState: encodeState(merged.state),
          ...(createdPages.length ? { createdPages } : {}),
        });
      }
    }
    return fail(
      'Another edit is saving. Your changes remain on this device; retrying will merge them.',
      409,
      'RETRY',
    );
  }
  return fail('You cannot change this notebook structure.', 403, 'FORBIDDEN');
}
