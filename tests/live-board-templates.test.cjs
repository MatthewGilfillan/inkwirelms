const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const { fixture: base, origin } = require('./helpers/assignment-fixture.cjs');
async function fixture() {
  const f = await base(),
    { handleClassBoards } = await import('../cloudflare/class-boards.mjs');
  f.board = async (who, id, body, status = 200) => {
    const response = await handleClassBoards(
      new Request(
        origin +
          '/api/class-boards/classes/' +
          f.classId +
          (id ? '/' + id : ''),
        {
          method: body === undefined ? 'GET' : 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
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
    );
    const value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value));
    return value;
  };
  return f;
}
async function create(f, template = 'story-mountain') {
  return (await f.board('teacher', '', { action: 'create', template }, 201)).id;
}
async function settings(f, id, extra = {}) {
  const { board: b } = await f.board('teacher', id);
  return f.board('teacher', id, {
    action: 'settings',
    title: b.title,
    prompt: b.prompt,
    published: b.published,
    open: b.open,
    archived: b.archived,
    reactions: b.reactions,
    replies: b.replies,
    settingsVersion: b.settingsVersion,
    ...extra,
  });
}
const ratings = {
  sequence: 'developing',
  reasoning: 'secure',
  evidence: 'developing',
  character: 'unobserved',
};
test('reading responses retain type, evidence, and reasoning across editing and saved snapshots', async () => {
  const f = await fixture();
  try {
    const id = await create(f, 'reading-wall');
    await settings(f, id, { published: true, open: true });
    let p = (
      await f.board('student', id, {
        action: 'post',
        stage: 'character',
        text: 'The character wants to belong.',
        evidence: 'A relevant detail.',
        reference: 'Chapter 4',
        reasoning: 'The actions reveal loneliness.',
      })
    ).board.posts[0];
    assert.equal(p.stage, 'character');
    p = (
      await f.board('student', id, {
        action: 'edit',
        postId: p.id,
        version: p.version,
        text: 'The character wants to help others.',
      })
    ).board.posts[0];
    assert.equal(p.evidence, 'A relevant detail.');
    assert.equal(p.reasoning, 'The actions reveal loneliness.');
    const b = (await f.board('teacher', id, { action: 'snapshot' })).board,
      snapshot = await f.board(
        'student',
        id + '/snapshots/' + b.snapshots[0].id,
      );
    assert.equal(snapshot.snapshot.posts[0].stage, 'character');
    assert.equal(snapshot.snapshot.posts[0].reference, 'Chapter 4');
  } finally {
    f.db.close();
  }
});
test('Venn headings are bounded, teacher controlled, and captured with a saved activity', async () => {
  const f = await fixture();
  try {
    const id = await create(f, 'venn-diagram');
    let b = (await f.board('teacher', id)).board;
    await f.board(
      'student',
      id,
      { action: 'settings', ...b, sectionLabels: { s1: 'Forged' } },
      404,
    );
    b = (
      await settings(f, id, {
        published: true,
        open: true,
        sectionLabels: { s1: 'Opal', s2: 'Both', s3: 'Gloria' },
      })
    ).board;
    assert.equal(
      (await f.board('student', id)).board.sectionLabels.s3,
      'Gloria',
    );
    await f.board(
      'teacher',
      id,
      { action: 'settings', ...b, sectionLabels: { s1: 'x'.repeat(61) } },
      400,
    );
    const saved = (await f.board('teacher', id, { action: 'snapshot' })).board,
      s = await f.board('student', id + '/snapshots/' + saved.snapshots[0].id);
    assert.equal(s.snapshot.sectionLabels.s1, 'Opal');
  } finally {
    f.db.close();
  }
});
test('paired organizers require both sides and keep solution or effect attached when edited', async () => {
  const f = await fixture();
  try {
    for (const template of ['cause-effect', 'problem-solution-board']) {
      const id = await create(f, template);
      await settings(f, id, { published: true, open: true });
      await f.board(
        'student',
        id,
        { action: 'post', text: 'Only one side.' },
        400,
      );
      let p = (
        await f.board('student', id, {
          action: 'post',
          text: 'The starting point.',
          character: 'The linked result.',
          reasoning: 'A justified connection.',
        })
      ).board.posts[0];
      p = (
        await f.board('student', id, {
          action: 'edit',
          postId: p.id,
          version: p.version,
          text: 'A revised starting point.',
        })
      ).board.posts[0];
      assert.equal(p.character, 'The linked result.');
      assert.equal(p.reasoning, 'A justified connection.');
    }
  } finally {
    f.db.close();
  }
});
test('all registered activity presets can be created and accept their own section structure or individual ranking', async () => {
  const { liveBoardTemplates } =
    await import('../dist/live-board-templates.mjs');
  assert.ok(liveBoardTemplates.length >= 60);
  assert.equal(
    new Set(liveBoardTemplates.map((t) => t.id)).size,
    liveBoardTemplates.length,
  );
  assert.equal(
    new Set(liveBoardTemplates.map((t) => t.prompt)).size,
    liveBoardTemplates.length,
  );
  for (const template of liveBoardTemplates) {
    const f = await fixture(),
      id = await create(f, template.id);
    await settings(f, id, { published: true, open: true });
    if (template.layout === 'ranking') {
      const { board } = await f.board('student', id);
      const result = await f.board('student', id, {
        action: 'save-ranking',
        version: 0,
        itemsVersion: board.rankingItemsVersion,
        order: board.rankingItems.map((i) => i.id).reverse(),
        reasoning: 'I ranked the choices by their lasting consequences.',
      });
      assert.equal(result.board.rankings[0].version, 1);
    } else {
      for (const stage of template.sections) {
        const result = await f.board(
          template.audience === 'teachers' ? 'teacher' : 'student',
          id,
          {
            action: 'post',
            stage: stage.id,
            title: 'Example for ' + stage.label,
            text: 'A specific contribution.',
            ...(template.layout === 'pairs'
              ? { character: 'A linked result or proposed solution.' }
              : {}),
            reasoning: 'This detail matches the question for this section.',
          },
        );
        assert.equal(result.board.posts.at(-1).stage, stage.id);
      }
      await f.board(
        template.audience === 'teachers' ? 'teacher' : 'student',
        id,
        { action: 'post', stage: 'not-a-section', text: 'Invalid' },
        400,
      );
    }
    f.db.close();
  }
});
test('Story Mountain defaults to a private draft, validates stage movement, and preserves individual ownership', async () => {
  const f = await fixture(),
    id = await create(f);
  const initial = await f.board('teacher', id);
  assert.equal(initial.board.template, 'story-mountain');
  assert.equal(initial.board.open, false);
  await settings(f, id, { published: true, open: true });
  let b = (
      await f.board('student', id, {
        action: 'post',
        stage: 'rising',
        text: 'An event',
        evidence: 'A short detail',
        reference: 'Chapter 2',
        reasoning: 'It increases the conflict.',
      })
    ).board,
    p = b.posts[0];
  await f.board(
    'otherStudent',
    id,
    { action: 'move-event', postId: p.id, version: p.version, stage: 'climax' },
    403,
  );
  b = (
    await f.board('student', id, {
      action: 'move-event',
      postId: p.id,
      version: p.version,
      stage: 'climax',
    })
  ).board;
  assert.equal(b.posts[0].stage, 'climax');
  await f.board(
    'student',
    id,
    {
      action: 'move-event',
      postId: p.id,
      version: p.version,
      stage: 'resolution',
    },
    409,
  );
  await f.board(
    'student',
    id,
    { action: 'move-event', postId: p.id, version: 2, stage: 'invalid' },
    400,
  );
  f.db.close();
});
test('teams validate enrolled membership and shared edits retain individual contribution evidence', async () => {
  const f = await fixture(),
    id = await create(f);
  await settings(f, id, { published: true, open: true });
  const team = {
    id: randomUUID(),
    name: 'Owls',
    color: 'periwinkle',
    members: [f.learnerId, f.otherLearner],
  };
  await f.board(
    'student',
    id,
    { action: 'teams', teamsVersion: 0, teamMode: 'shared', teams: [team] },
    403,
  );
  await f.board(
    'teacher',
    id,
    {
      action: 'teams',
      teamsVersion: 0,
      teamMode: 'shared',
      teams: [{ ...team, members: ['foreign-learner'] }],
    },
    400,
  );
  await f.board(
    'teacher',
    id,
    {
      action: 'teams',
      teamsVersion: 0,
      teamMode: 'shared',
      teams: [team, { ...team, id: randomUUID() }],
    },
    400,
  );
  await f.board('teacher', id, {
    action: 'teams',
    teamsVersion: 0,
    teamMode: 'shared',
    teams: [team],
  });
  const p = (
    await f.board('student', id, {
      action: 'post',
      stage: 'rising',
      text: 'Initial event',
    })
  ).board.posts[0];
  const b = (
    await f.board('otherStudent', id, {
      action: 'edit',
      postId: p.id,
      version: 1,
      stage: 'rising',
      text: 'Our shared revision',
    })
  ).board;
  assert.equal(b.posts[0].contributors.length, 2);
  assert.equal(b.posts[0].own, false);
  assert.equal(b.posts[0].editable, true);
  assert.equal(b.teams[0].members, undefined);
  await f.board(
    'otherStudent',
    id,
    { action: 'delete', postId: p.id, version: 2 },
    403,
  );
  await f.board(
    'teacher',
    id,
    { action: 'teams', teamsVersion: 0, teamMode: 'individual', teams: [] },
    409,
  );
  f.db.close();
});
test('rankings contain every item once, are private before teacher reveal, and never use another student’s identity', async () => {
  const f = await fixture(),
    id = await create(f, 'rank-justify');
  await settings(f, id, { published: true, open: true });
  const b = (await f.board('student', id)).board,
    order = b.rankingItems.map((i) => i.id);
  const input = {
    action: 'save-ranking',
    version: 0,
    itemsVersion: 0,
    order,
    reasoning: 'Fair rules affect everyone.',
  };
  await f.board('student', id, { ...input, order: order.slice(1) }, 400);
  await f.board(
    'student',
    id,
    { ...input, order: order.map(() => order[0]) },
    400,
  );
  await f.board('student', id, { ...input, reasoning: '' }, 400);
  await f.board('student', id, { ...input, learnerId: f.otherLearner });
  assert.equal((await f.board('otherStudent', id)).board.rankings.length, 0);
  assert.equal((await f.board('otherStudent', id)).board.posts.length, 0);
  const teacher = (await f.board('teacher', id)).board;
  assert.equal(teacher.rankings[0].learnerId, f.learnerId);
  assert.equal(teacher.rankings[0].authorId, undefined);
  await f.board('student', id, input, 409);
  await settings(f, id, { revealRankings: true });
  assert.equal((await f.board('otherStudent', id)).board.rankings.length, 1);
  const changed = await f.board('teacher', id);
  await f.board(
    'teacher',
    id,
    {
      action: 'settings',
      ...changed.board,
      settingsVersion: changed.board.settingsVersion,
      rankingText: 'A\nB',
    },
    409,
  );
  await settings(f, id, { open: false });
  await f.board('student', id, { ...input, version: 1 }, 409);
  f.db.close();
});
test('ending an activity atomically closes contributions and freezes an immutable public snapshot', async () => {
  const f = await fixture(),
    id = await create(f);
  await settings(f, id, { published: true, open: true });
  const p = (
    await f.board('student', id, {
      action: 'post',
      stage: 'climax',
      title: 'Turning point',
      text: 'The choice becomes irreversible.',
      reasoning: 'It redirects the conflict.',
    })
  ).board.posts[0];
  await f.board('student', id, { action: 'snapshot' }, 403);
  const requestId = randomUUID(),
    saved = (await f.board('teacher', id, { action: 'snapshot', requestId }))
      .board;
  assert.equal(saved.open, false);
  assert.equal(saved.snapshots.length, 1);
  await f.board('student', id, { action: 'post', text: 'Late' }, 409);
  let snapshot = (await f.board('student', id + '/snapshots/' + requestId))
    .snapshot;
  assert.equal(snapshot.posts[0].text, 'The choice becomes irreversible.');
  assert.equal(snapshot.posts[0].authorId, undefined);
  assert.equal(snapshot.posts[0].learnerId, undefined);
  await settings(f, id, { open: true });
  await f.board('student', id, {
    action: 'edit',
    postId: p.id,
    version: 1,
    stage: 'climax',
    text: 'A later revision',
  });
  snapshot = (await f.board('student', id + '/snapshots/' + requestId))
    .snapshot;
  assert.equal(snapshot.posts[0].text, 'The choice becomes irreversible.');
  await f.board('parent', id + '/snapshots/' + requestId, undefined, 403);
  f.db.close();
});
test('standards and teacher assessments remain optional, evidence-linked, private until publication, and versioned', async () => {
  const f = await fixture(),
    id = await create(f);
  await settings(f, id, {
    published: true,
    open: true,
    standards: [
      {
        framework: 'ccss-ela',
        scope: 'g6',
        code: 'RL.6.3',
        description: 'Explain plot development and character response.',
      },
    ],
  });
  const p = (
      await f.board('student', id, {
        action: 'post',
        stage: 'rising',
        text: 'My event',
        reasoning: 'The tension increases.',
      })
    ).board.posts[0],
    q = (
      await f.board('otherStudent', id, {
        action: 'post',
        stage: 'climax',
        text: 'Another response',
      })
    ).board.posts.find((p) => p.own);
  const review = {
    learnerId: f.learnerId,
    reviewVersion: 0,
    ratings,
    support: 'supported',
    feedback: 'Explain the link more precisely.',
    evidenceIds: [p.id],
  };
  await f.board('student', id, { action: 'publish-review', ...review }, 403);
  await f.board(
    'teacher',
    id,
    { action: 'publish-review', ...review, evidenceIds: [q.id] },
    400,
  );
  await f.board(
    'teacher',
    id,
    { action: 'publish-review', ...review, evidenceIds: [] },
    400,
  );
  await f.board('teacher', id, { action: 'save-review', ...review });
  assert.equal((await f.board('student', id)).board.reviews.length, 0);
  await f.board('teacher', id, {
    action: 'publish-review',
    ...review,
    reviewVersion: 1,
  });
  const own = (await f.board('student', id)).board.reviews[0].published;
  assert.equal(own.feedback, review.feedback);
  assert.equal(own.evidence[0].version, 1);
  assert.equal((await f.board('otherStudent', id)).board.reviews.length, 0);
  assert.equal((await f.board('teacher', 'evidence')).records.length, 1);
  await f.board('student', 'evidence', undefined, 403);
  await f.board(
    'teacher',
    id,
    { action: 'publish-review', ...review, reviewVersion: 1 },
    409,
  );
  await f.board('student', id, {
    action: 'edit',
    postId: p.id,
    version: 1,
    stage: 'rising',
    text: 'My later explanation',
  });
  assert.equal(
    (await f.board('student', id)).board.reviews[0].published.evidence[0].text,
    'My event',
  );
  f.db.close();
});
test('individual exit reflections are private and can support teacher-reviewed evidence', async () => {
  const f = await fixture(),
    id = await create(f);
  await settings(f, id, { published: true, open: true });
  await f.board('student', id, {
    action: 'reflection',
    version: 0,
    answer:
      'I changed my mind because the last decision resolves the main conflict.',
  });
  assert.equal((await f.board('otherStudent', id)).board.reflections.length, 0);
  assert.equal((await f.board('teacher', id)).board.reflections.length, 1);
  await f.board(
    'student',
    id,
    { action: 'reflection', version: 0, answer: 'Stale' },
    409,
  );
  await f.board('teacher', id, {
    action: 'publish-review',
    learnerId: f.learnerId,
    reviewVersion: 0,
    ratings,
    support: 'independent',
    feedback: 'A reasoned interpretation.',
    evidenceIds: [],
  });
  assert.ok(
    (await f.board('student', id)).board.reviews[0].published.reflection,
  );
  f.db.close();
});
test('staff planning boards stay private even when shared with the teaching team', async () => {
  const f = await fixture(),
    id = await create(f, 'ib-pyp-unit-planner');
  await settings(f, id, {
    published: true,
    open: true,
    pypTheme: 'How we organize ourselves',
  });
  await f.board('teacher', id, {
    action: 'post',
    stage: 's2',
    text: 'Communities develop systems to meet shared needs.',
  });
  assert.equal(
    (await f.board('teacher', id)).board.pypTheme,
    'How we organize ourselves',
  );
  assert.ok(!(await f.board('student', '')).pages.some((p) => p.id === id));
  await f.board('student', id, undefined, 404);
  await f.board(
    'teacher',
    id,
    {
      action: 'publish-review',
      learnerId: f.learnerId,
      reviewVersion: 0,
      ratings,
      support: 'independent',
      feedback: 'Private',
      evidenceIds: [],
    },
    400,
  );
  const saved = await f.board('teacher', id, { action: 'snapshot' }),
    sid = saved.board.snapshots[0].id;
  await f.board('student', id + '/snapshots/' + sid, undefined, 404);
  const b = (await f.board('teacher', id)).board;
  await f.board(
    'teacher',
    id,
    {
      action: 'settings',
      title: b.title,
      prompt: b.prompt,
      published: b.published,
      open: b.open,
      archived: false,
      replies: true,
      reactions: true,
      settingsVersion: b.settingsVersion,
      pypTheme: 'Not a theme',
    },
    400,
  );
  f.db.close();
});
test('saved thumbnails escape content and moved items can be reordered repeatedly without precision failures', async () => {
  const { snapshotThumbnail } = await import('../src/live-board-thumbnail.mjs'),
    { moveStoryEvent } = await import('../src/story-mountain-model.mjs');
  const svg = snapshotThumbnail({
    template: 'story-mountain',
    title: '<script>alert(1)</script>',
    posts: [],
  });
  assert.ok(svg.includes('&lt;script&gt;'));
  assert.ok(!svg.includes('<script>'));
  const board = {
    template: 'story-mountain',
    posts: [
      { id: 'a', stage: 'rising', position: 1, version: 1 },
      { id: 'b', stage: 'rising', position: 1.00000001, version: 1 },
      { id: 'c', stage: 'rising', position: 1000, version: 1 },
    ],
  };
  moveStoryEvent(board, board.posts[2], { stage: 'rising', beforeId: 'b' });
  assert.ok(
    board.posts[0].position < board.posts[2].position &&
      board.posts[2].position < board.posts[1].position,
  );
});
test('notebook Live Board references preserve only bounded geometry and explicit board identifiers', async () => {
  const { cleanDocument } = await import('../src/notebook-model.mjs');
  const attrs = {
    classId: randomUUID(),
    boardId: randomUUID(),
    snapshotId: '',
    title: 'Shared activity',
    x: 24,
    y: 320,
    width: 880,
    height: 680,
  };
  const doc = { type: 'doc', content: [{ type: 'liveBoard', attrs }] };
  assert.deepEqual(cleanDocument(doc).content[0].attrs, attrs);
  assert.throws(() =>
    cleanDocument({
      type: 'doc',
      content: [{ type: 'liveBoard', attrs: { ...attrs, width: -1 } }],
    }),
  );
  assert.throws(() =>
    cleanDocument({
      type: 'doc',
      content: [
        {
          type: 'liveBoard',
          attrs: { ...attrs, url: 'https://evil.invalid/' },
        },
      ],
    }),
  );
});
test('ranking snapshots require an explicit class reveal, then remain immutable', async () => {
  const f = await fixture(),
    id = await create(f, 'rank-justify');
  await settings(f, id, { published: true, open: true });
  await f.board('teacher', id, { action: 'snapshot' }, 400);
  await settings(f, id, { revealRankings: true });
  const saved = await f.board('teacher', id, { action: 'snapshot' });
  assert.equal(saved.board.open, false);
  assert.equal(saved.board.snapshots.length, 1);
  f.db.close();
});
test('lesson links must belong to the current course and snapshot previews retain access checks', async () => {
  const f = await fixture(),
    id = await create(f);
  const b = (await f.board('teacher', id)).board;
  await f.board(
    'teacher',
    id,
    {
      action: 'settings',
      ...b,
      settingsVersion: b.settingsVersion,
      lessonId: 'foreign-lesson',
    },
    400,
  );
  await settings(f, id, { published: true, open: true });
  const saved = await f.board('teacher', id, { action: 'snapshot' }),
    sid = saved.board.snapshots[0].id;
  await f.board('parent', id + '/thumbnail/' + sid, undefined, 403);
  f.db.close();
});
test('teacher boards load with invited students who have no linked sign-in account', async () => {
  const f = await fixture(),
    unlinked = randomUUID();
  f.db
    .prepare(
      'INSERT INTO learners(id,user_id,display_name,created_at) VALUES(?,NULL,?,0)',
    )
    .run(unlinked, 'Invited learner');
  f.db
    .prepare('INSERT INTO class_students VALUES(?,?,0)')
    .run(f.classId, unlinked);
  const id = await create(f),
    b = (await f.board('teacher', id)).board;
  assert.equal(b.roster.length, 3);
  assert.ok(b.roster.find((r) => r.id === unlinked).appearance.color);
  await settings(f, id, { published: true, open: true });
  assert.equal((await f.board('teacher', id)).board.roster.length, 3);
  f.db.close();
});
test('a legacy mixed-content notebook page keeps its notes and shared activity when removing an embed', async () => {
  const f = await fixture(),
    boardId = await create(f),
    sectionId = randomUUID(),
    pageId = randomUUID();
  await settings(f, boardId, { published: true, open: true });
  assert.equal(
    (
      await f.call('teacher', f.base + '/sections', {
        id: sectionId,
        title: 'Week 1',
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await f.call('teacher', f.base + '/pages', {
        id: pageId,
        sectionId,
        title: 'Story activity',
      })
    ).status,
    201,
  );
  const Y = await import('yjs'),
    { decodeState, encodeState } = await import('../src/notebook-sync.mjs'),
    doc = new Y.Doc(),
    route = f.base + '/pages/' + pageId;
  Y.applyUpdate(
    doc,
    decodeState((await (await f.call('teacher', route)).json()).page.syncState),
  );
  const reference = new Y.XmlElement('liveBoard');
  for (const [key, value] of Object.entries({
    classId: f.classId,
    boardId,
    snapshotId: '',
    title: 'Story Mountain',
    x: 24,
    y: 120,
    width: 880,
    height: 680,
  }))
    reference.setAttribute(key, value);
  const fragment = doc.getXmlFragment('document'),
    text = new Y.XmlText();
  text.insert(0, 'Existing page notes.');
  fragment.get(0).insert(0, [text]);
  fragment.insert(fragment.length, [reference]);
  const legacy = (await import('../src/notebook-sync.mjs')).mergeState(
    null,
    encodeState(Y.encodeStateAsUpdate(doc)),
  );
  f.db
    .prepare(
      'UPDATE notebook_pages SET document_json=?,y_state=? WHERE id=? AND learner_id=?',
    )
    .run(JSON.stringify(legacy.document), legacy.state, pageId, f.learnerId);
  const loaded = (await (await f.call('student', route)).json()).page;
  assert.equal(loaded.sectionId, sectionId);
  assert.equal(
    loaded.document.content.find((n) => n.type === 'liveBoard').attrs.boardId,
    boardId,
  );
  assert.ok(
    !(await (await f.call('teacher')).json()).notebooks.some(
      (b) => b.classBoards,
    ),
  );
  fragment.delete(fragment.length - 1, 1);
  {
    const response = await f.call('teacher', route, {
      update: encodeState(Y.encodeStateAsUpdate(doc)),
    });
    assert.equal(response.status, 200, JSON.stringify(await response.json()));
  }
  assert.equal((await f.board('teacher', boardId)).board.id, boardId);
  doc.destroy();
  f.db.close();
});
