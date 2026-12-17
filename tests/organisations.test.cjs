const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { fixture, PASSWORD } = require('./support/account-fixture.cjs');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const org = () => crypto.randomUUID();
const user = (f, email) =>
  f.db.prepare('SELECT * FROM user WHERE email=?').get(email);
async function setup() {
  const f = await fixture();
  f.env.ORGANISATIONS_ENABLED = 'true';
  const admin = await f.adult('teacher', 'admin@example.invalid'),
    teacher = await f.adult('teacher', 'teacher@example.invalid'),
    stranger = await f.adult('teacher', 'other@example.invalid');
  const adminUser = user(f, 'admin@example.invalid'),
    teacherUser = user(f, 'teacher@example.invalid'),
    strangerUser = user(f, 'other@example.invalid');
  // A new Google identity starts pending; the admin grant must work without a public admin signup option.
  f.db
    .prepare("UPDATE user SET requestedRole='pending' WHERE id=?")
    .run(adminUser.id);
  const school = org(),
    otherSchool = org();
  for (const [id, name] of [
    [school, 'Example School'],
    [otherSchool, 'Other School'],
  ])
    f.db
      .prepare('INSERT INTO organisations VALUES(?,?,?)')
      .run(id, name, Date.now());
  f.db
    .prepare("INSERT INTO organisation_members VALUES(?,?,'admin',?)")
    .run(otherSchool, strangerUser.id, Date.now());
  function invitation(
    email = 'admin@example.invalid',
    role = 'admin',
    organisation = school,
    code = 'A'.repeat(32),
  ) {
    const id = org();
    f.db
      .prepare(
        'INSERT INTO organisation_invites(id,organisation_id,email,role,code_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',
      )
      .run(
        id,
        organisation,
        email,
        role,
        hash(code),
        Date.now(),
        Date.now() + 86400000,
      );
    return { code, id };
  }
  async function activate() {
    const invite = invitation();
    const r = await f.request(
      '/api/organisations/invitation/accept',
      { code: invite.code },
      admin,
    );
    assert.equal(r.status, 200, await r.clone().text());
    return invite;
  }
  async function createClass(headers, name = 'Reading') {
    const r = await f.request(
      '/api/classes',
      { name, subject: 'English', requestId: org() },
      headers,
    );
    assert.equal(r.status, 201, await r.clone().text());
    return (await r.json()).classroom.id;
  }
  return {
    ...f,
    admin,
    teacher,
    stranger,
    adminUser,
    teacherUser,
    strangerUser,
    school,
    otherSchool,
    invitation,
    activate,
    createClass,
  };
}

test('administrator access comes only from an email-bound invitation; public signup cannot grant it', async () => {
  const f = await setup();
  try {
    assert.equal(
      (await f.request('/api/admin/overview', undefined, f.admin)).status,
      403,
    );
    assert.equal((await f.request('/admin', undefined, f.admin)).status, 302);
    assert.equal(
      (
        await f.post('signup', {
          email: 'spoof@example.invalid',
          password: PASSWORD,
          accountType: 'admin',
        })
      ).status,
      400,
    );
    assert.equal(
      (await f.post('onboard', { accountType: 'admin' }, f.admin)).status,
      400,
    );
    const invite = f.invitation();
    assert.equal(
      (
        await f.request(
          '/api/organisations/invitation/preview',
          { code: invite.code },
          f.teacher,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await f.request(
          '/api/organisations/invitation/accept',
          { code: invite.code },
          { ...f.admin, Origin: 'https://elsewhere.invalid' },
        )
      ).status,
      403,
    );
    const preview = await f.request(
      '/api/organisations/invitation/preview',
      { code: invite.code },
      f.admin,
    );
    assert.deepEqual(await preview.json(), {
      organisation: 'Example School',
      role: 'admin',
      alreadyJoined: false,
    });
    assert.equal(
      (
        await f.request(
          '/api/organisations/invitation/accept',
          { code: invite.code },
          f.admin,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await f.request(
          '/api/organisations/invitation/accept',
          { code: invite.code },
          f.admin,
        )
      ).status,
      200,
    );
    assert.equal(
      f.db
        .prepare(
          'SELECT count(*) AS n FROM organisation_members WHERE organisation_id=?',
        )
        .get(f.school).n,
      1,
    );
    const account = await (
      await f.request('/api/account', undefined, f.admin)
    ).json();
    assert.equal(account.role, 'admin');
    assert.equal(account.dashboardPath, '/admin');
    assert.equal((await f.request('/admin', undefined, f.admin)).status, 200);
    assert.equal(
      (await f.request('/api/classes', undefined, f.admin)).status,
      403,
    );
    assert.equal(
      (await f.request('/api/notebooks', undefined, f.admin)).status,
      403,
    );
    assert.equal(
      (await f.post('onboard', { accountType: 'teacher' }, f.admin)).status,
      409,
    );
    assert.equal(
      (await (await f.request('/api/account', undefined, f.teacher)).json())
        .role,
      'teacher',
    );
    f.env.ORGANISATIONS_ENABLED = 'false';
    assert.equal(
      (await f.request('/api/admin/overview', undefined, f.admin)).status,
      503,
    );
    assert.equal((await f.request('/admin', undefined, f.admin)).status, 302);
  } finally {
    f.db.close();
  }
});

test('teachers explicitly link owned classes, and admins cannot cross organisation or private class boundaries', async () => {
  const f = await setup();
  try {
    await f.activate();
    const linked = await f.createClass(f.teacher),
      privateClass = await f.createClass(f.teacher, 'Private class'),
      otherClass = await f.createClass(f.stranger, 'Other school class');
    const invite = await (
      await f.request(
        `/api/admin/${f.school}/teachers/invite`,
        { email: 'teacher@example.invalid' },
        f.admin,
      )
    ).json();
    const code = invite.link.split('organisation.')[1];
    assert.equal(
      (
        await f.request(
          '/api/organisations/invitation/accept',
          { code },
          f.teacher,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await f.request(
          `/api/organisations/${f.school}/classes/link`,
          { classId: otherClass },
          f.teacher,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await f.request(
          `/api/organisations/${f.school}/classes/link`,
          { classId: linked },
          f.teacher,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await f.request(
          `/api/organisations/${f.school}/classes/link`,
          { classId: linked },
          f.teacher,
        )
      ).status,
      200,
    );
    f.db
      .prepare("INSERT INTO organisation_members VALUES(?,?,'teacher',?)")
      .run(f.otherSchool, f.teacherUser.id, Date.now());
    assert.equal(
      (
        await f.request(
          `/api/organisations/${f.otherSchool}/classes/link`,
          { classId: linked },
          f.teacher,
        )
      ).status,
      409,
    );
    const overview = await (
      await f.request('/api/admin/overview', undefined, f.admin)
    ).json();
    assert.deepEqual(
      overview.classes.map((c) => c.id),
      [linked],
    );
    assert.equal(
      overview.teachers.find((t) => t.id === f.teacherUser.id).classCount,
      1,
    );
    assert.equal(
      (
        await f.request(
          '/api/admin/overview?organisation=' + f.otherSchool,
          undefined,
          f.admin,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${privateClass}/roster`,
          undefined,
          f.admin,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${privateClass}/update`,
          { name: 'Hijacked' },
          f.admin,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${linked}/roster`,
          undefined,
          f.stranger,
        )
      ).status,
      404,
    );
    assert.equal(
      (await f.request('/api/admin/overview', undefined, f.teacher)).status,
      403,
    );
    const mine = await (
      await f.request('/api/classes', undefined, f.teacher)
    ).json();
    assert.equal(mine.classes.length, 2);
    assert.equal(
      f.db.prepare('SELECT owner_id FROM classes WHERE id=?').get(linked)
        .owner_id,
      f.teacherUser.id,
    );
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/teachers/invite`,
          { email: 'promote@example.invalid', role: 'admin' },
          f.admin,
        )
      ).status,
      400,
    );
  } finally {
    f.db.close();
  }
});

test('class creation is scoped and idempotent; enrolment removal preserves identity, parents and saved work', async () => {
  const f = await setup();
  try {
    await f.activate();
    f.db
      .prepare("INSERT INTO organisation_members VALUES(?,?,'teacher',?)")
      .run(f.school, f.teacherUser.id, Date.now());
    const input = {
      name: 'Literacy circle',
      subject: 'English',
      teacherId: f.teacherUser.id,
      requestId: org(),
    };
    const created = await f.request(
      `/api/admin/${f.school}/classes/create`,
      input,
      f.admin,
    );
    assert.equal(created.status, 201, await created.clone().text());
    const id = (await created.json()).classroom.id;
    const retry = await f.request(
      `/api/admin/${f.school}/classes/create`,
      input,
      f.admin,
    );
    assert.equal((await retry.json()).classroom.id, id);
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/create`,
          { ...input, teacherId: f.strangerUser.id, requestId: org() },
          f.admin,
        )
      ).status,
      400,
    );
    assert.equal(
      (await (await f.request('/api/classes', undefined, f.teacher)).json())
        .classes[0].id,
      id,
    );
    // Existing teacher-created learners have 32-character IDs rather than UUIDs.
    const added = await (
      await f.request(
        `/api/enrollment/classes/${id}/students`,
        { name: 'Existing learner', requestId: org() },
        f.teacher,
      )
    ).json();
    const learnerId = added.learnerId;
    assert.equal(learnerId.length, 32);
    const section = org(),
      page = org();
    f.db
      .prepare('INSERT INTO notebook_sections VALUES(?,?,?,?,?)')
      .run(id, learnerId, section, 'Lesson', Date.now());
    f.db
      .prepare(
        "INSERT INTO notebook_pages(class_id,learner_id,id,section_id,title,kind,document_json,updated_at) VALUES(?,?,?,?,?,'note',?,?)",
      )
      .run(id, learnerId, page, section, 'Work', '{"type":"doc"}', Date.now());
    const parent = await f.adult('parent', 'family@example.invalid');
    const parentId = user(f, 'family@example.invalid').id;
    f.db
      .prepare(
        'INSERT INTO learner_parents(learner_id,parent_id,parent_name,connected_at) VALUES(?,?,?,?)',
      )
      .run(learnerId, parentId, 'Parent', Date.now());
    const roster = await (
      await f.request(
        `/api/admin/${f.school}/classes/${id}/roster`,
        undefined,
        f.admin,
      )
    ).json();
    assert.deepEqual(Object.keys(roster.students[0]).sort(), [
      'connected',
      'id',
      'name',
    ]);
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${id}/unenrol`,
          { learnerId },
          f.admin,
        )
      ).status,
      200,
    );
    const overview = await (
      await f.request('/api/admin/overview', undefined, f.admin)
    ).json();
    assert.equal(overview.learners[0].id, learnerId);
    assert.equal(overview.classes[0].studentCount, 0);
    assert.equal(
      f.db
        .prepare('SELECT count(*) AS n FROM notebook_pages WHERE id=?')
        .get(page).n,
      1,
    );
    assert.equal(
      f.db
        .prepare('SELECT count(*) AS n FROM learner_parents WHERE learner_id=?')
        .get(learnerId).n,
      1,
    );
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${id}/enrol`,
          { learnerId },
          f.admin,
        )
      ).status,
      200,
    );
    const newStudent = { name: 'New learner', requestId: org() };
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${id}/enrol`,
          newStudent,
          f.admin,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${id}/enrol`,
          newStudent,
          f.admin,
        )
      ).status,
      200,
    );
    assert.equal(
      f.db
        .prepare('SELECT count(*) AS n FROM class_students WHERE class_id=?')
        .get(id).n,
      2,
    );
    const outsider = org();
    f.db
      .prepare('INSERT INTO learners(id,display_name,created_at) VALUES(?,?,?)')
      .run(outsider, 'Private student', Date.now());
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${id}/enrol`,
          { learnerId: outsider },
          f.admin,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${id}/enrol`,
          { name: 'Collision', requestId: outsider },
          f.admin,
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await f.request(
          `/api/admin/${f.school}/classes/${id}/unenrol`,
          { learnerId },
          parent,
        )
      ).status,
      403,
    );
  } finally {
    f.db.close();
  }
});

test('expired and revoked invitations fail; feature assets are protected by worker routing', async () => {
  const f = await setup();
  try {
    const expired = f.invitation();
    f.db
      .prepare('UPDATE organisation_invites SET expires_at=? WHERE id=?')
      .run(Date.now() - 1, expired.id);
    assert.equal(
      (
        await f.request(
          '/api/organisations/invitation/accept',
          { code: expired.code },
          f.admin,
        )
      ).status,
      400,
    );
    const revoked = f.invitation(
      'admin@example.invalid',
      'admin',
      f.school,
      'B'.repeat(32),
    );
    f.db
      .prepare('UPDATE organisation_invites SET revoked_at=? WHERE id=?')
      .run(Date.now(), revoked.id);
    assert.equal(
      (
        await f.request(
          '/api/organisations/invitation/accept',
          { code: revoked.code },
          f.admin,
        )
      ).status,
      400,
    );
    for (const path of [
      '/admin',
      '/admin/',
      '/admin.html',
      '/organisation',
      '/organisation/',
      '/organisation.html',
    ]) {
      assert.equal((await f.request(path)).status, 302);
      assert.ok(
        JSON.parse(
          readFileSync('wrangler.jsonc', 'utf8'),
        ).assets.run_worker_first.includes(path),
        path,
      );
    }
  } finally {
    f.db.close();
  }
});
