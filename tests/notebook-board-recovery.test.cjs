const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const { fixture, origin } = require('./helpers/assignment-fixture.cjs');

async function setup(owner = 'student') {
  const f = await fixture(),
    { handleClassBoards } = await import('../cloudflare/class-boards.mjs');
  f.owner = owner === 'teacher' ? 'teacher' : f.learnerId;
  f.base = '/' + f.classId + '/' + f.owner;
  f.section = randomUUID();
  f.page = randomUUID();
  assert.equal(
    (
      await f.call('teacher', f.base + '/sections', {
        id: f.section,
        title: 'Test Section',
      })
    ).status,
    201,
  );
  f.createBoard = async (title) => {
    const response = await handleClassBoards(
      new Request(origin + '/api/class-boards/classes/' + f.classId, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          expectedUserId: f.users.teacher.id,
          requestId: randomUUID(),
          title,
          template: 'reading-wall',
        }),
      }),
      f.env,
      f.users.teacher,
    );
    assert.equal(response.status, 201);
    return (await response.json()).id;
  };
  f.primary = await f.createBoard('reading');
  f.venn = await f.createBoard('Venn Diagram');
  f.wall = await f.createBoard('Our Reading Wall');
  assert.equal(
    (
      await f.call('teacher', f.base + '/pages', {
        id: f.page,
        title: 'reading',
        sectionId: f.section,
        board: { boardId: f.primary },
      })
    ).status,
    201,
  );
  f.getPage = async (id) =>
    (await (await f.call('teacher', f.base + '/pages/' + id)).json()).page;
  f.pages = async () =>
    (await (await f.call('teacher', f.base)).json()).pages.filter(
      (p) => p.sectionId === f.section,
    );
  f.ref = (id) => ({
    type: 'liveBoard',
    attrs: {
      classId: f.classId,
      boardId: id,
      snapshotId: '',
      title: 'Old title',
      x: 24,
      y: 800,
      width: 880,
      height: 720,
    },
  });
  f.sync = await import('../src/notebook-sync.mjs');
  f.pending = f.sync.appendState(
    f.sync.decodeState((await f.getPage(f.page)).syncState),
    [f.ref(f.venn), f.ref(f.wall)],
  );
  return f;
}

for (const owner of ['teacher', 'student'])
  test(`old notebook window recovers each extra board into its own ${owner} notebook page`, async () => {
    const f = await setup(owner);
    try {
      const update = f.sync.encodeState(f.pending.state),
        response = await f.call('teacher', f.base + '/pages/' + f.page, {
          update,
        });
      assert.equal(response.status, 200);
      const saved = await response.json();
      assert.equal(saved.createdPages.length, 2);
      assert.deepEqual(
        saved.createdPages.map((p) => p.title),
        ['Venn Diagram', 'Our Reading Wall'],
      );
      assert.ok(saved.createdPages.every((p) => p.sectionId === f.section));
      assert.equal(
        (await f.getPage(f.page)).document.content.filter(
          (n) => n.type === 'liveBoard',
        ).length,
        1,
      );
      for (const page of saved.createdPages) {
        const content = (await f.getPage(page.id)).document.content;
        assert.equal(content.length, 1);
        assert.equal(content[0].type, 'liveBoard');
      }
      // The old client retries its unsaved full state; tombstones prevent duplicates.
      assert.equal(
        (await f.call('teacher', f.base + '/pages/' + f.page, { update }))
          .status,
        200,
      );
      assert.equal((await f.pages()).length, 3);
      const repeated = f.sync.appendState(
        f.sync.decodeState((await f.getPage(f.page)).syncState),
        [f.ref(f.venn)],
      );
      assert.equal(
        (
          await f.call('teacher', f.base + '/pages/' + f.page, {
            update: f.sync.encodeState(repeated.state),
          })
        ).status,
        200,
      );
      assert.equal(
        (await f.pages()).length,
        4,
        'A new intentional insertion gets a different page',
      );
      assert.equal((await f.getPage(f.page)).title, 'reading');
    } finally {
      f.db.close();
    }
  });

test('failed recovery keeps the source references and retries safely after a partial copy', async () => {
  const f = await setup();
  try {
    const original = await f.getPage(f.page),
      prepare = f.env.DB.prepare.bind(f.env.DB);
    let copies = 0;
    f.env.DB.prepare = (sql) => {
      if (
        sql.startsWith('INSERT OR IGNORE INTO notebook_pages') &&
        ++copies === 2
      )
        throw Error('Temporary storage failure');
      return prepare(sql);
    };
    const update = f.sync.encodeState(f.pending.state),
      failed = await f.call('teacher', f.base + '/pages/' + f.page, { update });
    assert.notEqual(failed.status, 200);
    assert.equal((await f.getPage(f.page)).syncState, original.syncState);
    f.env.DB.prepare = prepare;
    assert.equal(
      (await f.call('teacher', f.base + '/pages/' + f.page, { update })).status,
      200,
    );
    assert.equal((await f.pages()).length, 3);
  } finally {
    f.db.close();
  }
});

test('old insertions preserve notes, drawings and their original CRDT while adding separate board pages', async () => {
  const f = await setup();
  try {
    const { seedState, appendState, encodeState, mergeState } = f.sync,
      Y = await import('yjs'),
      page = randomUUID();
    const document = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Keep these notes.' }],
        },
        {
          type: 'inkStroke',
          attrs: {
            points: [
              [1, 1],
              [15, 15],
            ],
            color: '#112233',
            size: 2,
            highlight: false,
          },
        },
      ],
    };
    const initial = seedState(document);
    f.db
      .prepare("INSERT INTO notebook_pages VALUES(?,?,?,?,?,'note',?,?,1,0)")
      .run(
        f.classId,
        f.owner,
        page,
        f.section,
        'Lesson notes',
        JSON.stringify(document),
        initial,
      );
    const offline = new Y.Doc();
    Y.applyUpdate(offline, initial);
    const text = offline.getXmlFragment('document').get(0).get(0);
    text.insert(text.length, ' An offline edit.');
    const incoming = appendState(initial, [f.ref(f.venn)]),
      response = await f.call('teacher', f.base + '/pages/' + page, {
        update: encodeState(incoming.state),
      });
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.equal(saved.createdPages.length, 1);
    const row = await f.getPage(page);
    assert.equal(row.document.content.length, 2);
    assert.equal(row.document.content[1].type, 'inkStroke');
    const merged = mergeState(
      f.sync.decodeState(row.syncState),
      encodeState(Y.encodeStateAsUpdate(offline)),
    );
    offline.destroy();
    assert.match(
      JSON.stringify(merged.document),
      /Keep these notes\. An offline edit\./,
    );
    assert.equal(
      merged.document.content.filter((n) => n.type === 'liveBoard').length,
      0,
    );
  } finally {
    f.db.close();
  }
});

test('ordinary content cannot replace a dedicated board and other class boards cannot be recovered into it', async () => {
  const f = await setup();
  try {
    const note = f.sync.appendState(
      f.sync.decodeState((await f.getPage(f.page)).syncState),
      [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'This belongs on a different page' }],
        },
      ],
    );
    assert.equal(
      (
        await f.call('teacher', f.base + '/pages/' + f.page, {
          update: f.sync.encodeState(note.state),
        })
      ).status,
      409,
    );
    const wrong = f.ref(f.venn);
    wrong.attrs.classId = f.otherClass;
    const invalid = f.sync.appendState(
      f.sync.decodeState((await f.getPage(f.page)).syncState),
      [wrong],
    );
    assert.equal(
      (
        await f.call('teacher', f.base + '/pages/' + f.page, {
          update: f.sync.encodeState(invalid.state),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await f.call('student', f.base + '/pages/' + f.page, {
          update: f.sync.encodeState(f.pending.state),
        })
      ).status,
      409,
    );
    assert.equal((await f.pages()).length, 1);
  } finally {
    f.db.close();
  }
});
