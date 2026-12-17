import {
  isManagedStudent,
  recentAccountSession,
  normalizeUsername,
  validUsername,
} from './account-access.mjs';
import { passwordProblem } from './password-policy.mjs';
import { limitClassAction } from './classes.mjs';

const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ownedChild = (env, parentId, learnerId) =>
  env.DB.prepare(
    `SELECT l.id, l.display_name AS name, l.user_id AS userId, u.username, u.managedStudent
  FROM learners l JOIN learner_parents p ON p.learner_id=l.id LEFT JOIN user u ON u.id=l.user_id
  WHERE l.id=? AND p.parent_id=?`,
  )
    .bind(learnerId, parentId)
    .first();
const randomUsername = () =>
  'learner-' +
  Array.from(
    crypto.getRandomValues(new Uint8Array(10)),
    (n) => 'abcdefghjkmnpqrstuvwxyz23456789abc'[n & 31],
  ).join('');
const result = (row) => ({
  id: row.id,
  name: row.name,
  username: row.username || null,
  login: row.userId
    ? row.managedStudent
      ? 'username'
      : 'email-or-school'
    : 'not-created',
});

export async function handleFamilyAccounts(
  request,
  env,
  session,
  auth,
  { json, fail, readJSON },
) {
  const user = session?.user;
  if (!user?.emailVerified)
    return fail(
      'Please sign in to your parent account.',
      401,
      'UNAUTHENTICATED',
    );
  if (user.requestedRole !== 'parent' || isManagedStudent(user))
    return fail('This area is for parents and guardians.', 403, 'FORBIDDEN');
  const path = new URL(request.url).pathname.replace('/api/family', '');
  if (request.method === 'GET' && path === '/children') {
    const rows = (
      await env.DB.prepare(
        `SELECT l.id,l.display_name AS name,l.user_id AS userId,u.username,u.managedStudent
      FROM learners l JOIN learner_parents p ON p.learner_id=l.id LEFT JOIN user u ON u.id=l.user_id WHERE p.parent_id=? ORDER BY l.display_name,l.id`,
      )
        .bind(user.id)
        .all()
    ).results;
    return json({
      children: rows.map(result),
      recentSignIn: recentAccountSession(session),
    });
  }
  // Teacher roster entries use 32-character IDs; family-created learners use UUIDs.
  const match = path.match(/^\/children\/([a-zA-Z0-9_-]{1,128})\/login$/);
  if (path !== '/children' && !match)
    return fail('Not found.', 404, 'NOT_FOUND');
  if (request.method !== 'POST') return fail('Use POST.', 405);
  if (
    request.headers.get('Origin') !== env.APP_ORIGIN ||
    request.headers.get('Sec-Fetch-Site') === 'cross-site'
  )
    return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
  if (!recentAccountSession(session))
    return fail(
      'Sign in again to manage student passwords. Your child’s work will stay in place.',
      401,
      'REAUTH_REQUIRED',
    );
  let input;
  try {
    input = await readJSON(request);
  } catch {
    return fail('Invalid request.', 400, 'INVALID_INPUT');
  }
  if (!uuid.test(input.requestId || ''))
    return fail(
      'Please reload this form and try again.',
      400,
      'INVALID_REQUEST_ID',
    );
  if (!(await limitClassAction(env, user.id, 'family-credentials', 10)))
    return fail(
      'Please wait 15 minutes before trying again.',
      429,
      'RATE_LIMITED',
    );
  const actionId = user.id + ':' + input.requestId;
  const previous = await env.DB.prepare(
    'SELECT learner_id FROM family_account_actions WHERE id=? AND parent_id=?',
  )
    .bind(actionId, user.id)
    .first();
  if (previous) {
    const child = await ownedChild(env, user.id, previous.learner_id);
    return child
      ? json({ child: result(child), alreadySaved: true })
      : fail('Not found.', 404, 'NOT_FOUND');
  }
  const problem = passwordProblem(input.password);
  if (problem) return fail(problem, 400, 'INVALID_PASSWORD');
  let child = match ? await ownedChild(env, user.id, match[1]) : null;
  if (match && !child)
    return fail('Child not found in your family.', 404, 'NOT_FOUND');
  if (child?.userId && !child.managedStudent)
    return fail(
      'This child already has an email or school sign-in. Keep that account to preserve their work; use its password recovery.',
      409,
      'EXISTING_SIGNIN',
    );
  if (child?.userId && input.action !== 'reset')
    return fail(
      'This child already has a username. Choose Reset password to change their password.',
      409,
      'LOGIN_EXISTS',
    );
  if (!child?.userId && input.action === 'reset')
    return fail('Create the student login first.', 409, 'NO_LOGIN');
  if (!child) {
    if (input.guardianConfirmed !== true)
      return fail(
        'Confirm that you are this child’s parent or authorized guardian.',
        400,
        'GUARDIAN_REQUIRED',
      );
    if (
      typeof input.name !== 'string' ||
      !input.name.trim() ||
      input.name.trim().length > 80
    )
      return fail(
        'Enter a first name or display name, up to 80 characters.',
        400,
        'INVALID_NAME',
      );
    const count = await env.DB.prepare(
      'SELECT count(*) AS n FROM learner_parents WHERE parent_id=?',
    )
      .bind(user.id)
      .first();
    if (count.n >= 20)
      return fail(
        'Your family already has 20 children connected. Contact support for help.',
        409,
        'FAMILY_LIMIT',
      );
    child = { id: crypto.randomUUID(), name: input.name.trim(), userId: null };
  }
  const now = Date.now(),
    date = new Date(now).toISOString(),
    context = await auth.$context;
  const passwordHash = await context.password.hash(input.password);
  const statements = [];
  if (child.userId) {
    // Reset and session revocation commit together. No readable password is stored.
    statements.push(
      env.DB.prepare(
        `UPDATE account SET password=?,updatedAt=? WHERE providerId='credential' AND userId=? AND accountId=?`,
      ).bind(passwordHash, date, child.userId, child.userId),
    );
    statements.push(
      env.DB.prepare('DELETE FROM session WHERE userId=?').bind(child.userId),
    );
    statements.push(
      env.DB.prepare(
        'INSERT INTO family_account_actions(id,parent_id,learner_id,action,created_at) VALUES(?,?,?,?,?)',
      ).bind(actionId, user.id, child.id, 'reset', now),
    );
  } else {
    const username = normalizeUsername(input.username) || randomUsername(),
      userId = crypto.randomUUID();
    if (!validUsername(username))
      return fail(
        'Use 4–30 letters, numbers, hyphens or underscores, starting with a letter.',
        400,
        'INVALID_USERNAME',
      );
    // Opaque .invalid address is only an internal Better Auth identifier. It is
    // never shown, delivered to, or treated as an email-verified identity.
    const values = [
      userId,
      child.name,
      `${userId}@students.inkwire.invalid`,
      date,
      date,
      username,
      username,
    ];
    const eligibility = match
      ? ' WHERE EXISTS(SELECT 1 FROM learners l JOIN learner_parents p ON p.learner_id=l.id WHERE l.id=? AND p.parent_id=? AND l.user_id IS NULL)'
      : '';
    statements.push(
      env.DB.prepare(
        `INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt,requestedRole,managedStudent,username,displayUsername)
      SELECT ?,?,?,0,?,?,'student',1,?,?${eligibility}`,
      ).bind(...values, ...(match ? [child.id, user.id] : [])),
    );
    statements.push(
      env.DB.prepare(
        `INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt)
      SELECT ?,id,'credential',id,?,?,? FROM user WHERE id=?`,
      ).bind(crypto.randomUUID(), passwordHash, date, date, userId),
    );
    if (match)
      statements.push(
        env.DB.prepare(
          'UPDATE learners SET user_id=? WHERE id=? AND user_id IS NULL AND EXISTS(SELECT 1 FROM user WHERE id=?)',
        ).bind(userId, child.id, userId),
      );
    else {
      statements.push(
        env.DB.prepare(
          'INSERT INTO learners(id,display_name,user_id,created_at) VALUES(?,?,?,?)',
        ).bind(child.id, child.name, userId, now),
      );
      statements.push(
        env.DB.prepare(
          'INSERT INTO learner_parents(learner_id,parent_id,parent_name,connected_at) VALUES(?,?,?,?)',
        ).bind(
          child.id,
          user.id,
          user.name === 'Ink Wire member'
            ? 'Parent / guardian'
            : user.name.slice(0, 80),
          now,
        ),
      );
    }
    statements.push(
      env.DB.prepare(
        `INSERT INTO family_account_actions(id,parent_id,learner_id,action,created_at)
      SELECT ?,?,id,'create',? FROM learners WHERE id=? AND user_id=?`,
      ).bind(actionId, user.id, now, child.id, userId),
    );
  }
  try {
    await env.DB.batch(statements);
  } catch (error) {
    // The whole D1 batch rolls back, including the learner and credential.
    const saved = await env.DB.prepare(
      'SELECT learner_id FROM family_account_actions WHERE id=? AND parent_id=?',
    )
      .bind(actionId, user.id)
      .first();
    if (saved) {
      const found = await ownedChild(env, user.id, saved.learner_id);
      return json({ child: result(found), alreadySaved: true });
    }
    if (/user\.username|user_username_unique/i.test(String(error?.message)))
      return fail(
        'That username is unavailable. Try another, or leave it blank for a suggestion.',
        409,
        'USERNAME_UNAVAILABLE',
      );
    throw error;
  }
  const saved = await env.DB.prepare(
    'SELECT learner_id FROM family_account_actions WHERE id=? AND parent_id=?',
  )
    .bind(actionId, user.id)
    .first();
  if (!saved)
    return fail(
      'A login has already been created for this child. Refresh the page to see it.',
      409,
      'LOGIN_EXISTS',
    );
  return json(
    { child: result(await ownedChild(env, user.id, child.id)) },
    child.userId ? 200 : 201,
  );
}
