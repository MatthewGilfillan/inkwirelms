const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  fixture,
  users,
  definition,
  cid,
} = require('./helpers/quiz-fixture.cjs');
test('quiz palettes keep readable questions, answers, feedback and controls in both appearances', async () => {
  const { quizPalettes, quizColours, cleanQuizAppearance } =
      await import('../dist/quiz-appearance.mjs'),
    { colourContrast } = await import('../dist/brand-palettes.mjs');
  for (const palette of ['class', ...quizPalettes.map((p) => p.id)])
    for (const mode of ['light', 'dark'])
      for (const classColours of [
        null,
        { id: 'rosewater' },
        { id: 'cover', colors: ['#ff0000', '#000000', '#ffffff'] },
      ]) {
        const c = quizColours({ palette, mode }, classColours, cid);
        const pairs = [
          ['ink', 'bg', 7],
          ['panel-ink', 'panel', 7],
          ['muted', 'bg', 4.5],
          ['muted', 'panel', 4.5],
          ['on-accent', 'accent', 4.5],
          ['success-ink', 'success', 7],
          ['error-ink', 'error', 7],
          ...[0, 1, 2, 3].map((i) => ['answer-ink-' + i, 'answer-' + i, 7]),
        ];
        for (const [ink, paper, min] of pairs)
          assert.ok(
            colourContrast(c[ink], c[paper]) >= min,
            `${palette}/${mode}: ${ink} ${c[ink]} on ${paper} ${c[paper]}`,
          );
      }
  assert.deepEqual(cleanQuizAppearance(), { palette: 'class', mode: 'light' });
  for (const value of [
    'dark',
    [],
    { palette: 'unknown', mode: 'dark' },
    { palette: 'class', mode: 'auto' },
  ])
    assert.throws(() => cleanQuizAppearance(value));
});
test('quiz appearance survives private drafts and assignment without exposing keys or bypassing locks', async () => {
  const f = await fixture();
  try {
    f.course.classPalette = { id: 'forest-linen' };
    f.db
      .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
      .run(JSON.stringify(f.course), cid);
    const quiz = {
      ...definition,
      appearance: { palette: 'tidal-flame', mode: 'dark' },
    };
    let res = await f.request(users.t, {
      action: 'save-draft',
      revision: 0,
      courseRevision: 1,
      draftRevision: 0,
      quiz,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(
      (await res.json()).aiDraft.quiz.appearance,
      quiz.appearance,
    );
    assert.equal((await (await f.request(users.sa)).json()).quiz, null);
    res = await f.request(users.t, {
      action: 'save',
      revision: 0,
      draftRevision: 1,
      quiz,
    });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).quiz.appearance, quiz.appearance);
    const student = await (await f.request(users.sa)).json();
    assert.deepEqual(student.quiz.appearance, quiz.appearance);
    assert.deepEqual(student.classPalette, { id: 'forest-linen' });
    assert.equal(student.quiz.questions[0].correctIndex, undefined);
    assert.equal(student.quiz.questions[0].explanation, undefined);
    assert.equal(
      (
        await f.request(users.t, {
          action: 'save',
          revision: 1,
          quiz: { ...quiz, appearance: { palette: 'hacked', mode: 'light' } },
        })
      ).status,
      400,
    );
    await f.request(users.sa, {
      action: 'start',
      revision: 1,
      attemptId: crypto.randomUUID(),
    });
    assert.equal(
      (
        await f.request(users.t, {
          action: 'save',
          revision: 1,
          quiz: { ...quiz, appearance: { palette: 'class', mode: 'light' } },
        })
      ).status,
      409,
    );
    assert.deepEqual(
      (await (await f.request(users.t)).json()).quiz.appearance,
      quiz.appearance,
    );
  } finally {
    f.db.close();
  }
});
