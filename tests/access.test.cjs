const test = require('node:test');
const assert = require('node:assert/strict');
const {
  accessFixture,
  users,
  cid,
  gone,
  origin,
} = require('./helpers/access-fixture.cjs');
const roles = [
  'owner',
  'coTeacher',
  'otherTeacher',
  'student',
  'otherStudent',
  'parent',
  'otherParent',
  'classmate',
  'classmateParent',
];
const granted = async (check, classId, ...rest) => {
  const f = await accessFixture(),
    out = [];
  for (const role of roles)
    if (await check(f.env, users[role], classId, ...rest)) out.push(role);
  return out;
};

test('teacherOfClass grants the owner and co-teachers of a live class only', async () => {
  const { teacherOfClass } = await import('../cloudflare/access.mjs');
  assert.deepEqual(await granted(teacherOfClass, cid), ['owner', 'coTeacher']);
  assert.deepEqual(await granted(teacherOfClass, gone), []);
  assert.deepEqual(
    await granted(teacherOfClass, '99999999-9999-4999-8999-999999999999'),
    [],
  );
});
test('memberOfClass grants enrolled students and their linked parents of a live class only', async () => {
  const { memberOfClass } = await import('../cloudflare/access.mjs');
  assert.deepEqual(await granted(memberOfClass, cid), [
    'student',
    'parent',
    'classmate',
    'classmateParent',
  ]);
  assert.deepEqual(await granted(memberOfClass, gone), []);
});
test('parentOfLearnerInClass needs the parent link, the enrolment and a live class', async () => {
  const { parentOfLearnerInClass } = await import('../cloudflare/access.mjs');
  assert.deepEqual(await granted(parentOfLearnerInClass, cid, 'a'), ['parent']);
  assert.deepEqual(await granted(parentOfLearnerInClass, cid, 'b'), [
    'classmateParent',
  ]);
  assert.deepEqual(await granted(parentOfLearnerInClass, cid, 'x'), []);
  assert.deepEqual(await granted(parentOfLearnerInClass, gone, 'a'), []);
  const f = await accessFixture();
  assert.deepEqual(
    { ...(await parentOfLearnerInClass(f.env, users.parent, cid, 'a')) },
    { id: 'a', name: 'Alice' },
  );
});
test('sameOriginWrite needs the app origin and refuses cross-site fetches', async () => {
  const { sameOriginWrite } = await import('../cloudflare/access.mjs'),
    env = { APP_ORIGIN: origin };
  const check = (headers) =>
    sameOriginWrite(
      new Request(origin + '/api/x', { method: 'POST', headers }),
      env,
    );
  assert.equal(check({ Origin: origin }), true);
  assert.equal(
    check({ Origin: origin, 'Sec-Fetch-Site': 'same-origin' }),
    true,
  );
  assert.equal(check({ Origin: origin, 'Sec-Fetch-Site': 'same-site' }), true);
  assert.equal(
    check({ Origin: origin, 'Sec-Fetch-Site': 'cross-site' }),
    false,
  );
  assert.equal(check({ Origin: 'https://attacker.example' }), false);
  assert.equal(check({}), false);
});
