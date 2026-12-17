const { test } = require('node:test');
const assert = require('node:assert/strict');
const origin = 'https://inkwire-education.com';
const helpers = {
  json: (data) => Response.json(data),
  fail: (message, status, code) => Response.json({ message, code }, { status }),
};

test('Google sign-in keeps a validated quiz destination for existing, new and failed sign-ins', async () => {
  const { handleSocialSignIn } =
    await import('../cloudflare/account-signin.mjs');
  for (const join of [
    'quiz.ABCDEFGH',
    'quiz.ABCDEFGH/other',
    'https://example.invalid',
  ]) {
    let forwarded;
    const auth = {
      handler: async (request) => {
        forwarded = await request.json();
        return Response.json(
          {
            url: 'https://accounts.google.com/o/oauth2/v2/auth?state=test-only-state',
          },
          { headers: { 'Set-Cookie': 'test-state=fixture; HttpOnly; Secure' } },
        );
      },
    };
    const result = await handleSocialSignIn(
      new Request(origin + '/api/accounts/social', { method: 'POST' }),
      {
        APP_ORIGIN: origin,
        GOOGLE_SIGNIN_CLIENT_ID: 'test-only-id',
        GOOGLE_SIGNIN_CLIENT_SECRET: 'test-only-secret',
      },
      auth,
      null,
      { provider: 'google', join },
      helpers,
    );
    assert.equal(result.status, 200);
    const suffix = join === 'quiz.ABCDEFGH' ? '#join=' + join : '';
    assert.equal(forwarded.callbackURL, origin + '/account' + suffix);
    assert.equal(forwarded.newUserCallbackURL, origin + '/account' + suffix);
    assert.equal(
      forwarded.errorCallbackURL,
      origin + '/account?oauth=error' + suffix,
    );
    assert.equal(forwarded.disableRedirect, true);
    assert.match(result.headers.get('Set-Cookie'), /test-state=fixture/);
  }
});
