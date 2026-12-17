const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, PASSWORD } = require('./support/account-fixture.cjs');
const input = (extra = {}) => ({
  name: 'Sam',
  username: 'river-fox',
  password: PASSWORD,
  guardianConfirmed: true,
  requestId: crypto.randomUUID(),
  ...extra,
});
const childLogin = (f, username = 'river-fox', password = PASSWORD) =>
  f.post('student-signin', { username, password });

test('parent creates a no-email learner; child sessions cannot access parent or teacher functions', async () => {
  const f = await fixture();
  try {
    const parent = await f.adult(),
      mailBefore = f.mail.length;
    const body = input(),
      r = await f.request('/api/family/children', body, parent);
    assert.equal(r.status, 201, await r.clone().text());
    const { child } = await r.json();
    assert.equal(child.username, 'river-fox');
    assert.equal(f.mail.length, mailBefore);
    const user = f.db
      .prepare('SELECT * FROM user WHERE username=?')
      .get('river-fox');
    assert.equal(user.emailVerified, 0);
    assert.equal(user.managedStudent, 1);
    assert.match(user.email, /^[-a-f0-9]+@students\.inkwire\.invalid$/);
    assert.equal(user.requestedRole, 'student');
    assert.notEqual(
      f.db.prepare('SELECT password FROM account WHERE userId=?').get(user.id)
        .password,
      PASSWORD,
    );
    const signin = await childLogin(f, ' RIVER-FOX ');
    assert.equal(signin.status, 200, await signin.clone().text());
    assert.deepEqual(await signin.json(), { status: true });
    assert.match(signin.headers.get('Set-Cookie'), /HttpOnly/);
    const headers = { Cookie: f.cookie(signin) };
    const account = await (
      await f.request('/api/account', undefined, headers)
    ).json();
    assert.equal(account.managedStudent, true);
    assert.equal(account.email, null);
    assert.equal(account.username, 'river-fox');
    assert.equal(account.verified, false);
    assert.equal(account.dashboardPath, '/student');
    assert.equal((await f.request('/student', undefined, headers)).status, 200);
    assert.equal(
      (await f.request('/notebooks', undefined, headers)).status,
      200,
    );
    assert.equal(
      (await f.request('/api/notebooks', undefined, headers)).status,
      200,
    );
    assert.equal(
      (await f.request('/api/family/children', input(), headers)).status,
      401,
    );
    assert.equal((await f.request('/api/classes', {}, headers)).status, 403);
    assert.equal(
      (
        await f.request(
          '/api/accounts/onboard',
          { accountType: 'teacher' },
          headers,
        )
      ).status,
      401,
    );
    const mine = await (
      await f.request('/api/enrollment/mine', undefined, headers)
    ).json();
    assert.equal(mine.learner.id, child.id);
    const retry = await f.request('/api/family/children', body, parent);
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).child.id, child.id);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM learners').get().n, 1);
    assert.equal(
      (await f.post('signin', { email: user.email, password: PASSWORD }))
        .status,
      401,
    );
    await f.post('forgot', { email: user.email });
    await f.post('resend', { email: user.email });
    assert.equal(f.mail.length, mailBefore);
  } finally {
    f.db.close();
  }
});

test('parent recovery revokes child sessions, keeps learner identity and never exposes another family', async () => {
  const f = await fixture();
  try {
    const parent = await f.adult(),
      stranger = await f.adult();
    const created = await f.request('/api/family/children', input(), parent);
    const { child } = await created.json();
    const signed = await childLogin(f),
      student = { Cookie: f.cookie(signed) };
    const next = 'another lagoon under gentle skies';
    const body = {
      action: 'reset',
      password: next,
      requestId: crypto.randomUUID(),
    };
    assert.equal(
      (
        await f.request(
          `/api/family/children/${child.id}/login`,
          body,
          stranger,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await f.request(`/api/family/children/${child.id}/login`, body, {
          ...parent,
          Origin: 'https://evil.invalid',
        })
      ).status,
      403,
    );
    const reset = await f.request(
      `/api/family/children/${child.id}/login`,
      body,
      parent,
    );
    assert.equal(reset.status, 200, await reset.clone().text());
    assert.equal(
      (await f.request('/api/account', undefined, student)).status,
      401,
    );
    assert.equal((await childLogin(f)).status, 401);
    const newSignIn = await childLogin(f, 'river-fox', next);
    assert.equal(newSignIn.status, 200);
    const mine = await (
      await f.request('/api/enrollment/mine', undefined, {
        Cookie: f.cookie(newSignIn),
      })
    ).json();
    assert.equal(mine.learner.id, child.id);
    // Retrying the old reset request must not overwrite a newer password.
    const newer = {
      action: 'reset',
      password: 'even more rivers under indigo skies',
      requestId: crypto.randomUUID(),
    };
    await f.request(`/api/family/children/${child.id}/login`, newer, parent);
    await f.request(`/api/family/children/${child.id}/login`, body, parent);
    f.db.prepare('DELETE FROM rateLimit').run();
    assert.equal(
      (await childLogin(f, 'river-fox', newer.password)).status,
      200,
    );
    const other = await (
      await f.request('/api/family/children', undefined, stranger)
    ).json();
    assert.deepEqual(other.children, []);
  } finally {
    f.db.close();
  }
});

test('existing roster learners receive a login without duplicating their classes or notebook', async () => {
  const f = await fixture();
  try {
    const parent = await f.adult(),
      teacher = await f.adult('teacher');
    const classroom = await (
        await f.request(
          '/api/classes',
          {
            name: 'Reading class',
            subject: 'English',
            requestId: crypto.randomUUID(),
          },
          teacher,
        )
      ).json(),
      classId = classroom.classroom.id;
    const added = await f.request(
      `/api/enrollment/classes/${classId}/students`,
      { name: 'Existing student', requestId: crypto.randomUUID() },
      teacher,
    );
    assert.equal(added.status, 201);
    const { learnerId } = await added.json();
    assert.equal(learnerId.length, 32);
    const invite = await (
      await f.request(
        `/api/enrollment/classes/${classId}/invite`,
        { kind: 'family', learnerId },
        teacher,
      )
    ).json();
    assert.equal(
      (
        await f.request(
          '/api/enrollment/join',
          { kind: 'family', code: invite.code, name: 'Parent' },
          parent,
        )
      ).status,
      200,
    );
    const sectionId = crypto.randomUUID(),
      pageId = crypto.randomUUID(),
      document = JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Existing class work' }],
          },
        ],
      });
    f.db
      .prepare('INSERT INTO notebook_sections VALUES(?,?,?,?,?)')
      .run(classId, learnerId, sectionId, 'Lesson 1', Date.now());
    f.db
      .prepare(
        "INSERT INTO notebook_pages(class_id,learner_id,id,section_id,title,kind,document_json,updated_at) VALUES(?,?,?,?,?,'note',?,?)",
      )
      .run(
        classId,
        learnerId,
        pageId,
        sectionId,
        'Reading',
        document,
        Date.now(),
      );
    const r = await f.request(
      `/api/family/children/${learnerId}/login`,
      input({ username: 'existing-learner' }),
      parent,
    );
    assert.equal(r.status, 201, await r.clone().text());
    assert.equal((await r.json()).child.id, learnerId);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM learners').get().n, 1);
    assert.equal(
      (
        await f.request(
          `/api/family/children/${learnerId}/login`,
          input(),
          parent,
        )
      ).status,
      409,
    );
    const signed = await childLogin(f, 'existing-learner');
    assert.equal(signed.status, 200);
    const student = { Cookie: f.cookie(signed) },
      books = await (
        await f.request('/api/notebooks', undefined, student)
      ).json();
    assert.equal(books.notebooks[0].learnerId, learnerId);
    assert.equal(books.notebooks[0].classId, classId);
    assert.equal(
      f.db
        .prepare('SELECT document_json FROM notebook_pages WHERE id=?')
        .get(pageId).document_json,
      document,
    );
    assert.equal(
      (
        await f.request(
          `/api/family/children/${learnerId}/login`,
          input({
            action: 'reset',
            password: 'a second collection of quiet words',
          }),
          parent,
        )
      ).status,
      200,
    );
    assert.equal(
      f.db
        .prepare('SELECT document_json FROM notebook_pages WHERE id=?')
        .get(pageId).document_json,
      document,
    );
    assert.equal(
      f.db
        .prepare('SELECT count(*) AS n FROM class_students WHERE learner_id=?')
        .get(learnerId).n,
      1,
    );
    const userId = f.db
      .prepare('SELECT user_id FROM learners WHERE id=?')
      .get(learnerId).user_id;
    f.db
      .prepare('UPDATE user SET managedStudent=0,emailVerified=1 WHERE id=?')
      .run(userId);
    assert.equal(
      (
        await f.request(
          `/api/family/children/${learnerId}/login`,
          input({ action: 'reset' }),
          parent,
        )
      ).status,
      409,
    );
  } finally {
    f.db.close();
  }
});

test('fresh adult authentication, strong passwords, guardian confirmation and atomic uniqueness are enforced', async () => {
  const f = await fixture();
  try {
    const parent = await f.adult();
    for (const body of [
      input({ guardianConfirmed: false }),
      input({ name: '' }),
      input({ password: 'short' }),
      input({ password: 'aaaaaaaaaaaaaaaa' }),
      input({ username: '<script>' }),
    ])
      assert.equal(
        (await f.request('/api/family/children', body, parent)).status,
        400,
      );
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM learners').get().n, 0);
    assert.equal(
      (await f.request('/api/family/children', input(), parent)).status,
      201,
    );
    const collision = await f.request(
      '/api/family/children',
      input({ name: 'Other child', username: 'RIVER-FOX' }),
      parent,
    );
    assert.equal(collision.status, 409, await collision.clone().text());
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM learners').get().n, 1);
    assert.equal(
      f.db
        .prepare('SELECT count(*) AS n FROM user WHERE managedStudent=1')
        .get().n,
      1,
    );
    f.db
      .prepare('UPDATE session SET createdAt=?')
      .run(new Date(Date.now() - 21 * 60 * 1000).toISOString());
    const stale = await f.request(
      '/api/family/children',
      input({ username: 'other-learner' }),
      parent,
    );
    assert.equal(stale.status, 401);
    assert.equal((await stale.json()).code, 'REAUTH_REQUIRED');
  } finally {
    f.db.close();
  }
});

test('managed-account flags cannot be self-registered, usernames cannot be enumerated and attempts are throttled', async () => {
  const f = await fixture();
  try {
    const spoof = await f.post('signup', {
      email: 'spoof@example.invalid',
      password: PASSWORD,
      accountType: 'student',
      managedStudent: true,
      username: 'fakeuser',
    });
    assert.equal(spoof.status, 200);
    const user = f.db
      .prepare('SELECT * FROM user WHERE email=?')
      .get('spoof@example.invalid');
    assert.equal(user.managedStudent, 0);
    assert.equal(user.username, null);
    assert.equal(user.emailVerified, 0);
    assert.equal(
      (
        await f.request('/api/auth/is-username-available', {
          username: 'fakeuser',
        })
      ).status,
      404,
    );
    for (let i = 0; i < 5; i++)
      assert.equal(
        (await childLogin(f, 'unknown-student', 'wrong')).status,
        401,
      );
    assert.equal((await childLogin(f, 'unknown-student', 'wrong')).status, 429);
  } finally {
    f.db.close();
  }
});

test('Google capability is honest, redirects/scopes are server-owned and account roles cannot be changed', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(
      (await (await f.request('/api/status')).json()).providers,
      [],
    );
    assert.equal((await f.post('social', { provider: 'google' })).status, 503);
    f.env.GOOGLE_SIGNIN_CLIENT_ID = 'test-only.apps.googleusercontent.com';
    f.env.GOOGLE_SIGNIN_CLIENT_SECRET = 'test-only-secret';
    assert.deepEqual(
      (await (await f.request('/api/status')).json()).providers,
      ['google'],
    );
    const r = await f.post('social', {
      provider: 'google',
      callbackURL: 'https://evil.invalid',
      scopes: ['https://www.googleapis.com/auth/drive'],
      accountType: 'teacher',
    });
    assert.equal(r.status, 200, await r.clone().text());
    const url = new URL((await r.json()).url);
    assert.equal(url.origin, 'https://accounts.google.com');
    assert.equal(
      url.searchParams.get('redirect_uri'),
      f.ORIGIN + '/api/auth/callback/google',
    );
    assert.ok(url.searchParams.get('state'));
    assert.ok(url.searchParams.get('code_challenge'));
    assert.doesNotMatch(url.searchParams.get('scope'), /drive|forms/i);
    assert.equal(
      (await f.post('social', { provider: 'google', link: true })).status,
      401,
    );
    const parent = await f.adult();
    assert.equal(
      (await f.post('onboard', { accountType: 'teacher' }, parent)).status,
      409,
    );
    const callback = await f.request(
      '/api/auth/callback/google?code=invalid&state=invalid',
    );
    assert.ok(callback.status >= 300);
    assert.equal(
      f.db
        .prepare("SELECT count(*) AS n FROM account WHERE providerId='google'")
        .get().n,
      0,
    );
  } finally {
    f.db.close();
  }
});

test('Google callback verifies identity, creates a pending workspace and requires explicit linking to an existing account', async () => {
  const f = await fixture(),
    originalFetch = global.fetch;
  const { generateKeyPair, exportJWK, SignJWT } = await import('jose');
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: 'test-key',
    alg: 'RS256',
    use: 'sig',
  };
  f.env.GOOGLE_SIGNIN_CLIENT_ID = 'test-only.apps.googleusercontent.com';
  f.env.GOOGLE_SIGNIN_CLIENT_SECRET = 'test-only-secret';
  let identity = {
      email: 'google-new@example.invalid',
      name: 'Google member',
      sub: 'google-new-sub',
    },
    nonce;
  global.fetch = async (url, options) => {
    const target = String(url instanceof Request ? url.url : url);
    if (target === 'https://www.googleapis.com/oauth2/v3/certs')
      return Response.json({ keys: [jwk] });
    if (target === 'https://oauth2.googleapis.com/token') {
      const token = await new SignJWT({
        email: identity.email,
        email_verified: true,
        name: identity.name,
        ...(nonce ? { nonce } : {}),
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
        .setIssuer('https://accounts.google.com')
        .setAudience(f.env.GOOGLE_SIGNIN_CLIENT_ID)
        .setSubject(identity.sub)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      return Response.json({
        access_token: 'fixture-only-access',
        refresh_token: 'fixture-only-refresh',
        id_token: token,
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'openid email profile',
      });
    }
    throw Error('Unexpected network request ' + target);
  };
  async function roundTrip(headers = {}, link = false) {
    const start = await f.post('social', { provider: 'google', link }, headers);
    assert.equal(start.status, 200, await start.clone().text());
    const url = new URL((await start.json()).url);
    nonce = url.searchParams.get('nonce');
    return f.request(
      '/api/auth/callback/google?' +
        new URLSearchParams({
          code: 'fixture-code',
          state: url.searchParams.get('state'),
        }),
      undefined,
      {
        ...headers,
        Cookie: [headers.Cookie, f.cookie(start)].filter(Boolean).join('; '),
      },
    );
  }
  try {
    const response = await roundTrip();
    assert.equal(response.status, 302, await response.clone().text());
    assert.equal(response.headers.get('Location'), f.ORIGIN + '/account');
    const session = { Cookie: f.cookie(response) },
      account = await (
        await f.request('/api/account', undefined, session)
      ).json();
    assert.equal(account.requestedRole, 'pending');
    assert.equal(account.verified, true);
    assert.equal(account.classroomStatus, 'pending');
    assert.equal(account.dashboardPath, undefined);
    const user = f.db
      .prepare('SELECT * FROM user WHERE email=?')
      .get(identity.email);
    assert.equal(user.managedStudent, 0);
    const linked = f.db
      .prepare("SELECT * FROM account WHERE providerId='google'")
      .get();
    for (const key of ['accessToken', 'refreshToken', 'idToken'])
      assert.equal(linked[key], null);
    assert.equal(
      (await f.post('onboard', { accountType: 'parent' }, session)).status,
      200,
    );
    assert.equal(
      (await (await f.request('/api/account', undefined, session)).json())
        .dashboardPath,
      '/parent',
    );
    assert.equal(
      (await f.post('onboard', { accountType: 'teacher' }, session)).status,
      409,
    );
    // An owner of the verified Google email can add an app-compatible password
    // through recovery without creating a second account.
    assert.equal(
      (await f.post('forgot', { email: identity.email })).status,
      200,
    );
    const resetURL = new URL(f.mail.at(-1).text.match(/https:\/\/\S+/)[0]),
      resetToken = new URLSearchParams(resetURL.hash.slice(1)).get('reset');
    assert.equal(
      (await f.post('reset', { token: resetToken, newPassword: PASSWORD }))
        .status,
      200,
    );
    assert.equal(
      (await f.post('signin', { email: identity.email, password: PASSWORD }))
        .status,
      200,
    );
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM user').get().n, 1);
    assert.equal(
      f.db
        .prepare("SELECT userId FROM account WHERE providerId='credential'")
        .get().userId,
      user.id,
    );
    const existing = await f.adult('parent', 'google-existing@example.invalid');
    identity = {
      email: 'google-existing@example.invalid',
      name: 'Existing person',
      sub: 'google-existing-sub',
    };
    const refused = await roundTrip();
    assert.match(refused.headers.get('Location'), /error=/);
    assert.equal(
      f.db
        .prepare("SELECT count(*) AS n FROM account WHERE providerId='google'")
        .get().n,
      1,
    );
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM user').get().n, 2);
    const confirmed = await roundTrip(existing, true);
    assert.equal(confirmed.status, 302);
    assert.equal(
      confirmed.headers.get('Location'),
      f.ORIGIN + '/account?manage=1',
    );
    const localId = f.db
      .prepare('SELECT id FROM user WHERE email=?')
      .get(identity.email).id;
    assert.equal(
      f.db
        .prepare(
          "SELECT userId FROM account WHERE providerId='google' AND accountId=?",
        )
        .get(identity.sub).userId,
      localId,
    );
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM user').get().n, 2);
    for (const row of f.db
      .prepare(
        "SELECT accessToken,refreshToken,idToken FROM account WHERE providerId='google'",
      )
      .all())
      assert.deepEqual(
        { ...row },
        { accessToken: null, refreshToken: null, idToken: null },
      );
  } finally {
    global.fetch = originalFetch;
    f.db.close();
  }
});
