const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const { fixture: base, origin } = require('./helpers/assignment-fixture.cjs');
const helpers = {
  readJSON: async (r, max) => {
    const text = await r.text();
    if (text.length > max) throw Error('Too large');
    return JSON.parse(text);
  },
  json: (v, s = 200) => Response.json(v, { status: s }),
  fail: (message, s = 400) => Response.json({ message }, { status: s }),
};
async function fixture() {
  const f = await base(),
    connection = await import('../cloudflare/zoom-connection.mjs'),
    meetings = await import('../cloudflare/zoom-meetings.mjs'),
    events = await import('../cloudflare/zoom-events.mjs');
  Object.assign(f.env, {
    ZOOM_ENABLED: 'true',
    ZOOM_CLIENT_ID: 'client',
    ZOOM_CLIENT_SECRET: 'client-secret',
    ZOOM_TOKEN_KEY: 'ab'.repeat(32),
    ZOOM_WEBHOOK_SECRET: 'webhook-secret',
  });
  const { defaults, generateLessons } =
    await import('../dist/course-model.mjs');
  f.course = { ...defaults('Reading'), weeks: 1, startDate: '2030-01-07' };
  f.course.lessons = generateLessons(f.course);
  f.course.lessons[0].id = 'lesson-one';
  f.db
    .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
    .run(f.classId, JSON.stringify(f.course), 'teacher');
  f.path = `/api/zoom/classes/${f.classId}/lessons/lesson-one`;
  f.req = (path, body, headers = {}) =>
    new Request(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  f.meeting = async (who = 'teacher', body, status = 200, headers = {}) => {
    const response = await meetings.handleZoomMeetings(
        f.req(
          f.path,
          body && { expectedUserId: f.users[who].id, revision: 0, ...body },
          headers,
        ),
        f.env,
        f.users[who],
        helpers,
      ),
      value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value));
    return value;
  };
  f.connection = async (
    who = 'teacher',
    body,
    status = 200,
    path = '/api/zoom/connection',
  ) => {
    const response = await connection.handleZoomConnection(
      f.req(path, body && { expectedUserId: f.users[who].id, ...body }),
      f.env,
      f.users[who],
      helpers,
    );
    assert.equal(response.status, status, await response.clone().text());
    return response;
  };
  f.credentials = async (expiresAt = Date.now() + 3600000) => {
    const credentials = await connection.encryptZoomTokens(f.env, 'teacher', {
      accessToken: 'access-secret',
      refreshToken: 'refresh-secret',
      expiresAt,
    });
    f.db
      .prepare(
        'INSERT INTO zoom_connections(user_id,zoom_user_id,account_id,display_name,credentials) VALUES(?,?,?,?,?)',
      )
      .run('teacher', 'zoom-host', 'zoom-account', 'Ms Test', credentials);
  };
  f.create = async (autoRecap = true) => {
    await f.credentials();
    const original = global.fetch;
    global.fetch = async (url) => {
      assert.equal(String(url), 'https://api.zoom.us/v2/users/me/meetings');
      return Response.json({
        id: 12345678901,
        uuid: 'exact-instance',
        host_id: 'zoom-host',
        join_url: 'https://us02web.zoom.us/j/12345678901?pwd=join-token',
        password: 'abc123',
        start_url: 'https://zoom.us/s/12345678901?zak=HOST_SECRET',
      });
    };
    try {
      return await f.meeting('teacher', { action: 'create', autoRecap });
    } finally {
      global.fetch = original;
    }
  };
  f.webhook = async (event, object = {}, extra = {}, signatureOverride) => {
    const body = {
        event,
        event_ts: Date.now(),
        payload: {
          account_id: 'zoom-account',
          object: {
            id: '12345678901',
            uuid: 'exact-instance',
            host_id: 'zoom-host',
            ...object,
          },
          ...extra,
        },
      },
      raw = JSON.stringify(body),
      ts = String(Math.floor(Date.now() / 1000)),
      sig =
        'v0=' +
        (await events.zoomHMAC(f.env.ZOOM_WEBHOOK_SECRET, `v0:${ts}:${raw}`));
    return events.handleZoomWebhook(
      new Request(origin + '/api/zoom/webhook', {
        method: 'POST',
        headers: {
          'x-zm-request-timestamp': ts,
          'x-zm-signature': signatureOverride || sig,
        },
        body: raw,
      }),
      f.env,
    );
  };
  f.events = events;
  return f;
}
test('manual meeting setup validates participant links and isolates classes and families', async () => {
  const f = await fixture();
  try {
    await f.meeting(
      'student',
      { action: 'save', meetingId: '12345678901' },
      403,
    );
    await f.meeting('otherTeacher', undefined, 404);
    await f.meeting('otherParent', undefined, 404);
    for (const joinURL of [
      'https://zoom.us.evil.test/j/12345678901',
      'javascript:alert(1)',
      'https://zoom.us/s/12345678901?zak=host',
      'https://user:pass@zoom.us/j/12345678901',
    ])
      await f.meeting('teacher', { action: 'save', joinURL }, 400);
    await f.meeting(
      'teacher',
      {
        action: 'save',
        joinURL: 'https://zoom.us/j/12345678901',
        meetingId: '98765432100',
      },
      400,
    );
    const saved = await f.meeting('teacher', {
      action: 'save',
      meetingId: '123 4567 8901',
      passcode: 'secret',
    });
    assert.equal(saved.meeting.meetingId, '12345678901');
    assert.equal((await f.meeting('student')).meeting.passcode, 'secret');
    assert.equal((await f.meeting('parent')).meeting.recapDraft, undefined);
    await f.meeting(
      'teacher',
      { action: 'save', meetingId: '12345678901' },
      409,
    );
    await f.meeting(
      'teacher',
      { action: 'save', revision: 1, meetingId: '12345678901' },
      403,
      { Origin: 'https://evil.test' },
    );
  } finally {
    f.db.close();
  }
});
test('OAuth state is one-use, bound to the signed-in teacher, and credentials stay encrypted', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    const result = await (
        await f.connection('teacher', { action: 'connect' })
      ).json(),
      url = new URL(result.url),
      state = url.searchParams.get('state');
    assert.equal(url.origin, 'https://zoom.us');
    assert.ok(state);
    assert.notEqual(
      f.db.prepare('SELECT state_hash FROM zoom_oauth_states').get().state_hash,
      state,
    );
    const callback =
      '/api/zoom/callback?' +
      new URLSearchParams({ state, code: 'valid-code' });
    await f.connection('otherTeacher', undefined, 400, callback);
    global.fetch = async (url, options) => {
      assert.equal(options.redirect, 'manual');
      return String(url).includes('/oauth/token')
        ? Response.json({
            access_token: 'access-secret',
            refresh_token: 'refresh-secret',
            expires_in: 3600,
          })
        : Response.json({
            id: 'zoom-host',
            account_id: 'zoom-account',
            display_name: 'Ms Test',
          });
    };
    await f.connection('teacher', undefined, 303, callback);
    await f.connection('teacher', undefined, 400, callback);
    const row = f.db.prepare('SELECT * FROM zoom_connections').get();
    assert.ok(!row.credentials.includes('access-secret'));
    assert.ok(!row.credentials.includes('refresh-secret'));
    const status = await (await f.connection()).json();
    assert.equal(status.connected, true);
    assert.equal(status.credentials, undefined);
    await f.connection('student', undefined, 403);
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('expired OAuth state and account switches cannot attach a Zoom account', async () => {
  const f = await fixture();
  try {
    const result = await (
        await f.connection('teacher', { action: 'connect' })
      ).json(),
      state = new URL(result.url).searchParams.get('state');
    f.db.prepare('UPDATE zoom_oauth_states SET expires_at=0').run();
    await f.connection(
      'teacher',
      undefined,
      400,
      '/api/zoom/callback?' + new URLSearchParams({ state, code: 'code' }),
    );
    await f.connection(
      'teacher',
      { action: 'connect', expectedUserId: 'otherTeacher' },
      401,
    );
  } finally {
    f.db.close();
  }
});
test('Zoom OAuth and API requests reject redirects without forwarding credentials', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    const { zoomTokenExchange, zoomAPI } =
      await import('../cloudflare/zoom-connection.mjs');
    const calls = [];
    const redirect = async (url, options) => {
      assert.equal(options.redirect, 'manual');
      calls.push(String(url));
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://untrusted.test/collect' },
      });
    };
    global.fetch = redirect;
    await assert.rejects(
      () =>
        zoomTokenExchange(f.env, {
          grant_type: 'authorization_code',
          code: 'test-code',
        }),
      /authorization could not complete/,
    );
    assert.deepEqual(calls, ['https://zoom.us/oauth/token']);
    calls.length = 0;
    const result = await (
        await f.connection('teacher', { action: 'connect' })
      ).json(),
      state = new URL(result.url).searchParams.get('state');
    global.fetch = async (url, options) => {
      assert.equal(options.redirect, 'manual');
      if (String(url).endsWith('/oauth/token')) {
        calls.push(String(url));
        return Response.json({
          access_token: 'access-secret',
          refresh_token: 'refresh-secret',
          expires_in: 3600,
        });
      }
      return redirect(url, options);
    };
    await f.connection(
      'teacher',
      undefined,
      502,
      '/api/zoom/callback?' + new URLSearchParams({ state, code: 'test-code' }),
    );
    assert.deepEqual(calls, [
      'https://zoom.us/oauth/token',
      'https://api.zoom.us/v2/users/me',
    ]);
    assert.equal(
      f.db.prepare('SELECT COUNT(*) AS n FROM zoom_connections').get().n,
      0,
    );
    await f.credentials();
    global.fetch = redirect;
    calls.length = 0;
    await assert.rejects(
      () => zoomAPI(f.env, 'teacher', '/meetings/12345678901'),
      /could not complete/,
    );
    assert.deepEqual(calls, ['https://api.zoom.us/v2/meetings/12345678901']);
    calls.length = 0;
    await f.connection('teacher', { action: 'disconnect' }, 502);
    assert.deepEqual(calls, ['https://zoom.us/oauth/revoke']);
    assert.equal(
      f.db.prepare('SELECT COUNT(*) AS n FROM zoom_connections').get().n,
      1,
      'A failed revocation must not silently delete the connection',
    );
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('refresh tokens rotate once and simultaneous refresh requests cannot race', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    await f.credentials(0);
    let count = 0,
      release;
    global.fetch = async () => {
      count++;
      await new Promise((r) => (release = r));
      return Response.json({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 3600,
      });
    };
    const { zoomAccessToken } =
        await import('../cloudflare/zoom-connection.mjs'),
      first = zoomAccessToken(f.env, 'teacher');
    while (!release) await new Promise((r) => setTimeout(r, 1));
    await assert.rejects(() => zoomAccessToken(f.env, 'teacher'), /refreshing/);
    release();
    assert.equal(await first, 'new-access');
    assert.equal(await zoomAccessToken(f.env, 'teacher'), 'new-access');
    assert.equal(count, 1);
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('creating a meeting uses lesson timing and returns no host URL or tokens', async () => {
  const f = await fixture();
  try {
    const result = await f.create();
    assert.equal(result.meeting.managed, true);
    assert.equal(result.meeting.autoRecap, true);
    assert.ok(!JSON.stringify(result).includes('HOST_SECRET'));
    await f.meeting('teacher', { action: 'create', revision: 2 }, 409);
    const { handleLessonFeedback } =
        await import('../cloudflare/lesson-feedback.mjs'),
      response = await handleLessonFeedback(
        f.req(`/api/lesson-feedback/classes/${f.classId}/overview`),
        f.env,
        f.users.student,
        helpers,
      ),
      timeline = await response.json();
    assert.equal(timeline.course.lessons[0].zoom.meetingId, '12345678901');
    assert.ok(!JSON.stringify(timeline).includes('access-secret'));
    assert.ok(!JSON.stringify(timeline).includes('connection_user_id'));
  } finally {
    f.db.close();
  }
});
test('signed webhooks bind the exact host, account and occurrence and enqueue once', async () => {
  const f = await fixture();
  try {
    await f.create();
    assert.equal(
      (await f.webhook('meeting.started', {}, {}, 'v0=bad')).status,
      401,
    );
    await f.webhook('recording.transcript_completed', {
      uuid: 'other-instance',
    });
    await f.webhook('recording.transcript_completed', {
      host_id: 'other-host',
    });
    assert.equal(
      f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,
      0,
    );
    await f.webhook('recording.transcript_completed');
    await f.webhook('recording.transcript_completed');
    assert.equal(
      f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,
      1,
    );
    await f.webhook('meeting.ended');
    await f.webhook('meeting.started');
    assert.equal((await f.meeting()).meeting.state, 'ended');
    const challenge = await f.webhook(
      'endpoint.url_validation',
      {},
      { plainToken: 'challenge' },
    );
    assert.deepEqual(await challenge.json(), {
      plainToken: 'challenge',
      encryptedToken: await f.events.zoomHMAC(
        f.env.ZOOM_WEBHOOK_SECRET,
        'challenge',
      ),
    });
  } finally {
    f.db.close();
  }
});
test('End lesson can end the connected Zoom meeting while preserving explicit lesson state', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    await f.create(false);
    const { handleLessonSessions } =
      await import('../cloudflare/lesson-sessions.mjs');
    const call = (body) =>
      handleLessonSessions(
        f.req(`/api/lesson-sessions/classes/${f.classId}/lessons/lesson-one`, {
          expectedUserId: 'teacher',
          requestId: randomUUID(),
          ...body,
        }),
        f.env,
        f.users.teacher,
      );
    await call({ action: 'start', revision: 0 });
    let ended = 0;
    global.fetch = async (url, options) => {
      if (String(url).endsWith('/status')) {
        assert.equal(options.method, 'PUT');
        assert.deepEqual(JSON.parse(options.body), { action: 'end' });
        ended++;
        return new Response(null, { status: 204 });
      }
      return Response.json({ uuid: 'exact-instance', status: 'started' });
    };
    const response = await call({ action: 'end', revision: 1, endZoom: true });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).session.phase, 'ended');
    assert.equal(ended, 1);
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('automatic recap after Zoom finishes publishes a summary and supported goals without changing grades or homework', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    f.course.lessons[0].goal = '';
    f.db
      .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
      .run(JSON.stringify(f.course), f.classId);
    await f.create();
    await f.webhook('recording.transcript_completed');
    Object.assign(f.env, {
      OPENAI_PLANNING_ENABLED: 'true',
      OPENAI_API_KEY: 'fake-key',
    });
    let aiCalls = 0;
    global.fetch = async (url) => {
      if (String(url).includes('/recordings'))
        return Response.json({
          uuid: 'exact-instance',
          recording_files: [
            {
              recording_type: 'audio_transcript',
              status: 'completed',
              download_url: 'https://zoom.us/rec/download/transcript',
            },
          ],
        });
      if (String(url).includes('/rec/download/'))
        return new Response(
          'WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nTeacher: Which line helps us explain why the character leaves?',
        );
      if (String(url).includes('api.openai.com')) {
        aiCalls++;
        return Response.json({
          status: 'completed',
          model: 'test',
          output: [
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    summary:
                      '**Class learning**\nWe discussed character actions and textual evidence.',
                    homework: null,
                    students: [],
                    learningGoals: [
                      {
                        text: 'explain character actions using textual evidence',
                        evidence:
                          'Which line helps us explain why the character leaves?',
                      },
                      {
                        text: 'invented learning goal',
                        evidence:
                          'This excerpt does not occur in the transcript.',
                      },
                    ],
                  }),
                },
              ],
            },
          ],
        });
      }
      throw Error('Unexpected URL ' + url);
    };
    await f.events.processZoomRecaps(f.env);
    assert.equal((await f.meeting('student')).meeting.recapStatus, 'ready');
    assert.equal(
      (await f.meeting('student')).meeting.learningGoals,
      'explain character actions using textual evidence',
    );
    assert.match(
      (await f.meeting('student')).meeting.recapSummary,
      /textual evidence/,
    );
    assert.equal(
      f.db.prepare('SELECT count(*) AS n FROM lesson_feedback').get().n,
      0,
    );
    assert.equal(
      f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,
      'done',
    );
    await f.events.processZoomRecaps(f.env);
    assert.equal(aiCalls, 1);
    assert.ok(
      [...f.objects.values()].every(
        (v) => !new TextDecoder().decode(v.bytes).includes('Teacher:'),
      ),
    );
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('teachers can correct recaps and disable future AI processing without losing the saved result', async () => {
  const f = await fixture();
  try {
    await f.create();
    f.db
      .prepare(
        "UPDATE zoom_lessons SET recap_status='ready',recap_summary='Initial AI recap' WHERE class_id=?",
      )
      .run(f.classId);
    await f.meeting(
      'student',
      { action: 'correct-recap', revision: 2, summary: 'Changed' },
      403,
    );
    const corrected = await f.meeting('teacher', {
      action: 'correct-recap',
      revision: 2,
      summary: 'Teacher checked: '.repeat(500),
    });
    assert.ok(corrected.meeting.recapSummary.length > 6000);
    await f.meeting('teacher', {
      action: 'recap-setting',
      revision: corrected.meeting.revision,
      autoRecap: false,
    });
    const result = (await f.meeting('student')).meeting;
    assert.equal(result.autoRecap, false);
    assert.equal(result.recapSummary, corrected.meeting.recapSummary);
    await f.webhook('recording.transcript_completed');
    assert.equal(
      f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,
      0,
    );
  } finally {
    f.db.close();
  }
});
test('recap downloads reject an untrusted transcript URL and stay retryable', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    await f.create();
    await f.webhook('recording.transcript_completed');
    Object.assign(f.env, {
      OPENAI_PLANNING_ENABLED: 'true',
      OPENAI_API_KEY: 'fake',
    });
    await f.env.WORKSHEETS.put(
      `lesson-sessions/${f.classId}/lesson-one.json`,
      JSON.stringify({ phase: 'ended' }),
    );
    let requests = 0;
    global.fetch = async () => {
      requests++;
      return Response.json({
        uuid: 'exact-instance',
        recording_files: [
          {
            recording_type: 'audio_transcript',
            status: 'completed',
            download_url: 'https://evil.test/transcript',
          },
        ],
      });
    };
    await f.events.processZoomRecaps(f.env);
    assert.equal(requests, 1);
    assert.equal(
      f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,
      'pending',
    );
    assert.equal((await f.meeting()).meeting.recapSummary, '');
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('a trusted Zoom transcript URL cannot redirect a bearer token to another host', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    await f.create();
    await f.webhook('recording.transcript_completed');
    Object.assign(f.env, {
      OPENAI_PLANNING_ENABLED: 'true',
      OPENAI_API_KEY: 'fake',
    });
    await f.env.WORKSHEETS.put(
      `lesson-sessions/${f.classId}/lesson-one.json`,
      JSON.stringify({ phase: 'ended' }),
    );
    const requests = [];
    global.fetch = async (url, options) => {
      assert.equal(options.redirect, 'manual');
      requests.push(String(url));
      if (String(url).includes('/recordings'))
        return Response.json({
          uuid: 'exact-instance',
          recording_files: [
            {
              recording_type: 'audio_transcript',
              status: 'completed',
              download_url: 'https://zoom.us/rec/download/transcript',
            },
          ],
        });
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://untrusted.test/transcript' },
      });
    };
    await f.events.processZoomRecaps(f.env);
    assert.deepEqual(requests, [
      'https://api.zoom.us/v2/meetings/exact-instance/recordings',
      'https://zoom.us/rec/download/transcript',
    ]);
    assert.equal(
      f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,
      'pending',
    );
    assert.equal((await f.meeting()).meeting.recapSummary, '');
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('weekly Zoom meetings follow scheduled weekdays, respect overrides and isolate classes', async () => {
  const f = await fixture();
  try {
    const { handleWeeklyZoom } = await import('../cloudflare/zoom-weekly.mjs'),
      { zoomLessonMap } = await import('../cloudflare/zoom-meetings.mjs');
    const path = `/api/zoom/classes/${f.classId}/weekly`;
    async function weekly(who, body, status = 200) {
      const response = await handleWeeklyZoom(
          f.req(
            path,
            body && { expectedUserId: f.users[who].id, revision: 0, ...body },
          ),
          f.env,
          f.users[who],
          helpers,
        ),
        value = await response.json();
      assert.equal(response.status, status, JSON.stringify(value));
      return value;
    }
    await weekly('student', undefined, 403);
    await weekly('otherTeacher', undefined, 404);
    await weekly(
      'teacher',
      { action: 'save', weekday: 7, meetingId: '12345678901' },
      400,
    );
    await weekly('teacher', {
      action: 'save',
      weekday: 5,
      meetingId: '12345678901',
      passcode: 'fri',
    });
    await weekly('teacher', {
      action: 'save',
      weekday: 6,
      meetingId: '98765432100',
      passcode: 'sat',
    });
    await weekly(
      'teacher',
      { action: 'save', weekday: 5, meetingId: '12345678901' },
      409,
    );
    const lessons = [
      { id: 'fri', date: '2030-01-04' },
      { id: 'sat', date: '2030-01-05' },
      { id: 'none', date: '2030-01-06' },
      { id: 'cancelled', date: '2030-01-04', status: 'cancelled' },
      { id: 'no-date', date: '' },
    ];
    let map = await zoomLessonMap(f.env, f.classId, false, lessons);
    assert.equal(map.get('fri').passcode, 'fri');
    assert.equal(map.get('sat').passcode, 'sat');
    assert.equal(map.has('cancelled'), false);
    assert.equal(map.has('none'), false);
    assert.equal(map.has('no-date'), false);
    lessons[0].date = '2030-01-05';
    map = await zoomLessonMap(f.env, f.classId, false, lessons);
    assert.equal(
      map.get('fri').passcode,
      'sat',
      'A lesson moved to Saturday follows the Saturday meeting',
    );
    assert.equal(
      (await zoomLessonMap(f.env, f.otherClass, false, lessons)).size,
      0,
    );
    f.db
      .prepare(
        'INSERT INTO zoom_lessons(class_id,lesson_id,meeting_id,join_url,passcode,updated_by,updated_at) VALUES(?,?,?,?,?,?,0)',
      )
      .run(
        f.classId,
        'sat',
        '11111111111',
        'https://zoom.us/j/11111111111',
        'override',
        'teacher',
      );
    map = await zoomLessonMap(f.env, f.classId, false, lessons);
    assert.equal(map.get('sat').passcode, 'override');
    assert.equal(map.get('sat').inherited, undefined);
    await weekly('teacher', { action: 'remove', weekday: 5, revision: 1 });
    assert.equal((await weekly('teacher')).meetings.length, 1);
  } finally {
    f.db.close();
  }
});

async function weeklyAutomation(f, { weekday = 5, autoQuiz = true } = {}) {
  const { handleWeeklyZoom } = await import('../cloudflare/zoom-weekly.mjs');
  return handleWeeklyZoom(
    f.req(`/api/zoom/classes/${f.classId}/weekly`, {
      expectedUserId: 'teacher',
      action: 'save',
      revision: 0,
      weekday,
      meetingId: '12345678901',
      autoRecap: true,
      autoQuiz,
    }),
    f.env,
    f.users.teacher,
    helpers,
  );
}
function scheduleFriday(f, date = '2030-01-04') {
  f.course.timeZone = 'Asia/Shanghai';
  f.course.lessons = [
    { ...f.course.lessons[0], date, startTime: '17:45', lessonMinutes: 60 },
  ];
  f.db
    .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
    .run(JSON.stringify(f.course), f.classId);
}
test('weekly automation verifies the connected host before opting a recurring meeting in', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    assert.equal((await weeklyAutomation(f)).status, 409);
    await f.credentials();
    global.fetch = async () =>
      Response.json({ id: '12345678901', host_id: 'someone-else' });
    assert.equal((await weeklyAutomation(f)).status, 409);
    global.fetch = async () =>
      Response.json({ id: '12345678901', host_id: 'zoom-host' });
    const response = await weeklyAutomation(f);
    assert.equal(response.status, 200);
    const value = await response.json();
    assert.equal(value.meetings[0].autoQuiz, true);
    assert.equal(value.meetings[0].autoRecap, true);
    assert.ok(!JSON.stringify(value).includes('connection_user_id'));
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('recurring webhooks bind distinct instances to the correct class timezone without marking lessons taught', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    scheduleFriday(f);
    f.course.lessons.push({
      ...f.course.lessons[0],
      id: 'next-friday',
      date: '2030-01-11',
    });
    f.db
      .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
      .run(JSON.stringify(f.course), f.classId);
    await f.credentials();
    global.fetch = async () =>
      Response.json({ id: '12345678901', host_id: 'zoom-host' });
    await weeklyAutomation(f);
    await f.webhook(
      'meeting.started',
      { uuid: 'jan4', start_time: '2030-01-04T09:45:00Z' },
      { account_id: 'wrong-account' },
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,
      0,
    );
    await f.webhook('meeting.started', {
      uuid: 'jan4',
      start_time: '2030-01-04T09:45:00Z',
    });
    await f.webhook('meeting.ended', {
      uuid: 'jan4',
      start_time: '2030-01-04T09:45:00Z',
    });
    await f.webhook('meeting.started', {
      uuid: 'jan11',
      start_time: '2030-01-11T09:45:00Z',
    });
    const rows = f.db
      .prepare(
        'SELECT lesson_id,meeting_uuid,meeting_state FROM zoom_lessons ORDER BY lesson_id',
      )
      .all();
    assert.deepEqual(
      rows.map((r) => ({ ...r })),
      [
        {
          lesson_id: 'lesson-one',
          meeting_uuid: 'jan4',
          meeting_state: 'ended',
        },
        {
          lesson_id: 'next-friday',
          meeting_uuid: 'jan11',
          meeting_state: 'live',
        },
      ],
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM zoom_recap_jobs').get().n,
      1,
    );
    assert.equal(
      f.objects.has(`lesson-sessions/${f.classId}/lesson-one.json`),
      false,
    );
    await f.webhook('meeting.started', {
      uuid: 'jan4-late',
      start_time: '2030-01-04T09:45:00Z',
    });
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,
      2,
    );
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('unclear recurring times and explicit overrides do not receive another lesson’s transcript', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    scheduleFriday(f);
    await f.credentials();
    global.fetch = async () =>
      Response.json({ id: '12345678901', host_id: 'zoom-host' });
    await weeklyAutomation(f);
    for (const start_time of [undefined, 'invalid', '2030-01-04T21:45:00Z'])
      await f.webhook('meeting.started', { uuid: 'unmatched', start_time });
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,
      0,
    );
    f.course.lessons.push({ ...f.course.lessons[0], id: 'ambiguous' });
    f.db
      .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
      .run(JSON.stringify(f.course), f.classId);
    await f.webhook('meeting.started', {
      uuid: 'unclear',
      start_time: '2030-01-04T09:45:00Z',
    });
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,
      0,
    );
    f.course.lessons.pop();
    f.db
      .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
      .run(JSON.stringify(f.course), f.classId);
    await f.meeting('teacher', { action: 'save', meetingId: '98765432100' });
    await f.webhook('meeting.started', {
      uuid: 'overridden',
      start_time: '2030-01-04T09:45:00Z',
    });
    assert.equal(
      f.db.prepare('SELECT meeting_id FROM zoom_lessons').get().meeting_id,
      '98765432100',
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM zoom_recap_jobs').get().n,
      0,
    );
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('retained transcript events use their own payload fields and revive a late failed job once', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    scheduleFriday(f);
    await f.credentials();
    global.fetch = async () =>
      Response.json({ id: '12345678901', host_id: 'zoom-host' });
    await weeklyAutomation(f);
    const object = {
      meeting_id: 12345678901,
      meeting_uuid: 'retained-occurrence',
      meeting_start_time: '2030-01-04T09:45:00Z',
      attach_type: 'durable_transcript',
    };
    await f.webhook('meeting.aic_transcript_completed', object);
    assert.equal(
      f.db.prepare('SELECT meeting_uuid FROM zoom_lessons').get().meeting_uuid,
      'retained-occurrence',
    );
    f.db
      .prepare("UPDATE zoom_recap_jobs SET status='failed',attempts=12")
      .run();
    await f.webhook('meeting.aic_transcript_completed', object);
    assert.equal(
      f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,
      'pending',
    );
    f.db.prepare("UPDATE zoom_recap_jobs SET status='done'").run();
    await f.webhook('meeting.aic_transcript_completed', object);
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM zoom_recap_jobs').get().n,
      1,
    );
    assert.equal(
      f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,
      'done',
    );
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
const generatedQuiz = {
  quiz: {
    title: 'Reading recap',
    reflectionPrompt: '',
    questions: [
      {
        prompt: 'What makes an inference convincing?',
        options: ['Evidence from the text', 'A guess with no support'],
        correctIndex: 0,
        explanation: 'Textual evidence supports an inference.',
      },
    ],
  },
  reviewNotes: 'Check against the class text.',
  sources: ['Transcript: discussion of supporting an inference with evidence.'],
};
async function quizPipeline(f) {
  f.course.lessons.push({
    ...f.course.lessons[0],
    id: 'lesson-two',
    date: '2030-01-14',
  });
  f.db
    .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
    .run(JSON.stringify(f.course), f.classId);
  await f.create();
  f.db
    .prepare("UPDATE zoom_lessons SET auto_quiz=1,quiz_status='waiting'")
    .run();
  await f.webhook('recording.transcript_completed');
  Object.assign(f.env, {
    OPENAI_PLANNING_ENABLED: 'true',
    OPENAI_API_KEY: 'fake-key',
  });
  await f.env.WORKSHEETS.put(
    `lesson-sessions/${f.classId}/lesson-one.json`,
    JSON.stringify({ phase: 'ended' }),
  );
}
function pipelineFetch(onAI = () => {}) {
  return async (url, options) => {
    const value = String(url);
    if (!value.includes('api.openai.com'))
      assert.equal(options.redirect, 'manual');
    if (value.endsWith('/recordings'))
      return Response.json({
        uuid: 'exact-instance',
        recording_files: [
          {
            recording_type: 'audio_transcript',
            status: 'completed',
            download_url: 'https://zoom.us/rec/download/transcript',
          },
        ],
      });
    if (value.includes('/rec/download/'))
      return new Response(
        'WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nTeacher: We supported our inferences with evidence from the text.',
      );
    if (value.includes('api.openai.com')) {
      await onAI(options);
      return Response.json({
        status: 'completed',
        model: 'test',
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({
                  summary:
                    'We practised supporting inferences with textual evidence.',
                  homework: null,
                  students: [],
                  nextQuiz: generatedQuiz,
                }),
              },
            ],
          },
        ],
      });
    }
    throw Error('Unexpected URL ' + url);
  };
}
test('automatic quiz is saved privately for the next scheduled lesson and replay cannot replace it', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    await quizPipeline(f);
    let count = 0;
    global.fetch = pipelineFetch(() => count++);
    await f.events.processZoomRecaps(f.env);
    const draft = f.db.prepare('SELECT * FROM quiz_drafts').get();
    assert.equal(draft.lesson_id, 'lesson-two');
    assert.equal(JSON.parse(draft.content).quiz.title, 'Reading recap');
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM lesson_quizzes').get().n,
      0,
    );
    assert.equal((await f.meeting()).meeting.quizStatus, 'draft_ready');
    assert.equal((await f.meeting('student')).meeting.quizStatus, undefined);
    assert.equal((await f.meeting('parent')).meeting.autoQuiz, undefined);
    await f.webhook('recording.transcript_completed');
    await f.events.processZoomRecaps(f.env);
    assert.equal(count, 1);
    assert.equal(
      f.db.prepare('SELECT revision FROM quiz_drafts').get().revision,
      1,
    );
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('teacher work, started lessons and opt-outs made during AI processing are preserved', async () => {
  for (const mode of [
    'assigned',
    'draft',
    'started',
    'opt-out',
    'account-change',
    'course-change',
  ]) {
    const f = await fixture(),
      original = global.fetch;
    try {
      await quizPipeline(f);
      global.fetch = pipelineFetch(async () => {
        if (mode === 'assigned')
          f.db
            .prepare(
              'INSERT INTO lesson_quizzes(class_id,lesson_id,title,questions,updated_by,updated_at) VALUES(?,?,?,?,?,0)',
            )
            .run(f.classId, 'lesson-two', 'Teacher quiz', '[]', 'teacher');
        if (mode === 'draft')
          f.db
            .prepare('INSERT INTO quiz_drafts VALUES(?,?,1,1,0,?,?,?,?,0)')
            .run(
              f.classId,
              'lesson-two',
              JSON.stringify(generatedQuiz),
              'Reviewed',
              'Teacher draft',
              'teacher',
            );
        if (mode === 'started')
          await f.env.WORKSHEETS.put(
            `lesson-sessions/${f.classId}/lesson-two.json`,
            JSON.stringify({ phase: 'running' }),
          );
        if (mode === 'opt-out')
          f.db
            .prepare(
              'UPDATE zoom_lessons SET auto_recap=0,auto_quiz=0,revision=revision+1',
            )
            .run();
        if (mode === 'account-change')
          f.db
            .prepare("UPDATE zoom_connections SET zoom_user_id='new-host'")
            .run();
        if (mode === 'course-change')
          f.db.prepare('UPDATE course_overviews SET revision=revision+1').run();
      });
      await f.events.processZoomRecaps(f.env);
      assert.equal(
        f.db.prepare('SELECT count(*) n FROM quiz_drafts').get().n,
        mode === 'draft' ? 1 : 0,
        mode,
      );
      if (mode === 'assigned')
        assert.equal(
          f.db.prepare('SELECT title FROM lesson_quizzes').get().title,
          'Teacher quiz',
        );
      if (mode === 'draft')
        assert.equal(
          f.db.prepare('SELECT source FROM quiz_drafts').get().source,
          'Teacher draft',
        );
      if (['opt-out', 'account-change', 'course-change'].includes(mode))
        assert.equal(
          f.db.prepare('SELECT recap_summary FROM zoom_lessons').get()
            .recap_summary,
          '',
        );
    } finally {
      global.fetch = original;
      f.db.close();
    }
  }
});
test('retained transcript API is an exact-occurrence fallback with strict download and identity checks', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    await f.credentials();
    const { fetchZoomTranscript } =
        await import('../cloudflare/zoom-transcripts.mjs'),
      meeting = {
        connection_user_id: 'teacher',
        meeting_uuid: 'a/b==',
        zoom_user_id: 'zoom-host',
        account_id: 'zoom-account',
      };
    for (const failure of [
      '',
      'uuid',
      'host',
      'account',
      'download',
      'redirect',
    ]) {
      const calls = [];
      global.fetch = async (url, options) => {
        assert.equal(options.redirect, 'manual');
        calls.push(String(url));
        if (String(url).endsWith('/recordings'))
          return new Response('', { status: 404 });
        if (String(url).endsWith('/transcript'))
          return Response.json({
            meeting_id: failure === 'uuid' ? 'wrong' : meeting.meeting_uuid,
            host_id: failure === 'host' ? 'wrong' : 'zoom-host',
            account_id: failure === 'account' ? 'wrong' : 'zoom-account',
            can_download: true,
            download_url:
              failure === 'download'
                ? 'https://untrusted.test/file'
                : 'https://zoom.us/rec/download/file',
          });
        return failure === 'redirect'
          ? new Response(null, {
              status: 302,
              headers: { Location: 'https://untrusted.test/file' },
            })
          : new Response(
              'WEBVTT\nTeacher: We discussed the character and evidence.',
            );
      };
      if (failure)
        await assert.rejects(() => fetchZoomTranscript(f.env, meeting));
      else
        assert.equal(
          (await fetchZoomTranscript(f.env, meeting)).source,
          'meeting',
        );
      assert.equal(
        calls[1],
        'https://api.zoom.us/v2/meetings/a%252Fb%253D%253D/transcript',
      );
      assert.ok(calls.every((url) => !url.includes('untrusted.test')));
    }
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('teacher transcript viewing uses the exact ended occurrence without persisting text or granting family access', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    await f.create();
    await f.meeting('teacher', { action: 'read-transcript', revision: 2 }, 409);
    await f.webhook('meeting.ended');
    const revision = (await f.meeting()).meeting.revision;
    assert.equal((await f.meeting()).meeting.canReadTranscript, true);
    assert.equal(
      (await f.meeting('student')).meeting.canReadTranscript,
      undefined,
    );
    for (const who of ['student', 'parent'])
      await f.meeting(who, { action: 'read-transcript', revision }, 403);
    await f.meeting(
      'otherTeacher',
      { action: 'read-transcript', revision },
      404,
    );
    await f.meeting('teacher', { action: 'read-transcript', revision }, 403, {
      Origin: 'https://other.invalid',
    });
    await f.meeting(
      'teacher',
      { action: 'read-transcript', revision, expectedUserId: 'otherTeacher' },
      401,
    );
    const calls = [],
      text =
        'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nTeacher: Test transcript private to this lesson.';
    global.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).endsWith('/recordings'))
        return Response.json({
          uuid: 'exact-instance',
          host_id: 'zoom-host',
          share_url: 'https://zoom.us/rec/share/test',
          recording_files: [
            {
              recording_type: 'audio_transcript',
              status: 'completed',
              download_url: 'https://zoom.us/transcript-download',
            },
          ],
        });
      return new Response(text);
    };
    const { handleZoomMeetings } =
      await import('../cloudflare/zoom-meetings.mjs');
    const response = await handleZoomMeetings(
      f.req(f.path, {
        action: 'read-transcript',
        revision,
        expectedUserId: 'teacher',
      }),
      f.env,
      f.users.teacher,
      helpers,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const result = await response.json();
    assert.equal(result.text, text);
    assert.equal(result.recordingURL, 'https://zoom.us/rec/share/test');
    assert.deepEqual(calls, [
      'https://api.zoom.us/v2/meetings/exact-instance/recordings',
      'https://zoom.us/transcript-download',
    ]);
    assert.ok(!JSON.stringify(result).includes('access-secret'));
    assert.equal(f.objects.size, 0);
    assert.equal(
      f.db.prepare('SELECT recap_summary FROM zoom_lessons').get()
        .recap_summary,
      '',
    );
    global.fetch = async () =>
      Response.json({ uuid: 'another-instance', host_id: 'zoom-host' });
    await f.meeting('teacher', { action: 'read-transcript', revision }, 409);
    global.fetch = async () =>
      Response.json({ uuid: 'exact-instance', host_id: 'wrong-host' });
    await f.meeting('teacher', { action: 'read-transcript', revision }, 409);
    f.db.prepare('DELETE FROM zoom_connections').run();
    await f.meeting('teacher', { action: 'read-transcript', revision }, 409);
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
test('Zoom recording completion publishes the share link, and explicit transcript saving stays private and idempotent', async () => {
  const f = await fixture(),
    original = global.fetch;
  try {
    await f.create(false);
    await f.webhook('meeting.ended');
    const recording = 'https://zoom.us/rec/share/class-test';
    await f.webhook('recording.completed', {
      uuid: 'unrelated',
      share_url: recording,
    });
    assert.equal((await f.meeting()).meeting.recordingURL, '');
    assert.equal(
      (await f.webhook('recording.completed', { share_url: recording })).status,
      204,
    );
    assert.equal((await f.meeting()).meeting.recordingURL, recording);
    assert.equal(
      f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,
      0,
    );
    const revision = (await f.meeting()).meeting.revision,
      text = 'Teacher: This synthetic transcript is for a single lesson.';
    await f.meeting('student', { action: 'save-transcript', revision }, 403);
    await f.meeting(
      'otherTeacher',
      { action: 'save-transcript', revision },
      404,
    );
    let reads = 0;
    global.fetch = async (url) => {
      reads++;
      if (String(url).endsWith('/recordings'))
        return Response.json({
          uuid: 'exact-instance',
          host_id: 'zoom-host',
          recording_files: [
            {
              recording_type: 'audio_transcript',
              status: 'completed',
              download_url: 'https://zoom.us/test-file',
            },
          ],
        });
      assert.equal(String(url), 'https://zoom.us/test-file');
      return new Response(text);
    };
    const saved = await f.meeting('teacher', {
      action: 'save-transcript',
      revision,
    });
    assert.deepEqual(
      await f.meeting('teacher', { action: 'save-transcript', revision }),
      saved,
    );
    assert.equal(reads, 2);
    assert.equal(f.objects.size, 1);
    const { handleClassFiles } = await import('../cloudflare/class-files.mjs');
    const list = '/api/class-files/classes/' + f.classId,
      request = (path, who, body) =>
        handleClassFiles(f.req(path, body), f.env, f.users[who], helpers);
    const files = (await (await request(list, 'teacher')).json()).files;
    assert.equal(files.length, 1);
    assert.equal(files[0].transcript, true);
    assert.equal(files[0].aiSupported, false);
    assert.equal(
      await (await request(saved.transcript.downloadURL, 'teacher')).text(),
      text,
    );
    for (const role of ['student', 'parent']) {
      assert.deepEqual((await (await request(list, role)).json()).files, []);
      assert.equal(
        (await request(saved.transcript.downloadURL, role)).status,
        404,
      );
    }
    assert.equal(
      (
        await request(list, 'teacher', {
          action: 'sharing',
          id: files[0].id,
          revision: 1,
          aiEnabled: true,
          studentDownload: true,
        })
      ).status,
      403,
    );
  } finally {
    global.fetch = original;
    f.db.close();
  }
});
