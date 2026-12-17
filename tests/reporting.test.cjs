const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const { fixture: base, origin } = require('./helpers/assignment-fixture.cjs');
const code = 'RL.5.1';
const config = (extra = {}) => ({
  title: 'Viking Quest',
  period: 'Unit 2',
  framework: 'ccss-ela',
  grade: '5',
  format: 'standards',
  targets: [
    {
      code,
      label: 'Text evidence',
      teach: true,
      assess: true,
      report: true,
      rubric: {
        meeting: 'Quote accurately and explain the inference independently.',
      },
    },
  ],
  links: [],
  ...extra,
});
const teacherEntry = (extra = {}) => ({
  state: 'observed',
  evidenceType: 'product',
  support: 'independent',
  grade: null,
  judgments: [{ code, level: 'meeting' }],
  evidenceNote: 'Chooses a relevant quotation and explains the inference.',
  feedback: 'Explain why the selected words support your claim.',
  nextStep: 'Apply this to an unfamiliar passage.',
  ...extra,
});
async function fixture() {
  const f = await base();
  f.env.WORKSHEETS.list = async ({ prefix }) => ({
    objects: [...f.objects.keys()]
      .filter((k) => k.startsWith(prefix))
      .map((key) => ({ key })),
    truncated: false,
  });
  const { handleReporting } = await import('../cloudflare/reporting.mjs'),
    { handleGradebook } = await import('../cloudflare/gradebook.mjs');
  let generated = [];
  f.aiFetch = async (url, options) => {
    const body = JSON.parse(options.body),
      input = JSON.parse(body.input);
    assert.equal(body.store, false);
    assert.match(body.instructions, /untrusted/);
    assert.equal(JSON.stringify(input).includes('Private note'), false);
    generated = input.students.flatMap((s) =>
      input.targets
        .filter((t) => t.report)
        .map((t) => ({
          student: s.student,
          code: t.code,
          readiness: s.evidence.length ? 'sufficient' : 'insufficient',
          level: s.evidence.length ? 'meeting' : 'unobserved',
          grade: null,
          reason: s.evidence.length
            ? 'Relevant evidence supports the target.'
            : 'No evidence has been recorded.',
          feedback: 'Explain the quotation.',
          nextStep: 'Use an unfamiliar passage.',
          evidenceIds: s.evidence
            .filter((e) => e.codes.includes(t.code))
            .map((e) => e.id),
          limitations: '',
        })),
    );
    return Response.json({
      output_text: JSON.stringify({ suggestions: generated }),
    });
  };
  f.report = (who, path = '', body, headers = {}) =>
    handleReporting(
      new Request(
        origin + '/api/reporting/classes/' + f.classId + '/plans' + path,
        {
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
                  requestId: randomUUID(),
                  ...body,
                }),
              }),
        },
      ),
      f.env,
      f.users[who],
      {
        readJSON: async (r) => r.json(),
        aiFetch: (...args) => f.aiFetch(...args),
      },
    );
  f.grade = (who, path = '', body) =>
    handleGradebook(
      new Request(origin + '/api/gradebook/classes/' + f.classId + path, {
        method: body ? 'POST' : 'GET',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        ...(body
          ? {
              body: JSON.stringify({
                expectedUserId: f.users[who].id,
                requestId: randomUUID(),
                ...body,
              }),
            }
          : {}),
      }),
      f.env,
      f.users[who],
      { readJSON: (r) => r.json() },
    );
  return f;
}
async function request(f, path = '', body, who = 'teacher', status = 200) {
  const r = await f.report(who, path, body),
    v = await r.json();
  assert.equal(r.status, status, JSON.stringify(v));
  return v;
}
async function plan(f, extra = {}) {
  return (await request(f, '', { plan: config(extra) }, 'teacher', 201)).plan;
}
async function save(f, p, extra = {}) {
  return request(f, '/' + p.id + '/entries', {
    planRevision: p.revision,
    code,
    learnerId: f.learnerId,
    mode: 'draft',
    expectedAt: 0,
    entry: teacherEntry(),
    ...extra,
  });
}
async function evidence(f) {
  const r = await f.grade('teacher', '', {
    action: 'create',
    activity: {
      title: 'Notebook close reading',
      date: '2026-11-10',
      purpose: 'formative',
      format: 'standards',
      max: null,
      standards: [{ code, title: 'Use text evidence' }],
      successCriteria: 'Quote accurately.',
      source: { kind: 'manual', id: '' },
    },
  });
  assert.equal(r.status, 201);
  let a = (await r.json()).activity;
  const result = await f.grade('teacher', '/' + a.id, {
    action: 'entry',
    revision: a.revision,
    learnerId: f.learnerId,
    mode: 'publish',
    entry: teacherEntry({ privateNote: 'Private note excluded from AI' }),
  });
  assert.equal(result.status, 200);
  return (await result.json()).activity;
}

test('poll choices never become gradebook or AI assessment evidence; mixed quizzes retain only graded answers', async () => {
  const f = await fixture();
  try {
    const poll = {
      type: 'poll',
      prompt: 'Which character should we discuss next?',
      options: ['Opal', 'Gloria'],
    };
    const question = {
      prompt: 'Which quotation supports the inference?',
      options: ['The relevant quotation', 'An unrelated detail'],
      correctIndex: 0,
      explanation: 'It supports the claim.',
    };
    for (const [id, questions] of [
      ['poll-only', [poll]],
      ['mixed', [poll, question]],
    ])
      f.db
        .prepare(
          'INSERT INTO lesson_quizzes(class_id,lesson_id,revision,title,questions,reflection_prompt,updated_by,updated_at) VALUES(?,?,1,?,?,?, ?,0)',
        )
        .run(f.classId, id, id, JSON.stringify(questions), '', 'teacher');
    const now = Date.now();
    for (const [id, answers, score, total, graded] of [
      ['poll-only', [1], 0, 1, 0],
      ['mixed', [1, 0], 1, 2, 1],
    ])
      f.db
        .prepare(
          'INSERT INTO quiz_attempts(id,class_id,lesson_id,learner_id,learner_name,quiz_revision,started_at,submitted_at,score,total,graded_total,answers) VALUES(?,?,?,?,?,1,?,?,?,?,?,?)',
        )
        .run(
          randomUUID(),
          f.classId,
          id,
          f.learnerId,
          'Student',
          now - 1000,
          now,
          score,
          total,
          graded,
          JSON.stringify(answers),
        );
    const sources = (await request(f, '?sources=1')).sources.filter(
      (s) => s.kind === 'quiz',
    );
    assert.deepEqual(
      sources.map((s) => s.id),
      ['mixed'],
    );
    await request(
      f,
      '',
      {
        plan: config({
          links: [{ kind: 'quiz', id: 'poll-only', codes: [code] }],
        }),
      },
      'teacher',
      400,
    );
    const rejected = await f.grade('teacher', '', {
      action: 'create',
      activity: {
        title: 'Opinion poll',
        date: '2026-11-19',
        purpose: 'formative',
        format: 'standards',
        max: null,
        standards: [{ code, title: 'Use text evidence' }],
        successCriteria: '',
        source: { kind: 'quiz', id: 'poll-only' },
      },
    });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).message, /Polls are not academic/);
    const p = await plan(f, {
        links: [{ kind: 'quiz', id: 'mixed', codes: [code] }],
      }),
      result = await request(
        f,
        '/' + p.id + '/evidence?learner=' + f.learnerId,
      );
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].score, 1);
    assert.equal(result.evidence[0].total, 1);
    assert.match(result.evidence[0].text, /relevant quotation/);
    assert.equal(JSON.stringify(result).includes('Gloria'), false);
    assert.equal(JSON.stringify(result).includes('discuss next'), false);
    const { gatherReportingEvidence } =
      await import('../cloudflare/reporting.mjs');
    assert.deepEqual(
      await gatherReportingEvidence(
        f.env,
        f.users.teacher,
        f.classId,
        { ...p, links: [{ kind: 'quiz', id: 'poll-only', codes: [code] }] },
        f.learnerId,
        [],
      ),
      [],
      'previously linked polls also stay out of evidence',
    );
    f.env.OPENAI_PLANNING_ENABLED = 'true';
    f.env.OPENAI_API_KEY = 'fixture-key';
    const ai = f.aiFetch;
    let checked = false;
    f.aiFetch = async (url, options) => {
      const body = JSON.parse(options.body),
        input = JSON.parse(body.input);
      assert.equal(input.students[0].evidence[0].total, 1);
      assert.equal(body.input.includes('Gloria'), false);
      assert.equal(body.input.includes('discuss next'), false);
      checked = true;
      return ai(url, options);
    };
    await request(f, '/' + p.id + '/suggestions', {
      planRevision: p.revision,
      learners: [f.learnerId],
    });
    assert.equal(checked, true);
  } finally {
    f.db.close();
  }
});

test('unit selections preserve teach/assess/report relationships, grade specificity, scales and exact substandards', async () => {
  const { cleanReportingPlan, reportingEntry, validateGradeSuggestion } =
    await import('../dist/reporting-model.mjs');
  let p = cleanReportingPlan(config());
  assert.equal(p.targets[0].teach, true);
  assert.match(p.targets[0].description, /Quote accurately/);
  assert.throws(() =>
    cleanReportingPlan(
      config({ targets: [{ code: 'RL.5.8', label: 'N/A', report: true }] }),
    ),
  );
  assert.throws(() => cleanReportingPlan(config({ grade: '4' })));
  assert.throws(() =>
    cleanReportingPlan(
      config({ startDate: '2026-11-20', endDate: '2026-11-01' }),
    ),
  );
  p = cleanReportingPlan(config({ format: 'letter', letters: 'A,B,C' }));
  assert.equal(
    reportingEntry(teacherEntry({ grade: 'B' }), p, p.targets[0]).grade,
    'B',
  );
  assert.throws(() =>
    reportingEntry(teacherEntry({ grade: 'Z' }), p, p.targets[0]),
  );
  const ai = {
    readiness: 'sufficient',
    level: 'meeting',
    grade: 'A',
    reason: 'Quiz aggregate.',
    evidenceIds: ['q'],
  };
  const result = validateGradeSuggestion(ai, p, p.targets[0], [
    { id: 'q', codes: [code], usable: false },
  ]);
  assert.equal(result.entry.state, 'unobserved');
  assert.equal(result.entry.grade, null);
  assert.throws(() =>
    validateGradeSuggestion(
      { ...ai, evidenceIds: ['other-student'] },
      p,
      p.targets[0],
      [],
    ),
  );
});
test('reporting setup is teacher scoped, CSRF guarded, account-bound and can be managed by the class owner', async () => {
  const f = await fixture(),
    p = await plan(f, { managed: true });
  await request(f, '', undefined, 'parent', 403);
  await request(f, '', undefined, 'student', 403);
  await request(f, '', undefined, 'otherTeacher', 404);
  await request(
    f,
    '/' + p.id,
    { revision: p.revision, plan: config({ managed: true }) },
    'invitedTeacher',
    403,
  );
  assert.equal(
    (
      await f.report(
        'teacher',
        '',
        { plan: config() },
        { Origin: 'https://evil.invalid' },
      )
    ).status,
    403,
  );
  await request(
    f,
    '',
    { expectedUserId: 'student', plan: config() },
    'teacher',
    401,
  );
  await request(f, '/' + p.id, undefined, 'invitedTeacher');
  f.db.prepare('UPDATE classes SET deleted_at=1 WHERE id=?').run(f.classId);
  await request(f, '', undefined, 'teacher', 404);
  f.db.close();
});
test('drafts feed reporting columns and preserve prior official family results until explicit publication', async () => {
  const f = await fixture(),
    p = await plan(f);
  let a = (await save(f, p)).activity,
    r = a.entries[0];
  assert.equal((await (await f.grade('parent')).json()).activities.length, 0);
  a = (
    await save(f, p, {
      mode: 'publish',
      expectedAt: r.draft.at,
      entry: r.draft,
    })
  ).activity;
  r = a.entries[0];
  let family = await (await f.grade('parent')).json();
  assert.equal(
    family.activities[0].entries[0].published.judgments[0].level,
    'meeting',
  );
  assert.equal(JSON.stringify(family).includes('sourceEvidence'), false);
  a = (
    await save(f, p, {
      expectedAt: r.draft.at,
      entry: teacherEntry({ judgments: [{ code, level: 'exceeding' }] }),
    })
  ).activity;
  family = await (await f.grade('parent')).json();
  assert.equal(
    family.activities[0].entries[0].published.judgments[0].level,
    'meeting',
  );
  assert.equal(
    (await request(f, '/' + p.id)).activities[0].entries[0].draft.judgments[0]
      .level,
    'exceeding',
  );
  const legacy = await f.grade('teacher', '/' + a.id, {
    action: 'entry',
    revision: a.revision,
    learnerId: f.learnerId,
    mode: 'publish',
    entry: teacherEntry(),
  });
  assert.equal(legacy.status, 409);
  f.db.close();
});
test('reporting cannot publish unsaved edits and preserves withdrawal and reassessment history', async () => {
  const f = await fixture(),
    p = await plan(f);
  await save(f, p, { mode: 'publish' })
    .then(() => assert.fail())
    .catch((err) => assert.match(err.message, /Save your changes/));
  let a = (await save(f, p)).activity,
    r = a.entries[0];
  await request(
    f,
    '/' + p.id + '/entries',
    {
      planRevision: p.revision,
      code,
      learnerId: f.learnerId,
      mode: 'publish',
      expectedAt: r.draft.at,
      entry: teacherEntry({ feedback: 'Unseen new feedback' }),
    },
    'teacher',
    409,
  );
  a = (
    await save(f, p, {
      mode: 'publish',
      expectedAt: r.draft.at,
      entry: r.draft,
    })
  ).activity;
  a = (
    await save(f, p, { mode: 'withdraw', expectedAt: a.entries[0].draft.at })
  ).activity;
  assert.equal(a.entries[0].published, null);
  const history = (await (await f.grade('teacher', '/' + a.id)).json()).activity
    .entries[0].history;
  assert.deepEqual(
    history.map((h) => h.action),
    ['draft', 'publish', 'withdraw'],
  );
  assert.equal((await (await f.grade('parent')).json()).activities.length, 0);
  f.db.close();
});
test('AI suggestions cite only aligned current-learner evidence and require separate draft acceptance and publication', async () => {
  const f = await fixture();
  f.env.OPENAI_PLANNING_ENABLED = 'true';
  f.env.OPENAI_API_KEY = 'fixture-key';
  const p = await plan(f);
  await evidence(f);
  const result = await request(f, '/' + p.id + '/suggestions', {
    planRevision: p.revision,
    learners: [f.learnerId, f.otherLearner],
  });
  assert.equal(result.suggestions[0].readiness, 'sufficient');
  assert.equal(result.suggestions[1].readiness, 'insufficient');
  assert.equal((await (await f.grade('parent')).json()).activities.length, 1);
  const s = result.suggestions[0];
  let a = (await save(f, p, { runId: result.runId, entry: s.entry })).activity;
  assert.equal(a.entries[0].published, null);
  assert.equal(a.entries[0].draft.sourceEvidence.type, 'ai-suggestion');
  assert.equal(a.entries[0].draft.sourceEvidence.evidence[0].kind, 'teacher');
  await save(f, p, {
    runId: result.runId,
    expectedAt: a.entries[0].draft.at,
    mode: 'publish',
    entry: s.entry,
  })
    .then(() => assert.fail())
    .catch((err) => assert.match(err.message, /Accept suggestions as drafts/));
  // eslint-disable-next-line no-useless-assignment -- save() is called for its side effects and the result is not needed
  a = (
    await save(f, p, {
      expectedAt: a.entries[0].draft.at,
      mode: 'publish',
      entry: a.entries[0].draft,
    })
  ).activity;
  const family = await (await f.grade('parent')).json();
  assert.equal(family.activities.length, 2);
  assert.equal(JSON.stringify(family).includes('ai-suggestion'), false);
  f.db.close();
});
test('stale suggestions, cross-learner citations and malformed AI output cannot overwrite teacher decisions', async () => {
  const f = await fixture();
  f.env.OPENAI_PLANNING_ENABLED = 'true';
  f.env.OPENAI_API_KEY = 'fixture-key';
  const p = await plan(f);
  await evidence(f);
  const r = await request(f, '/' + p.id + '/suggestions', {
    planRevision: p.revision,
    learners: [f.learnerId],
  });
  const a = (await save(f, p)).activity;
  await request(
    f,
    '/' + p.id + '/entries',
    {
      planRevision: p.revision,
      code,
      learnerId: f.learnerId,
      expectedAt: a.entries[0].draft.at,
      runId: r.runId,
      mode: 'draft',
      entry: r.suggestions[0].entry,
    },
    'teacher',
    409,
  );
  f.aiFetch = async () =>
    Response.json({
      output_text: JSON.stringify({
        suggestions: [
          {
            student: 'student-1',
            code,
            readiness: 'sufficient',
            level: 'meeting',
            grade: null,
            reason: 'Invented source',
            feedback: '',
            nextStep: '',
            evidenceIds: ['another-learner'],
            limitations: '',
          },
        ],
      }),
    });
  await request(
    f,
    '/' + p.id + '/suggestions',
    { planRevision: p.revision, learners: [f.learnerId] },
    'teacher',
    502,
  );
  assert.equal(
    (await request(f, '/' + p.id)).activities[0].entries[0].draft.judgments[0]
      .level,
    'meeting',
  );
  f.db.close();
});
test('concurrent reporting saves reject stale revisions and retries retain exactly one observation', async () => {
  const f = await fixture(),
    p = await plan(f),
    rid = randomUUID();
  const a = (await save(f, p, { requestId: rid })).activity;
  assert.equal(
    (await save(f, p, { requestId: rid })).activity.revision,
    a.revision,
  );
  await request(
    f,
    '/' + p.id,
    {
      plan: config({
        targets: [{ code: 'RL.5.2', label: 'Theme', report: true }],
      }),
      revision: p.revision,
    },
    'teacher',
    409,
  );
  const responses = await Promise.all(
    [
      save(f, p, { expectedAt: a.entries[0].draft.at }),
      save(f, p, { expectedAt: a.entries[0].draft.at }),
    ].map((p) => p.then(() => 200).catch(() => 409)),
  );
  assert.deepEqual(responses.sort(), [200, 409]);
  const data = await request(f, '/' + p.id);
  assert.equal(
    (await (await f.grade('teacher', '/' + data.activities[0].id)).json())
      .activity.entries[0].history.length,
    2,
  );
  f.db.close();
});
test('evidence links are validated against the class, notebook ownership, date range and exact standards', async () => {
  const f = await fixture();
  await plan(f, {
    links: [
      {
        kind: 'notebook',
        id: randomUUID(),
        learnerId: f.learnerId,
        codes: [code],
      },
    ],
  })
    .then(() => assert.fail())
    .catch((err) => assert.match(err.message, /notebook page/));
  // eslint-disable-next-line no-unused-vars -- evidence() is awaited for its side effects and the result is not needed
  const a = await evidence(f),
    p = await plan(f, { startDate: '2026-11-11', endDate: '2026-11-30' });
  let result = await request(
    f,
    '/' + p.id + '/evidence?learner=' + f.learnerId,
  );
  assert.equal(result.evidence.length, 0);
  await request(
    f,
    '/' + p.id + '/evidence?learner=not-in-class',
    undefined,
    'teacher',
    404,
  );
  f.db.close();
});
test('RL expands into four official groups across the class, excluding N/A from assessed coverage', async () => {
  const { strandGroups, gradeStandards } =
      await import('../dist/standards-progress.mjs'),
    groups = strandGroups(gradeStandards('5'), 'RL');
  assert.equal(groups.length, 4);
  assert.equal(
    groups[0].standards.map((s) => s.code).join(','),
    'RL.5.1,RL.5.2,RL.5.3',
  );
  assert.equal(groups[2].standards.filter((s) => s.applicable).length, 2);
  assert.equal(groups[3].standards[0].code, 'RL.5.10');
});
test('submitted assignment snapshots and individual notebook text are readable, scoped evidence with original provenance', async () => {
  const f = await fixture(),
    aid = randomUUID(),
    pid = randomUUID(),
    attempt = randomUUID(),
    { seedState, encodeState } = await import('../src/notebook-sync.mjs');
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'The repeated rule makes the animals accept an unfair decision. The word equal contradicts their treatment.',
          },
        ],
      },
    ],
  };
  f.db
    .prepare('INSERT INTO notebook_pages VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(
      f.classId,
      f.learnerId,
      pid,
      'section',
      'Close reading',
      'note',
      JSON.stringify(doc),
      null,
      1,
      Date.now(),
    );
  await f.env.WORKSHEETS.put(
    'assignments/' + f.classId + '/index.json',
    JSON.stringify({
      assignments: [
        {
          id: aid,
          title: 'Close reading',
          recipients: [
            {
              learnerId: f.learnerId,
              attempts: [
                {
                  id: attempt,
                  submittedAt: Date.now(),
                  pages: [{ id: pid, title: 'Close reading' }],
                },
              ],
            },
          ],
        },
      ],
    }),
  );
  await f.env.WORKSHEETS.put(
    `assignments/${f.classId}/${aid}/${f.learnerId}/${attempt}/pages/${pid}.json`,
    JSON.stringify({
      id: pid,
      title: 'Close reading',
      original: encodeState(seedState(doc)),
      version: 1,
    }),
  );
  const p = await plan(f, {
      links: [
        { kind: 'notebook', id: pid, learnerId: f.learnerId, codes: [code] },
        { kind: 'assignment', id: aid, codes: [code] },
      ],
    }),
    result = await request(f, '/' + p.id + '/evidence?learner=' + f.learnerId);
  assert.deepEqual(result.evidence.map((e) => e.kind).sort(), [
    'assignment',
    'notebook',
  ]);
  assert.match(
    result.evidence.find((e) => e.kind === 'assignment').text,
    /repeated rule/,
  );
  assert.equal(
    (await request(f, '/' + p.id + '/evidence?learner=' + f.otherLearner))
      .evidence.length,
    0,
  );
  f.db.close();
});
test('points, percentages, letter grades and standards retain independent scales in published reporting', async () => {
  const f = await fixture();
  for (const [format, extra, grade] of [
    ['points', { max: 20 }, 17],
    ['percentage', {}, 81.5],
    ['letter', { letters: 'A,B,C,D' }, 'B'],
  ]) {
    const p = await plan(f, { format, ...extra });
    let a = (await save(f, p, { entry: teacherEntry({ grade }) })).activity;
    a = (
      await save(f, p, {
        expectedAt: a.entries[0].draft.at,
        mode: 'publish',
        entry: a.entries[0].draft,
      })
    ).activity;
    assert.equal(a.entries[0].published.grade, grade);
    assert.equal(a.format, format);
  }
  assert.equal((await (await f.grade('parent')).json()).activities.length, 3);
  f.db.close();
});
test('AI standard selection uses saved unit content and valid grade codes; disconnected AI leaves manual reporting usable', async () => {
  const f = await fixture(),
    p = await plan(f);
  await request(
    f,
    '/' + p.id + '/suggestions',
    { planRevision: p.revision, learners: [f.learnerId] },
    'teacher',
    503,
  );
  f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(
    f.classId,
    JSON.stringify({
      title: 'Reading',
      description: 'Explain inferences',
      sourceNotes: 'Private source notes',
      lessons: [
        {
          title: 'Evidence',
          goal: 'Quote accurately',
          evidence: 'Independent explanation',
        },
      ],
    }),
    'teacher',
  );
  f.env.OPENAI_PLANNING_ENABLED = 'true';
  f.env.OPENAI_API_KEY = 'fixture-key';
  f.aiFetch = async (url, options) => {
    const input = JSON.parse(JSON.parse(options.body).input);
    assert.equal(JSON.stringify(input).includes('Private source notes'), false);
    assert.ok(input.candidates.every((s) => s.code.includes('.5.')));
    return Response.json({
      output_text: JSON.stringify({
        codes: ['RL.5.1'],
        rationale: 'The saved plan teaches evidence and inferences.',
      }),
    });
  };
  const result = await request(f, '', {
    action: 'suggest-targets',
    grade: '5',
  });
  assert.equal(result.targets[0].code, code);
  assert.equal((await request(f)).plans.length, 1);
  await request(
    f,
    '',
    { action: 'suggest-targets', grade: '99' },
    'teacher',
    400,
  );
  f.db.close();
});
test('long unit labels and complete rubric descriptors remain recordable and preserved in published snapshots', async () => {
  const f = await fixture(),
    p = await plan(f, {
      title: 'A'.repeat(160),
      framework: 'school',
      targets: [
        {
          code,
          label: 'T'.repeat(160),
          description: 'D'.repeat(4000),
          report: true,
          rubric: { meeting: 'M'.repeat(1000), exceeding: 'E'.repeat(1000) },
        },
      ],
    });
  let a = (await save(f, p)).activity;
  assert.equal(a.title.length, 160);
  // eslint-disable-next-line no-useless-assignment -- save() is called for its side effects and the result is not needed
  a = (
    await save(f, p, {
      mode: 'publish',
      expectedAt: a.entries[0].draft.at,
      entry: a.entries[0].draft,
    })
  ).activity;
  const published = (await (await f.grade('parent')).json()).activities[0]
    .entries[0].published;
  assert.equal(published.activity.reportingTarget.description.length, 4000);
  assert.equal(published.activity.reportingTarget.rubric.meeting.length, 1000);
  f.db.close();
});
