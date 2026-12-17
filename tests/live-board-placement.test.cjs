const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const { fixture: base, origin } = require('./helpers/assignment-fixture.cjs');
async function fixture() {
  const f = await base(),
    { handleClassBoards } = await import('../cloudflare/class-boards.mjs');
  f.board = async (who, id = '', body, expected = 200) => {
    const response = await handleClassBoards(
      new Request(
        origin +
          '/api/class-boards/classes/' +
          f.classId +
          (id ? '/' + id : ''),
        {
          method: body ? 'POST' : 'GET',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          ...(body
            ? {
                body: JSON.stringify({
                  requestId: randomUUID(),
                  expectedUserId: f.users[who].id,
                  ...body,
                }),
              }
            : {}),
        },
      ),
      f.env,
      f.users[who],
    );
    const value = await response.json();
    assert.equal(response.status, expected, JSON.stringify(value));
    return value;
  };
  f.open = async (id, patch = {}) => {
    const { board: b } = await f.board('teacher', id);
    return f.board('teacher', id, {
      action: 'settings',
      ...Object.fromEntries(
        [
          'title',
          'prompt',
          'published',
          'open',
          'archived',
          'replies',
          'reactions',
          'settingsVersion',
          'layout',
        ].map((k) => [k, b[k]]),
      ),
      published: true,
      open: true,
      ...patch,
    });
  };
  return f;
}
const doc = (cid, id) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Private teacher planning, not for students.' },
      ],
    },
    {
      type: 'liveBoard',
      attrs: {
        classId: cid,
        boardId: id,
        snapshotId: '',
        title: 'Story Mountain',
        x: 24,
        y: 24,
        width: 880,
        height: 680,
      },
    },
  ],
});
async function source(f, id) {
  const section = randomUUID(),
    page = randomUUID(),
    { seedState } = await import('../src/notebook-sync.mjs'),
    document = doc(f.classId, id);
  f.db
    .prepare('INSERT INTO teacher_notebook_sections VALUES(?,?,?,?,0)')
    .run(f.classId, 'teacher', section, 'Lesson 3 · Plot');
  f.db
    .prepare(
      "INSERT INTO teacher_notebook_pages VALUES(?,?,?,?,?,'note',?,?,1,0)",
    )
    .run(
      f.classId,
      'teacher',
      page,
      section,
      'Plot planning',
      JSON.stringify(document),
      seedState(document),
    );
  return { section, page, document };
}
async function create(f, extra = {}) {
  return (
    await f.board(
      'teacher',
      '',
      {
        action: 'create',
        template: 'story-mountain',
        title: 'Story Mountain',
        ...extra,
      },
      201,
    )
  ).id;
}
const pages = (f, owner) =>
  f.db
    .prepare('SELECT * FROM notebook_pages WHERE class_id=? AND learner_id=?')
    .all(f.classId, owner);
test('dedicated board pages share into matching sections without replacing existing work, then freeze and redeploy', async () => {
  const f = await fixture();
  try {
    const id = await create(f, {
        template: 'reading-wall',
        title: 'Our Reading Wall',
      }),
      section = randomUUID(),
      page = randomUUID();
    let response = await f.call(
      'teacher',
      '/' + f.classId + '/teacher/sections',
      { id: section, title: 'Lesson 8' },
    );
    assert.equal(response.status, 201);
    response = await f.call('teacher', '/' + f.classId + '/teacher/pages', {
      id: page,
      sectionId: section,
      title: 'Ignored title',
      board: { boardId: id },
    });
    assert.equal(response.status, 201, await response.text());
    const source = (
      await (
        await f.call('teacher', '/' + f.classId + '/teacher/pages/' + page)
      ).json()
    ).page;
    assert.equal(source.title, 'Our Reading Wall');
    assert.equal(source.document.content.length, 1);
    assert.equal(source.document.content[0].attrs.boardId, id);
    const { seedState, encodeState } = await import('../src/notebook-sync.mjs'),
      { notebookBoardReference } =
        await import('../src/notebook-board-page.mjs');
    for (const owner of [f.learnerId, f.otherLearner]) {
      f.db
        .prepare('INSERT INTO notebook_sections VALUES(?,?,?,?,0)')
        .run(f.classId, owner, section, 'Lesson 8');
      const document = {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            ...(owner === f.learnerId
              ? { content: [{ type: 'text', text: 'My existing notes.' }] }
              : {}),
          },
        ],
      };
      f.db
        .prepare("INSERT INTO notebook_pages VALUES(?,?,?,?,?,'note',?,?,1,0)")
        .run(
          f.classId,
          owner,
          randomUUID(),
          section,
          'Our Reading Wall',
          JSON.stringify(document),
          seedState(document),
        );
    }
    const opened = await f.open(id, { sourcePageId: page });
    assert.deepEqual(opened.placement, { total: 2, ready: 2, pending: 0 });
    assert.equal(pages(f, f.learnerId).length, 2);
    assert.match(
      pages(f, f.learnerId).find(
        (p) => !notebookBoardReference(JSON.parse(p.document_json)),
      ).document_json,
      /My existing notes/,
    );
    assert.equal(
      pages(f, f.otherLearner).length,
      1,
      'Blank matching page is reused',
    );
    const studentPage = pages(f, f.learnerId).find((p) =>
      notebookBoardReference(JSON.parse(p.document_json)),
    );
    assert.equal(studentPage.section_id, section);
    assert.equal(studentPage.title, 'Our Reading Wall');
    await f.board('teacher', id, { action: 'sync-notebooks' });
    assert.equal(pages(f, f.learnerId).length, 2);
    const extra = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'No extra notes on a board page.' }],
        },
      ],
    };
    response = await f.call('student', f.base + '/pages/' + studentPage.id, {
      update: encodeState(seedState(extra)),
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'BOARD_PAGE');
    await f.board('student', id, {
      action: 'post',
      stage: 'question',
      text: 'Why does the character return?',
    });
    const ended = await f.board('teacher', id, { action: 'snapshot' }),
      snapshotId = ended.board.closedSnapshotId;
    assert.ok(snapshotId);
    const finalPage = pages(f, f.learnerId).find(
      (p) =>
        notebookBoardReference(JSON.parse(p.document_json))?.snapshotId ===
        snapshotId,
    );
    assert.ok(finalPage);
    await f.board(
      'student',
      id,
      { action: 'post', stage: 'question', text: 'Late post' },
      409,
    );
    await f.open(id);
    await f.board('student', id, {
      action: 'post',
      stage: 'prediction',
      text: 'I predict a reunion.',
    });
    const saved = await f.board('student', id + '/snapshots/' + snapshotId);
    assert.equal(saved.snapshot.posts.length, 1);
    assert.equal(
      saved.snapshot.posts[0].text,
      'Why does the character return?',
    );
    assert.equal(
      pages(f, f.learnerId).find((p) => p.id === finalPage.id).document_json,
      finalPage.document_json,
    );
    response = await f.call(
      'otherTeacher',
      '/' + f.otherClass + '/teacher/pages',
      {
        id: randomUUID(),
        sectionId: 'printouts',
        title: 'Forbidden board',
        board: { boardId: id },
      },
    );
    assert.equal(response.status, 404);
  } finally {
    f.db.close();
  }
});
test('legacy published boards repair their missing notebook placement when a teacher opens them', async () => {
  const f = await fixture();
  try {
    const id = await create(f);
    await source(f, id);
    const key = `class-boards/${f.classId}/${id}/board.json`,
      object = await f.env.WORKSHEETS.get(key),
      board = JSON.parse(new TextDecoder().decode(await object.arrayBuffer()));
    Object.assign(board, { published: true, open: true });
    await f.env.WORKSHEETS.put(key, JSON.stringify(board));
    assert.equal(pages(f, f.learnerId).length, 0);
    await f.board('teacher', id);
    assert.equal(pages(f, f.learnerId).length, 1);
    assert.equal(pages(f, f.otherLearner).length, 1);
  } finally {
    f.db.close();
  }
});
test('partial storage failures are reported, do not block existing notebook work, and can be retried', async () => {
  const f = await fixture();
  try {
    const id = await create(f);
    await source(f, id);
    const prepare = f.env.DB.prepare.bind(f.env.DB);
    let fail = true;
    f.env.DB.prepare = (sql) => {
      if (fail && sql.startsWith('INSERT OR IGNORE INTO notebook_pages'))
        throw Error('Temporary D1 failure');
      return prepare(sql);
    };
    const result = await f.open(id);
    assert.deepEqual(result.placement, { total: 2, ready: 0, pending: 2 });
    assert.equal((await f.call('student', f.base)).status, 200);
    fail = false;
    const retry = await f.board('teacher', id, { action: 'sync-notebooks' });
    assert.deepEqual(retry.placement, { total: 2, ready: 2, pending: 0 });
    assert.equal(pages(f, f.learnerId).length, 1);
  } finally {
    f.db.close();
  }
});
test('opening an embedded board creates one shared reference in each notebook, in the source section, without copying private teacher content', async () => {
  const f = await fixture();
  try {
    const id = await create(f),
      src = await source(f, id);
    assert.equal(pages(f, f.learnerId).length, 0);
    const opened = await f.open(id);
    assert.deepEqual(opened.placement, { total: 2, ready: 2, pending: 0 });
    for (const owner of [f.learnerId, f.otherLearner]) {
      const rows = pages(f, owner);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].section_id, src.section);
      assert.equal(rows[0].title, 'Plot planning');
      const document = JSON.parse(rows[0].document_json);
      assert.equal(document.content[1].attrs.boardId, id);
      assert.ok(!JSON.stringify(document).includes('Private teacher'));
    }
    await f.board('student', id, {
      action: 'post',
      stage: 'rising',
      text: 'The storm raises the stakes.',
    });
    assert.equal((await f.board('teacher', id)).board.posts.length, 1);
    assert.equal((await f.board('otherStudent', id)).board.posts.length, 1);
  } finally {
    f.db.close();
  }
});
test('retries, notebook polling, and reopen never duplicate pages or overwrite student edits', async () => {
  const f = await fixture();
  try {
    const id = await create(f);
    await source(f, id);
    await f.open(id);
    const row = pages(f, f.learnerId)[0],
      { seedState } = await import('../src/notebook-sync.mjs'),
      document = JSON.parse(row.document_json);
    document.content.push({
      type: 'paragraph',
      content: [{ type: 'text', text: 'My own response stays here.' }],
    });
    const state = seedState(document);
    f.db
      .prepare(
        'UPDATE notebook_pages SET document_json=?,y_state=?,version=2 WHERE id=? AND learner_id=?',
      )
      .run(JSON.stringify(document), state, row.id, f.learnerId);
    for (let i = 0; i < 3; i++) {
      await f.board('teacher', id, { action: 'sync-notebooks' });
      assert.equal((await f.call('student', f.base)).status, 200);
    }
    await f.open(id, { open: false });
    await f.open(id);
    assert.equal(pages(f, f.learnerId).length, 2);
    assert.equal(
      pages(f, f.learnerId).find((p) => p.id === row.id).document_json,
      JSON.stringify(document),
    );
    assert.equal(pages(f, f.learnerId).find((p) => p.id === row.id).version, 2);
  } finally {
    f.db.close();
  }
});
test('students joining later receive published boards while drafts, archived boards, staff planning and other classes stay private', async () => {
  const f = await fixture();
  try {
    const live = await create(f);
    await f.open(live);
    await create(f, { title: 'Still a draft' });
    const staff = await create(f, { template: 'ib-pyp-unit-planner' });
    await f.open(staff);
    const archived = await create(f);
    await f.open(archived);
    await f.open(archived, { archived: true, open: false });
    const learner = randomUUID();
    f.db
      .prepare('INSERT INTO learners VALUES(?,?,NULL,0)')
      .run(learner, 'Late enrolment');
    f.db
      .prepare('INSERT INTO class_students VALUES(?,?,0)')
      .run(f.classId, learner);
    const response = await f.call('teacher', '/' + f.classId + '/' + learner);
    assert.equal(response.status, 200);
    const received = pages(f, learner);
    assert.equal(received.length, 1);
    assert.equal(
      JSON.parse(received[0].document_json).content[1].attrs.boardId,
      live,
    );
    await f.board('student', live, { action: 'sync-notebooks' }, 403);
    await f.board('otherTeacher', live, { action: 'sync-notebooks' }, 404);
    assert.equal(
      (await f.call('otherTeacher', '/' + f.classId + '/' + learner)).status,
      404,
    );
  } finally {
    f.db.close();
  }
});
test('older copies stay intact while the corresponding page is added and deleted copies are not resurrected', async () => {
  const f = await fixture();
  try {
    const id = await create(f),
      { document } = await source(f, id),
      pid = randomUUID(),
      { seedState } = await import('../src/notebook-sync.mjs');
    f.db
      .prepare("INSERT INTO notebook_pages VALUES(?,?,?,?,?,'note',?,?,1,0)")
      .run(
        f.classId,
        f.learnerId,
        pid,
        'printouts',
        'Existing work',
        JSON.stringify(document),
        seedState(document),
      );
    await f.open(id);
    assert.equal(pages(f, f.learnerId).length, 2);
    f.db
      .prepare(
        "INSERT INTO notebook_item_meta(class_id,book_owner,kind,item_id,metadata,updated_at) VALUES(?,?,'page',?,?,0)",
      )
      .run(
        f.classId,
        f.learnerId,
        pid,
        JSON.stringify({ deletedAt: Date.now() }),
      );
    await f.board('teacher', id, { action: 'sync-notebooks' });
    assert.equal(pages(f, f.learnerId).length, 2);
  } finally {
    f.db.close();
  }
});
test('layout and interaction choices persist, are shared between roles, and unsupported or student changes are rejected', async () => {
  const f = await fixture();
  try {
    const id = await create(f, {
      layout: 'columns',
      background: 'forest',
      replies: false,
    });
    await f.open(id);
    assert.equal((await f.board('student', id)).board.layout, 'columns');
    const { board: b } = await f.board('teacher', id);
    await f.board(
      'student',
      id,
      { action: 'settings', ...b, layout: 'rows' },
      403,
    );
    await f.board(
      'teacher',
      id,
      { ...b, action: 'settings', layout: 'javascript:evil' },
      400,
    );
    await f.open(id, { layout: 'timeline' });
    assert.equal((await f.board('student', id)).board.layout, 'timeline');
    const ranking = await create(f, { template: 'rank-justify' });
    const { board: rank } = await f.board('teacher', ranking);
    await f.board(
      'teacher',
      ranking,
      { ...rank, action: 'settings', layout: 'columns' },
      400,
    );
    assert.equal((await f.board('teacher', ranking)).board.layout, 'activity');
  } finally {
    f.db.close();
  }
});

test('matching section and page names reuse student work and preserve concurrent CRDT edits', async () => {
  const f = await fixture();
  try {
    const id = await create(f),
      src = await source(f, id),
      section = randomUUID(),
      page = randomUUID(),
      { seedState, encodeState, mergeState } =
        await import('../src/notebook-sync.mjs'),
      Y = await import('yjs');
    f.db
      .prepare('INSERT INTO notebook_sections VALUES(?,?,?,?,0)')
      .run(f.classId, f.learnerId, section, 'lesson 3 · plot');
    const document = {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'My existing response.' }],
          },
        ],
      },
      before = seedState(document);
    f.db
      .prepare("INSERT INTO notebook_pages VALUES(?,?,?,?,?,'note',?,?,1,0)")
      .run(
        f.classId,
        f.learnerId,
        page,
        section,
        '  Plot   planning  ',
        JSON.stringify(document),
        before,
      );
    const offline = new Y.Doc();
    Y.applyUpdate(offline, before);
    const text = offline.getXmlFragment('document').get(0).get(0);
    text.insert(text.length, ' An offline addition.');
    const offlineUpdate = Y.encodeStateAsUpdate(offline);
    offline.destroy();
    const result = await f.open(id, { sourcePageId: src.page });
    assert.equal(result.placement.pending, 0);
    const rows = pages(f, f.learnerId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, page);
    assert.equal(rows[0].section_id, section);
    assert.equal(rows[0].version, 2);
    assert.equal(
      f.db
        .prepare(
          'SELECT COUNT(*) AS n FROM notebook_sections WHERE class_id=? AND learner_id=?',
        )
        .get(f.classId, f.learnerId).n,
      1,
    );
    const merged = mergeState(rows[0].y_state, encodeState(offlineUpdate));
    assert.match(
      JSON.stringify(merged.document),
      /My existing response\. An offline addition\./,
    );
    assert.ok(
      merged.document.content.some(
        (n) => n.type === 'liveBoard' && n.attrs.boardId === id,
      ),
    );
    for (let i = 0; i < 2; i++)
      await f.board('teacher', id, { action: 'sync-notebooks' });
    assert.equal(pages(f, f.learnerId)[0].version, 2);
  } finally {
    f.db.close();
  }
});
test('the originating teacher page selects placement and arbitrary page identifiers are rejected', async () => {
  const f = await fixture();
  try {
    const id = await create(f),
      // eslint-disable-next-line no-unused-vars -- source() is awaited for its side effects and the result is not needed
      first = await source(f, id),
      second = await source(f, id);
    f.db
      .prepare('UPDATE teacher_notebook_pages SET title=? WHERE id=?')
      .run('Cause and effect chain', second.page);
    await f.open(id, { sourcePageId: randomUUID() }).then(
      () => assert.fail('Unknown source accepted'),
      (error) => assert.match(error.message, /409/),
    );
    const opened = await f.open(id, { sourcePageId: second.page });
    assert.equal(opened.placement.ready, 2);
    assert.equal(pages(f, f.learnerId)[0].section_id, second.section);
    assert.equal(pages(f, f.learnerId)[0].title, 'Cause and effect chain');
    await f.open(id, { open: false });
    await f.open(id);
    assert.ok(
      pages(f, f.learnerId).every((p) => p.section_id === second.section),
    );
    assert.equal(pages(f, f.learnerId).length, 2);
  } finally {
    f.db.close();
  }
});
test('Venn category defaults and custom headings are shared and final headings stay immutable on redeploy', async () => {
  const f = await fixture();
  try {
    const id = await create(f, { template: 'venn-diagram' });
    assert.deepEqual((await f.board('teacher', id)).board.sectionLabels, {
      s1: 'Category A',
      s2: 'Both',
      s3: 'Category B',
    });
    await f.open(id, {
      sectionLabels: { s1: 'Ocean', s2: 'Shared features', s3: 'Forest' },
    });
    await f.board('student', id, {
      action: 'post',
      stage: 's2',
      text: 'Both support living things.',
    });
    const ended = await f.board('teacher', id, { action: 'snapshot' }),
      snapshot = ended.board.closedSnapshotId;
    assert.ok(snapshot);
    await f.board(
      'student',
      id,
      { action: 'post', stage: 's1', text: 'A late response' },
      409,
    );
    await f.open(id, {
      sectionLabels: { s1: 'Beach', s2: 'Both', s3: 'Mountain' },
    });
    assert.equal(
      (await f.board('student', id)).board.sectionLabels.s1,
      'Beach',
    );
    const object = await f.env.WORKSHEETS.get(
        `class-boards/${f.classId}/${id}/board.json`,
      ),
      stored = JSON.parse(new TextDecoder().decode(await object.arrayBuffer()));
    assert.equal(
      stored.snapshots.find((s) => s.id === snapshot).sectionLabels.s1,
      'Ocean',
    );
  } finally {
    f.db.close();
  }
});
