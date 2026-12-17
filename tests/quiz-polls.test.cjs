const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  fixture,
  users,
  definition,
  cid,
} = require('./helpers/quiz-fixture.cjs');
const poll = {
  type: 'poll',
  prompt: 'Which character would you like to discuss?',
  options: ['Opal', 'Gloria', 'Both'],
};
const mixed = {
  title: 'Reading and discussion',
  reflectionPrompt: '',
  questions: [poll, definition.questions[0]],
};
const pure = {
  title: 'Our class poll',
  reflectionPrompt: '',
  questions: [poll],
};
async function state(response, status = 200) {
  assert.equal(response.status, status);
  return response.json();
}
async function assign(f, quiz) {
  return state(await f.request(users.t, { action: 'save', revision: 0, quiz }));
}
async function start(f, user = users.sa) {
  const attemptId = crypto.randomUUID();
  await state(
    await f.request(user, { action: 'start', revision: 1, attemptId }),
  );
  return attemptId;
}
const vote = (f, user, attemptId, answerIndex = 0, questionIndex = 0) =>
  f.request(user, {
    action: 'answer',
    revision: 1,
    attemptId,
    answerIndex,
    questionIndex,
  });
const reveal = (f, visible = true, user = users.t, revision = 1) =>
  f.request(user, {
    action: 'poll-results',
    revision,
    questionIndex: 0,
    visible,
  });

test('polls validate two to six choices and never retain answer keys or scoring explanations', async () => {
  const { validateQuiz } = await import('../cloudflare/quiz-model.mjs');
  const cleaned = validateQuiz({
    ...pure,
    questions: [
      {
        ...poll,
        correctIndex: 0,
        explanation: 'This must not be treated as a fact.',
      },
    ],
  });
  assert.deepEqual(cleaned.questions, [poll]);
  assert.equal(
    validateQuiz({
      ...pure,
      questions: [{ ...poll, options: ['A', 'B', 'C', 'D', 'E', 'F'] }],
    }).questions[0].options.length,
    6,
  );
  for (const options of [
    ['A'],
    ['A', 'A'],
    ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
    ['A', ' '],
  ])
    assert.throws(() =>
      validateQuiz({ ...pure, questions: [{ ...poll, options }] }),
    );
  assert.throws(() =>
    validateQuiz({ ...pure, questions: [{ ...poll, type: 'invented' }] }),
  );
});

test('mixed quizzes persist neutral responses, resume safely and score only academic questions', async () => {
  const f = await fixture();
  try {
    await assign(f, mixed);
    const id = await start(f);
    let s = await state(await vote(f, users.sa, id, 2));
    assert.deepEqual(s.feedback, {
      type: 'poll',
      questionIndex: 0,
      answerIndex: 2,
    });
    assert.equal(s.polls[0].counts, undefined);
    assert.equal(s.result.first, null);
    s = await state(await f.request(users.sa));
    assert.deepEqual(s.progress, [
      { type: 'poll', questionIndex: 0, answerIndex: 2 },
    ]);
    assert.equal(s.quiz.questions[1].correctIndex, undefined);
    s = await state(await vote(f, users.sa, id, 0, 1));
    assert.equal(s.result.first.score, 1);
    assert.equal(s.result.first.total, 1);
    assert.equal(s.result.first.itemCount, 2);
    assert.equal(s.result.first.percentage, 100);
    assert.deepEqual(s.review[0], { type: 'poll' });
    const timeline = await state(
      await f.timeline(users.pa, 'overview?learnerId=a'),
    );
    const q = timeline.course.lessons[0].quiz;
    assert.equal(q.total, 1);
    assert.equal(q.pollCount, 1);
    assert.equal(q.result.first.total, 1);
  } finally {
    f.db.close();
  }
});

test('only teachers can reveal aggregate counts, and students must respond before seeing them', async () => {
  const f = await fixture();
  try {
    await assign(f, pure);
    const id = await start(f);
    await vote(f, users.sa, id, 1);
    let t = await state(await f.request(users.t));
    assert.deepEqual(t.polls[0].counts, [0, 1, 0]);
    assert.equal(t.polls[0].totalVotes, 1);
    assert.equal(
      (await state(await f.request(users.sa))).polls[0].counts,
      undefined,
    );
    assert.notEqual((await reveal(f, true, users.sa)).status, 200);
    assert.equal((await reveal(f, true, users.pa)).status, 403);
    assert.equal((await reveal(f, true, users.u)).status, 404);
    assert.equal((await reveal(f, true, users.t, 0)).status, 409);
    assert.equal(
      (
        await f.request(
          users.t,
          {
            action: 'poll-results',
            revision: 1,
            questionIndex: 0,
            visible: true,
          },
          'legacy-1',
          { Origin: 'https://evil.invalid' },
        )
      ).status,
      403,
    );
    await state(await reveal(f));
    const a = (await state(await f.request(users.sa))).polls[0],
      b = (await state(await f.request(users.sb))).polls[0];
    assert.deepEqual(a.counts, [0, 1, 0]);
    assert.equal(a.totalVotes, 1);
    assert.equal(b.counts, undefined);
    assert.equal(b.responded, false);
    assert.deepEqual(
      Object.keys(a).sort(),
      [
        'questionIndex',
        'prompt',
        'options',
        'visible',
        'responded',
        'counts',
        'totalVotes',
      ].sort(),
      'no learner identities in aggregate results',
    );
    await state(await reveal(f, false));
    assert.equal(
      (await state(await f.request(users.sa))).polls[0].counts,
      undefined,
    );
    f.db.prepare('DELETE FROM class_students WHERE learner_id=?').run('a');
    t = await state(await f.request(users.t));
    assert.equal(
      t.polls[0].totalVotes,
      0,
      'unenrolled learners do not contribute to class totals',
    );
  } finally {
    f.db.close();
  }
});

test('duplicate submissions, concurrent windows and quiz replays count one first vote per learner', async () => {
  const f = await fixture();
  try {
    await assign(f, mixed);
    const id = await start(f);
    const replies = await Promise.all([
      vote(f, users.sa, id, 1),
      vote(f, users.sa, id, 2),
    ]);
    const values = await Promise.all(replies.map((r) => state(r)));
    assert.equal(
      values[0].feedback.answerIndex,
      values[1].feedback.answerIndex,
    );
    const chosen = values[0].feedback.answerIndex;
    await state(await vote(f, users.sa, id, 0, 1));
    await state(await vote(f, users.sa, id, 0));
    const replay = await start(f);
    await state(await vote(f, users.sa, replay, 0));
    await state(await vote(f, users.sa, replay, 1, 1));
    // Equal timestamps are possible across devices: row insertion order remains stable.
    f.db
      .prepare('UPDATE quiz_attempts SET started_at=1 WHERE learner_id=?')
      .run('a');
    let t = await state(await f.request(users.t));
    assert.equal(t.polls[0].totalVotes, 1);
    assert.equal(t.polls[0].counts[chosen], 1);
    const second = await start(f, users.sb);
    await state(await vote(f, users.sb, second, 0));
    t = await state(await f.request(users.t));
    assert.equal(t.polls[0].totalVotes, 2);
    assert.equal(t.polls[0].counts[0], 1);
    const a = await state(await f.request(users.sa));
    assert.equal(a.result.first.score, 1);
    assert.equal(a.result.latest.score, 0);
  } finally {
    f.db.close();
  }
});

test('standalone polls have one submission, no score, no percentage and no best grade', async () => {
  const f = await fixture();
  try {
    await assign(f, pure);
    const id = await start(f);
    let s = await state(await vote(f, users.sa, id, 0));
    assert.equal(s.result.first.score, null);
    assert.equal(s.result.first.total, 0);
    assert.equal(s.result.first.percentage, null);
    assert.equal(s.result.best, null);
    await start(f);
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_attempts').get().n,
      1,
    );
    const timeline = await state(await f.timeline());
    const q = timeline.course.lessons[0].quiz;
    assert.equal(q.total, 0);
    assert.equal(q.pollCount, 1);
    assert.equal(q.results[0].latest.score, null);
    const b = await start(f, users.sb);
    s = await state(
      await f.request(users.sb, {
        action: 'submit',
        revision: 1,
        attemptId: b,
        answers: [1],
        reflection: '',
      }),
    );
    assert.equal(s.result.first.score, null);
    assert.equal(s.result.first.total, 0);
  } finally {
    f.db.close();
  }
});

test('private poll drafts survive saving and assigning, and visibility never carries into a revised quiz', async () => {
  const f = await fixture();
  try {
    let s = await state(
      await f.request(users.t, {
        action: 'save-draft',
        revision: 0,
        courseRevision: 1,
        draftRevision: 0,
        quiz: pure,
      }),
    );
    assert.deepEqual(s.aiDraft.quiz.questions, [poll]);
    assert.equal((await state(await f.request(users.sa))).quiz, null);
    const draftRevision = s.aiDraft.revision;
    s = await state(
      await f.request(users.t, {
        action: 'save',
        revision: 0,
        draftRevision,
        quiz: pure,
      }),
    );
    assert.equal(s.aiDraft, null);
    await state(await reveal(f));
    s = await state(
      await f.request(users.t, {
        action: 'save',
        revision: 1,
        quiz: { ...pure, title: 'Updated poll' },
      }),
    );
    assert.equal(s.polls[0].visible, false);
    assert.equal(s.revision, 2);
  } finally {
    f.db.close();
  }
});
