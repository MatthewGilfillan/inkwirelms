const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  fixture,
  users,
  definition,
  cid,
  origin,
} = require('./helpers/quiz-fixture.cjs');
async function state(response, status = 200) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}
const share = (f, extra = {}, user = users.t) =>
  f.request(user, {
    action: 'share-link',
    revision: 1,
    courseRevision: 1,
    ...extra,
  });
async function join(f, code, user = users.sa, headers = {}, method = 'POST') {
  const { handleQuizJoin } = await import('../cloudflare/quiz-joining.mjs');
  return handleQuizJoin(
    new Request(origin + '/api/quiz-join', {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...headers,
      },
      ...(method === 'POST' ? { body: JSON.stringify({ code }) } : {}),
    }),
    f.env,
    user,
    f.helpers,
  );
}

test('assigned quizzes get reusable expiring codes; replacing and revoking invalidate the previous link', async () => {
  const f = await fixture();
  try {
    await state(await share(f), 409);
    await state(await f.assign());
    const first = (await state(await share(f))).share;
    assert.match(first.code, /^[A-HJ-NP-Z2-9]{8}$/);
    assert.equal(first.revision, 1);
    assert.ok(Math.abs(first.expiresAt - Date.now() - 7 * 86400000) < 2000);
    assert.deepEqual((await state(await share(f))).share, first);
    assert.deepEqual(
      await state(
        await join(
          f,
          first.code.slice(0, 4).toLowerCase() + ' - ' + first.code.slice(4),
        ),
      ),
      { classId: cid, lessonId: 'legacy-1', title: definition.title },
    );
    await state(
      await share(f, { action: 'renew-link', code: 'AAAAAAAA' }),
      409,
    );
    const second = (
      await state(await share(f, { action: 'renew-link', code: first.code }))
    ).share;
    assert.notEqual(second.code, first.code);
    await state(await join(f, first.code), 404);
    await state(await join(f, second.code));
    await state(
      await share(f, { action: 'revoke-link', code: first.code }),
      409,
    );
    assert.deepEqual(
      await state(await share(f, { action: 'revoke-link', code: second.code })),
      { share: null },
    );
    await state(await join(f, second.code), 404);
    const third = (await state(await share(f))).share;
    f.db.prepare('UPDATE quiz_join_links SET expires_at=0').run();
    await state(await join(f, third.code), 404);
    const fourth = (await state(await share(f))).share;
    assert.notEqual(fourth.code, third.code);
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_join_links').get().n,
      1,
    );
  } finally {
    f.db.close();
  }
});

test('a code never grants membership or reveals quiz details to another account', async () => {
  const f = await fixture();
  try {
    await f.assign();
    const code = (await state(await share(f))).share.code;
    await state(await share(f, {}, users.u), 404);
    await state(await share(f, {}, users.pa), 403);
    await state(await share(f, {}, users.sa), 400);
    await state(await join(f, code, null), 401);
    await state(
      await join(f, code, { ...users.sa, emailVerified: false }),
      401,
    );
    await state(await join(f, code, users.t), 403);
    await state(await join(f, code, users.pa), 403);
    await state(
      await join(f, code, {
        ...users.sa,
        emailVerified: false,
        managedStudent: true,
      }),
    );
    await state(
      await join(f, code, users.sa, { Origin: 'https://unrelated.invalid' }),
      403,
    );
    await state(
      await join(f, code, users.sa, { 'Sec-Fetch-Site': 'cross-site' }),
      403,
    );
    await state(await join(f, code, users.sa, {}, 'GET'), 405);
    f.db.prepare('DELETE FROM class_students WHERE learner_id=?').run('b');
    const missing = await state(await join(f, code, users.sb), 404),
      unknown = await state(await join(f, 'AAAAAAAA', users.sb), 404);
    assert.deepEqual(missing, unknown);
    assert.equal(missing.title, undefined);
    assert.equal(missing.classId, undefined);
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM class_students').get().n,
      1,
    );
    for (const bad of [
      '',
      null,
      123,
      'AAAAIIII',
      '12345678',
      'A'.repeat(33),
      '<script>',
    ])
      await state(await join(f, bad), 400);
  } finally {
    f.db.close();
  }
});

test('codes stop resolving after quiz replacement, cancellation, removal or class deletion', async () => {
  const f = await fixture();
  try {
    await f.assign();
    let code = (await state(await share(f))).share.code;
    await state(await share(f, { revision: 0 }), 409);
    await state(await share(f, { courseRevision: 0 }), 409);
    await state(
      await f.request(users.t, {
        action: 'save',
        revision: 1,
        quiz: { ...definition, title: 'Updated quiz' },
      }),
    );
    await state(await join(f, code), 404);
    await state(await share(f), 409);
    code = (await state(await share(f, { revision: 2 }))).share.code;
    await state(await join(f, code));
    f.course.lessons[0].status = 'cancelled';
    f.db
      .prepare('UPDATE course_overviews SET content=?')
      .run(JSON.stringify(f.course));
    await state(await join(f, code), 404);
    await state(await share(f, { revision: 2 }), 409);
    await state(await share(f, { action: 'revoke-link', revision: 2, code }));
    delete f.course.lessons[0].status;
    f.db
      .prepare('UPDATE course_overviews SET content=?')
      .run(JSON.stringify(f.course));
    code = (await state(await share(f, { revision: 2 }))).share.code;
    f.db.prepare('UPDATE classes SET deleted_at=?').run(Date.now());
    await state(await join(f, code), 404);
    f.db.prepare('UPDATE classes SET deleted_at=NULL').run();
    f.course.lessons = [];
    f.db
      .prepare('UPDATE course_overviews SET content=?')
      .run(JSON.stringify(f.course));
    await state(await join(f, code), 404);
  } finally {
    f.db.close();
  }
});

test('concurrent teachers cannot replace or revoke each other’s newer code', async () => {
  const f = await fixture();
  try {
    await f.assign();
    const code = (await state(await share(f))).share.code;
    const results = await Promise.all([
      share(f, { action: 'renew-link', code }),
      share(f, { action: 'renew-link', code }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const current = f.db.prepare('SELECT code FROM quiz_join_links').get().code;
    await state(await join(f, current));
    await state(await join(f, code), 404);
    await state(await share(f, { action: 'revoke-link', code }), 409);
    assert.equal(
      f.db.prepare('SELECT code FROM quiz_join_links').get().code,
      current,
    );
  } finally {
    f.db.close();
  }
});

test('code guessing is limited per student without blocking another learner', async () => {
  const f = await fixture();
  try {
    await f.assign();
    const code = (await state(await share(f))).share.code;
    for (let i = 0; i < 30; i++) await state(await join(f, 'AAAAAAAA'), 404);
    await state(await join(f, code), 429);
    await state(await join(f, code, users.sb));
  } finally {
    f.db.close();
  }
});

test('joining on a second device resumes one attempt and cannot overwrite submitted answers', async () => {
  const f = await fixture();
  try {
    await f.assign();
    const code = (await state(await share(f))).share.code;
    await state(await join(f, code));
    const id = crypto.randomUUID(),
      base = { revision: 1, attemptId: id };
    await state(await f.request(users.sa, { ...base, action: 'start' }));
    await state(
      await f.request(users.sa, {
        ...base,
        action: 'answer',
        questionIndex: 0,
        answerIndex: 1,
      }),
    );
    await state(await join(f, code));
    let resumed = await state(
      await f.request(users.sa, {
        action: 'start',
        revision: 1,
        attemptId: crypto.randomUUID(),
      }),
    );
    assert.equal(resumed.active, id);
    assert.equal(resumed.progress[0].answerIndex, 1);
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_attempts').get().n,
      1,
    );
    await state(
      await f.request(users.sa, {
        ...base,
        action: 'answer',
        questionIndex: 0,
        answerIndex: 0,
      }),
    );
    const answer = {
      ...base,
      action: 'answer',
      questionIndex: 1,
      answerIndex: 0,
    };
    await state(await f.request(users.sa, answer));
    resumed = await state(
      await f.request(users.sa, { ...answer, answerIndex: 1 }),
    );
    assert.equal(resumed.result.attemptCount, 1);
    assert.equal(resumed.result.first.score, 1);
    assert.equal(resumed.feedback.answerIndex, 0);
  } finally {
    f.db.close();
  }
});
