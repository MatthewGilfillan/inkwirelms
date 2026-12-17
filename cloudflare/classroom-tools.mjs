import {
  changeRibbonTool,
  visibleTools,
  submitResponse,
} from './classroom-ribbon.mjs';
import { hasAccountAccess } from './account-access.mjs';
import { cleanBoardMarks, changeTimer } from '../src/classroom-model.mjs';
import { notebookContext } from './notebook-organization.mjs';
import { seedState } from '../src/notebook-sync.mjs';
import { limitClassAction } from './classes.mjs';
const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
const issue = (message, status = 400) =>
  Object.assign(Error(message), { status });
const ID = /^[a-f0-9-]{36}$/;
async function inputFor(request, user, env) {
  if (
    request.headers.get('Origin') !== env.APP_ORIGIN ||
    request.headers.get('Sec-Fetch-Site') === 'cross-site'
  )
    throw issue('Invalid request origin.', 403);
  let bytes = 0,
    text = '';
  const reader = request.body?.getReader(),
    decoder = new TextDecoder();
  if (!reader) throw issue('Missing request.');
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 420000) {
      await reader.cancel();
      throw issue('This request is too large.', 413);
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw issue('Invalid request.');
  }
  if (body?.expectedUserId !== user.id)
    throw issue('Your signed-in account changed. Reload the classroom.', 401);
  return body;
}
async function scope(env, user, cid) {
  if (!hasAccountAccess(user))
    throw issue('Sign in to use the classroom.', 401);
  if (!ID.test(cid || '')) throw issue('Class not found.', 404);
  const c = await env.DB.prepare(
    'SELECT id,name,owner_id FROM classes WHERE id=? AND deleted_at IS NULL',
  )
    .bind(cid)
    .first();
  if (!c) throw issue('Class not found.', 404);
  const teacher =
    user.requestedRole === 'teacher' &&
    (c.owner_id === user.id ||
      !!(await env.DB.prepare(
        'SELECT user_id FROM class_teachers WHERE class_id=? AND user_id=?',
      )
        .bind(cid, user.id)
        .first()));
  const roster = (
    await env.DB.prepare(
      'SELECT l.id,l.display_name AS name,l.user_id FROM learners l JOIN class_students s ON s.learner_id=l.id WHERE s.class_id=? ORDER BY l.display_name,l.id',
    )
      .bind(cid)
      .all()
  ).results;
  const own =
    user.requestedRole === 'student'
      ? roster.filter((l) => l.user_id === user.id)
      : user.requestedRole === 'parent'
        ? (
            await env.DB.prepare(
              'SELECT l.id,l.display_name AS name FROM learners l JOIN class_students s ON s.learner_id=l.id JOIN learner_parents p ON p.learner_id=l.id WHERE s.class_id=? AND p.parent_id=?',
            )
              .bind(cid, user.id)
              .all()
          ).results
        : [];
  if (!teacher && !own.length) throw issue('Class not found.', 404);
  return { teacher, roster, own, className: c.name };
}
const summary = (s) => ({
  id: s.id,
  title: s.title,
  prompt: s.prompt,
  phase: s.phase,
  lessonId: s.lesson_id,
  sectionId: s.section_id,
  createdAt: s.created_at,
  collectedAt: s.collected_at,
});
async function deliver(env, user, cid, session, roster) {
  for (const learner of roster) {
    const ctx = await notebookContext(env, user, cid, learner.id);
    let section =
      ctx.sections.find((s) => s.id === session.section_id && !s.group) ||
      ctx.sections.find(
        (s) =>
          !s.group && session.lesson_id && s.lessonId === session.lesson_id,
      ) ||
      ctx.sections.find(
        (s) =>
          s.title.trim().toLowerCase() ===
            session.section_title.trim().toLowerCase() && !s.group,
      );
    if (section) ctx.sectionUnlocked(section.id);
    else {
      if (ctx.sections.length >= 50)
        throw issue(
          'A student notebook has reached its section limit. Make space, then retry.',
          409,
        );
      await env.DB.prepare(
        'INSERT OR IGNORE INTO notebook_sections VALUES(?,?,?,?,?)',
      )
        .bind(
          cid,
          learner.id,
          session.section_id,
          session.section_title,
          Date.now(),
        )
        .run();
      section = { id: session.section_id };
    }
    const exists = await env.DB.prepare(
      'SELECT id FROM notebook_pages WHERE class_id=? AND learner_id=? AND id=?',
    )
      .bind(cid, learner.id, session.id)
      .first();
    if (!exists) {
      if (ctx.pages.length >= 500)
        throw issue(
          'A student notebook has reached its page limit. Make space, then retry.',
          409,
        );
      const document = {
          type: 'doc',
          content: [
            {
              type: 'smallWhiteboard',
              attrs: {
                classId: cid,
                sessionId: session.id,
                title: session.title,
                x: 24,
                y: 24,
                width: 880,
                height: 600,
              },
            },
            { type: 'paragraph' },
          ],
        },
        state = seedState(document);
      const result = await env.DB.prepare(
        "INSERT OR IGNORE INTO notebook_pages SELECT ?,?,?,?,?,'note',?,?,1,? WHERE (SELECT COALESCE(SUM(length(y_state)),0) FROM notebook_pages WHERE class_id=? AND learner_id=?)+?<=4000000",
      )
        .bind(
          cid,
          learner.id,
          session.id,
          section.id,
          session.title,
          JSON.stringify(document),
          state,
          Date.now(),
          cid,
          learner.id,
          state.length,
        )
        .run();
      if (!result.meta.changes)
        throw issue('A student notebook is full. Make space, then retry.', 409);
    }
    await env.DB.prepare(
      'INSERT OR IGNORE INTO small_whiteboard_responses(session_id,learner_id,updated_at) VALUES(?,?,?)',
    )
      .bind(session.id, learner.id, Date.now())
      .run();
  }
  await env.DB.prepare(
    "UPDATE small_whiteboard_sessions SET phase='open' WHERE id=? AND phase='preparing'",
  )
    .bind(session.id)
    .run();
}
export async function handleClassroomTools(request, env, user) {
  try {
    const url = new URL(request.url),
      [cid, kind, id, action] = url.pathname
        .replace(/^\/api\/classroom\/classes\/?/, '')
        .split('/'),
      s = await scope(env, user, cid),
      now = Date.now();
    if (request.method === 'GET' && !kind) {
      const tools = await env.DB.prepare(
        'SELECT state_json,revision FROM classroom_tools WHERE class_id=?',
      )
        .bind(cid)
        .first();
      const sessions = (
        await env.DB.prepare(
          "SELECT id,title,prompt,phase,lesson_id,section_id,created_at,collected_at FROM small_whiteboard_sessions WHERE class_id=? AND (?=1 OR phase!='preparing') ORDER BY created_at DESC LIMIT 100",
        )
          .bind(cid, s.teacher ? 1 : 0)
          .all()
      ).results;
      return json({
        userId: user.id,
        teacher: s.teacher,
        className: s.className,
        serverNow: now,
        canRespond: user.requestedRole === 'student',
        tools: visibleTools(tools ? JSON.parse(tools.state_json) : {}, s.own),
        revision: tools?.revision || 0,
        learners: (s.teacher ? s.roster : s.own).map(({ id, name }) => ({
          id,
          name,
        })),
        sessions: sessions.map(summary),
      });
    }
    if (kind === 'whiteboards' && ID.test(id || '')) {
      const session = await env.DB.prepare(
        'SELECT * FROM small_whiteboard_sessions WHERE id=? AND class_id=?',
      )
        .bind(id, cid)
        .first();
      if (!session || (!s.teacher && session.phase === 'preparing'))
        throw issue('Whiteboard not found.', 404);
      if (request.method === 'GET') {
        const rows = (
          await env.DB.prepare(
            'SELECT r.learner_id AS learnerId,l.display_name AS name,r.marks_json,r.revision,r.updated_at AS updatedAt FROM small_whiteboard_responses r JOIN learners l ON l.id=r.learner_id JOIN class_students cs ON cs.class_id=? AND cs.learner_id=l.id WHERE r.session_id=?',
          )
            .bind(cid, id)
            .all()
        ).results.filter(
          (row) => s.teacher || s.own.some((l) => l.id === row.learnerId),
        );
        return json({
          session: { ...summary(session), background: session.background },
          userId: user.id,
          teacher: s.teacher,
          canWrite:
            !s.teacher &&
            user.requestedRole === 'student' &&
            session.phase === 'open',
          responses: rows.map(({ marks_json, ...r }) => ({
            ...r,
            marks: JSON.parse(marks_json),
          })),
        });
      }
      if (request.method !== 'POST') throw issue('Not found.', 404);
      const input = await inputFor(request, user, env);
      if (!(await limitClassAction(env, user.id, 'small-whiteboard', 600)))
        throw issue('Please wait a moment before saving again.', 429);
      if (action === 'collect') {
        if (!s.teacher)
          throw issue('Only teachers can collect whiteboards.', 403);
        // The phase change and every save predicate serialize in the same database.
        // Collected sessions can never be reopened: redeploy creates a NEW session.
        await env.DB.prepare(
          "UPDATE small_whiteboard_sessions SET phase='collected',collected_at=? WHERE id=? AND phase='open'",
        )
          .bind(now, id)
          .run();
        const current = await env.DB.prepare(
          'SELECT phase,collected_at FROM small_whiteboard_sessions WHERE id=?',
        )
          .bind(id)
          .first();
        if (current.phase === 'preparing')
          throw issue(
            'Finish handing out the whiteboards before collecting them.',
            409,
          );
        return json({
          phase: current.phase,
          collectedAt: current.collected_at,
        });
      }
      if (action === 'save') {
        if (
          s.teacher ||
          user.requestedRole !== 'student' ||
          !s.own.some((l) => l.id === input.learnerId)
        )
          throw issue('You can change only your own whiteboard.', 403);
        let marks;
        try {
          marks = cleanBoardMarks(input.marks);
        } catch (e) {
          throw issue(e.message);
        }
        if (!Number.isInteger(input.revision) || input.revision < 0)
          throw issue('Reload the whiteboard.');
        const changed = await env.DB.prepare(
          "UPDATE small_whiteboard_responses SET marks_json=?,revision=revision+1,updated_at=? WHERE session_id=? AND learner_id=? AND revision=? AND EXISTS(SELECT 1 FROM small_whiteboard_sessions WHERE id=? AND phase='open')",
        )
          .bind(
            JSON.stringify(marks),
            now,
            id,
            input.learnerId,
            input.revision,
            id,
          )
          .run();
        if (!changed.meta.changes)
          throw issue(
            'This board was collected or changed in another window. Your unsaved copy can still be downloaded.',
            409,
          );
        return json({ revision: input.revision + 1, updatedAt: now });
      }
      throw issue('Not found.', 404);
    }
    if (request.method === 'GET' && kind === 'sections' && s.teacher) {
      const ctx = await notebookContext(env, user, cid, 'teacher');
      return json({
        sections: ctx.sections
          .filter((section) => !section.group)
          .map(({ id, title, lessonId }) => ({ id, title, lessonId })),
      });
    }
    if (request.method === 'POST' && kind === 'respond') {
      const input = await inputFor(request, user, env);
      const student = s.own.find((learner) => learner.id === input.learnerId);
      if (user.requestedRole !== 'student' || !student)
        throw issue('Only enrolled students can respond.', 403);
      if (!ID.test(input.id || '')) throw issue('Invalid activity.');
      if (!(await limitClassAction(env, user.id, 'classroom-response', 120)))
        throw issue('Please wait a moment.', 429);
      await submitResponse(env.DB, cid, student, input, now);
      return json({ saved: true });
    }
    if (request.method !== 'POST') throw issue('Not found.', 404);
    if (!s.teacher) throw issue('Only teachers can use these controls.', 403);
    const input = await inputFor(request, user, env);
    if (!(await limitClassAction(env, user.id, 'classroom-tools', 180)))
      throw issue('Please wait a moment.', 429);
    if (kind === 'whiteboards' && !id) {
      if (
        !ID.test(input.id || '') ||
        typeof input.title !== 'string' ||
        !input.title.trim() ||
        input.title.length > 120 ||
        typeof input.prompt !== 'string' ||
        input.prompt.length > 2000
      )
        throw issue('Add a title and a short prompt.');
      if (s.roster.length > 60)
        throw issue(
          'Small whiteboards currently support classes of up to 60 students.',
        );
      let session = await env.DB.prepare(
        'SELECT * FROM small_whiteboard_sessions WHERE id=?',
      )
        .bind(input.id)
        .first();
      if (session) {
        if (session.class_id !== cid || session.created_by !== user.id)
          throw issue('Use a new activity identifier.', 409);
        if (session.phase !== 'preparing')
          return json({
            session: summary(session),
            delivered: s.roster.length,
          });
      } else {
        const background = input.background || '';
        if (
          typeof background !== 'string' ||
          background.length > 300000 ||
          (background &&
            !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(background))
        )
          throw issue('Choose a smaller PNG or JPEG background.', 413);
        if (
          (
            await env.DB.prepare(
              'SELECT COUNT(*) AS n FROM small_whiteboard_sessions WHERE class_id=?',
            )
              .bind(cid)
              .first()
          ).n >= 100
        )
          throw issue(
            'This class has reached its whiteboard activity limit.',
            413,
          );
        const ctx = await notebookContext(env, user, cid, 'teacher');
        const requestedLesson =
          input.lessonId &&
          ctx.course?.lessons?.find((l) => l.id === input.lessonId);
        const lessonSection =
          requestedLesson &&
          ctx.sections.find(
            (section) => section.lessonId === input.lessonId && !section.group,
          );
        let section = input.sectionId
          ? ctx.sectionUnlocked(input.sectionId)
          : lessonSection
            ? ctx.sectionUnlocked(lessonSection.id)
            : requestedLesson
              ? {
                  id: 'lesson-' + input.lessonId,
                  title: requestedLesson.title || 'Lesson',
                  lessonId: input.lessonId,
                }
              : { id: crypto.randomUUID(), title: 'Small whiteboards' };
        if (section.group) throw issue('Choose a notebook section.');
        let lessonId = section.lessonId || null;
        if (input.lessonId) {
          if (section.lessonId && section.lessonId !== input.lessonId)
            throw issue('Choose the matching lesson section.');
          if (!requestedLesson) throw issue('Lesson not found.', 404);
          lessonId = input.lessonId;
        }
        await env.DB.prepare(
          "INSERT OR IGNORE INTO small_whiteboard_sessions(id,class_id,lesson_id,section_id,section_title,title,prompt,background,phase,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,'preparing',?,?)",
        )
          .bind(
            input.id,
            cid,
            lessonId,
            section.id,
            section.title,
            input.title.trim(),
            input.prompt,
            background,
            user.id,
            now,
          )
          .run();
        session = await env.DB.prepare(
          'SELECT * FROM small_whiteboard_sessions WHERE id=?',
        )
          .bind(input.id)
          .first();
        if (session.class_id !== cid || session.created_by !== user.id)
          throw issue('Use a new activity identifier.', 409);
        if (session.phase !== 'preparing')
          return json({
            session: summary(session),
            delivered: s.roster.length,
          });
      }
      await deliver(env, user, cid, session, s.roster);
      return json(
        {
          session: { ...summary(session), phase: 'open' },
          delivered: s.roster.length,
        },
        201,
      );
    }
    if (kind === 'tools') {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO classroom_tools(class_id,updated_at) VALUES(?,?)',
      )
        .bind(cid, now)
        .run();
      const current = await env.DB.prepare(
        'SELECT * FROM classroom_tools WHERE class_id=?',
      )
        .bind(cid)
        .first();
      if (input.revision !== current.revision)
        throw issue(
          'The classroom tools changed in another window. Try again.',
          409,
        );
      const state = JSON.parse(current.state_json);
      if (input.tool === 'timer') {
        try {
          state.timer = changeTimer(
            state.timer,
            input.action,
            input.seconds,
            now,
          );
        } catch (e) {
          throw issue(e.message);
        }
      } else if (input.tool === 'dice') {
        if (
          !Number.isInteger(input.count) ||
          input.count < 1 ||
          input.count > 3
        )
          throw issue('Choose one, two or three dice.');
        const random = new Uint32Array(input.count);
        crypto.getRandomValues(random);
        state.dice = {
          values: [...random].map((x) => Math.floor((x / 4294967296) * 6) + 1),
          rolledAt: now,
        };
      } else changeRibbonTool(state, input, s.roster, now);
      const changed = await env.DB.prepare(
        'UPDATE classroom_tools SET state_json=?,revision=revision+1,updated_at=? WHERE class_id=? AND revision=?',
      )
        .bind(JSON.stringify(state), now, cid, current.revision)
        .run();
      if (!changed.meta.changes)
        throw issue('The classroom tools changed. Try again.', 409);
      return json({
        tools: visibleTools(state),
        revision: current.revision + 1,
        serverNow: now,
      });
    }
    throw issue('Not found.', 404);
  } catch (e) {
    return json(
      {
        message: e.status
          ? e.message
          : 'The classroom could not save this change. Please try again.',
      },
      e.status || 500,
    );
  }
}
