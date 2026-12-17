import { createAuth, digest } from './auth.mjs';
import {
  normalizeUsername,
  validUsername,
  isManagedStudent,
  recentAccountSession,
} from './account-access.mjs';

export const googleSignInReady = (env) =>
  Boolean(env.GOOGLE_SIGNIN_CLIENT_ID && env.GOOGLE_SIGNIN_CLIENT_SECRET);
async function throttleIdentity(env, identity) {
  const period = Math.floor(Date.now() / 900000),
    key = await digest(`signin:${identity}:${period}`);
  return Boolean(
    await env.DB.prepare(
      `INSERT INTO email_action_limits(key,count,expires_at) VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET count=count+1 WHERE count<10 RETURNING count`,
    )
      .bind(key, (period + 1) * 900000)
      .first(),
  );
}
export async function handleStudentSignIn(request, env, input, { json, fail }) {
  const username = normalizeUsername(input.username);
  if (
    !validUsername(username) ||
    typeof input.password !== 'string' ||
    !input.password ||
    input.password.length > 128
  )
    return fail(
      'The username or password is incorrect.',
      401,
      'INVALID_CREDENTIALS',
    );
  if (!(await throttleIdentity(env, username)))
    return fail(
      'Too many attempts. Please wait 15 minutes, or ask your parent for help.',
      429,
      'RATE_LIMITED',
    );
  const managed = await env.DB.prepare(
    "SELECT id FROM user WHERE username=? COLLATE NOCASE AND managedStudent=1 AND requestedRole='student'",
  )
    .bind(username)
    .first();
  const auth = createAuth(env, { managedStudentSignIn: true }),
    headers = new Headers(request.headers);
  headers.delete('Content-Length');
  headers.delete('Transfer-Encoding');
  // An unknown/non-managed account follows Better Auth's dummy hash path.
  const response = await auth.handler(
    new Request(env.APP_ORIGIN + '/api/auth/sign-in/username', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        username: managed
          ? username
          : 'missing-' + crypto.randomUUID().replaceAll('-', '').slice(0, 20),
        password: input.password,
        rememberMe: input.rememberMe === true,
      }),
    }),
  );
  if (response.status === 429)
    return fail(
      'Too many attempts. Please wait a minute and try again.',
      429,
      'RATE_LIMITED',
    );
  if (!response.ok)
    return fail(
      'The username or password is incorrect.',
      401,
      'INVALID_CREDENTIALS',
    );
  const result = json({ status: true });
  for (const cookie of response.headers.getSetCookie())
    result.headers.append('Set-Cookie', cookie);
  return result;
}

export async function handleSocialSignIn(
  request,
  env,
  auth,
  session,
  input,
  { json, fail },
) {
  if (!googleSignInReady(env))
    return fail(
      'Google sign-in is not available yet. You can use email and password.',
      503,
      'PROVIDER_UNAVAILABLE',
    );
  if (input.provider !== 'google')
    return fail('Choose an available sign-in method.', 400, 'INVALID_PROVIDER');
  const linking = input.link === true;
  if (
    linking &&
    (!session?.user?.emailVerified || isManagedStudent(session.user))
  )
    return fail(
      'Sign in to your adult account before connecting Google.',
      401,
      'UNAUTHENTICATED',
    );
  if (linking && !recentAccountSession(session))
    return fail(
      'Sign in again before connecting Google.',
      401,
      'REAUTH_REQUIRED',
    );
  const headers = new Headers(request.headers);
  headers.delete('Content-Length');
  headers.delete('Transfer-Encoding');
  const join =
    typeof input.join === 'string' &&
    /^((?:class|quiz)\.[A-HJ-NP-Z2-9]{8}|(?:student|family)\.[A-HJ-NP-Z2-9]{12}|organisation\.[A-HJ-NP-Z2-9]{32})$/.test(
      input.join,
    )
      ? '#join=' + input.join
      : '';
  const callbackURL =
    env.APP_ORIGIN + '/account' + (linking ? '?manage=1' : '') + join;
  const response = await auth.handler(
    new Request(
      env.APP_ORIGIN +
        '/api/auth/' +
        (linking ? 'link-social' : 'sign-in/social'),
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          provider: 'google',
          callbackURL,
          newUserCallbackURL: callbackURL,
          errorCallbackURL:
            env.APP_ORIGIN +
            '/account?oauth=error' +
            (linking ? '&manage=1' : '') +
            join,
          disableRedirect: true,
        }),
      },
    ),
  );
  if (response.status === 429)
    return fail(
      'Too many attempts. Please wait a minute and try again.',
      429,
      'RATE_LIMITED',
    );
  const data = await response.json().catch(() => ({}));
  let target;
  try {
    target = new URL(data.url);
  } catch {
    /* intentionally ignored */
  }
  if (!response.ok || target?.origin !== 'https://accounts.google.com')
    return fail(
      'Google sign-in could not start. Please try again.',
      503,
      'PROVIDER_UNAVAILABLE',
    );
  const result = json({ url: target.href });
  for (const cookie of response.headers.getSetCookie())
    result.headers.append('Set-Cookie', cookie);
  return result;
}
