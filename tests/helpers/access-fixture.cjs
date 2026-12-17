const { DatabaseSync } = require('node:sqlite');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const origin = 'https://inkwire-education.com';
const cid = '11111111-1111-4111-8111-111111111111',
  other = '22222222-2222-4222-8222-222222222222',
  gone = '33333333-3333-4333-8333-333333333333';
// One account per relationship to the class under test; `out` is a signed-out request.
const accounts = {
  owner: ['t', 'teacher'],
  coTeacher: ['co', 'teacher'],
  otherTeacher: ['u', 'teacher'],
  student: ['sa', 'student'],
  otherStudent: ['sx', 'student'],
  parent: ['pa', 'parent'],
  otherParent: ['px', 'parent'],
  classmate: ['sb', 'student'],
  classmateParent: ['pb', 'parent'],
};
const users = Object.fromEntries(
  Object.entries(accounts).map(([role, [id, requestedRole]]) => [
    role,
    { id, requestedRole, emailVerified: true },
  ]),
);
users.out = null;
async function accessFixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const f of readdirSync(
    path.join(__dirname, '../../cloudflare/migrations'),
  )
    .filter((f) => f.endsWith('.sql'))
    .sort())
    db.exec(
      readFileSync(
        path.join(__dirname, '../../cloudflare/migrations', f),
        'utf8',
      ),
    );
  for (const [id, role] of Object.values(accounts))
    db.prepare(
      'INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt,requestedRole) VALUES(?,?,?,1,0,0,?)',
    ).run(id, id, id + '@example.invalid', role);
  for (const [id, owner] of [
    [cid, 't'],
    [other, 'u'],
    [gone, 't'],
  ])
    db.prepare(
      'INSERT INTO classes(id,owner_id,name,subject,request_id,created_at) VALUES(?,?,?,?,?,0)',
    ).run(id, owner, 'Fictional literature', 'Reading', 'req-' + id);
  db.prepare('UPDATE classes SET deleted_at=1 WHERE id=?').run(gone);
  for (const id of [cid, gone])
    db.prepare('INSERT INTO class_teachers VALUES(?,?,0)').run(id, 'co');
  for (const [id, name, user, classIds] of [
    ['a', 'Alice', 'sa', [cid, gone]],
    ['b', 'Bob', 'sb', [cid]],
    ['x', 'Xavier', 'sx', [other]],
  ]) {
    db.prepare('INSERT INTO learners VALUES(?,?,?,0)').run(id, name, user);
    for (const c of classIds)
      db.prepare('INSERT INTO class_students VALUES(?,?,0)').run(c, id);
  }
  db.prepare('INSERT INTO learner_parents VALUES(?,?,?,0)').run(
    'a',
    'pa',
    'Alice parent',
  );
  db.prepare('INSERT INTO learner_parents VALUES(?,?,?,0)').run(
    'b',
    'pb',
    'Bob parent',
  );
  db.prepare('INSERT INTO learner_parents VALUES(?,?,?,0)').run(
    'x',
    'px',
    'Xavier parent',
  );
  const { defaults, generateLessons } =
    await import('../../dist/course-model.mjs');
  for (const id of [cid, gone]) {
    const course = {
      ...defaults('Reading'),
      weeks: 2,
      startDate: '2027-01-01',
    };
    course.lessons = generateLessons(course);
    db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(
      id,
      JSON.stringify(course),
      't',
    );
  }
  const statement = (sql) => {
    const stmt = db.prepare(sql);
    let args = [];
    return {
      bind(...a) {
        args = a;
        return this;
      },
      async first() {
        return stmt.get(...args) || null;
      },
      async all() {
        return { results: stmt.all(...args) };
      },
      async run() {
        return stmt.run(...args);
      },
      _all() {
        return { results: stmt.all(...args) };
      },
    };
  };
  const DB = {
    prepare: statement,
    async batch(list) {
      return list.map((s) => s._all());
    },
  };
  const objects = new Map(),
    storage = {
      onPut: null,
      async put(key, value) {
        if (storage.onPut) await storage.onPut(key);
        objects.set(
          key,
          Buffer.from(
            value instanceof ArrayBuffer ? new Uint8Array(value) : value,
          ),
        );
        return { etag: 'e' };
      },
      async get(key) {
        const v = objects.get(key);
        return v
          ? {
              body: v,
              etag: 'e',
              arrayBuffer: async () =>
                v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength),
              json: async () => JSON.parse(v),
            }
          : null;
      },
      async delete(key) {
        objects.delete(key);
      },
    };
  const env = {
    DB,
    APP_ORIGIN: origin,
    WORKSHEETS: storage,
    BETTER_AUTH_SECRET: 'test-only-secret-test-only-secret',
  };
  const helpers = {
    json: (v, s = 200) => Response.json(v, { status: s }),
    fail: (message, s = 400, code) =>
      Response.json({ message, code }, { status: s }),
    readJSON: (r) => r.json(),
  };
  const call = async (
    handler,
    route,
    { user = null, body, headers = {} } = {},
  ) => {
    const multipart = body instanceof FormData;
    const request = new Request(origin + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Origin: origin,
        ...(multipart ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined
        ? {}
        : { body: multipart ? body : JSON.stringify(body) }),
    });
    const response = await handler(request, env, user, helpers);
    const value = await response.json().catch(() => ({}));
    return {
      status: response.status,
      code: value.code,
      message: value.message,
    };
  };
  return { db, env, helpers, storage, objects, call };
}
module.exports = { accessFixture, users, cid, other, gone, origin };
