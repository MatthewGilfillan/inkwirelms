const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const { fixture, origin } = require('./helpers/notebook-fixture.cjs');
async function plan(f, option = true) {
  f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(
    f.classId,
    JSON.stringify({
      autoNotebookSections: option,
      lessons: [
        { id: 'a', title: 'Opening', date: '2026-11-03' },
        { id: 'b', title: 'Evidence', date: '2026-11-10' },
        { id: 'c', title: 'Reflection', date: '2026-11-17' },
      ],
    }),
    'teacher',
  );
}
async function page(f, base = f.base, sectionId = 'printouts') {
  const id = randomUUID();
  assert.equal(
    (
      await f.call('teacher', base + '/pages', {
        id,
        sectionId,
        title: 'Model paragraph',
      })
    ).status,
    201,
  );
  return id;
}
const organize = (f, base, kind, id, action, extra = {}, who = 'teacher') =>
  f.call(who, base + '/organize', {
    kind,
    id,
    action,
    requestId: randomUUID(),
    ...extra,
  });
function storage(f) {
  const map = new Map();
  f.env.WORKSHEETS = {
    async get(key) {
      const item = map.get(key);
      return item
        ? {
            body: item.bytes,
            customMetadata: item.options.customMetadata,
            arrayBuffer: async () => item.bytes,
          }
        : null;
    },
    async put(key, bytes, options = {}) {
      map.set(key, { bytes: new Uint8Array(bytes), options });
    },
  };
  return map;
}
test('automatic notebook section names omit generated titles and retain topics and section IDs', async () => {
  const f = await fixture();
  try {
    await plan(f);
    const row = f.db.prepare('SELECT content FROM course_overviews').get();
    const course = JSON.parse(row.content);
    course.lessons[0].title = 'Week 1 Lesson 1';
    course.lessons[1].title = 'Week 2';
    f.db
      .prepare('UPDATE course_overviews SET content=?')
      .run(JSON.stringify(course));
    const teacher = '/' + f.classId + '/teacher';
    const { sections } = await (await f.call('teacher', teacher)).json();
    assert.deepEqual(
      sections.map(({ id, title }) => ({ id, title })),
      [
        { id: 'lesson-a', title: 'Lesson 1 · 3 Nov' },
        { id: 'lesson-b', title: 'Lesson 2 · 10 Nov' },
        { id: 'lesson-c', title: 'Lesson 3 · 17 Nov · Reflection' },
      ],
    );
  } finally {
    f.db.close();
  }
});
test('teacher notebooks are pinned and private, including empty classes; lesson sections default on and preserve populated sections when a plan changes', async () => {
  const f = await fixture();
  try {
    await plan(f);
    const teacher = '/' + f.classId + '/teacher',
      catalog = await (await f.call('teacher', teacher)).json();
    assert.equal(catalog.sections.length, 3);
    assert.ok(catalog.sections.every((s) => s.automatic));
    for (const who of ['student', 'parent', 'otherTeacher'])
      assert.equal((await f.call(who, teacher)).status, 404);
    const id = await page(f, teacher, 'lesson-c');
    const course = JSON.parse(
      f.db.prepare('SELECT content FROM course_overviews').get().content,
    );
    course.lessons.pop();
    f.db
      .prepare('UPDATE course_overviews SET content=?')
      .run(JSON.stringify(course));
    const after = await (await f.call('teacher', teacher)).json();
    assert.ok(after.sections.some((s) => s.id === 'lesson-c'));
    assert.ok(after.pages.some((p) => p.id === id));
    course.autoNotebookSections = false;
    f.db
      .prepare('UPDATE course_overviews SET content=?')
      .run(JSON.stringify(course));
    const off = await (await f.call('teacher', f.base)).json();
    assert.deepEqual(
      off.sections.map((s) => s.id),
      ['printouts'],
    );
  } finally {
    f.db.close();
  }
});
test('section groups and subpages can be ordered, renamed, deleted and restored without erasing content', async () => {
  const f = await fixture();
  try {
    const group = randomUUID(),
      section = randomUUID();
    await f.call('teacher', f.base + '/sections', {
      id: group,
      title: 'Resources',
      group: true,
    });
    await f.call('teacher', f.base + '/sections', {
      id: section,
      title: 'Reading',
      parentId: group,
    });
    const a = await page(f, f.base, section),
      b = await page(f, f.base, section);
    assert.equal(
      (await organize(f, f.base, 'page', b, 'parent', { parentId: a })).status,
      200,
    );
    assert.equal(
      (await organize(f, f.base, 'page', a, 'parent', { parentId: b })).status,
      400,
    );
    assert.equal(
      (
        await organize(f, f.base, 'section', section, 'rename', {
          title: 'Reading journal',
        })
      ).status,
      200,
    );
    assert.equal(
      (await organize(f, f.base, 'section', group, 'delete')).status,
      200,
    );
    assert.equal(
      (await (await f.call('teacher', f.base)).json()).pages.length,
      0,
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM notebook_pages').get().n,
      2,
    );
    assert.equal(
      (await organize(f, f.base, 'section', group, 'restore')).status,
      200,
    );
    const visible = await (await f.call('teacher', f.base)).json();
    assert.equal(visible.pages.length, 2);
    assert.equal(visible.pages.find((p) => p.id === b).depth, 1);
    assert.equal(
      visible.sections.find((s) => s.id === section).title,
      'Reading journal',
    );
    assert.equal(
      (
        await f.call('teacher', f.base + '/pages', {
          id: randomUUID(),
          title: 'Bad',
          sectionId: group,
        })
      ).status,
      400,
    );
    assert.equal((await f.call('parent', f.base + '/trash')).status, 403);
  } finally {
    f.db.close();
  }
});
test('copy/distribute include subpages and private assets, are idempotent and seed independent collaboration documents', async () => {
  const f = await fixture();
  try {
    const map = storage(f),
      teacher = '/' + f.classId + '/teacher',
      root = await page(f, teacher),
      child = await page(f, teacher);
    await organize(f, teacher, 'page', child, 'parent', { parentId: root });
    const asset = randomUUID(),
      mime = 'image/png',
      fileName = 'Evidence.png',
      bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    map.set(`notebook-files/${f.classId}/teacher/${root}/${asset}`, {
      bytes,
      options: { customMetadata: { mime, fileName, size: '8' } },
    });
    const { seedState, encodeState } = await import('../src/notebook-sync.mjs');
    await f.call('teacher', teacher + '/pages/' + root, {
      update: encodeState(
        seedState({
          type: 'doc',
          content: [
            {
              type: 'notebookFile',
              attrs: {
                assetId: asset,
                mime,
                fileName,
                size: 8,
                x: 20,
                y: 30,
                width: 400,
                height: 240,
              },
            },
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Teacher original' }],
            },
          ],
        }),
      ),
    });
    const request = {
      kind: 'page',
      id: root,
      action: 'distribute',
      learners: [f.learnerId, f.otherLearner],
      requestId: randomUUID(),
    };
    for (let retry = 0; retry < 2; retry++) {
      const response = await f.call('teacher', teacher + '/organize', request);
      assert.equal(response.status, 200, await response.clone().text());
    }
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM notebook_pages').get().n,
      4,
    );
    const target = await (await f.call('student', f.base)).json();
    assert.equal(target.pages.length, 2);
    assert.equal(target.pages.filter((p) => p.parentId).length, 1);
    const copy = target.pages.find((p) => !p.parentId),
      Y = await import('yjs'),
      { decodeState } = await import('../src/notebook-sync.mjs');
    const current = (
        await (await f.call('student', f.base + '/pages/' + copy.id)).json()
      ).page,
      d = new Y.Doc();
    Y.applyUpdate(d, decodeState(current.syncState));
    const text = new Y.XmlText();
    text.insert(0, ' Student addition');
    const paragraph = d
      .getXmlFragment('document')
      .toArray()
      .find((n) => n.nodeName === 'paragraph');
    paragraph.insert(0, [text]);
    assert.equal(
      (
        await f.call('student', f.base + '/pages/' + copy.id, {
          update: encodeState(Y.encodeStateAsUpdate(d)),
        })
      ).status,
      200,
    );
    const original = (
      await (await f.call('teacher', teacher + '/pages/' + root)).json()
    ).page;
    assert.doesNotMatch(JSON.stringify(original.document), /Student addition/);
    assert.ok(
      map.has(`notebook-files/${f.classId}/${f.learnerId}/${copy.id}/${asset}`),
    );
    d.destroy();
  } finally {
    f.db.close();
  }
});
test('page moves retain subpages and leave a recoverable original across notebooks; unauthorized destinations do not receive content', async () => {
  const f = await fixture();
  try {
    const a = await page(f),
      b = await page(f);
    await organize(f, f.base, 'page', b, 'parent', { parentId: a });
    const bad = await organize(f, f.base, 'page', a, 'copy', {
      bookId: f.otherClass + '.teacher',
      sectionId: 'printouts',
    });
    assert.equal(bad.status, 404);
    const target = '/' + f.classId + '/teacher',
      response = await organize(f, f.base, 'page', a, 'move', {
        bookId: f.classId + '.teacher',
        sectionId: 'printouts',
      });
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(
      (await (await f.call('teacher', f.base)).json()).pages.length,
      0,
    );
    assert.equal(
      (await (await f.call('teacher', target)).json()).pages.length,
      2,
    );
    assert.equal((await organize(f, f.base, 'page', a, 'restore')).status, 200);
    assert.equal(
      (await (await f.call('teacher', f.base)).json()).pages.length,
      2,
    );
  } finally {
    f.db.close();
  }
});
test('password sections restrict catalogs, page reads, file reads and writes until the current account unlocks them', async () => {
  const f = await fixture();
  try {
    storage(f);
    const section = randomUUID();
    await f.call('teacher', f.base + '/sections', {
      id: section,
      title: 'Protected',
    });
    const id = await page(f, f.base, section);
    assert.equal(
      (
        await organize(f, f.base, 'section', section, 'password', {
          password: 'fictional-password',
        })
      ).status,
      200,
    );
    const catalog = await (await f.call('student', f.base)).json();
    assert.equal(catalog.pages.length, 0);
    assert.equal(catalog.sections.find((s) => s.id === section).locked, true);
    assert.doesNotMatch(JSON.stringify(catalog), /passwordHash|passwordSalt/);
    for (const who of ['teacher', 'student', 'parent'])
      assert.equal((await f.call(who, f.base + '/pages/' + id)).status, 423);
    assert.equal(
      (
        await organize(
          f,
          f.base,
          'section',
          section,
          'unlock',
          { sectionId: section, password: 'bad' },
          'student',
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await organize(
          f,
          f.base,
          'section',
          section,
          'unlock',
          { sectionId: section, password: 'fictional-password' },
          'student',
        )
      ).status,
      200,
    );
    assert.equal(
      (await f.call('student', f.base + '/pages/' + id)).status,
      200,
    );
    assert.equal((await f.call('parent', f.base + '/pages/' + id)).status, 423);
    f.db.prepare('DELETE FROM notebook_section_unlocks').run();
    assert.equal(
      (await f.call('student', f.base + '/pages/' + id)).status,
      423,
    );
  } finally {
    f.db.close();
  }
});
test('templates and saved versions create independent pages and preserve the current page', async () => {
  const f = await fixture();
  try {
    const a = await page(f),
      { seedState, encodeState } = await import('../src/notebook-sync.mjs');
    await f.call('teacher', f.base + '/pages/' + a, {
      update: encodeState(
        seedState({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Use one quotation.' }],
            },
          ],
        }),
      ),
    });
    await organize(f, f.base, 'page', a, 'template');
    const b = await page(f),
      bp = (await (await f.call('teacher', f.base + '/pages/' + b)).json())
        .page;
    assert.match(JSON.stringify(bp.document), /Use one quotation/);
    await organize(f, f.base, 'page', a, 'checkpoint');
    const versions = await (
      await f.call('teacher', f.base + '/versions/' + a)
    ).json();
    assert.ok(versions.versions.length >= 1);
    const restore = await organize(f, f.base, 'page', a, 'restore-version', {
      revision: versions.versions[0].revision,
    });
    assert.equal(restore.status, 200, await restore.clone().text());
    const restored = await restore.json();
    assert.notEqual(restored.id, a);
    assert.equal((await f.call('teacher', f.base + '/pages/' + a)).status, 200);
  } finally {
    f.db.close();
  }
});
test('Office/photo assets validate content and remain scoped to current notebook membership', async () => {
  const f = await fixture();
  try {
    storage(f);
    const id = await page(f),
      asset = randomUUID(),
      { handleNotebooks } = await import('../cloudflare/notebooks.mjs'),
      route = '/api/notebooks' + f.base + '/pages/' + id + '/assets/' + asset;
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const request = (who, body, extra = {}) =>
      handleNotebooks(
        new Request(origin + route, {
          method: body ? 'POST' : 'GET',
          headers: {
            Origin: origin,
            'Content-Type': 'image/png',
            'X-File-Name': 'Lake.png',
            'X-File-Size': String(body?.length || 8),
            ...extra,
          },
          ...(body ? { body } : {}),
        }),
        f.env,
        f.users[who],
      );
    assert.equal((await request('student', bytes)).status, 403);
    assert.equal(
      (await request('teacher', bytes, { Origin: 'https://invalid.example' }))
        .status,
      403,
    );
    assert.equal(
      (await request('teacher', new Uint8Array([1, 2, 3]))).status,
      400,
    );
    assert.equal((await request('teacher', bytes)).status, 201);
    assert.equal((await request('parent')).status, 200);
    assert.equal((await request('otherParent')).status, 404);
    f.db.prepare('DELETE FROM learner_parents').run();
    assert.equal((await request('parent')).status, 404);
    const { validFileBytes } = await import('../cloudflare/notebook-files.mjs');
    assert.equal(
      validFileBytes(
        new TextEncoder().encode(
          'PK\x03\x04[Content_Types].xml word/document.xml',
        ),
        'docx',
      ),
      true,
    );
    assert.equal(
      validFileBytes(
        new TextEncoder().encode(
          'PK\x03\x04[Content_Types].xml word/document.xml',
        ),
        'pptx',
      ),
      false,
    );
    assert.equal(
      validFileBytes(
        new Uint8Array([208, 207, 17, 224, 161, 177, 26, 225]),
        'ppt',
      ),
      true,
    );
  } finally {
    f.db.close();
  }
});
test('imported worksheet routes also enforce notebook section locks and recoverable deletion', async () => {
  const f = await fixture();
  try {
    storage(f);
    const w = randomUUID(),
      section = randomUUID(),
      { handleWorksheets } = await import('../cloudflare/worksheets.mjs');
    f.db
      .prepare(
        'INSERT INTO worksheets(id,class_id,title,pdf_key,pages_json,created_by,created_at) VALUES(?,?,?,?,?,?,0)',
      )
      .run(
        w,
        f.classId,
        'Private reading',
        'private.pdf',
        '[{"width":612,"height":792}]',
        'teacher',
      );
    await f.call('teacher', f.base + '/sections', {
      id: section,
      title: 'Protected',
    });
    await f.call('teacher', f.base + '/pages/' + w, {
      action: 'move',
      sectionId: section,
    });
    await organize(f, f.base, 'section', section, 'password', {
      password: 'fictional-password',
    });
    const read = (who, suffix) =>
      handleWorksheets(
        new Request(
          origin +
            '/api/worksheets/' +
            w +
            suffix +
            '?learnerId=' +
            f.learnerId +
            '&notebook=1',
        ),
        f.env,
        f.users[who],
      );
    for (const who of ['teacher', 'student', 'parent'])
      assert.equal((await read(who, '/pdf')).status, 423);
    await organize(f, f.base, 'section', section, 'unlock', {
      sectionId: section,
      password: 'fictional-password',
    });
    assert.equal((await organize(f, f.base, 'page', w, 'delete')).status, 200);
    assert.equal((await read('teacher', '')).status, 404);
    await organize(f, f.base, 'page', w, 'restore');
    assert.equal((await read('teacher', '')).status, 200);
  } finally {
    f.db.close();
  }
});
