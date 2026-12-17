import { LIVE_TEACHING } from '../dist/product.mjs';
import {
  handleGoogleFormsImports,
  purgeGoogleFormsImports,
} from './google-forms-imports.mjs';
import { handleOrganisationBranding } from './organisation-branding.mjs';
import {
  hasAccountAccess,
  isManagedStudent,
  internalStudentEmail,
} from './account-access.mjs';
import { adminOrganisations, handleOrganisations } from './organisations.mjs';
import { passwordProblem } from './password-policy.mjs';
import { handleFamilyAccounts } from './family-accounts.mjs';
import {
  handleStudentSignIn,
  handleSocialSignIn,
  googleSignInReady,
} from './account-signin.mjs';
import { handleLessonSessions } from './lesson-sessions.mjs';
import { handleZoomConnection } from './zoom-connection.mjs';
import { handleZoomMeetings } from './zoom-meetings.mjs';
import { handleWeeklyZoom } from './zoom-weekly.mjs';
import { handleZoomWebhook, processZoomRecaps } from './zoom-events.mjs';
import { handleGradebook } from './gradebook.mjs';
import { handleReporting } from './reporting.mjs';
import { handleClassBoards } from './class-boards.mjs';
import { handleDashboardRecords } from './dashboard-records.mjs';
import { handleClassFiles } from './class-files.mjs';
import { handleProfile } from './profiles.mjs';
import { handleAccountPreferences } from './account-preferences.mjs';
import { handleNotifications } from './notifications.mjs';
import { handleAssignments } from './assignments.mjs';
import { handleNotebooks } from './notebooks.mjs';
import { handleWorksheets } from './worksheets.mjs';
import { handleCourseResources } from './course-resources.mjs';
import { handleCoursePreparation } from './course-preparation.mjs';
import { handleQuizAssistant } from './quiz-assistant.mjs';
import { handleQuizJoin } from './quiz-joining.mjs';
import { handleLessonQuiz } from './lesson-quizzes.mjs';
import { handleLessonFeedback } from './lesson-feedback.mjs';
import { createAuth, digest, normalizeEmail } from './auth.mjs';
import { isTeacher, handleClasses } from './classes.mjs';
import { handleEnrollment } from './enrollment.mjs';
import { handleTranscriptSummary } from './transcript-summary.mjs';

const actions = new Map([
  ['signup', '/sign-up/email'],
  ['signin', '/sign-in/email'],
  ['signout', '/sign-out'],
  ['resend', '/send-verification-email'],
  ['forgot', '/request-password-reset'],
  ['reset', '/reset-password'],
]);
const secureHeaders = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
};
const json = (value, status = 200) =>
  Response.json(value, { status, headers: secureHeaders });
const fail = (message, status, code = 'REQUEST_FAILED') =>
  json({ message, code }, status);
const unavailable = () =>
  fail(
    'Account access is temporarily unavailable. Please try again later.',
    503,
    'UNAVAILABLE',
  );

const privateRedirect = (destination) =>
  new Response(null, {
    status: 302,
    headers: { ...secureHeaders, Location: destination },
  });

async function ready(env) {
  if (
    env.ACCOUNTS_ENABLED !== 'true' ||
    !env.DB ||
    !env.EMAIL ||
    !env.APP_ORIGIN?.startsWith('https://') ||
    !env.ACCOUNT_EMAIL ||
    !env.BETTER_AUTH_SECRET ||
    env.BETTER_AUTH_SECRET.length < 32
  )
    return false;
  try {
    return (
      (
        await env.DB.prepare(
          'SELECT version FROM app_schema WHERE id = 1',
        ).first()
      )?.version === 1
    );
  } catch {
    return false;
  }
}

async function readJSON(request, maxBytes = 8192) {
  if (
    !request.headers
      .get('Content-Type')
      ?.toLowerCase()
      .startsWith('application/json')
  )
    throw new Error('JSON_REQUIRED');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('INVALID_BODY');
  const parts = [];
  let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error('BODY_TOO_LARGE');
    }
    parts.push(chunk.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('INVALID_BODY');
  return data;
}

async function limitEmailActions(env, email) {
  const now = Date.now(),
    period = Math.floor(now / 900000);
  await env.DB.prepare('DELETE FROM email_action_limits WHERE expires_at < ?')
    .bind(now)
    .run();
  const key = await digest(`${email}:${period}`);
  return Boolean(
    await env.DB.prepare(
      `INSERT INTO email_action_limits (key, count, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET count = count + 1 WHERE count < 5 RETURNING count`,
    )
      .bind(key, (period + 1) * 900000)
      .first(),
  );
}

async function authResult(response, action) {
  const data = await response.json().catch(() => ({}));
  if (
    response.ok ||
    (action === 'signup' &&
      ['USER_ALREADY_EXISTS', 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'].includes(
        data.code,
      ))
  ) {
    const result = json({ status: true });
    // Keep cookies server-managed. Never return session tokens to browser JavaScript.
    for (const cookie of response.headers.getSetCookie())
      result.headers.append('Set-Cookie', cookie);
    return result;
  }
  if (response.status === 429)
    return fail(
      'Too many attempts. Please wait a minute and try again.',
      429,
      'RATE_LIMITED',
    );
  if (data.code === 'EMAIL_NOT_VERIFIED')
    return fail(
      'Please activate your account using the link in your email.',
      403,
      'EMAIL_NOT_VERIFIED',
    );
  if (response.status >= 500) return unavailable();
  if (action === 'signin')
    return fail(
      'The email or password is incorrect.',
      401,
      'INVALID_CREDENTIALS',
    );
  if (action === 'reset')
    return fail(
      'This reset link is invalid, expired, or already used. Request a new link.',
      400,
      'INVALID_TOKEN',
    );
  return fail('Please check your details and try again.', 400, 'INVALID_INPUT');
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(processZoomRecaps(env));
    ctx.waitUntil(purgeGoogleFormsImports(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    // Classroom entry points belong to the Live product. This guard also
    // covers stale links, direct API requests and old cached browser clients.
    const classroomPage =
      /^\/(?:teaching-(?:canvas|desk)|small-whiteboard)(?:\.[^/]+)?\/?$/.test(
        url.pathname,
      );
    const classroomAPI =
      url.pathname === '/api/classroom' ||
      url.pathname.startsWith('/api/classroom/');
    if (!LIVE_TEACHING && (classroomPage || classroomAPI))
      return fail('Not found.', 404, 'NOT_FOUND');
    if (LIVE_TEACHING && classroomPage) {
      if (url.origin !== env.APP_ORIGIN)
        return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
      if (!(await ready(env))) return unavailable();
      try {
        const session = await createAuth(env).api.getSession({
          headers: request.headers,
        });
        if (!hasAccountAccess(session?.user))
          return privateRedirect('/account');
        const roles = url.pathname.startsWith('/teaching-canvas')
          ? ['teacher']
          : ['teacher', 'student'];
        if (!roles.includes(session.user.requestedRole))
          return fail('Access denied.', 403, 'FORBIDDEN');
        const asset = await env.ASSETS.fetch(request);
        return new Response(asset.body, {
          status: asset.status,
          headers: { ...Object.fromEntries(asset.headers), ...secureHeaders },
        });
      } catch {
        return unavailable();
      }
    }
    if (!url.pathname.startsWith('/api/')) {
      if (
        ['/google-forms-connect', '/google-forms-connect.html'].includes(
          url.pathname,
        )
      ) {
        if (url.origin !== env.APP_ORIGIN)
          return privateRedirect(env.APP_ORIGIN + '/google-forms-connect');
        const response = await env.ASSETS.fetch(
          new Request(new URL('/google-forms-connect', env.APP_ORIGIN)),
        );
        return new Response(response.body, {
          status: response.status,
          headers: {
            ...secureHeaders,
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
            'Content-Security-Policy':
              "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style; font-src 'self'; img-src 'self'; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
          },
        });
      }
      if (url.pathname === '/office-converter.html') {
        if (!(await ready(env))) return unavailable();
        const session = await createAuth(env).api.getSession({
          headers: request.headers,
        });
        if (
          !hasAccountAccess(session?.user) ||
          session.user.requestedRole !== 'teacher'
        )
          return privateRedirect('/account');
        const response = await env.ASSETS.fetch(request);
        return new Response(response.body, {
          status: response.status,
          headers: {
            ...secureHeaders,
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'Content-Security-Policy':
              "default-src 'self'; script-src 'self' 'unsafe-eval' https://cdn.zetaoffice.net; worker-src 'self' blob: data:; connect-src 'self' https://cdn.zetaoffice.net; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
          },
        });
      }

      if (['/profile', '/profile/', '/profile.html'].includes(url.pathname)) {
        if (url.origin !== env.APP_ORIGIN)
          return privateRedirect(`${env.APP_ORIGIN}/profile`);
        if (!(await ready(env))) return unavailable();
        try {
          const session = await createAuth(env).api.getSession({
            headers: request.headers,
          });
          if (!hasAccountAccess(session?.user))
            return privateRedirect('/account?manage=1');
          if (url.pathname !== '/profile') return privateRedirect('/profile');
          const response = await env.ASSETS.fetch(
            new Request(new URL('/profile', env.APP_ORIGIN)),
          );
          return new Response(response.body, {
            status: response.status,
            headers: {
              ...secureHeaders,
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Security-Policy':
                "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
            },
          });
        } catch {
          return unavailable();
        }
      }

      if (
        [
          '/notebooks',
          '/notebooks/',
          '/notebooks.html',
          '/assignment-page',
          '/assignment-page/',
          '/assignment-page.html',
          '/board-embed',
          '/board-embed/',
          '/board-embed.html',
        ].includes(url.pathname)
      ) {
        if (url.origin !== env.APP_ORIGIN)
          return privateRedirect(`${env.APP_ORIGIN}/notebooks${url.search}`);
        if (!(await ready(env))) return unavailable();
        const session = await createAuth(env).api.getSession({
          headers: request.headers,
        });
        if (!hasAccountAccess(session?.user))
          return privateRedirect('/account');
        if (
          !['teacher', 'student', 'parent'].includes(session.user.requestedRole)
        )
          return privateRedirect('/account?manage=1');
        const pagePath = url.pathname.startsWith('/board-embed')
          ? '/board-embed'
          : url.pathname.startsWith('/assignment-page')
            ? '/assignment-page'
            : '/notebooks';
        if (url.pathname !== pagePath)
          return privateRedirect(pagePath + url.search);
        const response = await env.ASSETS.fetch(
          new Request(new URL(pagePath, env.APP_ORIGIN)),
        );
        return new Response(response.body, {
          headers: {
            ...secureHeaders,
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy':
              "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'none'",
          },
        });
      }
      if (
        ['/worksheets', '/worksheets/', '/worksheets.html'].includes(
          url.pathname,
        )
      ) {
        if (url.origin !== env.APP_ORIGIN)
          return privateRedirect(`${env.APP_ORIGIN}/worksheets${url.search}`);
        if (!(await ready(env))) return unavailable();
        try {
          const session = await createAuth(env).api.getSession({
            headers: request.headers,
          });
          if (!hasAccountAccess(session?.user))
            return privateRedirect('/account');
          const destination = new URL('/notebooks', env.APP_ORIGIN),
            classId = url.searchParams.get('class'),
            learnerId =
              url.searchParams.get('learner') ||
              url.searchParams.get('learnerId');
          if (classId) destination.searchParams.set('classId', classId);
          if (classId && learnerId)
            destination.searchParams.set(
              'notebookId',
              classId + '.' + learnerId,
            );
          if (url.searchParams.get('worksheet')) {
            destination.searchParams.set(
              'pageId',
              url.searchParams.get('worksheet'),
            );
            destination.searchParams.set('sectionId', 'printouts');
          }
          return privateRedirect(destination.pathname + destination.search);
        } catch {
          return unavailable();
        }
      }
      if (
        [
          '/admin',
          '/admin/',
          '/admin.html',
          '/organisation',
          '/organisation/',
          '/organisation.html',
        ].includes(url.pathname)
      ) {
        if (url.origin !== env.APP_ORIGIN)
          return privateRedirect(env.APP_ORIGIN + url.pathname + url.search);
        if (!(await ready(env))) return unavailable();
        const session = await createAuth(env).api.getSession({
          headers: request.headers,
        });
        if (!hasAccountAccess(session?.user))
          return privateRedirect('/account');
        const destination = url.pathname.startsWith('/admin')
          ? '/admin'
          : '/organisation';
        if (
          destination === '/admin' &&
          !(await adminOrganisations(env, session.user)).length
        )
          return privateRedirect('/account?manage=1');
        if (url.pathname !== destination)
          return privateRedirect(destination + url.search);
        const response = await env.ASSETS.fetch(
          new Request(new URL(destination, env.APP_ORIGIN)),
        );
        return new Response(response.body, {
          status: response.status,
          headers: {
            ...secureHeaders,
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy':
              "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
          },
        });
      }
      const workspaceMatch = url.pathname.match(
        /^\/(teacher|student|parent)(?:\.html)?\/?$/,
      );
      if (workspaceMatch) {
        const role = workspaceMatch[1],
          destination = '/' + role;
        if (url.origin !== env.APP_ORIGIN)
          return privateRedirect(`${env.APP_ORIGIN}${destination}`);
        if (!(await ready(env))) return unavailable();
        try {
          const session = await createAuth(env).api.getSession({
            headers: request.headers,
          });
          if (!hasAccountAccess(session?.user))
            return privateRedirect('/account');
          if (session.user.requestedRole !== role)
            return privateRedirect('/account?manage=1');
          if (url.pathname !== destination)
            return privateRedirect(destination + url.search);
          const assetURL = new URL(destination, env.APP_ORIGIN);
          const response = await env.ASSETS.fetch(
            new Request(assetURL, { method: 'GET' }),
          );
          if (!response.ok) return unavailable();
          const html = await response.text();
          return new Response(html, {
            headers: {
              ...secureHeaders,
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Security-Policy':
                role === 'teacher' && env.GOOGLE_DRIVE_CLIENT_ID
                  ? "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style; font-src 'self'; img-src 'self' blob:; connect-src 'self' https://accounts.google.com/gsi/ https://www.googleapis.com https://forms.googleapis.com; frame-src https://accounts.google.com/gsi/; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
                  : "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
            },
          });
        } catch {
          console.error('Ink Wire workspace access check failed.');
          return unavailable();
        }
      }
      if (
        [
          '/account',
          '/account.html',
          '/join',
          '/join.html',
          '/play',
          '/play.html',
        ].includes(url.pathname)
      ) {
        if (env.APP_ORIGIN && url.origin !== env.APP_ORIGIN)
          return Response.redirect(
            `${env.APP_ORIGIN}${url.pathname}${url.search}`,
            302,
          );
        // Static Assets serves account.html at /account and redirects the extension.
        // Keep that canonical direction so email links cannot enter a redirect loop.
        if (url.pathname.endsWith('.html'))
          return Response.redirect(
            `${url.origin}${url.pathname.slice(0, -5)}${url.search}`,
            302,
          );
        const response = await env.ASSETS.fetch(request);
        const result = new Response(response.body, response);
        for (const [key, value] of Object.entries(secureHeaders))
          result.headers.set(key, value);
        result.headers.set(
          'Content-Security-Policy',
          "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        );
        return result;
      }
      return env.ASSETS.fetch(request);
    }
    if (url.pathname === '/api/status' && request.method === 'GET') {
      return json({
        accountsReady: url.origin === env.APP_ORIGIN && (await ready(env)),
        providers: googleSignInReady(env) ? ['google'] : [],
      });
    }
    if (url.origin !== env.APP_ORIGIN)
      return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
    if (url.pathname === '/api/zoom/webhook')
      return handleZoomWebhook(request, env);
    if (!(await ready(env))) return unavailable();
    try {
      const delivery = {};
      const auth = createAuth(env, delivery);
      if (url.pathname.startsWith('/api/google-forms-imports/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleGoogleFormsImports(request, env, session?.user, {
          readJSON,
        });
      }
      if (
        url.pathname === '/api/organisation-branding' ||
        url.pathname.startsWith('/api/organisation-branding/')
      ) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleOrganisationBranding(request, env, session?.user, {
          json,
          fail,
        });
      }
      if (
        url.pathname.startsWith('/api/admin/') ||
        url.pathname === '/api/organisations' ||
        url.pathname.startsWith('/api/organisations/')
      ) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleOrganisations(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname.startsWith('/api/zoom/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        const handler = url.pathname.endsWith('/weekly')
          ? handleWeeklyZoom
          : url.pathname.startsWith('/api/zoom/classes/')
            ? handleZoomMeetings
            : handleZoomConnection;
        return await handler(request, env, session?.user, { readJSON });
      }
      if (url.pathname.startsWith('/api/class-files/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleClassFiles(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname.startsWith('/api/profiles/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleProfile(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname.startsWith('/api/gradebook/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleGradebook(request, env, session?.user, { readJSON });
      }
      if (url.pathname.startsWith('/api/reporting/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleReporting(request, env, session?.user, { readJSON });
      }
      if (url.pathname.startsWith('/api/lesson-sessions/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleLessonSessions(request, env, session?.user);
      }
      if (url.pathname.startsWith('/api/class-boards/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleClassBoards(request, env, session?.user);
      }
      if (
        url.pathname === '/api/assignments' ||
        url.pathname.startsWith('/api/assignments/')
      ) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleAssignments(request, env, session?.user, {
          readJSON,
        });
      }
      if (
        url.pathname === '/api/notebooks' ||
        url.pathname.startsWith('/api/notebooks/')
      ) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleNotebooks(request, env, session?.user);
      }
      if (
        url.pathname === '/api/worksheets' ||
        url.pathname.startsWith('/api/worksheets/')
      ) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleWorksheets(request, env, session?.user);
      }
      if (url.pathname === '/api/drive-config' && request.method === 'GET') {
        const session = await auth.api.getSession({ headers: request.headers });
        if (
          !hasAccountAccess(session?.user) ||
          session.user.requestedRole !== 'teacher'
        )
          return fail('Teacher access required.', 403, 'FORBIDDEN');
        return json({ clientId: env.GOOGLE_DRIVE_CLIENT_ID || '' });
      }
      if (
        url.pathname.startsWith('/api/course-resources/') ||
        url.pathname.startsWith('/api/quiz-assistant/') ||
        url.pathname.startsWith('/api/course-preparation/')
      ) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await (
          url.pathname.startsWith('/api/course-resources/')
            ? handleCourseResources
            : url.pathname.startsWith('/api/course-preparation/')
              ? handleCoursePreparation
              : handleQuizAssistant
        )(request, env, session?.user, { json, fail, readJSON });
      }
      if (url.pathname === '/api/quiz-join') {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleQuizJoin(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname.startsWith('/api/lesson-quizzes/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleLessonQuiz(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname.startsWith('/api/lesson-feedback/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleLessonFeedback(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname === '/api/teacher/transcript-summary') {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleTranscriptSummary(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname === '/api/dashboard/records') {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleDashboardRecords(request, env, session?.user, {
          readJSON,
        });
      }
      if (url.pathname === '/api/notifications') {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleNotifications(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname === '/api/account/preferences') {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleAccountPreferences(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (url.pathname === '/api/auth/callback/google') {
        if (!googleSignInReady(env))
          return fail(
            'Google sign-in is not configured.',
            503,
            'PROVIDER_UNAVAILABLE',
          );
        if (request.method !== 'GET') return fail('Use GET.', 405);
        const response = await auth.handler(request);
        const result = new Response(response.body, response);
        for (const [key, value] of Object.entries(secureHeaders))
          result.headers.set(key, value);
        return result;
      }
      if (url.pathname.startsWith('/api/family/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleFamilyAccounts(request, env, session, auth, {
          json,
          fail,
          readJSON,
        });
      }
      if (
        url.pathname === '/api/accounts/connections' &&
        request.method === 'GET'
      ) {
        const session = await auth.api.getSession({ headers: request.headers });
        if (!hasAccountAccess(session?.user) || isManagedStudent(session.user))
          return fail('Please sign in.', 401, 'UNAUTHENTICATED');
        const rows = (
          await env.DB.prepare('SELECT providerId FROM account WHERE userId=?')
            .bind(session.user.id)
            .all()
        ).results;
        return json({
          google: rows.some((row) => row.providerId === 'google'),
          password: rows.some((row) => row.providerId === 'credential'),
        });
      }
      if (url.pathname === '/api/account' && request.method === 'GET') {
        const session = await auth.api.getSession({ headers: request.headers });
        if (!hasAccountAccess(session?.user))
          return fail('Please sign in.', 401, 'UNAUTHENTICATED');
        const administrator =
          (await adminOrganisations(env, session.user)).length > 0;
        const role = administrator ? 'admin' : session.user.requestedRole;
        const approved = ['teacher', 'student', 'parent', 'admin'].includes(
          role,
        );
        return json({
          email: isManagedStudent(session.user) ? null : session.user.email,
          verified: session.user.emailVerified === true,
          requestedRole: role,
          ...(isManagedStudent(session.user)
            ? {
                managedStudent: true,
                username: session.user.username,
                name: session.user.name,
              }
            : {}),
          classroomStatus: approved ? 'active' : 'pending',
          ...(approved ? { role, dashboardPath: '/' + role } : {}),
        });
      }
      if (url.pathname.startsWith('/api/enrollment/')) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleEnrollment(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      if (
        url.pathname === '/api/classes' ||
        url.pathname.startsWith('/api/classes/')
      ) {
        const session = await auth.api.getSession({ headers: request.headers });
        return await handleClasses(request, env, session?.user, {
          json,
          fail,
          readJSON,
        });
      }
      const action = url.pathname.replace('/api/accounts/', '');
      if (
        !url.pathname.startsWith('/api/accounts/') ||
        (!actions.has(action) &&
          !['activate', 'student-signin', 'social', 'onboard'].includes(action))
      )
        return fail('Not found.', 404);
      if (request.method !== 'POST') return fail('Use POST.', 405);
      if (
        request.headers.get('Origin') !== env.APP_ORIGIN ||
        request.headers.get('Sec-Fetch-Site') === 'cross-site'
      )
        return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
      let input;
      try {
        input = await readJSON(request);
      } catch {
        return fail('Invalid request.', 400, 'INVALID_INPUT');
      }
      const headers = new Headers(request.headers);
      headers.delete('Content-Length');
      headers.delete('Transfer-Encoding');
      if (action === 'student-signin')
        return await handleStudentSignIn(request, env, input, { json, fail });
      if (action === 'social')
        return await handleSocialSignIn(
          request,
          env,
          auth,
          await auth.api.getSession({ headers: request.headers }),
          input,
          { json, fail },
        );
      if (action === 'onboard') {
        const session = await auth.api.getSession({ headers: request.headers });
        if (!hasAccountAccess(session?.user) || isManagedStudent(session.user))
          return fail('Please sign in.', 401, 'UNAUTHENTICATED');
        if (!['parent', 'teacher', 'student'].includes(input.accountType))
          return fail('Choose your account type.', 400, 'INVALID_ACCOUNT_TYPE');
        if ((await adminOrganisations(env, session.user)).length)
          return fail(
            'Your administrator workspace is already set up.',
            409,
            'ROLE_ALREADY_SET',
          );
        // A role is chosen once. This is never a role-switch or promotion endpoint.
        const updated = await env.DB.prepare(
          "UPDATE user SET requestedRole=?,updatedAt=? WHERE id=? AND requestedRole='pending' RETURNING id",
        )
          .bind(input.accountType, new Date().toISOString(), session.user.id)
          .first();
        if (!updated)
          return fail(
            'This account already has a workspace. Sign in with the correct account.',
            409,
            'ROLE_ALREADY_SET',
          );
        return json({ status: true });
      }
      if (action === 'activate') {
        if (typeof input.token !== 'string' || input.token.length > 4096)
          return fail('Invalid activation link.', 400, 'INVALID_TOKEN');
        const link = await env.DB.prepare(
          'DELETE FROM activation_links WHERE token_hash = ? AND expires_at > ? RETURNING email',
        )
          .bind(await digest(input.token), Date.now())
          .first();
        if (!link)
          return fail(
            'This activation link is invalid, expired, or already used. Try signing in or request a new link.',
            400,
            'INVALID_TOKEN',
          );
        const verifyURL = new URL('/api/auth/verify-email', env.APP_ORIGIN);
        verifyURL.searchParams.set('token', input.token);
        headers.delete('Content-Type');
        const response = await auth.handler(
          new Request(verifyURL, { headers }),
        );
        if (!response.ok)
          return fail(
            'Please request a new activation link.',
            400,
            'INVALID_TOKEN',
          );
        await env.DB.prepare('DELETE FROM activation_links WHERE email = ?')
          .bind(link.email)
          .run();
        return json({ status: true });
      }
      delivery.join =
        typeof input.join === 'string' &&
        /^((?:class|quiz)\.[A-HJ-NP-Z2-9]{8}|(?:student|family)\.[A-HJ-NP-Z2-9]{12}|organisation\.[A-HJ-NP-Z2-9]{32})$/.test(
          input.join,
        )
          ? input.join
          : '';
      let body = {};
      if (['signup', 'signin', 'resend', 'forgot'].includes(action)) {
        const email = normalizeEmail(input.email);
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))
          return fail('Enter a valid email address.', 400, 'INVALID_EMAIL');
        // Managed usernames cannot be reached through adult email routes.
        if (internalStudentEmail(email))
          return action === 'signup'
            ? fail(
                'Use a parent or school email address.',
                400,
                'INVALID_EMAIL',
              )
            : action === 'signin'
              ? fail(
                  'The email or password is incorrect.',
                  401,
                  'INVALID_CREDENTIALS',
                )
              : json({ status: true });
        body.email = email;
        if (
          ['signup', 'resend', 'forgot'].includes(action) &&
          !(await limitEmailActions(env, email))
        ) {
          return fail(
            'Several emails have already been requested. Please wait 15 minutes before requesting another.',
            429,
            'EMAIL_RATE_LIMITED',
          );
        }
      }
      if (['signup', 'signin', 'reset'].includes(action)) {
        const password =
          action === 'reset' ? input.newPassword : input.password;
        const problem =
          action === 'signin'
            ? typeof password !== 'string' || !password || password.length > 128
              ? 'Enter your password.'
              : ''
            : passwordProblem(password);
        if (problem) return fail(problem, 400, 'INVALID_PASSWORD');
        body[action === 'reset' ? 'newPassword' : 'password'] = password;
      }
      if (action === 'signup') {
        if (!['parent', 'student', 'teacher'].includes(input.accountType))
          return fail(
            'Choose Parent, Student, or Teacher.',
            400,
            'INVALID_ACCOUNT_TYPE',
          );
        body.name = 'Ink Wire member';
        body.requestedRole = input.accountType;
      }
      if (action === 'signin') body.rememberMe = input.rememberMe === true;
      if (action === 'reset') {
        if (typeof input.token !== 'string' || input.token.length > 512)
          return fail('Invalid reset link.', 400, 'INVALID_TOKEN');
        body.token = input.token;
      }
      const response = await auth.handler(
        new Request(`${env.APP_ORIGIN}/api/auth${actions.get(action)}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        }),
      );
      if (delivery.failed) return unavailable();
      return authResult(response, action);
    } catch {
      console.error('Ink Wire account request failed.');
      return unavailable();
    }
  },
};
