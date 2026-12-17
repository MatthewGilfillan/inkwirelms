const test = require('node:test');
const assert = require('node:assert/strict');
const { accessFixture, users, cid } = require('./helpers/access-fixture.cjs');
const {
  routes,
  columns,
  crossSite,
  handlerFor,
  outcome,
} = require('./helpers/access-routes.cjs');

// Current behaviour, pinned so a refactor of the class checks cannot change who
// sees what. Each row lists status[/code] for these columns, in order:
// owner coTeacher otherTeacher student otherStudent parent otherParent
// classmate classmateParent out
// deleted:owner deleted:student deleted:parent
const expected = {
  'class-files list':
    '200 200 404 200 404 200 404 200 200 401/UNAUTHENTICATED 404 404 404',
  'class-files change':
    '400 400 404 403 404 403 404 403 403 401/UNAUTHENTICATED 404 404 404',
  'course-resources list':
    '200 200 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN',
  'course-resources change':
    '503/AI_UNAVAILABLE 503/AI_UNAVAILABLE 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN',
  'enrollment roster':
    '200 200 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 401/UNAUTHENTICATED 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND',
  'enrollment invite':
    '400/INVALID_INPUT 400/INVALID_INPUT 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 401/UNAUTHENTICATED 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND',
  'worksheets list':
    '200 200 404/NOT_FOUND 200 404/NOT_FOUND 200 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 401/UNAUTHENTICATED 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND',
  'worksheets upload':
    '400/INVALID_INPUT 400/INVALID_INPUT 404/NOT_FOUND 403/FORBIDDEN 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 403/FORBIDDEN 404/NOT_FOUND 401/UNAUTHENTICATED 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND',
  'assignments list':
    '200 200 404/NOT_FOUND 200 404/NOT_FOUND 200 404/NOT_FOUND 200 200 401/UNAUTHENTICATED 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND',
  'assignments change':
    '400/INVALID_INPUT 400/INVALID_INPUT 404/NOT_FOUND 403/INVALID_INPUT 404/NOT_FOUND 403/INVALID_INPUT 404/NOT_FOUND 403/INVALID_INPUT 403/INVALID_INPUT 401/UNAUTHENTICATED 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND',
  'lesson-feedback overview':
    '403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 200 404/NOT_FOUND 200 404/NOT_FOUND 200 404/NOT_FOUND 401/UNAUTHENTICATED 403/FORBIDDEN 404/NOT_FOUND 404/NOT_FOUND',
  'lesson-feedback timeline':
    '200 200 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN',
  'lesson-feedback demo parents':
    '200 200 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 401/UNAUTHENTICATED 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND',
  'lesson-feedback lesson':
    '200 200 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN',
  'lesson-feedback lesson save':
    '400/INVALID_INPUT 400/INVALID_INPUT 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN',
  'quiz-assistant read':
    '200 200 404 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404 403/FORBIDDEN 403/FORBIDDEN',
  'quiz-assistant draft':
    '503/AI_UNAVAILABLE 503/AI_UNAVAILABLE 404 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404 403/FORBIDDEN 403/FORBIDDEN',
  'course-preparation read':
    '200 200 404 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404 403/FORBIDDEN 403/FORBIDDEN',
  'course-preparation run':
    '400 400 404 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 403/FORBIDDEN 401/UNAUTHENTICATED 404 403/FORBIDDEN 403/FORBIDDEN',
};
// Writes from another site. Columns: owner, other teacher and enrolled student,
// each with Sec-Fetch-Site: cross-site and then with a foreign Origin.
// assignments reports a bad origin with code INVALID_INPUT; the other modules use INVALID_ORIGIN.
const expectedCrossSite = {
  'class-files change': '403/INVALID_ORIGIN 403/INVALID_ORIGIN 404 404 403 403',
  'course-resources change':
    '403/INVALID_ORIGIN 403/INVALID_ORIGIN 404/NOT_FOUND 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN',
  'enrollment invite':
    '403/INVALID_ORIGIN 403/INVALID_ORIGIN 403/INVALID_ORIGIN 403/INVALID_ORIGIN 403/INVALID_ORIGIN 403/INVALID_ORIGIN',
  'worksheets upload':
    '403/INVALID_ORIGIN 403/INVALID_ORIGIN 403/INVALID_ORIGIN 403/INVALID_ORIGIN 403/INVALID_ORIGIN 403/INVALID_ORIGIN',
  'assignments change':
    '403/INVALID_INPUT 403/INVALID_INPUT 404/NOT_FOUND 404/NOT_FOUND 403/INVALID_INPUT 403/INVALID_INPUT',
  'lesson-feedback demo parents':
    '403/INVALID_ORIGIN 403/INVALID_ORIGIN 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND 404/NOT_FOUND',
  'lesson-feedback lesson save':
    '403/INVALID_ORIGIN 403/INVALID_ORIGIN 404/NOT_FOUND 404/NOT_FOUND 403/FORBIDDEN 403/FORBIDDEN',
  'quiz-assistant draft':
    '403/INVALID_ORIGIN 403/INVALID_ORIGIN 404 404 403/FORBIDDEN 403/FORBIDDEN',
  'course-preparation run':
    '403/INVALID_ORIGIN 403/INVALID_ORIGIN 404 404 403/FORBIDDEN 403/FORBIDDEN',
};
const labelled = (labels, values) =>
  labels.map((label, i) => `${label} ${values[i]}`);
const realFetch = globalThis.fetch;
test.beforeEach(() => {
  globalThis.fetch = async () => {
    throw Error('Network is disabled in access tests.');
  };
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

for (const route of routes) {
  test(`class access is unchanged: ${route.name}`, async () => {
    const f = await accessFixture(),
      handler = await handlerFor(route.module),
      seen = [];
    for (const c of columns)
      seen.push(
        outcome(
          await f.call(handler, route.route(c.classId), {
            user: c.user,
            body: route.body,
          }),
        ),
      );
    assert.deepEqual(
      labelled(
        columns.map((c) => c.label),
        seen,
      ),
      labelled(
        columns.map((c) => c.label),
        expected[route.name].split(' '),
      ),
    );
  });
}
for (const route of routes.filter((r) => r.body !== undefined)) {
  test(`cross-site writes are refused: ${route.name}`, async () => {
    const f = await accessFixture(),
      handler = await handlerFor(route.module),
      labels = [],
      seen = [];
    for (const role of ['owner', 'otherTeacher', 'student'])
      for (const [kind, headers] of crossSite) {
        labels.push(`${role} ${kind}`);
        seen.push(
          outcome(
            await f.call(handler, route.route(cid), {
              user: users[role],
              body: route.body,
              headers,
            }),
          ),
        );
      }
    assert.deepEqual(
      labelled(labels, seen),
      labelled(labels, expectedCrossSite[route.name].split(' ')),
    );
  });
}

const upload = (name = 'Lesson notes.txt') => {
  const body = new FormData();
  body.append(
    'file',
    new Blob(['Original teaching notes.'], { type: 'text/plain' }),
    name,
  );
  body.append('kind', 'resource');
  body.append('aiEnabled', 'false');
  body.append('studentDownload', 'false');
  return body;
};
test('class-files upload rechecks teacher access before publishing the file', async () => {
  const f = await accessFixture(),
    handler = await handlerFor('classFiles');
  f.storage.onPut = async () => {
    f.db.prepare('UPDATE classes SET deleted_at=1 WHERE id=?').run(cid);
  };
  const r = await f.call(handler, `/api/class-files/classes/${cid}`, {
    user: users.owner,
    body: upload(),
  });
  assert.deepEqual(
    [r.status, r.message],
    [502, 'Class access changed during upload.'],
  );
  assert.equal(
    f.db.prepare('SELECT count(*) AS n FROM class_files').get().n,
    0,
  );
  assert.equal(f.objects.size, 0);
});
test('course-resources upload rechecks teacher access before keeping the provider file', async () => {
  const f = await accessFixture(),
    handler = await handlerFor('courseResources'),
    calls = [];
  Object.assign(f.env, {
    OPENAI_PLANNING_ENABLED: 'true',
    OPENAI_API_KEY: 'test-only',
  });
  globalThis.fetch = async (url, init) => {
    calls.push(`${init.method} ${url}`);
    if (init.method === 'POST') {
      f.db
        .prepare('DELETE FROM class_teachers WHERE class_id=? AND user_id=?')
        .run(cid, 'co');
      return Response.json({ id: 'file-test' });
    }
    return new Response(null, { status: 200 });
  };
  const r = await f.call(handler, `/api/course-resources/classes/${cid}`, {
    user: users.coTeacher,
    body: upload(),
  });
  assert.deepEqual([r.status, r.code], [502, 'RESOURCE_UPLOAD_FAILED']);
  assert.deepEqual(calls, [
    'POST https://api.openai.com/v1/files',
    'DELETE https://api.openai.com/v1/files/file-test',
  ]);
  assert.equal(
    f.db.prepare('SELECT count(*) AS n FROM course_resources').get().n,
    0,
  );
});
test('a classmate asking for another learner gets only their own family overview', async () => {
  const f = await accessFixture(),
    handler = await handlerFor('lessonFeedback'),
    route = `/api/lesson-feedback/classes/${cid}/overview?learnerId=a`;
  const own = async (user) => {
    const request = new Request('https://inkwire-education.com' + route);
    const response = await handler(request, f.env, user, f.helpers);
    return [response.status, (await response.json()).learnerName];
  };
  assert.deepEqual(await own(users.student), [200, 'Alice']);
  assert.deepEqual(await own(users.parent), [200, 'Alice']);
  assert.deepEqual(await own(users.classmate), [200, 'Bob']);
  assert.deepEqual(await own(users.classmateParent), [404, undefined]);
});
