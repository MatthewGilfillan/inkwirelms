const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const { fixture: base, origin } = require('./helpers/assignment-fixture.cjs');
async function fixture() {
  const f = await base(),
    { handleClassBoards } = await import('../cloudflare/class-boards.mjs');
  f.boards = (who, suffix = '', body, headers = {}) =>
    handleClassBoards(
      new Request(origin + '/api/class-boards/classes/' + f.classId + suffix, {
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
      }),
      f.env,
      f.users[who],
    );
  return f;
}
async function call(f, who, suffix = '', body, status = 200) {
  const r = await f.boards(who, suffix, body),
    data = await r.json();
  assert.equal(r.status, status, JSON.stringify(data));
  return data;
}
async function create(f) {
  return (
    await call(
      f,
      'teacher',
      '',
      {
        action: 'create',
        title: 'Class ideas',
        prompt: 'Who controls the rules?',
      },
      201,
    )
  ).id;
}
async function settings(f, id, extra = {}) {
  const { board } = await call(f, 'teacher', '/' + id);
  return call(f, 'teacher', '/' + id, {
    action: 'settings',
    title: board.title,
    prompt: board.prompt,
    published: board.published,
    open: board.open,
    archived: board.archived,
    replies: board.replies,
    reactions: board.reactions,
    settingsVersion: board.settingsVersion,
    ...extra,
  });
}
async function open(f, id) {
  return settings(f, id, { published: true, open: true });
}
test('boards remain insertable without appearing as notebooks; drafts, families and removed members stay isolated', async () => {
  const f = await fixture(),
    id = await create(f);
  const teacher = (await (await f.call('teacher')).json()).notebooks;
  assert.equal(teacher.filter((b) => b.classBoards).length, 0);
  const student = (await (await f.call('student')).json()).notebooks;
  assert.equal(student.filter((b) => b.classBoards).length, 0);
  assert.equal(student[0].learnerId, f.learnerId);
  assert.equal(
    (await (await f.call('parent')).json()).notebooks.some(
      (b) => b.classBoards,
    ),
    false,
  );
  assert.equal((await call(f, 'student')).pages.length, 0);
  await call(f, 'student', '/' + id, undefined, 404);
  await call(f, 'parent', '/' + id, undefined, 403);
  await call(f, 'otherTeacher', '/' + id, undefined, 404);
  await call(f, 'student', '', { action: 'create' }, 403);
  await open(f, id);
  assert.equal((await call(f, 'student')).pages[0].id, id);
  await settings(f, id, { archived: true, open: false });
  await call(f, 'student', '/' + id, undefined, 404);
  await settings(f, id, { archived: false });
  await call(f, 'student', '/' + id);
  f.db
    .prepare('DELETE FROM class_students WHERE class_id=? AND learner_id=?')
    .run(f.classId, f.learnerId);
  await call(f, 'student', '/' + id, undefined, 404);
  assert.equal((await (await f.call('student')).json()).notebooks.length, 0);
  f.db.close();
});
test('students own their contributions; staff moderation cannot be undone by students', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  let result = await call(f, 'student', '/' + id, {
      action: 'post',
      title: 'Rules',
      text: 'Words shape what people accept.',
    }),
    p = result.board.posts[0];
  assert.equal(p.own, true);
  assert.equal(p.authorId, undefined);
  assert.equal(
    (await call(f, 'otherStudent', '/' + id)).board.posts[0].own,
    false,
  );
  await call(
    f,
    'otherStudent',
    '/' + id,
    {
      action: 'edit',
      postId: p.id,
      version: p.version,
      title: 'Takeover',
      text: 'No',
    },
    403,
  );
  await call(
    f,
    'otherStudent',
    '/' + id,
    { action: 'delete', postId: p.id, version: p.version },
    403,
  );
  await call(f, 'teacher', '/' + id, {
    action: 'pin',
    postId: p.id,
    pinned: true,
  });
  result = await call(f, 'teacher', '/' + id, {
    action: 'delete',
    postId: p.id,
    version: 2,
  });
  p = result.board.posts[0];
  assert.equal(p.moderated, true);
  await call(
    f,
    'student',
    '/' + id,
    { action: 'restore', postId: p.id, version: p.version },
    403,
  );
  assert.equal((await call(f, 'otherStudent', '/' + id)).board.posts.length, 0);
  await call(f, 'invitedTeacher', '/' + id, {
    action: 'restore',
    postId: p.id,
    version: p.version,
  });
  result = await call(f, 'student', '/' + id, {
    action: 'edit',
    postId: p.id,
    version: 4,
    title: 'Rules revised',
    text: 'My revision',
  });
  assert.equal(result.board.posts[0].version, 5);
  await call(
    f,
    'student',
    '/' + id,
    { action: 'edit', postId: p.id, version: 1, title: 'Old', text: 'Old' },
    409,
  );
  f.db.close();
});
test('posting closure and reply/reaction controls are enforced on server and conditional reads remain account-specific', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  const p = (
    await call(f, 'student', '/' + id, { action: 'post', text: 'An idea' })
  ).board.posts[0];
  const first = await f.boards('student', '/' + id);
  const tag = first.headers.get('ETag');
  assert.ok(tag);
  assert.equal(
    (await f.boards('student', '/' + id, undefined, { 'If-None-Match': tag }))
      .status,
    304,
  );
  assert.equal(
    (
      await f.boards('otherStudent', '/' + id, undefined, {
        'If-None-Match': tag,
      })
    ).status,
    200,
  );
  await settings(f, id, { open: false });
  for (const body of [
    { action: 'post', text: 'late' },
    { action: 'edit', postId: p.id, version: 1, text: 'late' },
    { action: 'comment', postId: p.id, text: 'late' },
    { action: 'react', postId: p.id, liked: true },
  ])
    await call(f, 'student', '/' + id, body, 409);
  await settings(f, id, { open: true, replies: false, reactions: false });
  await call(
    f,
    'student',
    '/' + id,
    { action: 'comment', postId: p.id, text: 'blocked' },
    409,
  );
  await call(
    f,
    'student',
    '/' + id,
    { action: 'react', postId: p.id, liked: true },
    409,
  );
  await call(f, 'student', '/' + id, { action: 'settings' }, 403);
  f.db.close();
});
test('replies have author ownership, recoverable teacher moderation and replay-safe reactions', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  const p = (
    await call(f, 'student', '/' + id, { action: 'post', text: 'My idea' })
  ).board.posts[0];
  let r = await call(f, 'otherStudent', '/' + id, {
      action: 'comment',
      postId: p.id,
      text: 'I have a question.',
    }),
    c = r.board.posts[0].comments[0];
  await call(
    f,
    'student',
    '/' + id,
    {
      action: 'delete-comment',
      postId: p.id,
      commentId: c.id,
      version: c.version,
    },
    403,
  );
  await call(f, 'teacher', '/' + id, {
    action: 'delete-comment',
    postId: p.id,
    commentId: c.id,
    version: c.version,
  });
  await call(
    f,
    'otherStudent',
    '/' + id,
    { action: 'restore-comment', postId: p.id, commentId: c.id, version: 2 },
    403,
  );
  await call(f, 'teacher', '/' + id, {
    action: 'restore-comment',
    postId: p.id,
    commentId: c.id,
    version: 2,
  });
  const body = {
    action: 'react',
    postId: p.id,
    liked: true,
    requestId: randomUUID(),
  };
  await call(f, 'student', '/' + id, body);
  r = await call(f, 'student', '/' + id, body);
  assert.equal(r.board.posts[0].likes, 1);
  assert.equal(r.board.posts[0].likes.includes, undefined);
  await call(f, 'otherStudent', '/' + id, {
    action: 'react',
    postId: p.id,
    liked: true,
  });
  assert.equal((await call(f, 'teacher', '/' + id)).board.posts[0].likes, 2);
  f.db.close();
});
test('concurrent contributions merge, create requests are idempotent, and stale settings never overwrite newer decisions', async () => {
  const f = await fixture(),
    rid = randomUUID();
  const body = { action: 'create', title: 'Board', requestId: rid };
  await call(f, 'teacher', '', body, 201);
  await call(f, 'teacher', '', body);
  assert.equal((await call(f, 'teacher')).pages.length, 1);
  await open(f, rid);
  const responses = await Promise.all([
    f.boards('student', '/' + rid, { action: 'post', text: 'Alice' }),
    f.boards('otherStudent', '/' + rid, { action: 'post', text: 'Bob' }),
  ]);
  assert.deepEqual(
    responses.map((r) => r.status),
    [200, 200],
  );
  assert.equal((await call(f, 'teacher', '/' + rid)).board.posts.length, 2);
  const b = (await call(f, 'teacher', '/' + rid)).board;
  await settings(f, rid, { open: false });
  await call(
    f,
    'teacher',
    '/' + rid,
    {
      action: 'settings',
      ...b,
      settingsVersion: b.settingsVersion,
      open: true,
    },
    409,
  );
  assert.equal((await call(f, 'teacher', '/' + rid)).board.open, false);
  f.db.close();
});
test('CSRF, account changes, unsafe links, payload size and forged asset metadata are rejected', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  assert.equal(
    (
      await f.boards(
        'student',
        '/' + id,
        { action: 'post', text: 'evil' },
        { Origin: 'https://evil.invalid' },
      )
    ).status,
    403,
  );
  await call(
    f,
    'student',
    '/' + id,
    { action: 'post', text: 'wrong account', expectedUserId: 'wrong' },
    401,
  );
  for (const url of [
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://name:secret@example.com',
  ])
    await call(f, 'student', '/' + id, { action: 'post', url }, 400);
  await call(
    f,
    'student',
    '/' + id,
    { action: 'post', text: 'x'.repeat(4001) },
    400,
  );
  await call(
    f,
    'student',
    '/' + id,
    { action: 'asset', asset: { id: randomUUID(), mime: 'text/html' } },
    400,
  );
  assert.equal((await call(f, 'teacher', '/' + id)).board.posts.length, 0);
  f.db.close();
});
test('image posts are authenticated, validated, owned, and stay private until referenced by a visible post', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  const imageId = randomUUID(),
    { handleClassBoards } = await import('../cloudflare/class-boards.mjs');
  const upload = (who, bytes, mime = 'image/png') =>
    handleClassBoards(
      new Request(
        origin +
          `/api/class-boards/classes/${f.classId}/${id}/images/${imageId}`,
        {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': mime,
            'X-Expected-User': f.users[who].id,
          },
          body: bytes,
        },
      ),
      f.env,
      f.users[who],
    );
  assert.equal(
    (await upload('student', new TextEncoder().encode('<svg/>'))).status,
    400,
  );
  assert.equal(
    (
      await upload(
        'student',
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      )
    ).status,
    201,
  );
  await call(f, 'otherStudent', `/${id}/images/${imageId}`, undefined, 404);
  await call(f, 'otherStudent', '/' + id, { action: 'post', imageId }, 400);
  await call(f, 'student', '/' + id, {
    action: 'post',
    text: 'My image',
    imageId,
  });
  const response = await f.boards('otherStudent', `/${id}/images/${imageId}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'image/png');
  assert.equal(
    (await f.boards('parent', `/${id}/images/${imageId}`)).status,
    403,
  );
  await settings(f, id, { open: false });
  assert.equal(
    (
      await upload(
        'otherStudent',
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      )
    ).status,
    409,
  );
  f.db.close();
});
test('old retries stay idempotent after the recent-operation window is full', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  const requestId = randomUUID(),
    payload = { action: 'post', text: 'Only once', requestId };
  await call(f, 'student', '/' + id, payload);
  const key = `class-boards/${f.classId}/${id}/board.json`;
  const obj = await f.env.WORKSHEETS.get(key),
    b = JSON.parse(new TextDecoder().decode(await obj.arrayBuffer()));
  b.operations = Array.from({ length: 500 }, (_, i) => 'dummy:' + i);
  await f.env.WORKSHEETS.put(key, JSON.stringify(b));
  await call(f, 'student', '/' + id, payload);
  assert.equal((await call(f, 'teacher', '/' + id)).board.posts.length, 1);
  f.db.close();
});
test('six reaction types remain mutually exclusive and legacy likes migrate without exposing identities', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  const p = (
    await call(f, 'student', '/' + id, {
      action: 'post',
      text: 'A reaction test',
    })
  ).board.posts[0];
  for (const type of ['like', 'love', 'angry', 'care', 'cry', 'laugh']) {
    const r = await call(f, 'otherStudent', '/' + id, {
      action: 'react',
      postId: p.id,
      reaction: type,
    });
    const post = r.board.posts[0];
    assert.equal(post.reaction, type);
    assert.equal(post.reactionTotal, 1);
    assert.equal(post.reactionCounts[type], 1);
    assert.equal(
      Object.values(post.reactionCounts).reduce((a, b) => a + b),
      1,
    );
    assert.equal(post.reactionEntries, undefined);
  }
  const second = await call(f, 'student', '/' + id, {
    action: 'react',
    postId: p.id,
    reaction: 'care',
  });
  assert.equal(second.board.posts[0].reactionTotal, 2);
  await call(
    f,
    'student',
    '/' + id,
    { action: 'react', postId: p.id, reaction: 'wow' },
    400,
  );
  const removed = await call(f, 'otherStudent', '/' + id, {
    action: 'react',
    postId: p.id,
    reaction: null,
  });
  assert.equal(removed.board.posts[0].reactionTotal, 1);
  assert.equal(removed.board.posts[0].reaction, null);
  const { reactionSummary } = await import('../src/board-reactions.mjs');
  assert.equal(
    reactionSummary({ likes: ['old-user'] }, 'old-user').reaction,
    'like',
  );
  f.db.close();
});
test('background choices are teacher-controlled and validated', async () => {
  const f = await fixture(),
    id = await create(f);
  await settings(f, id, { background: 'bookworms' });
  assert.equal(
    (await call(f, 'teacher', '/' + id)).board.background,
    'bookworms',
  );
  await settings(f, id, { background: 'https://evil.invalid/image.png' }).then(
    () => assert.fail(),
    (err) => assert.match(err.message, /valid background/),
  );
  await settings(f, id, { published: true, open: true });
  await call(
    f,
    'student',
    '/' + id,
    { action: 'settings', background: 'ocean-pals' },
    403,
  );
  assert.equal(
    (await call(f, 'student', '/' + id)).board.background,
    'bookworms',
  );
  f.db.close();
});
test('author styles stay stable across posts and boards, and teacher overrides apply to replies without exposing author IDs', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  let r = await call(f, 'student', '/' + id, {
      action: 'post',
      text: 'First idea',
    }),
    p = r.board.posts[0];
  const original = p.appearance;
  assert.ok(original.color);
  assert.ok(original.note);
  assert.equal(original.version, 0);
  r = await call(f, 'student', '/' + id, {
    action: 'post',
    text: 'Second idea',
  });
  assert.deepEqual(r.board.posts[1].appearance, original);
  const second = await create(f);
  await open(f, second);
  const other = (
    await call(f, 'student', '/' + second, {
      action: 'post',
      text: 'Same author',
    })
  ).board.posts[0];
  assert.deepEqual(other.appearance, original);
  await call(f, 'student', '/' + id, {
    action: 'comment',
    postId: p.id,
    text: 'My reply',
  });
  r = await call(f, 'teacher', '/' + id, {
    action: 'author-style',
    postId: p.id,
    styleVersion: 0,
    color: 'periwinkle',
    note: 'sticky',
  });
  for (const post of r.board.posts) {
    assert.equal(post.appearance.color, 'periwinkle');
    assert.equal(post.appearance.note, 'sticky');
    assert.equal(post.appearance.version, 1);
    assert.equal(post.authorId, undefined);
  }
  assert.equal(r.board.posts[0].comments[0].appearance.color, 'periwinkle');
  assert.equal(r.board.authorStyles, undefined);
  assert.deepEqual(
    (await call(f, 'student', '/' + second)).board.posts[0].appearance,
    original,
  );
  await call(
    f,
    'teacher',
    '/' + id,
    {
      action: 'author-style',
      postId: p.id,
      styleVersion: 0,
      color: 'rose',
      note: 'lined',
    },
    409,
  );
  r = await call(f, 'teacher', '/' + id, {
    action: 'author-style',
    postId: p.id,
    styleVersion: 1,
    color: 'auto',
    note: 'auto',
  });
  assert.equal(r.board.posts[0].appearance.color, original.color);
  assert.equal(r.board.posts[0].appearance.note, original.note);
  f.db.close();
});
test('only class teachers can assign validated author colours and note types', async () => {
  const f = await fixture(),
    id = await create(f);
  await open(f, id);
  const p = (
    await call(f, 'student', '/' + id, { action: 'post', text: 'My post' })
  ).board.posts[0];
  const style = {
    action: 'author-style',
    postId: p.id,
    styleVersion: 0,
    color: 'rose',
    note: 'lined',
  };
  await call(f, 'student', '/' + id, style, 403);
  await call(f, 'otherTeacher', '/' + id, style, 404);
  await call(
    f,
    'teacher',
    '/' + id,
    { ...style, color: 'url(https://evil.invalid)' },
    400,
  );
  await call(f, 'teacher', '/' + id, { ...style, note: 'html' }, 400);
  await settings(f, id, { open: false });
  const r = await call(f, 'teacher', '/' + id, style);
  assert.equal(r.board.posts[0].appearance.color, 'rose');
  assert.equal(r.board.posts[0].appearance.note, 'lined');
  f.db.close();
});
test('teacher background uploads stay scoped to their board and remain visible in saved snapshots', async () => {
  const f = await fixture(),
    id = await create(f),
    other = await create(f),
    imageId = randomUUID(),
    { handleClassBoards } = await import('../cloudflare/class-boards.mjs');
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const uploaded = await handleClassBoards(
    new Request(
      origin + `/api/class-boards/classes/${f.classId}/${id}/images/${imageId}`,
      {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'image/png',
          'X-Expected-User': 'teacher',
        },
        body: bytes,
      },
    ),
    f.env,
    f.users.teacher,
  );
  assert.equal(uploaded.status, 201);
  await settings(f, id, { backgroundImageId: imageId });
  assert.equal(
    (await call(f, 'teacher', '/' + id)).board.backgroundImageId,
    imageId,
  );
  await call(f, 'student', `/${id}/images/${imageId}`, undefined, 404);
  await settings(f, id, { published: true, open: true });
  assert.equal(
    (await f.boards('student', `/${id}/images/${imageId}`)).status,
    200,
  );
  await settings(f, other, { backgroundImageId: imageId }).then(
    () => assert.fail(),
    (err) => assert.match(err.message, /Upload a background/),
  );
  await settings(f, id, {
    backgroundImageId: 'https://other.invalid/file.png',
  }).then(
    () => assert.fail(),
    (err) => assert.match(err.message, /Upload a background/),
  );
  await call(
    f,
    'student',
    '/' + id,
    { action: 'settings', backgroundImageId: '' },
    403,
  );
  await settings(f, id, { backgroundImageId: '' });
  await call(f, 'student', `/${id}/images/${imageId}`, undefined, 404);
  // A structured activity snapshot retains its own background reference.
  const structured = (
      await call(
        f,
        'teacher',
        '',
        { action: 'create', template: 'reading-wall' },
        201,
      )
    ).id,
    asset = randomUUID();
  await handleClassBoards(
    new Request(
      origin +
        `/api/class-boards/classes/${f.classId}/${structured}/images/${asset}`,
      {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'image/png',
          'X-Expected-User': 'teacher',
        },
        body: bytes,
      },
    ),
    f.env,
    f.users.teacher,
  );
  await settings(f, structured, {
    backgroundImageId: asset,
    published: true,
    open: true,
  });
  const saved = await call(f, 'teacher', '/' + structured, {
      action: 'snapshot',
    }),
    sid = saved.board.snapshots[0].id;
  await settings(f, structured, { backgroundImageId: '' });
  assert.equal(
    (await call(f, 'student', `/${structured}/snapshots/${sid}`)).snapshot
      .backgroundImageId,
    asset,
  );
  assert.equal(
    (await f.boards('student', `/${structured}/images/${asset}`)).status,
    200,
  );
  f.db.close();
});
