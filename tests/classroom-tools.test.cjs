const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const { fixture, origin } = require('./helpers/notebook-fixture.cjs');
async function setup() {
  const f = await fixture(),
    { handleClassroomTools } =
      await import('../cloudflare/classroom-tools.mjs');
  f.tools = (who, path = '', body, headers = {}) =>
    handleClassroomTools(
      new Request(origin + '/api/classroom/classes/' + f.classId + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...headers,
        },
        ...(body === undefined
          ? {}
          : {
              body: JSON.stringify({
                expectedUserId: f.users[who]?.id,
                ...body,
              }),
            }),
      }),
      f.env,
      f.users[who],
    );
  return f;
}
const marks = [
  {
    id: 'stroke-one',
    kind: 'stroke',
    points: [
      [12, 20],
      [100, 80],
    ],
    size: 3,
    highlight: false,
    color: '#17314e',
  },
];
test('whiteboards are delivered once to corresponding notebook sections, preserve work, and restrict student and parent access', async () => {
  const f = await setup();
  try {
    const sectionId = randomUUID(),
      id = randomUUID();
    f.db
      .prepare('INSERT INTO teacher_notebook_sections VALUES(?,?,?,?,?)')
      .run(f.classId, 'teacher', sectionId, 'Lesson 8', 0);
    const matched = randomUUID();
    f.db
      .prepare('INSERT INTO notebook_sections VALUES(?,?,?,?,?)')
      .run(f.classId, f.learnerId, matched, 'Lesson 8', 0);
    const input = {
      id,
      title: 'Compare the characters',
      prompt: 'Draw and explain.',
      sectionId,
    };
    const created = await f.tools('teacher', '/whiteboards', input);
    assert.equal(created.status, 201, await created.clone().text());
    const pages = f.db
      .prepare('SELECT * FROM notebook_pages WHERE id=?')
      .all(id);
    assert.equal(pages.length, 2);
    assert.equal(
      pages.find((p) => p.learner_id === f.learnerId).section_id,
      matched,
    );
    const node = JSON.parse(pages[0].document_json).content[0];
    assert.equal(node.type, 'smallWhiteboard');
    assert.equal(node.attrs.sessionId, id);
    assert.equal((await f.tools('teacher', '/whiteboards', input)).status, 200);
    assert.equal(
      f.db
        .prepare('SELECT count(*) AS n FROM notebook_pages WHERE id=?')
        .get(id).n,
      2,
    );
    const saved = await f.tools('student', '/whiteboards/' + id + '/save', {
      learnerId: f.learnerId,
      revision: 0,
      marks,
    });
    assert.equal(saved.status, 200, await saved.clone().text());
    for (const role of ['student', 'parent']) {
      const v = await (await f.tools(role, '/whiteboards/' + id)).json();
      assert.equal(v.responses.length, 1);
      assert.equal(v.responses[0].learnerId, f.learnerId);
      assert.deepEqual(v.responses[0].marks, marks);
      assert.equal(v.canWrite, role === 'student');
    }
    for (const role of ['otherTeacher', 'otherParent'])
      assert.equal((await f.tools(role, '/whiteboards/' + id)).status, 404);
    for (const role of ['otherStudent', 'parent', 'teacher'])
      assert.equal(
        (
          await f.tools(role, '/whiteboards/' + id + '/save', {
            learnerId: f.learnerId,
            revision: 1,
            marks,
          })
        ).status,
        403,
      );
    assert.equal(
      (await (await f.tools('invitedTeacher', '/whiteboards/' + id)).json())
        .responses.length,
      2,
    );
    f.db
      .prepare('DELETE FROM class_students WHERE class_id=? AND learner_id=?')
      .run(f.classId, f.learnerId);
    assert.equal((await f.tools('student', '/whiteboards/' + id)).status, 404);
  } finally {
    f.db.close();
  }
});
test('collection freezes the saved version; stale or late writes cannot change it, and redeployment is a new activity', async () => {
  const f = await setup();
  try {
    const id = randomUUID(),
      input = { id, title: 'Quick board', prompt: '' };
    assert.equal((await f.tools('teacher', '/whiteboards', input)).status, 201);
    assert.equal(
      (
        await f.tools('student', '/whiteboards/' + id + '/save', {
          learnerId: f.learnerId,
          revision: 0,
          marks,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await f.tools('student', '/whiteboards/' + id + '/save', {
          learnerId: f.learnerId,
          revision: 0,
          marks: [],
        })
      ).status,
      409,
    );
    assert.equal(
      (await f.tools('student', '/whiteboards/' + id + '/collect', {})).status,
      403,
    );
    assert.equal(
      (await f.tools('teacher', '/whiteboards/' + id + '/collect', {})).status,
      200,
    );
    assert.equal(
      (
        await f.tools('student', '/whiteboards/' + id + '/save', {
          learnerId: f.learnerId,
          revision: 1,
          marks: [],
        })
      ).status,
      409,
    );
    const frozen = await (
      await f.tools('student', '/whiteboards/' + id)
    ).json();
    assert.equal(frozen.session.phase, 'collected');
    assert.equal(frozen.canWrite, false);
    assert.deepEqual(frozen.responses[0].marks, marks);
    await f.tools('teacher', '/whiteboards', input);
    assert.equal(
      (await (await f.tools('teacher', '/whiteboards/' + id)).json()).session
        .phase,
      'collected',
    );
    assert.equal(
      (await f.tools('teacher', '/whiteboards', { ...input, id: randomUUID() }))
        .status,
      201,
    );
  } finally {
    f.db.close();
  }
});
test('classroom timer uses server deadlines and rejects unauthorized, cross-origin, switched-account and stale changes', async () => {
  const f = await setup();
  try {
    for (const role of ['student', 'parent'])
      assert.equal(
        (
          await f.tools(role, '/tools', {
            tool: 'timer',
            action: 'start',
            seconds: 60,
            revision: 0,
          })
        ).status,
        403,
      );
    assert.equal(
      (
        await f.tools(
          'teacher',
          '/tools',
          { tool: 'timer', action: 'start', seconds: 60, revision: 0 },
          { Origin: 'https://evil.invalid' },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.tools('teacher', '/tools', {
          expectedUserId: 'otherTeacher',
          tool: 'dice',
          count: 2,
          revision: 0,
        })
      ).status,
      401,
    );
    const start = await f.tools('teacher', '/tools', {
      tool: 'timer',
      action: 'start',
      seconds: 60,
      revision: 0,
    });
    assert.equal(start.status, 200);
    const v = await start.json();
    assert.equal(v.tools.timer.endsAt - v.serverNow, 60000);
    assert.equal(
      (
        await f.tools('teacher', '/tools', {
          tool: 'timer',
          action: 'reset',
          revision: 0,
        })
      ).status,
      409,
    );
    const student = await (await f.tools('student')).json();
    assert.equal(student.tools.timer.endsAt, v.tools.timer.endsAt);
    assert.equal(student.learners.length, 1);
    assert.equal(
      (
        await f.tools('teacher', '/tools', {
          tool: 'timer',
          action: 'start',
          seconds: -4,
          revision: 1,
        })
      ).status,
      400,
    );
  } finally {
    f.db.close();
  }
});
test('presentation output excludes notes and annotations cannot inject HTML or exceed the shared canvas', async () => {
  const { sharedSlide, cleanBoardMarks, changeTimer, timerRemaining } =
      await import('../src/classroom-model.mjs'),
    { shapePoints } = await import('../src/annotation-shapes.mjs');
  const payload = sharedSlide({
    image: 'data:image/png;base64,YQ==',
    title: 'Slides',
    marks,
    notes: 'SECRET NOTES',
    studentGrades: [1, 2],
  });
  assert.equal('notes' in payload, false);
  assert.equal('studentGrades' in payload, false);
  assert.throws(() => sharedSlide({ image: 'https://tracker.invalid/a.png' }));
  assert.throws(() =>
    cleanBoardMarks([
      {
        ...marks[0],
        points: [
          [-1, 0],
          [20, 20],
        ],
      },
    ]),
  );
  assert.throws(() => cleanBoardMarks([{ ...marks[0], color: 'url(evil)' }]));
  assert.deepEqual(shapePoints('rectangle', [10, 10], [30, 40], true), [
    [10, 10],
    [30, 10],
    [30, 30],
    [10, 30],
    [10, 10],
  ]);
  const paused = changeTimer(
    { running: true, endsAt: 10000 },
    'pause',
    null,
    7000,
  );
  assert.equal(timerRemaining(paused, 9000), 3000);
  assert.equal(changeTimer(paused, 'resume', null, 9000).endsAt, 12000);
});
