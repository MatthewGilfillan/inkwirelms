const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, users, origin } = require('./helpers/quiz-fixture.cjs');
const form = {
  info: { title: 'Test reading check' },
  items: [
    {
      title: 'Who tells the story?',
      questionItem: {
        question: {
          choiceQuestion: {
            type: 'RADIO',
            options: [{ value: 'The narrator' }, { value: 'The editor' }],
          },
          grading: { correctAnswers: { answers: [{ value: 'The narrator' }] } },
        },
      },
    },
  ],
};
async function setup() {
  const f = await fixture(),
    { handleGoogleFormsImports, purgeGoogleFormsImports } =
      await import('../cloudflare/google-forms-imports.mjs');
  f.env.GOOGLE_DRIVE_CLIENT_ID = 'fixture-client';
  let calls = 0;
  const request = (action, body, user = users.t, extra = {}) =>
    handleGoogleFormsImports(
      new Request(origin + '/api/google-forms-imports/' + action, {
        method: body ? 'POST' : 'GET',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...extra,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      f.env,
      user,
      {
        readJSON: (r) => r.json(),
        fetcher: async (url, options) => {
          calls++;
          assert.equal(url, 'https://forms.googleapis.com/v1/forms/test-form');
          assert.equal(
            options.headers.Authorization,
            'Bearer temporary-google-token',
          );
          assert.equal(options.redirect, 'error');
          return Response.json(form);
        },
      },
    );
  return {
    ...f,
    request,
    calls: () => calls,
    purge: () => purgeGoogleFormsImports(f.env),
  };
}
test('native Forms import returns once to its teacher, never publishes, and stores no Google token', async () => {
  const f = await setup();
  try {
    const start = await f.request('start', { formId: 'test-form' });
    assert.equal(start.status, 200);
    const flow = await start.json(),
      ticket = new URL(flow.url).hash.slice('#ticket='.length);
    const stored = f.db.prepare('SELECT * FROM google_forms_imports').get();
    assert.notEqual(stored.ticket_hash, ticket);
    assert.ok(!JSON.stringify(stored).includes('temporary-google-token'));
    assert.equal((await f.request(flow.id, undefined, users.u)).status, 410);
    const describe = await f.request('describe', { ticket }, null);
    assert.equal(describe.status, 200);
    assert.equal(
      (await describe.json()).scope,
      'https://www.googleapis.com/auth/forms.body.readonly',
    );
    assert.equal(
      (
        await f.request(
          'complete',
          { ticket, accessToken: 'temporary-google-token' },
          null,
          { Origin: 'https://other.invalid' },
        )
      ).status,
      403,
    );
    assert.equal(f.calls(), 0);
    assert.equal(
      (
        await f.request(
          'complete',
          { ticket, accessToken: 'temporary-google-token' },
          null,
        )
      ).status,
      200,
    );
    assert.equal(f.calls(), 1);
    assert.equal(
      (
        await f.request(
          'complete',
          { ticket, accessToken: 'temporary-google-token' },
          null,
        )
      ).status,
      410,
    );
    assert.equal(f.calls(), 1);
    assert.equal(
      (await f.request('consume', { id: flow.id }, users.u)).status,
      409,
    );
    assert.equal((await (await f.request(flow.id)).json()).phase, 'ready');
    const result = await (await f.request('consume', { id: flow.id })).json();
    assert.equal(result.converted.title, form.info.title);
    assert.equal(result.converted.rows[0].question.correctIndex, 0);
    assert.equal((await f.request('consume', { id: flow.id })).status, 409);
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM google_forms_imports').get().n,
      0,
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM lesson_quizzes').get().n,
      0,
    );
    assert.equal(f.db.prepare('SELECT count(*) n FROM quiz_drafts').get().n, 0);
  } finally {
    f.db.close();
  }
});
test('Forms handoff rejects students, unknown tickets, expiry and cancellation', async () => {
  const f = await setup();
  try {
    assert.equal(
      (await f.request('start', { formId: 'test-form' }, users.sa)).status,
      403,
    );
    assert.equal(
      (await f.request('start', { formId: 'https://other.invalid' })).status,
      400,
    );
    assert.equal(
      (await f.request('describe', { ticket: 'a'.repeat(64) }, null)).status,
      410,
    );
    const first = await (
      await f.request('start', { formId: 'test-form' })
    ).json();
    await f.request('cancel', { id: first.id });
    assert.equal((await f.request(first.id)).status, 410);
    const next = await (
      await f.request('start', { formId: 'test-form' })
    ).json();
    f.db
      .prepare('UPDATE google_forms_imports SET expires_at=0 WHERE id=?')
      .run(next.id);
    assert.equal(
      (
        await f.request(
          'complete',
          {
            ticket: new URL(next.url).hash.slice(8),
            accessToken: 'temporary-google-token',
          },
          null,
        )
      ).status,
      410,
    );
    assert.equal(f.calls(), 0);
    await f.purge();
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM google_forms_imports').get().n,
      0,
    );
  } finally {
    f.db.close();
  }
});
