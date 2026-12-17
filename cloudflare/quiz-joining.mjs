import { hasAccountAccess } from './account-access.mjs';
import { lessonKey } from '../dist/lesson-feedback-model.mjs';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const normaliseQuizCode = (value) =>
  typeof value === 'string' && value.length <= 32
    ? value.toUpperCase().replace(/[\s-]/g, '')
    : '';
const validCode = (code) => /^[A-HJ-NP-Z2-9]{8}$/.test(code);
const freshCode = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(8)),
    (n) => alphabet[n % alphabet.length],
  ).join('');
const shared = (row) => ({
  code: row.code,
  expiresAt: row.expires_at,
  revision: row.quiz_revision,
});

// Called only after lesson-quizzes has verified the class teacher and origin.
export async function manageQuizLink(
  env,
  user,
  input,
  { classId, lessonId, classroom, lesson, quiz },
  { json, fail },
) {
  if (!quiz)
    return fail('Assign this quiz before sharing it.', 409, 'NOT_ASSIGNED');
  if (
    input.revision !== quiz.revision ||
    input.courseRevision !== classroom.revision
  )
    return fail(
      'The quiz or lesson changed. Reopen it before sharing.',
      409,
      'CONFLICT',
    );
  const current = await env.DB.prepare(
    'SELECT * FROM quiz_join_links WHERE class_id=? AND lesson_id=?',
  )
    .bind(classId, lessonId)
    .first();
  const now = Date.now();
  if (input.action === 'revoke-link') {
    if (!current) return json({ share: null });
    if (input.code !== current.code)
      return fail(
        'The code changed in another window. Close and reopen Share quiz.',
        409,
        'CONFLICT',
      );
    const removed = await env.DB.prepare(
      'DELETE FROM quiz_join_links WHERE class_id=? AND lesson_id=? AND code=? RETURNING code',
    )
      .bind(classId, lessonId, current.code)
      .first();
    if (!removed)
      return fail(
        'The code changed. Close and reopen Share quiz.',
        409,
        'CONFLICT',
      );
    return json({ share: null });
  }
  if (lesson.status === 'cancelled')
    return fail(
      'This lesson is cancelled. It cannot be shared.',
      409,
      'LESSON_CANCELLED',
    );
  if (
    input.action === 'share-link' &&
    current?.quiz_revision === quiz.revision &&
    current.expires_at > now
  )
    return json({ share: shared(current) });
  if (
    input.action === 'renew-link' &&
    (!current || input.code !== current.code)
  )
    return fail(
      'The code changed in another window. Close and reopen Share quiz.',
      409,
      'CONFLICT',
    );
  for (let retry = 0; retry < 3; retry++) {
    try {
      const row = await env.DB.prepare(
        `INSERT INTO quiz_join_links(class_id,lesson_id,code,quiz_revision,created_by,created_at,expires_at)
        SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM lesson_quizzes WHERE class_id=? AND lesson_id=? AND revision=?)
        AND EXISTS(SELECT 1 FROM course_overviews WHERE class_id=? AND revision=?)
        ON CONFLICT(class_id,lesson_id) DO UPDATE SET code=excluded.code,quiz_revision=excluded.quiz_revision,created_by=excluded.created_by,created_at=excluded.created_at,expires_at=excluded.expires_at
        WHERE quiz_join_links.code=? RETURNING *`,
      )
        .bind(
          classId,
          lessonId,
          freshCode(),
          quiz.revision,
          user.id,
          now,
          now + 7 * 86400000,
          classId,
          lessonId,
          quiz.revision,
          classId,
          classroom.revision,
          current?.code || '',
        )
        .first();
      if (row) return json({ share: shared(row) });
      return fail(
        'The quiz or code changed. Close and reopen Share quiz.',
        409,
        'CONFLICT',
      );
    } catch (error) {
      if (!/UNIQUE constraint failed: quiz_join_links.code/.test(error.message))
        throw error;
    }
  }
  return fail(
    'A code could not be created. Please try again.',
    503,
    'UNAVAILABLE',
  );
}

export async function handleQuizJoin(
  request,
  env,
  user,
  { json, fail, readJSON },
) {
  if (!hasAccountAccess(user))
    return fail(
      'Sign in with your student account to join.',
      401,
      'UNAUTHENTICATED',
    );
  if (user.requestedRole !== 'student')
    return fail(
      'Use the student account enrolled in this class. Teachers can use Preview game in Quiz studio.',
      403,
      'STUDENT_REQUIRED',
    );
  if (request.method !== 'POST') return fail('Use POST.', 405);
  if (
    request.headers.get('Origin') !== env.APP_ORIGIN ||
    request.headers.get('Sec-Fetch-Site') === 'cross-site'
  )
    return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
  const now = Date.now(),
    period = Math.floor(now / 900000);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`quiz-join:${user.id}:${period}`),
  );
  const key = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  const allowed = await env.DB.prepare(
    `INSERT INTO email_action_limits(key,count,expires_at) VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET count=count+1 WHERE count<30 RETURNING count`,
  )
    .bind(key, (period + 2) * 900000)
    .first();
  if (!allowed)
    return fail(
      'Too many code checks. Please try again in 15 minutes.',
      429,
      'RATE_LIMITED',
    );
  let input;
  try {
    input = await readJSON(request, 1024);
  } catch {
    return fail('Enter the eight-character game code.', 400, 'INVALID_INPUT');
  }
  const code = normaliseQuizCode(input?.code);
  if (!validCode(code))
    return fail('Enter the eight-character game code.', 400, 'INVALID_INPUT');
  // No title, roster or answer key is returned until membership is established.
  const row = await env.DB.prepare(
    `SELECT j.class_id,j.lesson_id,q.title,o.content FROM quiz_join_links j
    JOIN lesson_quizzes q ON q.class_id=j.class_id AND q.lesson_id=j.lesson_id AND q.revision=j.quiz_revision
    JOIN classes c ON c.id=j.class_id AND c.deleted_at IS NULL
    JOIN course_overviews o ON o.class_id=c.id
    WHERE j.code=? AND j.expires_at>? AND EXISTS(SELECT 1 FROM class_students s JOIN learners l ON l.id=s.learner_id WHERE s.class_id=c.id AND l.user_id=?)`,
  )
    .bind(code, now, user.id)
    .first();
  const lesson =
    row &&
    JSON.parse(row.content).lessons.find(
      (l, i) => lessonKey(l, i) === row.lesson_id,
    );
  if (!lesson || lesson.status === 'cancelled')
    return fail(
      'This code is unavailable for your account. Check the code and use the student account enrolled in this class, or ask your teacher for a new link.',
      404,
      'NOT_FOUND',
    );
  return json({
    classId: row.class_id,
    lessonId: row.lesson_id,
    title: row.title,
  });
}
