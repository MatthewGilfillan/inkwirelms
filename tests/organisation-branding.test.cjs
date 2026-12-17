const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deflateSync } = require('node:zlib');
const { fixture } = require('./support/account-fixture.cjs');
function crc(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length);
  result.write(type, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc(result.subarray(4, -4)), result.length - 4);
  return result;
}
function png(extra = []) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    ...extra,
    chunk('IDAT', deflateSync(Buffer.from([0, 40, 90, 65, 255]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
async function setup() {
  const f = await fixture();
  f.env.ORGANISATIONS_ENABLED = 'true';
  const admin = await f.adult('teacher', 'admin@example.invalid'),
    teacher = await f.adult('teacher', 'teacher@example.invalid'),
    other = await f.adult('teacher', 'other@example.invalid');
  const uid = (email) =>
    f.db.prepare('SELECT id FROM user WHERE email=?').get(email).id;
  const org = crypto.randomUUID(),
    foreign = crypto.randomUUID();
  for (const [id, name] of [
    [org, 'School'],
    [foreign, 'Other'],
  ])
    f.db
      .prepare('INSERT INTO organisations VALUES(?,?,?)')
      .run(id, name, Date.now());
  for (const [id, email, role] of [
    [org, 'admin@example.invalid', 'admin'],
    [org, 'teacher@example.invalid', 'teacher'],
    [foreign, 'other@example.invalid', 'admin'],
  ])
    f.db
      .prepare('INSERT INTO organisation_members VALUES(?,?,?,?)')
      .run(id, uid(email), role, Date.now());
  const newClass = async () => {
    const r = await f.request(
      '/api/classes',
      { name: 'Reading', requestId: crypto.randomUUID() },
      teacher,
    );
    return (await r.json()).classroom.id;
  };
  const linked = await newClass(),
    privateClass = await newClass();
  await f.request(
    '/api/organisations/' + org + '/classes/link',
    { classId: linked },
    teacher,
  );
  const enable = () =>
    f.db
      .prepare(
        'INSERT INTO organisation_branding(organisation_id,enabled) VALUES(?,1)',
      )
      .run(org);
  const input = {
    displayName: 'Rivendell Education',
    primaryColour: '#246B56',
    accentColour: '#C7A34D',
    defaultMode: 'light',
    revision: 0,
  };
  return {
    ...f,
    uid,
    admin,
    teacher,
    other,
    org,
    foreign,
    linked,
    privateClass,
    enable,
    input,
    endpoint: '/api/admin/' + org + '/branding',
  };
}
test('branding requires an explicit entitlement and admin membership; it uses optimistic concurrency', async () => {
  const f = await setup();
  try {
    assert.equal((await f.request(f.endpoint, f.input, f.admin)).status, 403);
    f.enable();
    assert.equal((await f.request(f.endpoint, f.input, f.teacher)).status, 403);
    assert.equal((await f.request(f.endpoint, f.input, f.other)).status, 403);
    assert.equal(
      (await f.request(f.endpoint, { ...f.input, enabled: true }, f.admin))
        .status,
      400,
    );
    assert.equal(
      (
        await f.request(
          f.endpoint,
          { ...f.input, primaryColour: 'url(https://tracker.invalid)' },
          f.admin,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await f.request(f.endpoint, f.input, {
          ...f.admin,
          Origin: 'https://other.invalid',
        })
      ).status,
      403,
    );
    const response = await f.request(
      f.endpoint,
      {
        ...f.input,
        logo: png([chunk('tEXt', Buffer.from('private metadata'))]).toString(
          'base64',
        ),
      },
      f.admin,
    );
    assert.equal(response.status, 200, await response.clone().text());
    const { branding } = await response.json();
    assert.equal(branding.revision, 1);
    assert.equal(branding.displayName, 'Rivendell Education');
    assert.ok(branding.logoUrl);
    assert.equal((await f.request(f.endpoint, f.input, f.admin)).status, 409);
    assert.equal(
      f.db
        .prepare('SELECT count(*) AS n FROM organisation_audit WHERE action=?')
        .get('Branding updated').n,
      1,
    );
    const image = await f.request(branding.logoUrl, undefined, f.teacher);
    assert.equal(image.status, 200);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png());
    assert.match(image.headers.get('Cache-Control'), /no-store/);
    assert.equal(
      (await f.request(branding.logoUrl, undefined, f.other)).status,
      404,
    );
    assert.equal((await f.request(branding.logoUrl)).status, 401);
    const removed = await f.request(
      f.endpoint,
      { ...f.input, revision: 1, removeLogo: true },
      f.admin,
    );
    assert.equal((await removed.json()).branding.logoUrl, '');
    assert.equal(
      (await f.request(branding.logoUrl, undefined, f.teacher)).status,
      404,
    );
  } finally {
    f.db.close();
  }
});
test('only members of linked classes receive school branding, including parents and managed learners', async () => {
  const f = await setup();
  try {
    f.enable();
    await f.request(f.endpoint, f.input, f.admin);
    const brand = async (headers, suffix = '') =>
      (
        await (
          await f.request(
            '/api/organisation-branding' + suffix,
            undefined,
            headers,
          )
        ).json()
      ).branding;
    assert.equal(
      (await brand(f.teacher, '?classId=' + f.linked)).displayName,
      'Rivendell Education',
    );
    assert.equal(await brand(f.teacher, '?classId=' + f.privateClass), null);
    assert.equal(await brand(f.other, '?classId=' + f.linked), null);
    const parent = await f.adult('parent', 'parent@example.invalid'),
      student = await f.adult('parent', 'learner@example.invalid'),
      learner = crypto.randomUUID();
    f.db
      .prepare(
        "UPDATE user SET requestedRole='student',managedStudent=1,emailVerified=0 WHERE email=?",
      )
      .run('learner@example.invalid');
    f.db
      .prepare(
        'INSERT INTO learners(id,display_name,user_id,created_at) VALUES(?,?,?,?)',
      )
      .run(learner, 'Alex Demo', f.uid('learner@example.invalid'), Date.now());
    f.db
      .prepare('INSERT INTO learner_parents VALUES(?,?,?,?)')
      .run(learner, f.uid('parent@example.invalid'), 'Parent', Date.now());
    f.db
      .prepare('INSERT INTO class_students VALUES(?,?,?)')
      .run(f.linked, learner, Date.now());
    assert.equal((await brand(parent)).organisationId, f.org);
    assert.equal(
      (await brand(student, '?classId=' + f.linked)).organisationId,
      f.org,
    );
    f.db
      .prepare('DELETE FROM class_students WHERE class_id=? AND learner_id=?')
      .run(f.linked, learner);
    assert.equal(await brand(parent), null);
    assert.equal(await brand(student), null);
    f.db
      .prepare(
        'INSERT INTO organisation_branding(organisation_id,enabled) VALUES(?,1)',
      )
      .run(f.foreign);
    f.db
      .prepare("INSERT INTO organisation_members VALUES(?,?,'teacher',?)")
      .run(f.foreign, f.uid('teacher@example.invalid'), Date.now());
    assert.equal(await brand(f.teacher), null);
    assert.equal(
      (await brand(f.teacher, '?classId=' + f.linked)).organisationId,
      f.org,
    );
    f.env.ORGANISATIONS_ENABLED = 'false';
    assert.equal(await brand(f.teacher), null);
  } finally {
    f.db.close();
  }
});
test('logo validation strips metadata and rejects active content, corruption and oversized inputs', async () => {
  const { cleanBrandPNG } =
    await import('../cloudflare/organisation-branding.mjs');
  const original = png();
  assert.deepEqual(
    Buffer.from(cleanBrandPNG(original.toString('base64'))),
    original,
  );
  assert.throws(() =>
    cleanBrandPNG(
      Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
    ),
  );
  const broken = Buffer.from(original);
  broken[35] ^= 1;
  assert.throws(() => cleanBrandPNG(broken.toString('base64')));
  assert.throws(() =>
    cleanBrandPNG(
      Buffer.concat([original, Buffer.from('trailing')]).toString('base64'),
    ),
  );
  assert.throws(() => cleanBrandPNG('A'.repeat(560004)));
  const large = Buffer.from(original);
  large.writeUInt32BE(2000, 16);
  large.writeUInt32BE(crc(large.subarray(12, 29)), 29);
  assert.throws(() => cleanBrandPNG(large.toString('base64')));
});

test('wordmark and icon save together, stay independent, and require the same school access', async () => {
  const f = await setup();
  try {
    f.enable();
    const data = {
      ...f.input,
      logo: png().toString('base64'),
      icon: png([chunk('tEXt', Buffer.from('remove this metadata'))]).toString(
        'base64',
      ),
      defaultMode: 'dark',
    };
    const response = await f.request(f.endpoint, data, f.admin);
    assert.equal(response.status, 200, await response.clone().text());
    const brand = (await response.json()).branding;
    assert.equal(brand.defaultMode, 'dark');
    assert.ok(brand.logoUrl);
    assert.ok(brand.iconUrl);
    assert.notEqual(brand.logoUrl, brand.iconUrl);
    const icon = await f.request(brand.iconUrl, undefined, f.teacher);
    assert.equal(icon.headers.get('Content-Type'), 'image/png');
    assert.deepEqual(Buffer.from(await icon.arrayBuffer()), png());
    assert.equal(
      (await f.request(brand.iconUrl, undefined, f.other)).status,
      404,
    );
    assert.equal((await f.request(brand.iconUrl)).status, 401);
    const removed = await f.request(
      f.endpoint,
      { ...f.input, revision: 1, removeLogo: true },
      f.admin,
    );
    const next = (await removed.json()).branding;
    assert.equal(next.logoUrl, '');
    assert.ok(next.iconUrl);
    assert.equal(
      (await f.request(next.iconUrl, undefined, f.teacher)).status,
      200,
    );
    assert.equal(
      (
        await f.request(
          f.endpoint,
          {
            ...f.input,
            revision: 2,
            removeIcon: true,
            icon: png().toString('base64'),
          },
          f.admin,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await f.request(
          f.endpoint,
          { ...f.input, revision: 2, defaultMode: 'external-theme' },
          f.admin,
        )
      ).status,
      400,
    );
    const iconGone = await f.request(
      f.endpoint,
      {
        ...f.input,
        revision: 2,
        removeIcon: true,
        logo: png().toString('base64'),
      },
      f.admin,
    );
    const final = (await iconGone.json()).branding;
    assert.equal(final.iconUrl, '');
    assert.ok(final.logoUrl);
    assert.equal(
      (await f.request(brand.iconUrl, undefined, f.teacher)).status,
      404,
    );
  } finally {
    f.db.close();
  }
});
test('icons are square and capped at 256 pixels; invalid icon upload changes neither asset', async () => {
  const { cleanBrandPNG } =
    await import('../cloudflare/organisation-branding.mjs');
  const wide = Buffer.from(png());
  wide.writeUInt32BE(2, 16);
  wide.writeUInt32BE(crc(wide.subarray(12, 29)), 29);
  assert.throws(() => cleanBrandPNG(wide.toString('base64'), { icon: true }));
  const huge = Buffer.from(png());
  huge.writeUInt32BE(257, 16);
  huge.writeUInt32BE(257, 20);
  huge.writeUInt32BE(crc(huge.subarray(12, 29)), 29);
  assert.throws(() => cleanBrandPNG(huge.toString('base64'), { icon: true }));
  const f = await setup();
  try {
    f.enable();
    assert.equal(
      (
        await f.request(
          f.endpoint,
          {
            ...f.input,
            logo: png().toString('base64'),
            icon: wide.toString('base64'),
          },
          f.admin,
        )
      ).status,
      400,
    );
    const row = f.db
      .prepare(
        'SELECT logo,icon,revision FROM organisation_branding WHERE organisation_id=?',
      )
      .get(f.org);
    assert.equal(row.logo, null);
    assert.equal(row.icon, null);
    assert.equal(row.revision, 0);
  } finally {
    f.db.close();
  }
});
