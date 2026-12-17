import { cleanQuizAppearance } from '../dist/quiz-appearance.mjs';
import { hasAccountAccess } from './account-access.mjs';
import { readQuizDraft, saveTeacherQuizDraft } from './quiz-assistant.mjs';
import { planningAvailable } from './planning-assistant.mjs';
import { lessonKey } from '../dist/lesson-feedback-model.mjs';
import { validateQuiz } from './quiz-model.mjs';
import { manageQuizLink } from './quiz-joining.mjs';
import {
  isPoll,
  gradedCount,
  studentQuestion,
  quizAnswerFeedback,
  quizReviewKey,
  normaliseQuizAnswer,
  correctQuizAnswer,
  usesChoiceIndex,
} from '../dist/quiz-types.mjs';
export { validateQuiz } from './quiz-model.mjs';
const text = (v, max, label) => {
  if (typeof v !== 'string' || v.length > max) throw Error(`Check ${label}.`);
  return v.trim();
};
const scoredTotal = (row) => row.graded_total ?? row.total;
const result = (row) => ({
  score: scoredTotal(row) ? row.score : null,
  total: scoredTotal(row),
  itemCount: row.total,
  percentage: scoredTotal(row)
    ? Math.round((row.score / scoredTotal(row)) * 100)
    : null,
  submittedAt: row.submitted_at,
  durationSeconds: Math.max(
    0,
    Math.round((row.submitted_at - row.started_at) / 1000),
  ),
});
const quizScore = (questions, answers) =>
  answers.reduce(
    (score, answer, index) =>
      score + Number(correctQuizAnswer(questions[index], answer)),
    0,
  );
// One vote per enrolled learner: only their first attempt counts, including saved
// progress. Replays, reconnects and duplicate requests cannot multiply votes.
async function pollResults(
  env,
  classId,
  lessonId,
  quiz,
  { teacher, learnerId },
) {
  const questions = JSON.parse(quiz.questions);
  if (!questions.some(isPoll)) return [];
  const visible = new Set(JSON.parse(quiz.poll_results_visible));
  const rows = (
    await env.DB.prepare(
      `SELECT a.learner_id,a.answer_progress,a.answers FROM quiz_attempts a
    JOIN class_students s ON s.class_id=a.class_id AND s.learner_id=a.learner_id
    WHERE a.class_id=? AND a.lesson_id=?
    AND NOT EXISTS(SELECT 1 FROM quiz_attempts earlier WHERE earlier.class_id=a.class_id AND earlier.lesson_id=a.lesson_id AND earlier.learner_id=a.learner_id
      AND (earlier.started_at<a.started_at OR (earlier.started_at=a.started_at AND earlier.rowid<a.rowid)))`,
    )
      .bind(classId, lessonId)
      .all()
  ).results;
  const votes = rows.map((r) => ({
    learnerId: r.learner_id,
    answers: JSON.parse(r.answers || r.answer_progress),
  }));
  return questions.flatMap((q, i) => {
    if (!isPoll(q)) return [];
    const mine = votes.find((v) => v.learnerId === learnerId)?.answers[i],
      responded = Number.isInteger(mine);
    const poll = {
      questionIndex: i,
      prompt: q.prompt,
      options: q.options,
      visible: visible.has(i),
      responded,
    };
    if (teacher || (visible.has(i) && responded)) {
      const counts = q.options.map(
        (_, n) => votes.filter((v) => v.answers[i] === n).length,
      );
      return [
        { ...poll, counts, totalVotes: counts.reduce((a, b) => a + b, 0) },
      ];
    }
    return [poll];
  });
}
export function quizResult(rows) {
  const finished = rows
    .filter((r) => r.submitted_at !== null)
    .sort(
      (a, b) =>
        b.submitted_at - a.submitted_at ||
        b.started_at - a.started_at ||
        b.id.localeCompare(a.id),
    );
  const first = finished.at(-1),
    latest = finished[0],
    best = finished
      .filter((r) => scoredTotal(r) > 0)
      .reduce(
        (a, b) =>
          !a || b.score / scoredTotal(b) > a.score / scoredTotal(a) ? b : a,
        null,
      );
  return {
    status: latest
      ? 'submitted'
      : rows.length
        ? 'in_progress'
        : 'not_submitted',
    attemptCount: finished.length,
    inProgress: rows.some((r) => r.submitted_at === null),
    first: first ? result(first) : null,
    latest: latest ? result(latest) : null,
    best: best ? result(best) : null,
  };
}
// Family queries select only the linked learner's results, never classmates' answers.
export async function quizTimeline(
  env,
  classId,
  { learnerId = null, roster = [] } = {},
) {
  const quizzes = (
    await env.DB.prepare(
      'SELECT lesson_id,title,revision,questions FROM lesson_quizzes WHERE class_id=?',
    )
      .bind(classId)
      .all()
  ).results;
  if (!quizzes.length) return new Map();
  const attempts = (
    await env.DB.prepare(
      `SELECT id,lesson_id,learner_id,learner_name,started_at,submitted_at,score,total,graded_total FROM quiz_attempts WHERE class_id=?${learnerId === null ? '' : ' AND learner_id=?'}`,
    )
      .bind(...(learnerId === null ? [classId] : [classId, learnerId]))
      .all()
  ).results;
  return new Map(
    quizzes.map((q) => {
      const questions = JSON.parse(q.questions),
        rows = attempts.filter((a) => a.lesson_id === q.lesson_id),
        quiz = {
          title: q.title,
          revision: q.revision,
          total: gradedCount(questions),
          itemCount: questions.length,
          pollCount: questions.filter(isPoll).length,
        };
      if (learnerId !== null) quiz.result = quizResult(rows);
      else {
        const names = new Map(rows.map((a) => [a.learner_id, a.learner_name]));
        for (const s of roster) names.set(s.id, s.name);
        quiz.results = [...names]
          .map(([id, name]) => ({
            learnerId: id,
            name,
            ...quizResult(rows.filter((a) => a.learner_id === id)),
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }
      return [q.lesson_id, quiz];
    }),
  );
}
export async function handleLessonQuiz(
  request,
  env,
  user,
  { json, fail, readJSON },
) {
  if (!hasAccountAccess(user))
    return fail('Please sign in.', 401, 'UNAUTHENTICATED');
  const match = new URL(request.url).pathname.match(
    /^\/api\/lesson-quizzes\/classes\/([a-f0-9-]{36})\/lessons\/([a-zA-Z0-9-]{1,80})$/,
  );
  if (!match) return fail('Not found.', 404);
  const [, classId, lessonId] = match,
    teacher = user.requestedRole === 'teacher';
  if (!teacher && user.requestedRole !== 'student')
    return fail(
      'Use your own student account to take a quiz.',
      403,
      'FORBIDDEN',
    );
  const classroom = await env.DB.prepare(
    `SELECT c.id,o.content,o.revision FROM classes c JOIN course_overviews o ON o.class_id=c.id WHERE c.id=? AND c.deleted_at IS NULL AND ${teacher ? '(c.owner_id=? OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?))' : 'EXISTS(SELECT 1 FROM class_students s JOIN learners l ON l.id=s.learner_id WHERE s.class_id=c.id AND l.user_id=?)'}`,
  )
    .bind(...(teacher ? [classId, user.id, user.id] : [classId, user.id]))
    .first();
  if (!classroom) return fail('Class not found.', 404, 'NOT_FOUND');
  const course = JSON.parse(classroom.content),
    lesson = course.lessons.find((l, i) => lessonKey(l, i) === lessonId);
  if (!lesson)
    return fail('Lesson not found. Refresh the timeline.', 404, 'NOT_FOUND');
  const learner = teacher
    ? null
    : await env.DB.prepare(
        'SELECT l.id,l.display_name AS name FROM learners l JOIN class_students s ON s.learner_id=l.id WHERE s.class_id=? AND l.user_id=?',
      )
        .bind(classId, user.id)
        .first();
  const read = () =>
    env.DB.prepare(
      'SELECT * FROM lesson_quizzes WHERE class_id=? AND lesson_id=?',
    )
      .bind(classId, lessonId)
      .first();
  let quiz = await read();
  const attempts = () =>
    env.DB.prepare(
      'SELECT * FROM quiz_attempts WHERE class_id=? AND lesson_id=? AND learner_id=? ORDER BY started_at DESC,id DESC',
    )
      .bind(classId, lessonId, learner.id)
      .all();
  const output = async () => {
    const appearanceContext = { classPalette: course.classPalette || null };
    const ai = teacher
      ? {
          courseRevision: classroom.revision,
          aiAvailable: planningAvailable(env),
          aiDraft: await readQuizDraft(env, classId, lessonId),
        }
      : {};
    if (!quiz)
      return {
        teacher,
        lessonTitle: lesson.title,
        quiz: null,
        revision: 0,
        ...appearanceContext,
        ...ai,
      };
    const questions = JSON.parse(quiz.questions),
      definition = {
        appearance: cleanQuizAppearance(JSON.parse(quiz.appearance)),
        title: quiz.title,
        reflectionPrompt: quiz.reflection_prompt,
        questions: teacher ? questions : questions.map(studentQuestion),
      };
    const base = {
      ...appearanceContext,
      teacher,
      lessonTitle: lesson.title,
      quiz: definition,
      revision: quiz.revision,
      cancelled: lesson.status === 'cancelled',
      polls: await pollResults(env, classId, lessonId, quiz, {
        teacher,
        learnerId: learner?.id,
      }),
    };
    if (teacher)
      return {
        ...base,
        ...ai,
        locked: Boolean(
          await env.DB.prepare(
            'SELECT 1 FROM quiz_attempts WHERE class_id=? AND lesson_id=? LIMIT 1',
          )
            .bind(classId, lessonId)
            .first(),
        ),
      };
    const rows = (await attempts()).results,
      active = rows.find((r) => r.submitted_at === null);
    const progress = active
      ? JSON.parse(active.answer_progress).map((answer, questionIndex) =>
          quizAnswerFeedback(questions[questionIndex], questionIndex, answer),
        )
      : [];
    return {
      ...base,
      result: quizResult(rows),
      active: active?.id || null,
      progress,
      attempts: rows
        .filter((r) => r.submitted_at !== null)
        .map((r) => ({
          id: r.id,
          ...result(r),
          answers: JSON.parse(r.answers),
          reflection: r.reflection,
        })),
      ...(rows.some((r) => r.submitted_at !== null)
        ? { review: questions.map(quizReviewKey) }
        : {}),
    };
  };
  if (request.method === 'GET') return json(await output());
  if (request.method !== 'POST') return fail('Use GET or POST.', 405);
  if (
    request.headers.get('Origin') !== env.APP_ORIGIN ||
    request.headers.get('Sec-Fetch-Site') === 'cross-site'
  )
    return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
  let input;
  try {
    input = await readJSON(request, teacher ? 750000 : 300000);
  } catch {
    return fail('Check the quiz data.', 400, 'INVALID_INPUT');
  }
  const now = Date.now();
  if (teacher) {
    if (['share-link', 'renew-link', 'revoke-link'].includes(input?.action))
      return manageQuizLink(
        env,
        user,
        input,
        { classId, lessonId, classroom, lesson, quiz },
        { json, fail },
      );
    if (input.action === 'poll-results') {
      if (!quiz || input.revision !== quiz.revision)
        return fail('This quiz changed. Reopen its results.', 409, 'CONFLICT');
      const questions = JSON.parse(quiz.questions);
      if (
        !Number.isInteger(input.questionIndex) ||
        !isPoll(questions[input.questionIndex]) ||
        typeof input.visible !== 'boolean'
      )
        return fail(
          'Choose a poll and whether to show its results.',
          400,
          'INVALID_INPUT',
        );
      const visible = new Set(JSON.parse(quiz.poll_results_visible));
      input.visible
        ? visible.add(input.questionIndex)
        : visible.delete(input.questionIndex);
      const saved = await env.DB.prepare(
        'UPDATE lesson_quizzes SET poll_results_visible=? WHERE class_id=? AND lesson_id=? AND revision=? AND poll_results_visible=? RETURNING revision',
      )
        .bind(
          JSON.stringify([...visible].sort((a, b) => a - b)),
          classId,
          lessonId,
          quiz.revision,
          quiz.poll_results_visible,
        )
        .first();
      if (!saved)
        return fail(
          'Poll visibility changed in another window. Refresh the results and try again.',
          409,
          'CONFLICT',
        );
      quiz = await read();
      return json(await output());
    }
    if (input.action === 'save-draft') {
      if (
        !Number.isSafeInteger(input.draftRevision) ||
        input.draftRevision < 0 ||
        input.courseRevision !== classroom.revision ||
        input.revision !== (quiz?.revision || 0)
      )
        return fail(
          'The course or quiz changed. Reopen it before saving a draft.',
          409,
          'CONFLICT',
        );
      let saved;
      try {
        saved = await saveTeacherQuizDraft(
          env,
          user,
          classId,
          lessonId,
          classroom.revision,
          input.revision,
          input.draftRevision,
          input.quiz,
        );
      } catch (e) {
        return fail(e.message, 400, 'INVALID_INPUT');
      }
      if (!saved)
        return fail(
          'The draft changed, or a student started the quiz. Reopen before editing.',
          409,
          'CONFLICT',
        );
      return json(await output());
    }
    if (input.draftRevision !== undefined) {
      const draft = await readQuizDraft(env, classId, lessonId);
      if (
        !draft ||
        draft.revision !== input.draftRevision ||
        draft.courseRevision !== classroom.revision ||
        draft.quizRevision !== (quiz?.revision || 0)
      )
        return fail(
          'The AI draft or course changed. Reopen the quiz and generate a fresh draft before assigning.',
          409,
          'CONFLICT',
        );
    }
    let definition;
    try {
      if (
        input.action !== 'save' ||
        !Number.isSafeInteger(input.revision) ||
        input.revision < 0
      )
        throw Error('Refresh the quiz before saving.');
      definition = validateQuiz(input.quiz);
    } catch (e) {
      return fail(e.message, 400, 'INVALID_INPUT');
    }
    // A started quiz keeps a stable answer key and denominator for every attempt.
    const saved = await env.DB.prepare(
      `INSERT INTO lesson_quizzes(class_id,lesson_id,revision,title,questions,reflection_prompt,updated_by,updated_at,appearance)
      SELECT ?,?,1,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM course_overviews WHERE class_id=? AND revision=?) AND (?=0 OR EXISTS(SELECT 1 FROM lesson_quizzes WHERE class_id=? AND lesson_id=?))
      ON CONFLICT(class_id,lesson_id) DO UPDATE SET revision=lesson_quizzes.revision+1,title=excluded.title,questions=excluded.questions,reflection_prompt=excluded.reflection_prompt,updated_by=excluded.updated_by,updated_at=excluded.updated_at,appearance=excluded.appearance,poll_results_visible='[]'
      WHERE lesson_quizzes.revision=? AND NOT EXISTS(SELECT 1 FROM quiz_attempts WHERE class_id=? AND lesson_id=?) RETURNING revision`,
    )
      .bind(
        classId,
        lessonId,
        definition.title,
        JSON.stringify(definition.questions),
        definition.reflectionPrompt,
        user.id,
        now,
        JSON.stringify(cleanQuizAppearance(definition.appearance)),
        classId,
        classroom.revision,
        input.revision,
        classId,
        lessonId,
        input.revision,
        classId,
        lessonId,
      )
      .first();
    if (!saved)
      return fail(
        'The quiz or course changed, or a student has already started. Refresh before editing. Started quizzes keep their original questions and answer key.',
        409,
        'CONFLICT',
      );
    if (input.draftRevision !== undefined)
      await env.DB.prepare(
        'DELETE FROM quiz_drafts WHERE class_id=? AND lesson_id=? AND revision=?',
      )
        .bind(classId, lessonId, input.draftRevision)
        .run();
    quiz = await read();
    return json(await output());
  }
  if (!quiz)
    return fail('No quiz has been assigned to this lesson.', 404, 'NOT_FOUND');
  if (input.revision !== quiz.revision)
    return fail(
      'The quiz changed. Close and reopen it before starting.',
      409,
      'CONFLICT',
    );
  if (!/^[a-f0-9-]{36}$/.test(input.attemptId || ''))
    return fail('Reopen the quiz and try again.', 400, 'INVALID_INPUT');
  if (!['start', 'submit', 'answer', 'reflection'].includes(input.action))
    return fail('Choose a quiz action.', 400, 'INVALID_INPUT');
  const owned = await env.DB.prepare(
    'SELECT * FROM quiz_attempts WHERE id=? AND class_id=? AND lesson_id=? AND learner_id=?',
  )
    .bind(input.attemptId, classId, lessonId, learner.id)
    .first();
  const questions = JSON.parse(quiz.questions);
  const feedback = (answers) =>
    quizAnswerFeedback(
      questions[input.questionIndex],
      input.questionIndex,
      answers[input.questionIndex],
    );
  let answer;
  if (input.action === 'answer') {
    const question = Number.isInteger(input.questionIndex)
      ? questions[input.questionIndex]
      : null;
    answer = question
      ? normaliseQuizAnswer(
          question,
          usesChoiceIndex(question) ? input.answerIndex : input.answer,
        )
      : null;
    if (answer === null)
      return fail('Choose an answer to this question.', 400, 'INVALID_INPUT');
  }
  if (input.action === 'reflection') {
    if (!owned || owned.submitted_at === null)
      return fail(
        'Complete your quiz before saving a reflection.',
        409,
        'CONFLICT',
      );
    let reflection;
    try {
      reflection = text(input.reflection, 2000, 'your reflection');
    } catch (e) {
      return fail(e.message, 400, 'INVALID_INPUT');
    }
    await env.DB.prepare(
      'UPDATE quiz_attempts SET reflection=? WHERE id=? AND learner_id=? AND submitted_at IS NOT NULL',
    )
      .bind(reflection, owned.id, learner.id)
      .run();
    return json(await output());
  }
  if (owned?.submitted_at !== null && owned)
    return json({
      ...(await output()),
      ...(input.action === 'answer'
        ? { feedback: feedback(JSON.parse(owned.answers)) }
        : {}),
    });
  if (lesson.status === 'cancelled')
    return fail(
      'This lesson is cancelled. Your previous quiz results are still available.',
      409,
      'LESSON_CANCELLED',
    );
  if (input.action === 'start') {
    const graded = gradedCount(questions);
    const inserted = await env.DB.prepare(
      `INSERT INTO quiz_attempts(id,class_id,lesson_id,learner_id,learner_name,quiz_revision,started_at,total,graded_total)
      SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM lesson_quizzes WHERE class_id=? AND lesson_id=? AND revision=?) AND EXISTS(SELECT 1 FROM course_overviews WHERE class_id=? AND revision=?)
      AND (SELECT count(*) FROM quiz_attempts WHERE class_id=? AND lesson_id=? AND learner_id=?)<? ON CONFLICT DO NOTHING RETURNING id`,
    )
      .bind(
        input.attemptId,
        classId,
        lessonId,
        learner.id,
        learner.name,
        quiz.revision,
        now,
        questions.length,
        graded,
        classId,
        lessonId,
        quiz.revision,
        classId,
        classroom.revision,
        classId,
        lessonId,
        learner.id,
        graded ? 20 : 1,
      )
      .first();
    if (
      !inserted &&
      !graded &&
      (await attempts()).results.some((r) => r.submitted_at !== null)
    )
      return json(await output());
    if (
      !inserted &&
      !(await attempts()).results.some((r) => r.submitted_at === null)
    )
      return fail(
        'This quiz has reached 20 attempts or has changed. Refresh to see your results.',
        409,
        'ATTEMPT_LIMIT',
      );
  } else if (input.action === 'answer') {
    if (!owned)
      return fail(
        'Start the quiz from your own student account first.',
        404,
        'NOT_FOUND',
      );
    const progress = JSON.parse(owned.answer_progress);
    // An answer is committed before its key is revealed. The compare-and-swap also
    // prevents concurrent tabs and older batch clients from replacing that answer.
    if (input.questionIndex > progress.length)
      return fail('Submit the current question first.', 409, 'CONFLICT');
    if (input.questionIndex === progress.length) {
      const answers = [...progress, answer],
        complete = answers.length === questions.length;
      const score = complete ? quizScore(questions, answers) : null;
      const saved = await env.DB.prepare(
        `UPDATE quiz_attempts SET answer_progress=?,submitted_at=?,score=?,answers=? WHERE id=? AND learner_id=? AND submitted_at IS NULL AND answer_progress=?
        AND EXISTS(SELECT 1 FROM course_overviews WHERE class_id=? AND revision=?) RETURNING id`,
      )
        .bind(
          JSON.stringify(answers),
          complete ? now : null,
          score,
          complete ? JSON.stringify(answers) : null,
          owned.id,
          learner.id,
          owned.answer_progress,
          classId,
          classroom.revision,
        )
        .first();
      if (!saved) {
        const current = await env.DB.prepare(
          'SELECT answer_progress,answers FROM quiz_attempts WHERE id=? AND learner_id=?',
        )
          .bind(owned.id, learner.id)
          .first();
        const recorded = JSON.parse(current.answers || current.answer_progress);
        if (recorded[input.questionIndex] === undefined)
          return fail(
            'The course changed. Reopen the quiz before submitting.',
            409,
            'CONFLICT',
          );
        return json({ ...(await output()), feedback: feedback(recorded) });
      }
      return json({ ...(await output()), feedback: feedback(answers) });
    }
    return json({ ...(await output()), feedback: feedback(progress) });
  } else {
    if (!owned)
      return fail(
        'Start the quiz from your own student account first.',
        404,
        'NOT_FOUND',
      );
    if (JSON.parse(owned.answer_progress).length)
      return fail(
        'Continue submitting each question to finish this attempt.',
        409,
        'CONFLICT',
      );
    let answers, reflection;
    try {
      answers = input.answers;
      reflection = text(input.reflection, 2000, 'your reflection', true);
      if (!Array.isArray(answers) || answers.length !== questions.length)
        throw Error('Answer every question before submitting.');
      answers = answers.map((a, i) => normaliseQuizAnswer(questions[i], a));
      if (answers.includes(null))
        throw Error('Answer every question before submitting.');
    } catch (e) {
      return fail(e.message, 400, 'INVALID_INPUT');
    }
    const score = quizScore(questions, answers);
    const saved = await env.DB.prepare(
      `UPDATE quiz_attempts SET submitted_at=?,score=?,answers=?,reflection=? WHERE id=? AND learner_id=? AND submitted_at IS NULL AND answer_progress='[]'
      AND EXISTS(SELECT 1 FROM course_overviews WHERE class_id=? AND revision=?) RETURNING id`,
    )
      .bind(
        now,
        score,
        JSON.stringify(answers),
        reflection,
        owned.id,
        learner.id,
        classId,
        classroom.revision,
      )
      .first();
    if (!saved) {
      const retry = await env.DB.prepare(
        'SELECT submitted_at FROM quiz_attempts WHERE id=? AND learner_id=?',
      )
        .bind(owned.id, learner.id)
        .first();
      if (retry?.submitted_at === null)
        return fail(
          'The course changed. Reopen the quiz before submitting.',
          409,
          'CONFLICT',
        );
    }
  }
  return json(await output());
}
